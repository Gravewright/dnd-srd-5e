#!/usr/bin/env python3
"""Derive structured monster data from the SRD text stored in each entry.

The stored stat block is the only source. Wording that is not recognized raises
an error or stays as text; no value is completed from outside the block.
Run without arguments to rewrite the compendiums, with --check to compare, or
with --report FILE to list the wording that stayed as text.
"""
import json
import re
import sys
from pathlib import Path

import monster_actions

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


SKILLS = ('Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation',
          'Investigation', 'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand',
          'Stealth', 'Survival')


def skills(data):
    """Record how far a printed skill bonus is from the calculated one."""
    result = {key: {name: value for name, value in row.items() if name != 'adjustment'} for key, row in data['skills'].items()}
    line = re.search(rf'\bSkills ((?:(?:{"|".join(SKILLS)}) [+-]\d+(?:, )?)+)', flat(data['description']).replace('–', '-'))
    for name, bonus in re.findall(rf'({"|".join(SKILLS)}) ([+-]\d+)', line[1] if line else ''):
        row = result[name.lower().replace(' ', '_')]
        score = data['abilities'][row['ability']]['score']
        difference = int(bonus) - (score - 10) // 2 - data['prof'] * (2 if row['expert'] else 1 if row['prof'] else 0)
        if difference:
            row['adjustment'] = difference
    return result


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


NAMED = {'periodic': 'monsterPeriodicDamage', 'healing': 'monsterHealing', 'swallowed': 'monsterSwallowed'}
SHOWN = re.compile(r'\s*\((?:Recharge [^)]*|\d+/(?:Day|Turn)[^)]*|Costs? \d+ Actions?)\)', re.I)


def activity(row, index, name, body, attack=False):
    """One stored activity. Its mechanics keep the shape the reader produced."""
    label = row.pop('name', None)
    result = {'id': 'default' if not index else label or f'activity-{index + 1}', 'label': name,
              'kind': 'weapon' if attack else 'feature'}
    if label:
        result['labelKey'] = NAMED[label]
    if not attack and not label and re.search(r'\b(?:each|any|every) (?:\w+ ){0,2}(?:creature|enemy|humanoid|target)\b|\bcreatures (?:of|in|within|that)\b', body, re.I):
        result['area'] = True
    shape = template(body) if (row.get('saveAbility') or result.get('area')) and not attack and not label else None
    return {**result, **row, **({'template': shape} if shape else {})}


def template(body):
    """The area an action covers, when the text prints its shape and size."""
    text = monster_actions.flat(body)
    match = (re.search(r'(\d+)-foot(?:-long,?| line that is) (\d+)[- ](?:foot|feet)[- ]?wide', text, re.I)
             or re.search(r'line (?:of lightning )?that is (\d+) feet long and (\d+) feet wide', text))
    if match:
        return {'shape': 'line', 'size': int(match[1]), 'width': int(match[2]), 'self': True}
    match = re.search(r'(\d+)-foot cone\b', text, re.I)
    if match:
        return {'shape': 'cone', 'size': int(match[1]), 'self': True}
    match = (re.search(r'(\d+)-foot Emanation\b', text)
             or re.search(r'(\d+)-foot[- ]radius(?= of disgusting| cloud of toxic spores extends out from| around| must make|\. The cloud spreads)', text))
    if match:
        return {'shape': 'emanation', 'size': int(match[1]), 'self': True}
    match = re.search(r'(\d+)-foot-radius, \d+-foot-(?:high|tall) cylinder', text, re.I)
    if match:
        return {'shape': 'cylinder', 'size': int(match[1])}
    match = re.search(r'(\d+)-foot-radius Sphere\b', text) or re.search(r'creature within (\d+) feet of (?:the flash|that point)\b', text)
    if match:
        return {'shape': 'sphere', 'size': int(match[1])}
    match = re.search(r'\b(?:each|any|every)\b(?! of which)[^.]*? within (\d+) feet of (?!that|its)', text, re.I)
    return {'shape': 'emanation', 'size': int(match[1]), 'self': True} if match else None


def references(value, rows, own):
    """Point every step at the stored entry it names."""
    if isinstance(value, dict):
        if isinstance(value.get('action'), str):
            found = [row for row in rows if monster_actions.plain(row['printed']) == value['action'] and row['id'] != own]
            assert found, value
            value.update(ref=found[0]['id'])
        for child in value.values():
            references(child, rows, own)
    elif isinstance(value, list):
        for child in value:
            references(child, rows, own)


