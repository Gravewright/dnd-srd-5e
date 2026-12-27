#!/usr/bin/env python3
"""Structured mechanics of the SRD spells, checked word by word against their text.

The table names what each spell does. A value enters the compendium only when the
stored SRD text prints it; the script stops at the first one that does not.

    python scripts/spell_mechanics.py            update compendiums/*.json
    python scripts/spell_mechanics.py --check    fail when they are out of date
    python scripts/spell_mechanics.py --report   list what stays as text
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EDITIONS = ('2014', '2024')
ABILITY = {'str': 'Strength', 'dex': 'Dexterity', 'con': 'Constitution',
           'int': 'Intelligence', 'wis': 'Wisdom', 'cha': 'Charisma'}
TYPES = ('acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic',
         'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder')
CONDITIONS = ('blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated', 'invisible',
              'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious')
WORDS = {'four': 4, 'ten': 10}


def area(shape, size, **values):
    return {'shape': shape, 'size': size, **values}


def me(shape, size, **values):
    """An area that starts at the caster."""
    return area(shape, size, self=True, **values)


def part(formula, type_, **values):
    return {'formula': formula, 'type': type_, **values}


def choice(formula, *types, **values):
    return part(formula, 'choice', choice=list(types), **values)


def later(formula, type_, **values):
    """Damage the spell deals after the casting: it spends no slot."""
    parts = [part(formula, type_, **({'perSlot': values.pop('perSlot')} if 'perSlot' in values else {}),
                  **({'mod': True} if values.pop('mod', False) else {}))]
    return {'parts': parts, **values}


SOURCE_START = {'unit': 'turn', 'value': 1, 'expires': 'start', 'of': 'source'}
SOURCE_END = {**SOURCE_START, 'expires': 'end'}
TARGET_END = {**SOURCE_END, 'of': 'target'}
THIS_TURN = {**TARGET_END, 'current': True}
FOREVER = object()


def condition(*ids, until=None, **values):
    """`until` defaults to the duration printed in the header of the spell."""
    return {'ids': list(ids), 'until': until, **values}


def minutes(value):
    return {'unit': 'minute', 'value': value}


def hours(value):
    return {'unit': 'hour', 'value': value}


BOTH = {
    # Areas with a saving throw.
    'Burning Hands': dict(template=me('cone', 15)),
    'Call Lightning': dict(template=area('sphere', 5)),
    'Circle of Death': dict(template=area('sphere', 60)),
    'Cloudkill': dict(template=area('sphere', 20)),
    'Cone of Cold': dict(template=me('cone', 60)),
    'Delayed Blast Fireball': dict(template=area('sphere', 20), saveAbility='dex'),
    'Fire Storm': dict(template=area('cube', 10, count=10)),
    'Fireball': dict(template=area('sphere', 20)),
    'Flaming Sphere': dict(template=area('emanation', 5, space=5)),
    'Freezing Sphere': dict(template=area('sphere', 60)),
    'Guardian of Faith': dict(template=area('emanation', 10, space=10)),
    'Incendiary Cloud': dict(template=area('sphere', 20)),
    'Insect Plague': dict(template=area('sphere', 20)),
    'Lightning Bolt': dict(template=me('line', 100, width=5)),
    'Moonbeam': dict(template=area('cylinder', 5)),
    'Shatter': dict(template=area('sphere', 10)),
    'Thunderwave': dict(template=me('cube', 15)),
    'Black Tentacles': dict(template=area('square', 20), conditions=[condition('restrained')]),
    'Sunbeam': dict(template=me('line', 60, width=5), conditions=[condition('blinded', until=SOURCE_START)]),
    'Sunburst': dict(template=area('sphere', 60), conditions=[condition('blinded', until=minutes(1))], repeat='end'),
    'Calm Emotions': dict(template=area('sphere', 20), only=['humanoid']),
    'Confusion': dict(template=area('sphere', 10, perSlot=5)),
    'Entangle': dict(template=area('square', 20), conditions=[condition('restrained')]),
    'Faerie Fire': dict(template=area('cube', 20)),
    'Fear': dict(template=me('cone', 30), conditions=[condition('frightened')], repeat='event'),
    'Grease': dict(template=area('square', 10), conditions=[condition('prone', until=FOREVER)]),
    'Gust of Wind': dict(template=me('line', 60, width=10)),
    'Hypnotic Pattern': dict(template=area('cube', 30), conditions=[condition('charmed', 'incapacitated')]),
    'Reverse Gravity': dict(template=area('cylinder', 50)),
    'Slow': dict(template=area('cube', 40), repeat='end'),
    'Web': dict(template=area('cube', 20), conditions=[condition('restrained')], noDamage=True,
                more=[later('2d4', 'fire')]),
    'Zone of Truth': dict(template=area('sphere', 15)),
    'Earthquake': dict(template=area('sphere', 100), noDamage=True, conditions=[condition('prone', until=FOREVER)]),
    'Glyph of Warding': dict(template=area('sphere', 20),
                             parts=[choice('5d8', 'acid', 'cold', 'fire', 'lightning', 'thunder', perSlot='1d8')]),
    'Symbol': dict(template=area('sphere', 60)),
    # Areas nobody saves against.
    'Mass Cure Wounds': dict(template=area('sphere', 30)),
    'Spike Growth': dict(template=area('sphere', 20)),
    'Antilife Shell': dict(template=me('emanation', 10)),
    'Antimagic Field': dict(template=me('emanation', 10)),
    'Darkness': dict(template=area('sphere', 15)),
    'Daylight': dict(template=area('sphere', 60)),
    'Fog Cloud': dict(template=area('sphere', 20, perSlot=20)),
    'Globe of Invulnerability': dict(template=me('emanation', 10)),
    'Holy Aura': dict(template=me('emanation', 30)),
    'Magic Circle': dict(template=area('cylinder', 10)),
    'Major Image': dict(template=area('cube', 20)),
    'Silence': dict(template=area('sphere', 20)),
    'Silent Image': dict(template=area('cube', 15)),
    # More than one type of damage, or a type the caster names.
    'Meteor Swarm': dict(template=area('sphere', 40, count=4),
                         parts=[part('20d6', 'fire'), part('20d6', 'bludgeoning')]),
    'Spirit Guardians': dict(template=me('emanation', 15), parts=[choice('3d8', 'radiant', 'necrotic', perSlot='1d8')]),
    'Forbiddance': dict(parts=[choice('5d10', 'radiant', 'necrotic')]),
    'Fire Shield': dict(parts=[choice('2d8', 'fire', 'cold')]),
    # Conditions.
    'Animal Friendship': dict(conditions=[condition('charmed')], only=['beast']),
    'Banishment': dict(conditions=[condition('incapacitated')]),
    'Blindness/Deafness': dict(choices=[condition('blinded'), condition('deafened')], repeat='end'),
    'Charm Person': dict(conditions=[condition('charmed')], only=['humanoid']),
    'Divine Word': dict(choices=[condition('blinded', 'deafened', 'stunned', until=hours(1), hp=30),
                                 condition('blinded', 'deafened', until=minutes(10), hp=40),
                                 condition('deafened', until=minutes(1), hp=50)]),
    'Dominate Beast': dict(conditions=[condition('charmed')], repeat='event', only=['beast'], longer=True),
    'Dominate Monster': dict(conditions=[condition('charmed')], repeat='event', longer=True),
    'Dominate Person': dict(conditions=[condition('charmed')], repeat='event', only=['humanoid'], longer=True),
    'Flesh to Stone': dict(conditions=[condition('restrained')]),
    'Geas': dict(conditions=[condition('charmed')], noDamage=True, longer=True, more=[later('5d10', 'psychic')]),
    'Hideous Laughter': dict(conditions=[condition('prone', 'incapacitated')], repeat='end'),
    'Hold Monster': dict(conditions=[condition('paralyzed')], repeat='end'),
    'Hold Person': dict(conditions=[condition('paralyzed')], repeat='end', only=['humanoid']),
    'Modify Memory': dict(conditions=[condition('charmed', 'incapacitated')]),
    'Power Word Stun': dict(saveAbility=None, conditions=[condition('stunned', until=FOREVER, on='hit',
                                                                    save={'ability': 'con', 'when': 'end'})]),
    # Damage that comes later or that the saving throw does not change.
    'Acid Arrow': dict(more=[later('2d4', 'acid', perSlot='1d4')]),
    'Heat Metal': dict(onSave='full'),
    'Wall of Ice': dict(more=[later('5d6', 'cold', perSlot='1d6', saveAbility='con', onSave='half')]),
    'Wall of Thorns': dict(more=[later('7d8', 'slashing', perSlot='1d8', saveAbility='dex', onSave='half')]),
}

ONLY = {'2014': {
    'Color Spray': dict(template=me('cone', 15)),
    'Sleep': dict(template=area('sphere', 20)),
    'Blight': dict(excludes=['undead', 'construct']),
    'Flame Strike': dict(template=area('cylinder', 10), parts=[
        part('4d6', 'fire'), part('4d6', 'radiant'), choice('0', 'fire', 'radiant', perSlot='1d6')]),
    'Ice Storm': dict(template=area('cylinder', 20), parts=[
        part('2d8', 'bludgeoning', perSlot='1d8'), part('4d6', 'cold')]),
    'Sleet Storm': dict(template=area('cylinder', 40), conditions=[condition('prone', until=FOREVER)]),
    'Stinking Cloud': dict(template=area('sphere', 20)),
    'Weird': dict(template=area('sphere', 30), conditions=[condition('frightened')], repeat='end', noDamage=True,
                  more=[later('4d10', 'psychic')]),
    'Phantasmal Killer': dict(conditions=[condition('frightened')], repeat='end', noDamage=True,
                              more=[later('4d10', 'psychic', perSlot='1d10')]),
    'Eyebite': dict(choices=[condition('unconscious'), condition('frightened')]),
    'Feeblemind': dict(onSave='full'),
    'Earthquake': dict(more=[later('5d6', 'bludgeoning', saveAbility='dex', onSave='half',
                                   conditions=[condition('prone', until=FOREVER)])]),
    'Storm of Vengeance': dict(onSave='none', conditions=[condition('deafened', until=minutes(5))], more=[
        later('1d6', 'acid'), later('10d6', 'lightning', saveAbility='dex', onSave='half'),
        later('2d6', 'bludgeoning'), later('1d6', 'cold')]),
    'Arcane Hand': dict(attack=True, parts=[part('4d8', 'force', perSlot='2d8')],
                        more=[later('2d6', 'bludgeoning', perSlot='2d6', mod=True)]),
}, '2024': {
    'Acid Splash': dict(template=area('sphere', 5)),
    'Freezing Sphere': dict(parts=[part('10d6', 'cold', perSlot='1d6')]),
    'Aura of Life': dict(template=me('emanation', 30)),
    'Color Spray': dict(template=me('cone', 15), conditions=[condition('blinded', until=SOURCE_END)]),
    'Conjure Animals': dict(template=area('emanation', 10, space=10)),
    'Conjure Celestial': dict(template=area('cylinder', 10), more=[
        later('4d12', '', perSlot='1d12', mod=True, damageKind='healing')]),
    'Conjure Woodland Beings': dict(template=me('emanation', 10)),
    'Conjure Minor Elementals': dict(template=me('emanation', 15),
                                     parts=[choice('2d8', 'acid', 'cold', 'fire', 'lightning', perSlot='1d8')]),
    'Conjure Elemental': dict(saveAbility='dex', parts=[choice('8d8', 'lightning', 'thunder', 'fire', 'cold', perSlot='1d8')],
                              conditions=[condition('restrained')], repeat='event', more=[
                                  {'parts': [choice('4d8', 'lightning', 'thunder', 'fire', 'cold', perSlot='1d8')]}]),
    'Conjure Fey': dict(attack=True, parts=[part('3d12', 'psychic', perSlot='1d12', mod=True)],
                        conditions=[condition('frightened', until=SOURCE_START, on='hit')]),
    'Flame Strike': dict(template=area('cylinder', 10), parts=[
        part('5d6', 'fire', perSlot='1d6'), part('5d6', 'radiant', perSlot='1d6')]),
    'Ice Storm': dict(template=area('cylinder', 20), parts=[
        part('2d10', 'bludgeoning', perSlot='1d10'), part('4d6', 'cold')]),
    'Ice Knife': dict(template=area('emanation', 5, space=5), parts=[part('1d10', 'piercing')],
                      saveAbility='dex', onSave='none', saveParts=[part('2d6', 'cold', perSlot='1d6')]),
    'Chromatic Orb': dict(parts=[choice('3d8', 'acid', 'cold', 'fire', 'lightning', 'poison', 'thunder', perSlot='1d8')]),
    'Sorcerous Burst': dict(parts=[choice('1d8', 'acid', 'cold', 'fire', 'lightning', 'poison', 'psychic', 'thunder', cantrip='1d8')]),
    'Dragon\'s Breath': dict(parts=[choice('3d6', 'acid', 'cold', 'fire', 'lightning', 'poison', perSlot='1d6')]),
    'Faithful Hound': dict(saveAbility='dex', parts=[part('4d8', 'force')], onSave='none'),
    'Sleep': dict(template=area('sphere', 5), conditions=[condition('incapacitated', until=TARGET_END)], repeat='end',
                  second={'conditions': [condition('unconscious')]}),
    'Sleet Storm': dict(template=area('cylinder', 20), conditions=[condition('prone', until=FOREVER)]),
    'Stinking Cloud': dict(template=area('sphere', 20), conditions=[condition('poisoned', until=THIS_TURN)]),
    'Vitriolic Sphere': dict(template=area('sphere', 20), more=[later('5d4', 'acid')]),
    'Weird': dict(template=area('sphere', 30), conditions=[condition('frightened')], repeat='end',
                  more=[later('5d10', 'psychic')]),
    'Phantasmal Killer': dict(saveAbility='wis', more=[later('4d10', 'psychic', perSlot='1d10')]),
    'Phantasmal Force': dict(noDamage=True, more=[later('2d8', 'psychic')]),
    'Eyebite': dict(choices=[condition('unconscious'), condition('frightened'), condition('poisoned')]),
    'Charm Monster': dict(conditions=[condition('charmed')]),
    'Compulsion': dict(conditions=[condition('charmed')], repeat='event'),
    'Contagion': dict(conditions=[condition('poisoned')]),
    'Irresistible Dance': dict(conditions=[condition('charmed')], repeat='event'),
    'Mass Suggestion': dict(conditions=[condition('charmed')], longer=True),
    'Suggestion': dict(conditions=[condition('charmed')]),
    'Ray of Sickness': dict(conditions=[condition('poisoned', until=SOURCE_END, on='hit')]),
    'Telekinesis': dict(conditions=[condition('restrained', until=SOURCE_END)]),
    'Ensnaring Strike': dict(conditions=[condition('restrained')], noDamage=True, more=[later('1d6', 'piercing', perSlot='1d6')]),
    'Bestow Curse': dict(noDamage=True, more=[later('1d8', 'necrotic')]),
    'Searing Smite': dict(saveAbility=None, more=[later('1d6', 'fire', perSlot='1d6', saveAbility='con', onSave='full')]),
    'Tsunami': dict(more=[later('5d10', 'bludgeoning', saveAbility='str', onSave='none')]),
    'Earthquake': dict(more=[later('12d6', 'bludgeoning', saveAbility='dex', onSave='half',
                                   conditions=[condition('prone', until=FOREVER)])]),
    'Storm of Vengeance': dict(onSave='none', conditions=[condition('deafened')], more=[
        later('4d6', 'acid'), later('10d6', 'lightning', saveAbility='dex', onSave='half'),
        later('2d6', 'bludgeoning'), later('1d6', 'cold')]),
    'Arcane Hand': dict(attack=True, parts=[part('5d8', 'force', perSlot='2d8')],
                        more=[later('4d6', 'bludgeoning', perSlot='2d6', mod=True)]),
}}

# Why a spell with a saving throw, an area or damage still leaves something to its text.
TEXT = {
    'wall': 'The caster draws the wall, so its shape is not fixed.',
    'ray': 'Each target rolls its own ray or crosses its own layer.',
    'carrier': 'The area leaves from the creature that carries the spell.',
    'option': 'Each option of the spell has its own saving throw.',
    'table': 'The outcome is described, without a condition or damage.',
}
KEPT = {
    'Blade Barrier': 'wall', 'Wall of Fire': 'wall', 'Wall of Ice': 'wall', 'Wall of Stone': 'wall',
    'Wall of Thorns': 'wall', 'Wind Wall': 'wall', 'Tsunami': 'wall',
    'Prismatic Spray': 'ray', 'Prismatic Wall': 'ray', "Dragon's Breath": 'carrier', 'Symbol': 'option',
    'Imprisonment': 'option', 'Antipathy/Sympathy': 'option', 'Command': 'option',
}


def flat(text):
    text = re.sub(r'-{2,}', '-', str(text or '')).replace('\u00ad', '')
    text = re.sub(r'(\w-)\n(?=\w)', r'\1', text)
    return re.sub(r'\s+', ' ', text)


def duration(text):
    match = re.search(r'(\d+|one) (round|minute|hour|day)s?', text or '')
    if not match:
        return None
    value = 1 if match[1] == 'one' else int(match[1])
    return None if match[2] == 'round' else {'unit': match[2], 'value': value}


class Reader:
    """One spell and its printed words."""

    def __init__(self, entry, edition):
        self.name, self.data, self.edition = entry['name'], entry['data'], edition
        self.text = flat(self.data['description'] + ' ' + str(self.data.get('higher_levels') or ''))
        self.low = self.text.lower()

    def demand(self, found, what):
        if not found:
            raise SystemExit(f'{self.edition} {self.name}: the SRD text does not print {what}')

    def dice(self, formula, types=()):
        if formula == '0':
            return
        printed = re.escape(formula)
        self.demand(re.search(rf'\b{printed}\b', self.low), formula)
        for type_ in types:
            self.demand(re.search(rf'\b{type_}\b', self.low), type_)
        if len(types) == 1:
            near = rf'\b{printed}\b[^.]{{0,60}}?\b{types[0]}\b|\b{types[0]} damage[^.]{{0,40}}?\b{printed}\b'
            self.demand(re.search(near, self.low), f'{formula} {types[0]}')

    def parts(self, rows, critical=True):
        for row in rows:
            types = row.get('choice') or ([row['type']] if row['type'] else [])
            assert all(type_ in TYPES for type_ in types)
            self.dice(row['formula'], types)
            if row.get('perSlot'):
                self.demand(re.search(rf'increases? (?:when[^.]*?)?by[^.]*?\b{row["perSlot"]}\b[^.]*?slot level', self.low), f'+{row["perSlot"]} per slot')
            if row.get('cantrip'):
                self.demand(re.search(rf'increases by {row["cantrip"]} when you reach', self.low), 'the cantrip dice')
            if row.get('mod'):
                self.demand('spellcasting ability modifier' in self.low, 'the ability modifier')
        return rows

    def groups(self, rows, failure):
        result = []
        for row in rows:
            row = dict(row)
            for id_ in row['ids']:
                word = 'fall prone|falls prone|knocked prone|prone' if id_ == 'prone' else id_
                assert id_ in CONDITIONS
                self.demand(re.search(rf'\b(?:{word})\b', self.low), id_)
            until = row.pop('until')
            # A condition that lasts as long as the spell ends with the concentration.
            bound = until is None and self.data.get('concentration')
            if until is None:
                until = duration(self.data['duration'])
            elif until is FOREVER:
                until = None
            elif until['unit'] == 'turn':
                self.demand(re.search(r'until (?:the (?:start|end) of (?:your|its|the current)|your) (?:next )?turn', self.low), 'the turn')
            else:
                self.demand(re.search(rf'for {until["value"]} {until["unit"]}', self.low), str(until))
            if row.get('hp'):
                self.demand(re.search(rf'(?:\b{row["hp"]} hit points or fewer|–{row["hp"]}\b)', self.low), row['hp'])
            on = row.pop('on', 'failure' if failure else None)
            save = row.pop('save', None)
            if save:
                self.demand(ABILITY[save['ability']].lower() + ' saving throw' in self.low, save['ability'])
            result.append({'ids': row.pop('ids'), **({'on': 'failure'} if on == 'failure' else {}),
                           **({'until': until} if until else {}), **({'bound': True} if bound else {}), **({'save': save} if save else {}), **row})
        return result

    def area(self, row):
        size, shape = row['size'], row['shape']
        words = {'sphere': rf'{size}-foot[- ]radius|within {size} feet of (?:that|a) point',
                 'cylinder': rf'{size}-foot[- ]radius', 'cone': rf'{size}-foot cone',
                 'cube': rf'{size}-foot cube', 'square': rf'{size}-foot square',
                 'line': rf'{size}[- ]f(?:oo|ee)t[- ]long',
                 'emanation': rf'{size}-foot (?:emanation|radius)|{size}-foot-radius|within {size} feet'}[shape]
        self.demand(re.search(words, self.low), f'{size} {shape}')
        if row.get('space') == 10:
            self.demand(re.search(r'\blarge\b', self.low), 'a Large space')
        if shape == 'line':
            self.demand(re.search(rf'{row["width"]}[- ]f(?:oo|ee)t[- ]wide', self.low), 'the width of the line')
        if row.get('count'):
            word = next(word for word, value in WORDS.items() if value == row['count'])
            self.demand(re.search(rf'\b{word}\b', self.low), word)
        if row.get('perSlot'):
            self.demand(re.search(rf'radius[^.]*increases by {row["perSlot"]} feet', self.low), f'+{row["perSlot"]} feet')
        return row

    def activity(self, row, save, damages):
        """Fields of one activity, in the order the package stores them."""
        result = {}
        if 'attack' in row:
            self.demand('spell attack' in self.low, 'a spell attack')
            result['attack'] = True
        if 'saveAbility' in row:
            result['saveAbility'] = save = row['saveAbility']
            if save:
                self.demand(ABILITY[save].lower() + ' saving throw' in self.low, save)
        if row.get('damageKind'):
            result['damageKind'] = row['damageKind']
        for key in ('parts', 'saveParts'):
            if key in row:
                result[key] = self.parts(row[key])
        if save and (damages or 'parts' in row or 'saveParts' in row):
            half = re.search(r'half (?:as much|the initial|damage)', self.low)
            result['onSave'] = row.get('onSave') or ('half' if half else 'none')
            if result['onSave'] == 'half':
                self.demand(half, 'half damage')
        failure = bool(save)
        for key in ('conditions', 'choices'):
            if key in row:
                result[key] = self.groups(row[key], failure)
        if 'second' in row:
            result['second'] = {'conditions': self.groups(row['second']['conditions'], False)}
        if 'repeat' in row:
            if row['repeat'] == 'end':
                self.demand(re.search(r'at the end of (?:each of (?:its|the target’s|the frightened creature’s) turns|its turn)|at which point it must repeat the save|makes another wisdom saving throw', self.low), 'the repeated save')
            if row.get('conditions') or row.get('choices'):
                result['repeat'] = row['repeat']
        return result

    def mechanics(self, row):
        save = (re.match(r'save_(\w+)$', self.data['resolution']) or [None, None])[1]
        damages = bool(self.data['damage']) and not row.get('noDamage')
        result = self.activity(row, save, damages)
        if row.get('noDamage'):
            result['noDamage'] = True
        if 'template' in row:
            result['template'] = self.area(row['template'])
        for key in ('only', 'excludes'):
            if key in row:
                for word in row[key]:
                    self.demand(re.search(rf'\b{word}s?\b', self.low), word)
                result[key] = row[key]
        if row.get('longer'):
            self.demand(re.search(r'duration|concentration can last longer', self.low.split('higher')[-1]), 'a longer duration')
            result['longer'] = True
        if 'more' in row:
            result['more'] = [self.activity(extra, None, False) for extra in row['more']]
        return result


def spells(edition):
    document = json.loads((ROOT / f'compendiums/{edition}.json').read_text(encoding='utf-8'))
    pack = next(pack for pack in document['packs'] if pack['id'] == f'spell-{edition}')
    return document, pack['entries']


def table(edition):
    rows = {name: dict(row) for name, row in BOTH.items()}
    for name, row in ONLY[edition].items():
        rows[name] = {**rows.get(name, {}), **row}
    return rows


def build(edition):
    document, entries = spells(edition)
    rows, used = table(edition), set()
    for entry in entries:
        row = rows.get(entry['name'])
        used.add(entry['name'])
        data = entry['data']
        data.pop('mechanics', None)
        saves = data['resolution'].startswith('save_') and data['damage']
        if row is not None or saves:
            mechanics = Reader(entry, edition).mechanics(row or {})
            if mechanics:
                data['mechanics'] = mechanics
    missing = sorted(set(rows) - used)
    if missing:
        raise SystemExit(f'{edition}: spells without an entry: {missing}')
    return document, entries


def main(arguments):
    stale = False
    for edition in EDITIONS:
        path = ROOT / f'compendiums/{edition}.json'
        before = path.read_text(encoding='utf-8')
        document, entries = build(edition)
        after = json.dumps(document, ensure_ascii=False, separators=(',', ':')) + '\n'
        found = [entry for entry in entries if 'mechanics' in entry['data']]
        print(f'{edition}: {len(found)} of {len(entries)} spells with mechanics')
        if '--report' in arguments:
            for entry in entries:
                if entry['name'] in KEPT:
                    print(f'  {entry["name"]}: {TEXT[KEPT[entry["name"]]]}')
        elif '--check' in arguments:
            stale |= after != before
        elif after != before:
            path.write_text(after, encoding='utf-8')
    raise SystemExit('The compendiums are out of date.' if stale else 0)


if __name__ == '__main__':
    main(sys.argv[1:])
