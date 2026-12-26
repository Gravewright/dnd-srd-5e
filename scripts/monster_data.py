#!/usr/bin/env python3
"""Derive structured monster data from the SRD text stored in each entry.

The stored stat block is the only source. Wording that is not recognized raises
an error or stays as text; no value is completed from outside the block.
Run without arguments to rewrite the compendiums, or with --check to compare.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DAMAGE = ('acid bludgeoning cold fire force lightning necrotic piercing poison '
          'psychic radiant slashing thunder').split()
CONDITIONS = ('blinded charmed deafened exhaustion frightened grappled incapacitated invisible '
              'paralyzed petrified poisoned prone restrained stunned unconscious').split()
CREATURES = ('aberration beast celestial construct dragon elemental fey fiend giant humanoid '
             'monstrosity ooze plant undead').split()
SIZES = 'Tiny|Small|Medium|Large|Huge|Gargantuan'
LINE = {
    '2014': r'Damage Vulnerabilit(?:y|ies)|Damage Resistances?|Damage Immunit(?:y|ies)|Condition Immunit(?:y|ies)',
    '2024': r'Vulnerabilities|Resistances|Immunities',
}
STOP = r'Senses|Skills|Languages|Saving Throws|Gear|CR|Challenge'


def flat(text):
    """Join PDF lines and undo the hyphen forms left by the extraction."""
    text = text.replace('‑', '-').replace('−', '-').replace('\u00ad', '')
    text = re.sub(r'-{2,}', '-', text)
    text = re.sub(r'(\w-)\n(?=\w)', r'\1', text)
    return re.sub(r'\s+', ' ', text).strip()


def defense_lines(data):
    """Return [(label, text)] exactly as the SRD block lists them."""
    edition = data['rulesEdition']
    keys, result = LINE[edition], []
    header = re.split(r'\n(?:Challenge|CR) ', data['description'])[0]
    lines = header.split('\n')
    for index, line in enumerate(lines):
        match = re.match(rf'({keys}) (.+)$', line)
        if not match:
            continue
        text = match[2]
        for following in lines[index + 1:]:
            if re.match(rf'({keys}|{STOP})\b', following):
                break
            text += ' ' + following
        result.append((match[1], re.sub(rf' (?:{STOP}) .*$', '', flat(text))))
    return result


def words(text):
    return [word for word in re.split(r',\s*(?:and\s+)?|\s+and\s+', text.strip()) if word]


def defenses(data):
    traits = {key: [] for key in ('resistances', 'immunities', 'vulnerabilities')}
    conditional, conditions, conditional_conditions = [], [], []
    lines = defense_lines(data)
    for label, text in lines:
        kind = 'vulnerabilities' if 'Vulnerab' in label else 'resistances' if 'Resist' in label else 'immunities'
        for clause in re.split(r';\s*', text):
            lowered = clause.lower()
            if 'Condition' in label or all(word in CONDITIONS for word in words(lowered)):
                values = words(lowered)
                assert set(values) <= set(CONDITIONS), (label, clause)
                conditions += values
                continue
            if all(word in DAMAGE for word in words(lowered)):
                traits[kind] += words(lowered)
                continue
            qualified = re.fullmatch(r'(charmed) \((.+)\)', lowered)
            if qualified:
                conditional_conditions.append({'condition': qualified[1], 'text': clause})
                continue
            if clause == 'Damage type chosen for the Draconic Origin trait below':
                conditional.append({'kind': kind, 'types': re.findall(
                    rf'\b({"|".join(DAMAGE)})\b', re.search(
                        r'Draconic Origin\.(.*?)(?:\n[A-Z][a-z]+ ?[A-Z]?[^\n]*\.|$)', data['description'], re.S)[1].lower()),
                    'requires': {'chosen': True}, 'text': clause})
                continue
            conditional.append({'kind': kind, **qualifier(clause), 'text': clause})
    result = {'damageTraits': {key: sorted(set(value)) for key, value in traits.items()},
              'conditionImmunities': sorted(set(conditions))}
    if conditional:
        result['conditionalDamageTraits'] = conditional
    if conditional_conditions:
        result['conditionalConditionImmunities'] = conditional_conditions
    result['resistances'] = ' · '.join(f'{label}: {text}' for label, text in lines)
    return result


def qualifier(clause):
    """Map one qualified defense to the attack properties it depends on."""
    lowered = clause.lower()
    if lowered == 'damage from spells':
        return {'types': list(DAMAGE), 'requires': {'spell': True}}
    match = re.fullmatch(r'(?P<types>[a-z, ]+?)(?: damage)? from (?P<rest>.+)', lowered)
    if match:
        types, rest = words(match['types']), match['rest']
        requires = {
            'nonmagical attacks': {'magical': False},
            'nonmagical attacks that aren’t silvered': {'magical': False, 'silvered': False},
            'nonmagical attacks not made with silvered weapons': {'magical': False, 'silvered': False},
            'nonmagical attacks that aren’t adamantine': {'magical': False, 'adamantine': False},
            'magic weapons wielded by good creatures': {'magical': True, 'goodWielder': True},
            'weapons wielded by creatures under the effect of a bless spell': {'blessedWielder': True},
        }[rest]
    else:
        match = re.fullmatch(r'nonmagical (?P<types>[a-z, ]+) \(from stoneskin\)', lowered)
        types, requires = words(match['types']), {'magical': False, 'stoneskin': True}
    assert set(types) <= set(DAMAGE), clause
    return {'types': types, 'requires': requires}


def creature(data):
    """Creature type and the tags printed in its parentheses."""
    header, lines = '', data['description'].split('\n')
    for line in lines:
        header = f'{header} {line}'.strip()
        if ',' in re.sub(r'\([^)]*\)', '', header) and header.count('(') == header.count(')'):
            break
    match = re.match(rf'(?:(?:{SIZES})(?: or )?)+ (?:swarm of Tiny )?([a-z]+?)s?(?: \(([^)]*)\))?,', header, re.I)
    kind = match[1].lower()
    assert kind in CREATURES, header
    tags = [tag.strip().lower() for tag in (match[2] or '').split(',') if tag.strip()]
    return {'type': kind, 'tags': [tag for tag in tags if tag != 'any race']}


def legendary(data):
    """Uses per turn and per day, with the higher number the block gives in its lair."""
    result = {'legendary_actions_enabled': 0, 'legendary_resistance': 0}
    text = flat(data['legendary'])
    if text:
        match = (re.search(r'can take (\d+) legendary actions', text)
                 or re.match(r'Legendary Action Uses: (\d+)(?: \((\d+) in Lair\))?\.', text))
        result.update(count('legendary_actions', 'legendary_actions_enabled', match))
    match = re.search(r'Legendary Resistance \((\d+)/Day(?:, or (\d+)/Day in Lair)?\)', flat(data['traits']))
    if match:
        result.update(count('legendary_resistance', 'legendary_resistance', match))
    return result


def count(prefix, current, match):
    values = [int(value) for value in match.groups() if value]
    result = {current: values[0], f'{prefix}_max': values[0]}
    if len(values) > 1:
        result[f'{prefix}_lair'] = values[1]
    return result


def convert(entry):
    data = entry['data']
    data.update(creature(data))
    data.update(defenses(data))
    data.update(legendary(data))
    if re.search(r'weapon attacks are magical', flat(data['description'])):
        for attack in data['attacks']:
            attack['data']['magical'] = True


def main():
    check = '--check' in sys.argv[1:]
    stale = []
    for edition in ('2014', '2024'):
        path = ROOT / f'compendiums/monsters-{edition}.json'
        before = path.read_text(encoding='utf-8')
        document = json.loads(before)
        for pack in document['packs']:
            for entry in pack['entries']:
                convert(entry)
        after = json.dumps(document, ensure_ascii=False, separators=(',', ':')) + '\n'
        if after != before:
            stale.append(path.name)
            if not check:
                path.write_text(after, encoding='utf-8')
    if check and stale:
        raise SystemExit('Outdated: ' + ', '.join(stale))
    print('Updated: ' + ', '.join(stale) if stale else 'Up to date')


if __name__ == '__main__':
    main()