def actions(entry, spells):
    """Write the attacks and actions of one stat block. Returns what stayed as text."""
    data, edition = entry['data'], entry['data']['rulesEdition']
    found = monster_actions.read(entry['id'], entry['name'], data, spells)
    stored = {monster_actions.plain(attack['name']): attack for attack in data['attacks']}
    limits = ('rechargeRoll', 'rechargeGroup', 'uses', 'recharge', 'legendaryCost', 'oncePerRound', 'oncePerTurn')
    attacks, rows, listed = [], [], []
    for row in found['attacks']:
        attack = stored.pop(monster_actions.plain(row['name']), None) or {
            'id': str(monster_actions.identity(entry['id'], {'group': 'attack', 'name': row['name']})),
            'name': SHOWN.sub('', row['name']), 'type': 'weapon', 'quantity': 1, 'equipped': True,
            'data': {'rulesEdition': edition, 'attack_ability': 'none', 'proficient': False, 'damage_bonus': 0}}
        first = (row['activity'].get('parts') or [{'formula': '', 'type': ''}])[0]
        attack['data'].update(
            description=row['text'], attack_type=row['mode'], attack_bonus=row['bonus'], damage=first['formula'],
            damage_type=first['type'] if first['type'] in DAMAGE else '', range=row['range'],
            activities=[activity(row['activity'], 0, SHOWN.sub('', attack['name']), row['text'], attack=True),
                        *([activity({'parts': row['periodic'], 'name': 'periodic'}, 1, SHOWN.sub('', attack['name']), row['text'])]
                          if row['periodic'] else [])],
            **row['limits'], **{key: row[key] for key in ('excludes', 'only') if key in row})
        if row['kind'] == 'spell' or re.search(r'weapon attacks are magical', flat(data['description'])):
            attack['data']['magical'] = True
        attacks.append(attack)
        listed.append({'id': attack['id'], 'printed': row['name']})
    assert not stored, (entry['name'], list(stored))
    order = {'action': 0, 'bonus': 1, 'reaction': 2, 'trait': 3, 'legendary': 4}
    for row in found['actions']:
        rows.append({'id': str(row['id']), 'name': SHOWN.sub('', row['name']), 'type': 'feature', 'data': {
            'rulesEdition': edition, 'group': row['group'], 'description': row['text'],
            **{key: row[key] for key in limits if key in row},
            **({'activities': [activity(value, index, SHOWN.sub('', row['name']), row['text'])
                               for index, value in enumerate(row['activities'])]} if 'activities' in row else {}),
            **{key: row[key] for key in ('sequence', 'casting', 'excludes', 'only') if key in row}}})
        listed.append({'id': str(row['id']), 'printed': row['name'], 'order': order[row['group']]})
    listed.sort(key=lambda row: row.get('order', -1))
    for row in rows:
        references(row['data'].get('sequence'), listed, row['id'])
    data['attacks'], data['monsterActions'] = attacks, rows
    heads = re.search(r'has (\w+) heads', flat(data['traits']))
    if any('"heads"' in json.dumps(row['data'].get('sequence')) for row in rows):
        data['heads'] = {'five': 5}[heads[1]]
    return found['text']


def spell_names(edition):
    """Spells of the same edition, by the name monsters print."""
    document = json.loads((ROOT / f'compendiums/{edition}.json').read_text(encoding='utf-8'))
    return monster_actions.Spells({entry['name'].lower().replace('’', "'"): (entry['name'], entry['id'], entry['data'].get('level', 0))
                                   for pack in document['packs'] for entry in pack['entries'] if entry.get('type') == 'spell'})


def convert(entry):
    data = entry['data']
    if data['rulesEdition'] == '2014':
        tidy(entry['name'], data)
    elif '\nTraits\n' not in data['description']:
        data['traits'] = ''  # The extraction stored the ability table of blocks without traits.
    data.update(creature(data))
    data.update(defenses(data))
    data.update(legendary(data))
    data['skills'] = skills(data)


def main():
    arguments = sys.argv[1:]
    check, report = '--check' in arguments, {}
    stale = []
    for edition in ('2014', '2024'):
        path, spells = ROOT / f'compendiums/monsters-{edition}.json', spell_names(edition)
        before = path.read_text(encoding='utf-8')
        document = json.loads(before)
        for pack in document['packs']:
            for entry in pack['entries']:
                convert(entry)
                report.setdefault(edition, {})[entry['name']] = actions(entry, spells)
        after = json.dumps(document, ensure_ascii=False, separators=(',', ':')) + '\n'
        if after != before:
            stale.append(path.name)
            if not check:
                path.write_text(after, encoding='utf-8')
    if '--report' in arguments:
        Path(arguments[arguments.index('--report') + 1]).write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding='utf-8')
    if check and stale:
        raise SystemExit('Outdated: ' + ', '.join(stale))
    print('Updated: ' + ', '.join(stale) if stale else 'Up to date')


if __name__ == '__main__':
    main()
