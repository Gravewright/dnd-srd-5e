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


# Text the PDF prints after a stat block. A heading or template belongs to
# another entry and leaves the block; a paragraph about the creature stays in
# the full description and leaves the last action.
OTHER_ENTRY = {
    'Aboleth': 'Angels', 'Black Dragon Wyrmling': 'Blue Dragon', 'Blue Dragon Wyrmling': 'Green Dragon',
    'Brass Dragon Wyrmling': 'Bronze Dragon', 'Bronze Dragon Wyrmling': 'Copper Dragon',
    'Copper Dragon Wyrmling': 'Gold Dragon', 'Darkmantle': 'Demons', 'Doppelganger': 'Dragons, Chromatic',
    'Gargoyle': 'Genies', 'Ghost': 'Ghouls', 'Ghoul': 'Giants', 'Goblin': 'Golems',
    'Gold Dragon Wyrmling': 'Silver Dragon', 'Green Dragon Wyrmling': 'Red Dragon', 'Lizardfolk': 'Lycanthropes',
    'Medusa': 'Mephits', 'Minotaur': 'Mummies', 'Oni': 'Oozes', 'Pit Fiend': 'Dinosaurs',
    'Red Dragon Wyrmling': 'White Dragon', 'Sea Hag': 'Half-Dragon Template', 'Shield Guardian': 'Skeletons',
    'Solar': 'Animated Objects', 'Specter': 'Sphinxes', 'Swarm of Ravens': 'Variant: Insect Swarms',
    'Vrock': 'Devils', 'White Dragon Wyrmling': 'Dragons, Metallic',
}
ABOUT_CREATURE = {
    'Acolyte': 'Acolytes are', 'Archmage': 'Archmages are', 'Assassin': 'Trained in the use of poison,',
    'Awakened Shrub': 'An awakened shrub is', 'Awakened Tree': 'An awakened tree is', 'Axe Beak': 'An axe beak is',
    'Bandit': 'Bandits rove', 'Bandit Captain': 'It takes a strong personality,', 'Berserker': 'Hailing from',
    'Blink Dog': 'A blink dog takes', 'Blood Hawk': 'Taking its name', 'Commoner': 'Commoners include',
    'Cult Fanatic': 'Fanatics are', 'Cultist': 'Cultists swear', 'Death Dog': 'A death dog is',
    'Druid': 'Druids dwell', 'Flying Snake': 'A flying snake is', 'Giant Eagle': 'A giant eagle is',
    'Giant Elk': 'The majestic giant elk', 'Giant Fire Beetle': 'A giant fire beetle is',
    'Giant Lizard': 'A giant lizard can', 'Giant Owl': 'Giant owls often', 'Giant Rat': 'Variant: Diseased Giant Rats',
    'Giant Sea Horse': 'Like their smaller kin,', 'Giant Shark': 'A giant shark is',
    'Giant Spider': 'To snare its prey,', 'Giant Vulture': 'A giant vulture has',
    'Giant Wolf Spider': 'Smaller than a giant spider,', 'Gladiator': 'Gladiators battle', 'Guard': 'Guards include',
    'Hunter Shark': 'Smaller than a giant shark', 'Knight': 'Knights are', 'Mage': 'Mages spend',
    'Mammoth': 'A mammoth is', 'Mastiff': 'Mastiffs are', 'Noble': 'Nobles wield', 'Phase Spider': 'A phase spider possesses',
    'Priest': 'Priests bring', 'Quipper': 'A quipper is', 'Reef Shark': 'Smaller than giant sharks',
    'Scout': 'Scouts are', 'Spy': 'Rulers, nobles,', 'Thug': 'Thugs are', 'Tribal Warrior': 'Tribal warriors live',
    'Veteran': 'Veterans are', 'Winter Wolf': 'The arctic-dwelling', 'Worg': 'A worg is',
}
BLOCK = ('description', 'traits', 'actions_text', 'legendary')


def tidy(name, data):
    """Remove what the 2014 PDF extraction left behind."""
    for key in BLOCK:
        data[key] = re.sub(r'-{2,}‑?|‑', '-', data[key])
    for table, keys in ((OTHER_ENTRY, BLOCK), (ABOUT_CREATURE, BLOCK[1:])):
        start = table.get(name)
        if not start:
            continue
        for key in keys:
            head, found, _ = data[key].rpartition('\n' + start)
            if found:
                data[key] = head
        assert not data['actions_text'].count('\n' + start), name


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
    if data['rulesEdition'] == '2014':
        tidy(entry['name'], data)
    elif '\nTraits\n' not in data['description']:
        data['traits'] = ''  # The extraction stored the ability table of blocks without traits.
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
