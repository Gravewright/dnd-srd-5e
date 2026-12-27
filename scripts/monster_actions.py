"""Read the SRD actions of a stat block into structured data.

Every reader takes the words it understands out of the text. Whatever is left
stays as text and is reported by monster_data.py --report; no value is guessed.
"""
import re
import uuid

DAMAGE = ('(?i:acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|'
          'psychic|radiant|slashing|thunder)')
CONDITION = ('(?i:blinded|charmed|deafened|frightened|grappled|incapacitated|invisible|'
             'paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious)')
ABILITY = 'Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma'
SIZE = 'Tiny|Small|Medium|Large|Huge|Gargantuan'
NUMBER = {'a': 1, 'an': 1, 'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6, 'seven': 7}
WORD = '|'.join(sorted(NUMBER, key=len, reverse=True))
SECTION = {'Actions': 'action', 'Bonus Actions': 'bonus', 'Reactions': 'reaction',
           'Legendary Actions': 'legendary'}
HEAD = re.compile(
    r"^(?P<name>[A-Z][\w'’/-]*(?:,? (?:of|the|and|with|in|to|from|for|a|[A-Z0-9][\w'’/-]*)){0,7}"
    r"(?: ?\([^)]*\))?)\. ?(?=[A-Z“]|$)", re.S)
LIMIT = re.compile(r'\((?:Recharges?|Costs|\d+/)')
ROLL = r'(?:\d+ \(\d+d\d+(?: ?[+–-] ?\d+)?\)|\d+)'
HARM = rf'{ROLL} (?:{DAMAGE})(?: damage)?'
CREATURE = ('aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|'
            'monstrosity|ooze|plant|undead|elf|demon')
CASTING = re.compile(r'(?:Innate |Shared )?Spellcasting')


def flat(text):
    text = text.replace('‑', '-').replace('−', '-').replace('\u00ad', '')
    text = re.sub(r'-{2,}', '-', text)
    text = re.sub(r'(\w-)\n(?=\w)', r'\1', text)
    return re.sub(r'\s+', ' ', text).strip()


def plain(name):
    """The action name without the notes in its parentheses."""
    return re.sub(r'\s*\(.*\)$', '', name).strip()


def entries(text, section):
    """Split one section of the stat block into its named entries."""
    result, current, lines = [], None, text.split('\n')
    for index, raw in enumerate(lines):
        line = raw.strip()
        if line in SECTION:
            section, current = SECTION[line], None
            continue
        match = HEAD.match(line)
        if not match and index + 1 < len(lines) and re.match(r'^[A-Z][^.]*(?:\([^)]*)?$', line):
            joined = HEAD.match(line + ' ' + lines[index + 1].strip())
            match = joined if joined and len(joined['name']) > len(line) else None
        previous = lines[index - 1].strip() if index else ''
        if match and re.match(rf'(?:{ABILITY})(?: \(|$)|DC |The target$|Hit$|Success$|Failure$', match['name']):
            match = None
        opens = (current is None or not previous or previous in SECTION or previous.endswith(('.', '!', ':', '”'))
                 or match and LIMIT.search(match['name'])
                 or CASTING.match(current['name']) and not re.search(r'[Ll]evel$', match['name'] if match else ''))
        if match and opens:
            current = {'group': section, 'name': flat(match['name']), 'lines': []}
            result.append(current)
        if current:
            current['lines'].append(raw)
    for entry in result:
        text = flat('\n'.join(entry.pop('lines')))
        entry['text'], entry['body'] = text, text[len(entry['name']) + 1:].strip()
    return result


def dice(text):
    """'10 (2d6 + 3)' as a formula, checked against the average the SRD prints."""
    match = re.fullmatch(r'(\d+) \((\d+)d(\d+)(?: ?([+–-]) ?(\d+))?\)', text)
    if not match:
        return re.fullmatch(r'\d+', text)[0]
    count, sides, extra = int(match[2]), int(match[3]), int(match[5] or 0) * (1 if match[4] in (None, '+') else -1)
    average = count * (sides + 1) // 2 + extra
    assert int(match[1]) in (average, max(1, average)), text
    return f'{count}d{sides}' + (f'{extra:+d}' if extra else '')


def harms(text):
    return [{'formula': dice(match[1]), 'type': match[2].lower()}
            for match in re.finditer(rf'({ROLL}) ({DAMAGE})\b', text, re.I)]


# Saves and damage of the monster itself or of a thrown or freed creature.
RESERVED = (r'If the [\w’\- ]+ takes \d+ damage or more on a single turn[^.]*\.',
            r'If (?:the|a) [\w’\- ]+ dies, (?:a|any) swallowed[^.]*\.',
            r'If (?:the|a) (?:thrown )?target (?:is thrown|strikes)[^.]*\.')


class Words:
    """Text whose understood parts are taken out one by one."""

    def __init__(self, text):
        self.held = []
        for pattern in RESERVED:
            text = re.sub(pattern, self.hold, text)
        self.text = text

    def hold(self, match):
        self.held.append(match[0])
        return f'§{len(self.held) - 1}§. '

    def take(self, pattern, flags=0):
        match = re.search(pattern, self.text, flags)
        if match:
            self.text = self.text[:match.start()] + ' ¦ ' + self.text[match.end():]
        return match

    def rest(self):
        """Sentences still holding words nobody read."""
        text = re.sub(r'§(\d+)§\.', lambda match: self.held[int(match[1])], self.text)
        text = re.sub(r'\s+', ' ', text)
        result = []
        for piece in text.split('¦'):
            for sentence in re.split(r'(?<=[.!])\s+(?=[A-Z])', piece):
                words = re.sub(r'^[\s,;:.—]+|[\s,;:—]+$', '', sentence)
                words = re.sub(r'^(?:and|or|but)\b\s*', '', words)
                if len(re.findall(r'[A-Za-z]{2,}', words)) >= 3:
                    result.append(words)
        return result


def conditions(text):
    return [name.lower() for name in re.findall(rf'\b({CONDITION})\b', text, re.I)]


def lasting(text, subject):
    """Duration printed after a condition; None when the SRD gives no end."""
    match = re.match(rf'(?:for|lasts?(?: for)?) ({WORD}|\d+) (minute|hour|day)s?', text)
    if match:
        value = NUMBER.get(match[1]) or int(match[1])
        return {'unit': match[2], 'value': value}
    match = re.match(r'until the (start|end) of (.+?) (?:next )?turn\b', text)
    if match:
        own = re.fullmatch(r'its|their|the target’s|the creature’s', match[2])
        return {'unit': 'turn', 'value': 1, 'expires': match[1], 'of': 'target' if own else 'source'}
    return None


UNTIL = (rf'(?:for (?:{WORD}|\d+) (?:minutes?|hours?|days?)|until the (?:start|end) of (?:[\w’\- ]+?) (?:next )?turn)')
LIST = rf'(?:{CONDITION})(?:(?:, | and |, and )(?:{CONDITION}))*'
ESCAPE = r' ?\(escape DC (\d+)\)'


# Sentences about something that only happens later, or to a swallowed or dying creature.
LATER = re.compile(r'swallow|attach|If the [\w ]+ dies|reduces? the|is reduced|stable|exiting|thrown|drops to|animated|regurgitate|instead (?:falls|is knocked)', re.I)


def group(ids, **values):
    return {'ids': list(dict.fromkeys(ids)), **{key: value for key, value in values.items() if value}}


def outcome(words, edition):
    """Conditions a failure or a hit applies, read from `words`."""
    result = []

    def size(before):
        match = re.search(rf'[Ii]f (?:the )?(?:target|it) is (?:an? )?({SIZE})(?: or smaller)?(?: creature)?(?: and [^,.]*)?, (?:it|the target)?(?: has| takes| is)?[^.]*$',
                          before)
        return match[1].lower() if match else ''

    if edition == '2024':
        pattern = (rf'(?:,? ?and )?(?:[Tt]he |the )?(?:target|creature|it|which)?,? ?(?:has|have|and has) the ({LIST}) conditions?'
                   rf'(?:{ESCAPE})?(?: from (?:one of )?(?:all |both )?[\w’ ]+?(?=[.,]))?(?: ({UNTIL}))?')
    else:
        pattern = (rf'(?:is|are|be|be magically|become|becomes|fall|falls|is instead|be knocked|and knocked|knocked|and is|and)(?: magically| also)? ({LIST})\b'
                   rf'(?:{ESCAPE})?(?:(?: by (?:the|this) [\w’\- ]+?)?(?: ({UNTIL})))?')
    kept, last = [], 0
    for match in re.finditer(pattern, words.text):
        before = words.text[:match.start()]
        start = max(before.rfind('. '), before.rfind('¦')) + 1
        end = words.text.find('. ', match.end())
        sentence = words.text[start:end if end >= 0 else None]
        if LATER.search(sentence) or re.search(r'(?:if|unless|while|until|when|provided that) (?:the|a|an) (?!target|creature)[\w’\- ]*$', before[start:], re.I):
            continue
        kept.append(words.text[last:match.start()] + ' ¦ ')
        last = match.end()
        maximum = size(before[start:])
        if not maximum:
            after = re.match(rf' if (?:it|the target) is an? ({SIZE}) or smaller creature', words.text[match.end():])
            maximum = after[1].lower() if after else ''
        result.append(group(conditions(match[1]), escapeDC=int(match[2]) if match[2] else 0,
                            maxSize=maximum, until=lasting(match[3], '') if match[3] else None))
    words.text = ''.join(kept) + words.text[last:]
    return result


def linked(words, groups, edition):
    """A condition that lasts as long as another one joins its group."""
    if edition == '2024':
        patterns = (rf'(?:, and |[.] )?(?:it|the target) has the ({LIST}) conditions? until the grapple ends',
                    rf'(?:While (?:it has the )?(?:{CONDITION})(?: condition)?|Until (?:the|this) grapple ends), the target (?:also )?has the ({LIST}) conditions?')
    else:
        patterns = (rf'(?:Until (?:this|the) (?:grapple|poison|paralysis) ends, )the (?:target|creature) is ({LIST})',
                    rf',? and (?:the target is )?({LIST}) (?:while (?:{CONDITION}) in this way|until (?:this|the) grapple ends)',
                    rf'A (?:{CONDITION}) creature is ({LIST})(?= ?¦| and can)',
                    rf' while (?:{CONDITION}) in this way')
    found = []
    for pattern in patterns:
        match = words.take(pattern)
        if match and groups and match.groups():
            groups[0]['ids'] = list(dict.fromkeys(groups[0]['ids'] + conditions(match[1])))
            found.append(match[0])
    return ' ¦ '.join(found)


def repeats(words, activity):
    """'Repeat the saving throw at the end of each of its turns' and its variants."""
    match = words.take(
        rf'(?:, and |[.] |^)?(?:(?:The|A|the) (?:{CONDITION} )?(?:target|creature)|(?:and )?[Ii]t|[Aa]t the end of each of its turns, the target|and)?,? ?(?:can )?'
        r'repeats? the sav(?:e|ing throw)(?: (?:at the end of|on) each of its turns)?(, with disadvantage if [^,]+)?,'
        r' ending the (?:effect|\w+ condition) on itself (?:on a success|with a successful save)[.]?')
    if match:
        activity['repeat'] = 'end' if re.search(r'each of its turns', match[0]) else 'event'
    match = (match or words.take(r'The target repeats the save whenever it takes damage as well as after every 24 hours [^.]*?, ending the effect on itself on a success')
             or words.take(rf'Whenever the (?:{CONDITION}) target takes damage, the target can repeat the saving throw\. On a success, the effect ends\.'))
    if match and 'repeat' not in activity:
        activity['repeat'] = 'event'
    if words.take(r'After 1 minute, it succeeds automatically\.?'):
        for row in activity.get('conditions', []):
            row.setdefault('until', {'unit': 'minute', 'value': 1})
    return match


def second(words, activity, edition):
    """First and second failure: the second save happens on the target's next turn."""
    if edition == '2024':
        match = words.take(r'Second Failure: (.*?)(?= (?:Success|Failure or Success): |$)')
        if not match:
            return
        inner = Words(match[1])
        inner.take(rf',? instead of the (?:{CONDITION}) condition,?')
        inner.text = re.sub(r'\s*¦\s*(?=for )', ' ', inner.text)
        groups = outcome(inner, edition)
        holder = {'conditions': groups}
        repeats(inner, holder)
        words.text += ' ¦ ' + inner.text
        words.take(r'(?:,? (?:when|at which point) it repeats the save|(?:and|The target) repeats the save at the end of its next turn if it is still (?:\w+), ending the effect on itself on a success)[.]?')
    else:
        match = (words.take(rf'(?:It|The {CONDITION} (?:creature|target)|The (?:{CONDITION}) (?:creature|target)) must repeat the saving throw at the end of its next turn\. On a success, the effect ends(?: on the target)?\. On a failure, (?:the (?:creature|target)) is (?P<c>{CONDITION})(?: (?P<u>for \d+ hours))?')
                 or words.take(rf'The (?:{CONDITION}) creature must repeat the saving throw at the end of its next turn, becoming (?P<c>{CONDITION})(?P<u>) on a failure or ending the effect on a success'))
        if not match:
            return
        groups, holder = [group([match['c'].lower()], until=lasting(match['u'], '') if match['u'] else None)], {}
    if groups:
        activity['second'] = {'conditions': groups, **({'repeat': holder['repeat']} if holder.get('repeat') else {})}


def margin(words, activity, edition):
    """A worse result when the save fails by a printed number."""
    if edition == '2024':
        match = words.take(r'Failure by (\d+) or More: (.*?)(?= (?:Success|Failure or Success): |$)')
        if not match:
            return
        whole = match[0]
        inner = Words(match[2])
        joined = [{'ids': []}]
        linked(inner, joined, edition)
        groups = outcome(inner, edition)
        if not groups:
            groups = joined
        elif joined[0]['ids']:
            groups[0]['ids'] += joined[0]['ids']
        words.text += ' ¦ ' + inner.text
    else:
        match = (words.take(rf'If the sav(?:e|ing throw) fails by (\d+) or more, (?:the target|the creature|it) (?:is|falls)(?: also| instantly)? (?P<c>{CONDITION})(?: (?P<w>for the same duration|while (?:{CONDITION}) in this way))?')
                 or words.take(rf'If the saving throw fails by (\d+) or more, the target is instead (?P<c>poisoned)(?P<w>)(?= for \d+ \(1d10\) minutes)'))
        low = None if match else words.take(rf'If its saving throw result is (\d+) or lower, the poisoned target falls (?P<c>{CONDITION}) (?P<w>for the same duration)')
        if not match and not low:
            return
        found = match or low
        whole = found[0]
        groups = [group([found['c'].lower()])]
        rolled = re.search(r'¦\s*for (\d+ \(1d10\) minutes)', words.text)
        if rolled:
            words.text += f' ¦ poisoned for {rolled[1]}'
        if words.take(rf' and (?:unconscious) while poisoned in this way'):
            groups[0]['ids'].append('unconscious')
        if low:
            activity['margin'] = {'by': activity['saveDC'] - int(low[1]), 'conditions': groups}
            return
        match = found
    if groups:
        activity['margin'] = {'by': int(match[1]), 'conditions': groups,
                              **({'instead': True} if 'instantly' in whole or 'instead' in whole else {})}


def excluded(body):
    """Creature types the text leaves out, and the only ones it reaches."""
    text, result, only = body.lower(), [], []
    noun = rf'(?:an? )?(?:{CREATURE})s?'
    for match in re.finditer(rf'(?:other than|that isn’t|isn’t|and isn’t) ((?:{noun})(?:(?:,| or|, or) (?:{noun}))*)\b', text):
        result += re.findall(rf'\b({CREATURE})s?\b', match[1])
    for match in re.finditer(rf'\bnon-({CREATURE})\b', text):
        result.append(match[1])
    if re.search(r'\(demons succeed automatically\)', text):
        result.append('demon')
    match = (re.search(rf'(?:one|each|every|any) ((?:{CREATURE})(?:(?: or | and )(?:{CREATURE}))*)\b(?= (?:that|the|it|within|in|she))', text)
             or re.search(rf'[Ii]f the target is a (humanoid)\b,', text))
    if match:
        only = re.findall(rf'\b({CREATURE})\b', match[1])
    return list(dict.fromkeys(result)), list(dict.fromkeys(only))


SAVE_2014 = (rf'(?:(?P<open>[^.¦]*?)\b(?:must|that)?(?: then)? ?(?:succeed on|makes?|fails)(?: on)?|TYPE) a DC (?P<dc>\d+) (?P<ability>{ABILITY})(?: or (?P<other>{ABILITY}))? '
             r'saving throw(?: \(target’s choice\))?(?: against (?:this magic|disease|being magically petrified))?')


def save(words, activity, edition, rider):
    """The saving throw with its damage, conditions and result on a success."""
    parts, half, extra = [], False, []
    if edition == '2024':
        match = words.take(rf'(?:(?:it is subjected to the following effect|the target is subjected to the following effect|it must make the following saving throw)\. )?({ABILITY}) Saving Throw: DC (\d+)(?: \([^)]*\))?(, [^.]*?(?:\([^)]*\)[^.]*?)?)?\.(?= |$)')
        if not match:
            return False
        ability, dc, other = match[1], int(match[2]), None
        second(words, activity, edition)
        margin(words, activity, edition)
        if words.take(r'(?<!or )Success: Half damage(?: only)?(?:[.,]|$)'):
            half = True
        failure = words.take(r'(?:First )?Failure: (.*?)(?= (?:Success|Failure or Success): |$)')
        inner = Words(failure[1] if failure else '')
        harm = inner.take(rf'^(?:The target takes )?{HARM}(?: plus {HARM})*(?=[.,]|$)', re.I)
        if harm:
            parts = harms(harm[0])
        chosen = inner.take(rf'^({ROLL}) damage of the type chosen for the Draconic Origin trait')
        if chosen:
            parts = [{'formula': dice(chosen[1]), 'type': 'chosen'}]
    else:
        trapped = words.take(rf'The engulfed target is ({LIST})(?:, and unable to breathe)?, and (?=it must succeed)')
        match = words.take(SAVE_2014)
        if not match:
            return False
        ability, dc, other = match['ability'], int(match['dc']), match['other']
        second(words, activity, edition)
        inner = Words('')
        harm = (words.take(rf',? taking ({HARM}(?: plus {HARM})*) on a failed save(, or half as much damage on a successful one)?')
                or words.take(rf'(?<=¦ ) ?or take ({HARM}(?: plus {HARM})*)(?=[ .])')
                or words.take(rf' at the start of each of the [\w’ ]+?’s turns or take ({HARM})')
                or words.take(rf'(?<=or be knocked prone) and take ({HARM}(?: plus {HARM})*)')
                or words.take(rf'(?<=On a failed save, the cube enters the creature’s space), and the creature takes ({HARM})')
                or words.take(rf'On a (?:failed save|failure), (?:a target|a creature|the target|the creature) takes ({HARM}(?: plus {HARM})*)'))
        if harm:
            parts = harms(harm[1])
            half = bool(harm.lastindex and harm.lastindex > 1 and harm[2])
            if words.take(r'On a successful save, the (?:target|creature) takes (?:only )?half (?:as much|the)(?: \w+)?(?: damage)?(?=[ ,.])|If the saving throw is successful, the target takes half the bludgeoning damage'):
                half = True
    source = inner if edition == '2024' else words
    activity['saveDC'] = dc
    if edition == '2014':
        margin(words, activity, edition)
    activity.update(saveAbility=ability[:3].lower(), saveDC=dc, onSave='half' if half else 'none')
    if other:
        activity['saveOptions'] = [ability[:3].lower(), other[:3].lower()]
    key = 'saveParts' if rider else 'parts'
    if parts:
        activity[key] = parts
    found = []
    link = []
    # Read the linked conditions first, so they are not taken as separate ones.
    pending = [{'ids': []}]
    linked(source, pending, edition)
    link = pending[0]['ids']
    swallowed = source.take(rf'(?:While swallowed, (?:a|the) (?:creature|target)|A swallowed creature|The engulfed creature can’t breathe,|(?:An engulfed target is suffocating, can’t cast spells with a Verbal component,)) (?:has the|is) ({LIST})(?: conditions?)?')
    engulfed = trapped if edition == '2014' else None
    repeated = repeats(source, activity)
    if edition == '2024':
        found = outcome(source, edition)
    else:
        found = failure_2014(words)
    if swallowed:
        found.append(group(conditions(swallowed[1])))
    if engulfed:
        activity['always'] = True
        found.append(group(conditions(engulfed[1]), always=True))
    until = words.take(r'Otherwise, the effect lasts (\d+) hours')
    if until and found:
        found[0]['until'] = {'unit': 'hour', 'value': int(until[1])}
    if found and link:
        found[0]['ids'] = list(dict.fromkeys(found[0]['ids'] + link))
    limit = re.search(rf'If the target is (?:an? )?({SIZE}) or smaller', match['open'] or '') if edition == '2014' else None
    if limit:
        for row in found:
            row.setdefault('maxSize', limit[1].lower())
    if found:
        activity['conditions'] = [{**row, 'on': 'failure'} for row in found]
        if edition == '2024' and not repeated:
            repeats(source, activity)
        if source.take(r'After 1 minute, it succeeds automatically\.?'):
            for row in activity['conditions']:
                row.setdefault('until', {'unit': 'minute', 'value': 1})
        words.take(r'(?:isn’t (?:flung away or )?(?:knocked )?(?:prone|stunned))|(?:and isn’t (?:flung away or )?(?:knocked )?(?:prone|stunned))')
    base = [name for row in activity.get('conditions', []) for name in row['ids']]
    if activity.get('margin') and set(base) & set(activity['margin']['conditions'][0]['ids']):
        activity['margin']['instead'] = True
    if not activity.get('conditions'):
        activity.pop('repeat', None)
    if edition == '2024':
        words.text += ' ¦ ' + inner.text
    return True


def failure_2014(words):
    """Conditions of the failure clause only; the rest of the entry is not a result of the save."""
    found = []
    clauses = (r'(?<=¦)(?:[ ,]*(?:or|and|is|are|be|become)\b[^¦]*?|[^.¦]*¦ and (?:is|be|become)[^.¦]*)(?=\. [A-Z]|\.$|\. ?¦|¦|$)', r'On a (?:failed save|failure), (?:[^.]|(?<=escape DC \d\d)\.)*\.',
               rf'If it is (?:{SIZE}) or smaller, it is also grappled \(escape DC \d+\)\.',
               r'Otherwise, a creature that fails the save [^.]*\.')
    for clause in clauses:
        for match in list(re.finditer(clause, words.text))[:3]:
            piece = Words(match[0])
            rows = outcome(piece, '2014')
            if rows:
                found += rows
                words.text = words.text.replace(match[0], ' ' + piece.text + ' ', 1)
    unique = []
    for row in found:
        if row not in unique:
            unique.append(row)
    return unique




def attack(entry, edition):
    """An attack roll: bonus, reach, hit damage, conditions and the save it causes."""
    words = Words(entry['body'])
    if edition == '2014':
        match = words.take(r'(Melee or Ranged|Melee|Ranged) (Weapon|Spell) Attack: ?\+(\d+) to hit(?: \(([^)]*)\))?, ?(.*?)\. ?Hit: ?')
        if not match:
            return None
        mode, kind, bonus, reach = match[1], match[2], int(match[3]), match[5]
    else:
        match = words.take(r'(Melee or Ranged|Melee|Ranged) Attack Roll: ?\+(\d+)(?: to hit)?(?: \(([^)]*)\))?, ?(.*?)\. ?Hit: ?')
        if not match:
            return None
        mode, kind, bonus, reach = match[1], '', int(match[2]), match[4]
    head, found = words.text.split('¦', 1)
    note = match[4] if edition == '2014' else match[3]
    words.text = found
    activity = {'attack': True, 'parts': [], 'alternatives': [], 'extra': []}
    harm = words.take(rf'^ ?({HARM})(?= |[.,—]|$)', re.I)
    if harm:
        activity['parts'] = harms(harm[1])
        first = activity['parts'][0]
        for _ in range(4):
            other = words.take(rf'^[\s¦]*(?:,|—)? ?(?:or )?({ROLL}) ({DAMAGE}) damage ((?:if|with|while|in|at) [^,.—]*?)(?=[,.—]| or \d| plus|$)', re.I)
            if not other:
                other = words.take(rf'^[\s¦]*in melee or ({ROLL}) ({DAMAGE}) damage (at range)')
            if not other:
                break
            activity['alternatives'].append({'text': other[3], 'parts': [{'formula': dice(other[1]), 'type': other[2].lower()}]})
        while True:
            plus = words.take(rf'^[\s¦]*[,—]? ?plus ({ROLL}) ({DAMAGE})( or (?:{DAMAGE}))? damage(?: \([^)]*choice\))?', re.I)
            chosen = None if plus else words.take(rf'^[\s¦]*plus ({ROLL}) damage of the type chosen for the Draconic Origin trait')
            if not plus and not chosen:
                break
            text = (plus or chosen)
            when = re.match(r'^[\s¦]*(if the attack roll had Advantage)', words.text)
            if when:
                activity['extra'].append({'text': words.take(r'if the attack roll had Advantage')[0], 'parts': harms(plus[0])})
                continue
            part = {'formula': dice(text[1]), 'type': 'chosen' if chosen else plus[2].lower()}
            if plus and plus[3]:
                part = {'formula': part['formula'], 'type': 'choice', 'choice': [plus[2].lower(), plus[3][4:].lower()]}
            activity['parts'].append(part)
            for row in activity['alternatives']:
                row['parts'].append(part)
        assert first is activity['parts'][0]
    charge = words.take(rf'If (?:the )?target is (?:an? )?({SIZE}) or smaller(?: creature)? and the ([\w\- ]+?) moved (\d+)\+ feet straight toward it immediately before the hit, the target (?:takes an extra ({HARM}) and )?has the Prone condition')
    if charge:
        activity['extra'].append({'text': f'moved {charge[3]}+ feet straight toward it immediately before the hit',
                                  'parts': harms(charge[4] or ''),
                                  'conditions': [group(['prone'], maxSize=charge[1].lower())]})
    grapple = words.take(rf'Instead of dealing damage, the \w+ can grapple the target{ESCAPE}')
    if grapple:
        activity['instead'] = [group(['grappled'], escapeDC=int(grapple[1]))]
    grapple = grapple or words.take(rf'If the target is an? ({SIZE}) or smaller creature, the \w+ can give it the Grappled condition{ESCAPE} instead of dealing damage\. Until the grapple ends, the target has the ({LIST}) conditions?')
    if grapple and grapple.lastindex > 1:
        activity['instead'] = [group(['grappled'] + conditions(grapple[3]), escapeDC=int(grapple[2]), maxSize=grapple[1].lower())]
    # The hit applies the text before the saving throw; the save owns the rest.
    split = re.search(rf'(?:{ABILITY}) Saving Throw: ' if edition == '2024' else r'(?:must|makes?) (?:succeed on |make |on )*a DC \d+ (?:' + ABILITY + ') saving throw', words.text)
    before, after = words.text, ''
    if split:
        start = max(words.text.rfind('. ', 0, split.start()), words.text.rfind('¦', 0, split.start()))
        if edition == '2024':
            clause = re.search(r'(?:it is|the target is) subjected to the following effect\. $|it must make the following saving throw\. $', words.text[:split.start()])
            start = words.text.rfind('¦', 0, clause.start()) if clause else start
            point = words.text.rfind('. ', 0, clause.start()) if clause else -1
            start = max(start, point)
        before, after = words.text[:start + 1], words.text[start + 1:]
    hit = Words(before)
    pending = [{'ids': []}]
    joined = linked(hit, pending, edition)
    groups = outcome(hit, edition)
    if groups and pending[0]['ids']:
        groups[0]['ids'] = list(dict.fromkeys(groups[0]['ids'] + pending[0]['ids']))
    elif pending[0]['ids']:  # Nothing to join: the wording stays as text.
        hit.text += ' ¦ ' + joined
    rider = Words(after)
    saved = save(rider, activity, edition, rider=True) if after else False
    if groups:
        activity['conditions'] = [{**row, 'on': 'hit'} for row in groups] + activity.get('conditions', [])
    words.text = hit.text + ' ¦ ' + rider.text
    later = periodic(words)
    reach_match = re.search(r'reach (\d+) ft', reach)
    range_match = re.search(r'range (\d+(?:/\d+)?) ft', reach)
    return {'activity': tidy(activity), 'periodic': later, 'words': words, 'note': note or '',
            'mode': 'ranged' if mode == 'Ranged' else 'melee', 'kind': kind.lower(), 'bonus': bonus,
            'both': mode == 'Melee or Ranged',
            'range': ' · '.join(text for text in (reach_match and f'{reach_match[1]} ft.', range_match and f'{range_match[1]} ft.') if text)}


LEAD = (rf'(?:If (?:the target|it) is (?:an? )?(?:non-\w+ )?(?:(?:{SIZE})(?: or smaller)?)?(?: ?creature)?(?: other than [\w ]+?| that isn’t [\w ]+)?,? ?(?:it )?(?= ?¦)'
        r'|(?:Each|Any|One) [^.¦]*? (?=¦))')


def tidy(activity):
    return {key: value for key, value in activity.items() if value not in ([], None, '')}


def periodic(words):
    """Damage repeated on later turns becomes its own roll."""
    match = words.take(rf'(?:,? and )?(?:(?:it|the target|the creature|a target|the engulfed target|each target grappled by it) )?takes ({HARM}(?: plus {HARM})*) at the (?:start|end) of each of (?:the [\w’\- ]+?’s?|its|the target’s) turns', re.I)
    match = (match or words.take(rf'at the start of each of the target’s turns, the target takes ({HARM})', re.I)
             or words.take(rf'At the start of each of (?:its|the [\w\- ]+?’s) turns, (?:each target \w+ by it|the \w+ target) takes ({HARM})'))
    return harms(match[1]) if match else []


def healing(words):
    match = words.take(rf'(?:The target |the [\w\- ]+? |and )?(?:magically )?regains ({ROLL}) (?:hit points|Hit Points)')
    if match and '(' in match[1]:
        return {'damageKind': 'healing', 'parts': [{'formula': dice(match[1]), 'type': ''}]}
    match = words.take(rf'gains ({ROLL}) Temporary Hit Points')
    return {'damageKind': 'temporary', 'parts': [{'formula': dice(match[1]), 'type': ''}]} if match else None


def limits(entry):
    """Recharge, uses and legendary cost printed beside the name."""
    name, result = entry['name'], {}
    match = re.search(r'\(Recharge (\d)(?:[–-](\d))?', name)
    if match:
        result['rechargeRoll'] = {'min': int(match[1]), 'ready': True}
    if re.search(r'\(Recharges? after a Short or Long Rest', name):
        result.update(uses={'value': 1, 'max': 1}, recharge='short')
    match = re.search(r'\((\d+)/(Day|Turn)', name)
    if match and match[2] == 'Day':
        result.update(uses={'value': int(match[1]), 'max': int(match[1])}, recharge='long')
    elif match:
        result['oncePerTurn'] = True
    if entry['group'] == 'legendary':
        match = re.search(r'\(Costs (\d+) Actions\)', name)
        result['legendaryCost'] = int(match[1]) if match else 1
        if re.search(r'can’t take this action again until the start of its next turn', entry['body']):
            result['oncePerRound'] = True
    return result


def identity(owner, entry):
    return str(uuid.uuid5(uuid.UUID(owner), f"{entry['group']}:{entry['name']}"))


# --- Multiattack and the entries that point to another action -------------

def spoken(names):
    """Every way the text may write an action name, mapped to that name."""
    result = {}
    for name in names:
        base = plain(name).lower()
        forms = {base, base + 's', re.sub(r's$', '', base), re.sub(r'(ch|sh|s|x)$', r'\1es', base),
                 re.sub(r'f$', 'ves', base), {'constrict': 'constricting'}.get(base, base)}
        if base == 'tentacles':
            forms |= {'tentacle'}
        for form in forms:
            result.setdefault(form, plain(name))
    # 'its stinger' for Tail Stinger, when no other action ends in that word.
    last = [plain(name).split()[-1].lower() for name in names]
    for name in names:
        word = plain(name).split()[-1].lower()
        if last.count(word) == 1:
            result.setdefault(word, plain(name))
    return result


class Sequence:
    def __init__(self, attacks, others, spells, modes):
        self.attacks, self.modes = [plain(name) for name in attacks], modes
        self.known = {**spoken(others), **spoken(attacks)}
        self.known.pop('attack', None)  # The Tarrasque names an option with the common noun.
        self.spells = spells
        self.casting = next((plain(name) for name in others if CASTING.match(name)), 'Spellcasting')
        self.A = self.join(spoken(attacks))
        self.O = self.join(self.known)
        self.cast = r'(?:a use of )?Spellcasting(?: to cast ([A-Z][\w’/ ]+?)(?: \(level (\d) version\))?(?= or |[.,]|$| on itself))?'

    @staticmethod
    def join(names):
        return '|'.join(sorted(map(re.escape, names), key=len, reverse=True)) or r'\b\B'

    def pick(self, text):
        """Action names and spells mentioned in a short option list."""
        found = []
        for match in re.finditer(rf'{self.cast}|\b({self.O})\b', text, re.I):
            if match[3]:
                found.append({'action': self.known[match[3].lower()]})
            elif match[1]:
                found.append(self.spell(match[1], match[2]))
            else:
                found.append({'action': self.casting})
        return found

    def spell(self, name, level):
        return {'action': self.casting, 'spell': name.strip(), **({'level': int(level)} if level else {})}

    def by_mode(self, mode):
        return [{'action': name} for name in self.attacks if not mode or mode in self.modes[name]]

    def steps(self, text):
        """Read steps from left to right; None as soon as a word is not understood."""
        result, rest = [], text.strip().rstrip('.')
        named = rf'(?:{self.A})(?:(?:,? or |, )(?:its )?(?:{self.A}))*'
        item = re.compile(
            rf'(?:(?:it )?(?:also )?(?:makes?|can also make) )?(?P<n>{WORD}) (?:(?:melee |ranged )?attacks? )?(?:with (?:its|his|her|the) |to )?(?P<a>{named})(?: attacks?)?\b(?P<if> if it used Hasten this turn)?'
            rf'|(?:it )?(?:makes? )?(?P<m>{WORD}) (?:other )?attacks?, (?:using|either with its) (?P<c>(?:(?:{self.A})(?:, or |, | or (?:its )?| and )?)+)(?: in any combination)?'
            rf'|(?:it )?(?:makes? )?(?P<g>{WORD}) (?P<mode>melee |ranged |)attacks?(?P<different>, each one with a different weapon)?(?P<only>, only one of which can be (?:with its |a )?(?P<l>{self.A})(?: attack)?)?$'
            rf'|(?:it )?(?P<may>can )?(?:also )?uses? (?:either )?(?:its )?(?P<u>(?:(?:{self.cast}|{self.O})(?:, or |, | or (?:its )?)?)+?)(?P<t> twice| once)?(?P<av> if available| if it can)?(?=$|,|;| and )'
            rf'|(?P<cast>casts one spell)', re.I)
        while rest:
            match = item.match(rest)
            if not match:
                return None
            values = match.groupdict()
            if values['cast']:
                step = {'count': 1, 'options': [{'action': self.casting}]}
            elif values['u']:
                step = {'count': 2 if values['t'] == ' twice' else 1, 'options': self.pick(values['u'])}
                if values['may']:
                    step['optional'] = True
            elif values['g']:
                step = {'count': NUMBER[values['g'].lower()], 'options': self.by_mode(values['mode'].strip())}
                if values['different']:
                    step['different'] = True
                if values['only']:
                    step['limit'] = {'action': self.known[values['l'].lower()], 'max': 1}
            else:
                step = {'count': NUMBER[(values['n'] or values['m']).lower()], 'options': self.pick(values['a'] or values['c'])}
                if values['if']:
                    step['when'] = values['if'].strip()
            if not step['options']:
                return None
            if values['av']:
                step['optional'] = True
            result.append(step)
            rest = rest[match.end():]
            joint = re.match(r'(?:,? and (?:then )?|, |; )(?:it )?', rest)
            if rest and not joint:
                return None
            rest = rest[joint.end():] if joint else rest
        return result

    def variants(self, text):
        """'A or B' as separate sequences, each checked against the printed total."""
        text = re.sub(r'^(?:either )', '', text.strip().rstrip('.'))
        text = re.sub(r' and, if it can, (uses its [\w ]+)$', r' and \1 if it can', text)
        text = re.sub(r'^makes either ', 'makes ', text).replace('—or ', ' or ')
        total = re.match(rf'^(?:it )?makes? ({WORD}) (?:melee |ranged )?attacks?(?:: |—)', text)
        if total:
            text = text[total.end():]
        pieces = re.split(rf',? or (?=it makes |makes |uses |(?:{WORD}) (?!of))|—or (?=(?:{WORD}) )', text)
        result = []
        for piece in pieces:
            piece = piece.replace('—', '')
            nested = re.match(rf'^(?:it )?(?:makes? )?({WORD}) (?:melee |ranged )?attacks?: ', piece)
            steps = self.steps(piece[nested.end():] if nested else re.sub(r'^(?:it )?makes? ', '', piece))
            if not steps:
                return None
            result.append({'steps': steps})
        if total and result and sum(step['count'] for step in result[0]['steps']) != NUMBER[total[1].lower()]:
            return None
        either = re.fullmatch(rf'(?:it )?(?:makes? )?({WORD}) attacks?, either with its ({self.A}) or its ({self.A})', text)
        if either:
            return [{'steps': [{'count': NUMBER[either[1]], 'options': self.pick(either[index])}]} for index in (2, 3)]
        return result

    def read(self, body):
        """The whole entry: what is understood plus the sentences that are not."""
        subject = r'^(?:The|A|An) [\w’\' -]+? (?=makes?\b|uses?\b|can\b)'
        sentences = re.split(r'(?<=\.)\s+(?=[A-Z])', body)
        data, rest = {'variants': [], 'replace': []}, []
        for sentence in sentences:
            text = re.sub(subject, '', sentence).strip()
            if not self.sentence(text, sentence, data):
                rest.append(sentence)
        return ({key: value for key, value in data.items() if value}, rest) if data['variants'] else (None, rest)

    def sentence(self, text, whole, data):
        text = text.rstrip('.')
        match = re.fullmatch(rf'(?:can use its ({self.O})|uses ({self.O}) if it can)', text, re.I)
        if match:
            data['lead'] = {'count': 1, 'options': self.pick(match[1] or match[2]), 'optional': True}
            return True
        text = re.sub(r'^It then ', '', text)
        match = re.fullmatch(rf'can use its ({self.O}) and (makes .*)', text, re.I)
        if match:
            data['lead'] = {'count': 1, 'options': self.pick(match[1]), 'optional': True}
            text = match[2]
        match = re.fullmatch(rf'makes as many ({self.A}) attacks as it has heads', text, re.I)
        if match:
            data['variants'].append({'steps': [{'count': 'heads', 'options': self.pick(match[1])}]})
            return True
        match = re.fullmatch(rf'makes (\d+d\d+) ({self.A}) attacks', text, re.I)
        if match:
            data['variants'].append({'steps': [{'count': match[1], 'options': self.pick(match[2])}]})
            return True
        match = re.fullmatch(rf'In (\w+) form, (?:the \w+|it) (makes .*)', text)
        if match:
            found = self.variants(match[2])
            if found:
                data['variants'] += [{**row, 'form': match[1]} for row in found]
            return bool(found)
        match = re.fullmatch(rf'In hybrid form, it can attack like a (?:bear or a )?humanoid(?: or (make .*))?', text)
        if match:
            for row in data['variants']:
                if row.get('form') in ('humanoid', 'bear'):
                    row['form'] += ' or hybrid'
            if match[1]:
                data['variants'] += [{**row, 'form': 'hybrid'} for row in self.variants(match[1])]
            return True
        # Attacks that take the place of others.
        match = (re.fullmatch(rf'It can replace (?P<n>one|two|any) (?:of those )?attacks? with (?P<w>.+)', text)
                 or re.fullmatch(rf'It can replace the (?P<for>{self.A}) attack with (?P<w>a use of .+?)(?: if available)?', text, re.I)
                 or re.fullmatch(rf'It can make one (?P<w>{self.A}) attack in place of its (?P<n>two) (?P<for>{self.A}) attacks', text, re.I)
                 or re.fullmatch(rf'It can use (?:its )?(?P<w>{self.O}) (?:in place|instead) of (?P<n>any melee attack|its|one)(?: (?P<for>{self.A})(?: attack)?)?', text, re.I)
                 or re.fullmatch(rf'(?:While (?P<when>flying), )it can use its (?P<w>{self.A}) in place of (?P<n>one) other attack', text, re.I)
                 or re.fullmatch(rf'When its fire breath is available, it can use the (?P<w>breath) in place of its (?P<for>bite or horns)', text, re.I))
        if match and data['variants']:
            values = match.groupdict()
            options = [{'action': 'Fire Breath'}] if values['w'] == 'breath' else self.pick(values['w'])
            if not options:
                return False
            row = {'with': options, 'max': 99 if (values.get('n') or '').startswith('any') else 1}
            if values.get('n') == 'two':
                row['slots'] = 2
            if values.get('for'):
                row['for'] = [option['action'] for option in self.pick(values['for'])]
            if values.get('when'):
                row['when'] = 'While flying'
            data['replace'].append(row)
            return True
        # Extra steps that depend on something the table knows.
        match = (re.fullmatch(rf'(?P<when>If it has a shortsword drawn), it can also make a (?P<w>{self.A}) attack', text, re.I)
                 or re.fullmatch(rf'(?P<when>If that attack hits), the \w+ can make one (?P<w>{self.A}) attack against the same target', text, re.I)
                 or re.fullmatch(rf'(?P<when>If the \w+ is grappling a creature), the \w+ can also use its (?P<w>{self.O}) once', text, re.I)
                 or re.fullmatch(rf'(?P<when>If both attacks hit a Medium or smaller target, the target is grappled \(escape DC \d+\)), and the [\w ]+? uses its (?P<w>{self.O}) on it', text, re.I))
        if match and data['variants']:
            data['variants'][-1]['steps'].append({'count': 1, 'options': self.pick(match['w']), 'optional': True, 'when': match['when']})
            return True
        if re.fullmatch(r'It can’t make both attacks against the same target', text) and data['variants']:
            data['note'] = whole
            return True
        match = re.fullmatch(rf'makes (?P<n>{WORD}) (?P<a>{self.A}) attacks, each of which it can replace with one use of (?P<w>{self.O})', text, re.I)
        if match:
            data['variants'].append({'steps': [{'count': NUMBER[match['n']], 'options': self.pick(match['a'])}]})
            data['replace'].append({'with': self.pick(match['w']), 'max': 99})
            return True
        match = re.fullmatch(rf'Or the \w+ makes (?P<n>{WORD}) ranged attacks with its (?P<a>{self.A})', text, re.I)
        if match and data['variants']:
            data['variants'].append({'steps': [{'count': NUMBER[match['n']], 'options': self.pick(match['a'])}]})
            return True
        match = re.fullmatch(rf'Alternatively, it (?:can use (?P<w>{self.O}) twice|(?P<m>makes .*))', text, re.I)
        if match and data['variants']:
            found = [{'steps': [{'count': 2, 'options': self.pick(match['w'])}]}] if match['w'] else self.variants(match['m'])
            data['variants'] += found or []
            return bool(found)
        if data['variants'] or not re.match(r'(?:makes?|uses?) ', text):
            return False
        found = self.variants(text) if text.startswith('make') else [{'steps': steps} for steps in [self.steps(text)] if steps]
        if found:
            data['variants'] += found
        return bool(found)

    def mention(self, words):
        """One attack or action another entry asks for ('makes one Rend attack')."""
        return self.action(words)

    def mention_spell(self, words):
        if words.take(r'^The [\w ]+? casts a (?:spell from its list of prepared spells|cantrip)(?:, using a spell slot as normal)?'):
            return {'variants': [{'steps': [{'count': 1, 'options': [{'action': self.casting}]}]}]}
        return None

    def action(self, words):
        match = (words.take(rf'(?:, and |, )?(?:it |[Tt]he [\w’\- ]+?)?(?:makes?|can make|can either make) (?P<n>one|an?) (?P<a>(?:{self.A})(?:(?: attack)? or (?:{self.A}))*)(?: attack)?\b(?: with its (?P<b>{self.A}))?(?P<o> or uses its (?:{self.O}))?', re.I)
                 or words.take(rf'(?:, and |, )?(?:it |[Tt]he [\w’\- ]+? )?(?:makes?) one attack with its (?P<a>{self.A})(?P<o> or uses its (?:{self.O}))?', re.I)
                 or words.take(rf'^(?:[^.]*, and |If [^.,]*, )?(?:it |The [\w’\- ]+? )uses (?:its )?(?P<a>{self.O})(?P<o>)(?=[ .])', re.I))
        if not match:
            return None
        options = self.pick(match['a']) + (self.pick(match['o']) if match['o'] else [])
        return {'variants': [{'steps': [{'count': 1, 'options': options}]}]} if options else None


# --- Spells ---------------------------------------------------------------

LEVEL = r'(?:Cantrips \(at will\)|\d(?:st|nd|rd|th) level \(\d+ slots?\)|At [Ww]ill|\d+/[Dd]ay(?: [Ee]ach)?)'


class Spells:
    def __init__(self, names):
        self.names = names  # lower-case name -> (name, id, level)
        self.missing = []

    def find(self, text):
        name = re.sub(r'\s*\(.*?\)|\*', '', text).strip().lower().replace('’', "'")
        return self.names.get(name) or self.names.get(name.replace(' and ', '/'))

    def entry(self, text):
        found = self.find(text)
        if not found:
            self.missing.append(text)
            return None
        level = re.search(r'\(level (\d) version\)|\((\d)(?:st|nd|rd|th) level\)|\(as an? (\d)(?:st|nd|rd|th)-level spell\)', text)
        row = {'name': found[0], 'ref': found[1], 'level': found[2]}
        if level:
            row['castLevel'] = int(next(value for value in level.groups() if value))
        note = re.search(r'\(((?!level \d version\))[^)]*)\)', text)
        if note and not level:
            row['note'] = note[1]
        return row

    def values(self, body, ability=''):
        """Save DC, attack bonus, ability and caster level exactly as printed."""
        result = {}
        match = re.search(rf'\b({ABILITY})(?: as the spellcasting ability)?', body)
        if match or ability:
            result['ability'] = (match[1] if match else ability)[:3].lower()
        match = re.search(r'(?:spell )?save DC (\d+)', body)
        if match:
            result['dc'] = int(match[1])
        match = re.search(r'\+(\d+) to hit with spell attacks', body)
        if match:
            result['attack'] = int(match[1])
        match = re.search(r'(\d+)(?:st|nd|rd|th)-level spellcaster|spellcaster level (?:is )?(\d+)', body)
        if match:
            result['casterLevel'] = int(match[1] or match[2])
        return result

    def lists(self, body):
        """The spell lists of a Spellcasting entry; None when it has none."""
        body = re.sub(r'\*? ?\*The \w+ casts these spells on itself before combat\.?', '', body)
        rows, groups = re.findall(rf'({LEVEL}): (.*?)(?= {LEVEL}:|$)', body), []
        for label, text in rows:
            text = re.split(r'\.(?: [A-Z]|$)', text)[0]
            spells = [self.entry(piece) for piece in re.split(r',\s*(?![^()]*\))', text) if piece.strip(' *')]
            if not all(spells):
                return None
            group_ = {'kind': 'atWill', 'spells': spells}
            match = re.match(r'(\d)(?:st|nd|rd|th) level \((\d+) slots?', label)
            if match:
                group_ = {'kind': 'slots', 'level': int(match[1]), 'uses': {'value': int(match[2]), 'max': int(match[2])}, 'spells': spells}
            match = re.match(r'(\d+)/[Dd]ay( [Ee]ach)?', label)
            if match:
                count = int(match[1])
                if match[2] or len(spells) == 1:
                    group_ = {'kind': 'day', 'spells': [{**spell, 'uses': {'value': count, 'max': count}} for spell in spells]}
                else:
                    group_ = {'kind': 'day', 'uses': {'value': count, 'max': count}, 'spells': spells}
            groups.append(group_)
        return groups or None

    def named(self, words):
        """'The dragon casts Fear, requiring …' outside a spell list."""
        version = r'(?: \(level \d version\))?'
        match = words.take(rf'(?:[Tt]he [\w’\- ]+?|it) (?:can innately cast|casts|can cast) (?:the )?(?P<s>(?:[A-Z][\w’]*(?: (?:and |of |without |the )?[A-Z][\w’]*)*{version}(?:, or |, | or )?)+|[a-z][a-z ]+?)(?: spell)?(?P<t> twice)?(?: on itself| on that creature| in response to (?:that|the) spell’s trigger| \(spell save DC \d+\))?(?=, (?:requiring|using)|[.]|$)')
        if not match or match['s'].startswith(('a ', 'one ', 'stored')):
            return None
        spells = [self.entry(piece) for piece in re.split(r', or |, | or ', match['s'])]
        swap = match['t'] and words.take(r'It can replace one Fireball with ([^.]*)')
        if swap:
            spells += [self.entry(piece) for piece in re.split(r' or ', swap[1])]
        if not spells or not all(spells):
            return None
        group_ = {'kind': 'free', 'spells': spells, **({'casts': 2} if match['t'] else {})}
        words.take(r', requiring (?:no )?[\w ]+? components(?=[ ,.])')
        words.take(rf'(?: and|,)? ?using (?:{ABILITY}|the same spellcasting ability) as (?:the spellcasting ability|Spellcasting)(?: \(spell save DC \d+\))?')
        return [group_]


# --- Whole stat block ----------------------------------------------------

def rolls(entry, edition):
    """Saving throw, damage or healing of an entry that has no attack roll."""
    words, activities = Words(entry['body']), []
    if re.search(r'included in the attack', entry['body']):
        return words, []
    later = periodic(words)
    activity = {}
    extra = words.take(rf'(?:the target takes|deals) an extra ({ROLL}) (?:({DAMAGE}) )?damage')
    if extra:
        activity['parts'] = [{'formula': dice(extra[1]), 'type': (extra[2] or 'attack').lower()}]
        activity['always'] = True
    saved = save(words, activity, edition, rider=bool(extra))
    if not saved and not extra:
        match = words.take(rf'(?:takes|deals) ({HARM}(?: plus {HARM})*)', re.I)
        if match and harms(match[1]):
            activity = {'parts': harms(match[1])}
    heal = healing(words)
    if heal and not activity:
        activity, heal = heal, None
    check = words.take(rf'^The [\w\- ]+? makes a (?:{ABILITY}) \((\w+)\) check')
    if check:
        activities.append({'check': check[1].lower()})
    if activity:
        activities.append(tidy(activity))
    elif not saved:
        swallowed = words.take(rf'(?:While swallowed, the (?:target|creature)|The swallowed target) is ({LIST})')
        if swallowed:
            activities.append({'always': True, 'conditions': [group(conditions(swallowed[1]), always=True)], 'name': 'swallowed'})
    shock = words.take(rf'Creatures in that area lose Concentration and, if ({SIZE}) or smaller, have the ({CONDITION}) condition')
    if shock:
        activities.append({'always': True, 'conditions': [group(conditions(shock[2]), always=True, maxSize=shock[1].lower())]})
    if heal:
        activities.append({**heal, 'name': 'healing'})
    if later:
        activities.append({'parts': later, 'name': 'periodic'})
    return words, activities


def shared(result, entry, children):
    """'One of the following' entries: the children spend what the parent prints."""
    parent = next((row for row in result if row['name'] == entry['name'] and row['group'] == entry['group']), None)
    rows = [row for row in result if row['name'] in children]
    if not parent or not rows:
        return
    parent['sequence'] = {'variants': [{'steps': [{'count': 1, 'options': [{'action': row['name']} for row in rows]}]}]}
    recharge, uses = parent.pop('rechargeRoll', None), parent.pop('uses', None)
    parent.pop('recharge', None)
    for row in rows:
        if recharge:
            row.update(rechargeRoll=dict(recharge), rechargeGroup=plain(entry['name']))
        if uses:
            row.update(uses={'value': 1, 'max': 1}, recharge='long')


def excerpt(words):
    words.text = re.sub(r'\s+', ' ', words.text)
    for _ in range(3):
        words.take(LEAD)
    return words.rest()


def read(owner, name, data, spells):
    """Attacks and actions of one monster, plus what stayed as text."""
    edition = data['rulesEdition']
    listed = [*entries(data['traits'], 'trait'), *entries(data['actions_text'], 'action'), *entries(data['legendary'], 'legendary')]
    for entry in listed:
        entry['attack'] = attack(entry, edition)
    modes = {}
    for entry in listed:
        if entry['attack']:
            row = entry['attack']
            modes.setdefault(plain(entry['name']), set()).update({'melee', 'ranged'} if row['both'] else {row['mode']})
    attacks = [entry['name'] for entry in listed if entry['attack']]
    others = [entry['name'] for entry in listed if not entry['attack'] and entry['group'] != 'trait' or CASTING.match(entry['name'])]
    sequence = Sequence(attacks, others, spells, modes)
    main = next((spells.values(entry['body']) for entry in listed if CASTING.match(entry['name'])), {})
    result = {'attacks': [], 'actions': [], 'text': []}
    for entry in listed:
        row, rest = {}, None
        if entry['attack']:
            rest = excerpt(entry['attack']['words'])
            if entry['attack']['note']:
                rest.append(entry['attack']['note'])
            values = {**entry['attack'], 'name': entry['name'], 'text': entry['text'], 'limits': limits(entry)}
            result['attacks'].append(values)
        elif CASTING.match(entry['name']) or re.match(r'Innate Spellcasting', entry['name']):
            words = Words(entry['body'])
            groups = spells.lists(entry['body']) or spells.named(words)
            if groups:
                row['casting'] = {**spells.values(entry['body']), 'groups': groups}
                rest = [] if spells.lists(entry['body']) else words.rest()
        elif entry['name'].startswith('Multiattack'):
            row['sequence'], rest = sequence.read(entry['body'])
        else:
            words, activities = rolls(entry, edition)
            listed_spell = sequence.mention_spell(words)
            groups = spells.named(words) if re.search(r'\bcasts?\b', entry['body']) else None
            if groups:
                values = spells.values(entry['body'])
                row['casting'] = {**(main if 'dc' not in values else {}), **values, 'groups': groups}
            use = words.take(r'(?:uses|can use) Spellcasting to cast (?P<s>[A-Z][\w’/ ]+?)(?P<v> \(level \d version\))?(?: on itself)?(?=[.,]|$)')
            if use:
                spell = spells.entry(use['s'] + (use['v'] or ''))
                if spell:
                    row['casting'] = {**main, 'groups': [{'kind': 'free', 'spells': [spell]}]}
            if listed_spell:
                row['sequence'] = listed_spell
            elif not groups and not use:
                row['sequence'] = sequence.mention(words)
            if activities:
                row['activities'] = activities
            words.take(r'(?:Failure or Success: )?The [\w’\- ]+? can’t take this action again until the start of its next turn\.?')
            words.take(r'(?:Success: )?Half damage\.?')
            rest = excerpt(words)
        row = {key: value for key, value in row.items() if value}
        bounds = limits(entry)
        if not entry['attack'] and (row or bounds) and entry['name'] != 'Legendary Resistance':
            if not re.match(r'Legendary Resistance', entry['name']):
                avoid, only = excluded(entry['body'])
                result['actions'].append({'id': identity(owner, entry), 'name': entry['name'], 'group': entry['group'],
                                          'text': entry['text'], **bounds, **row,
                                          **({'excludes': avoid} if avoid else {}), **({'only': only} if only else {})})
        if entry['attack']:
            avoid, only = excluded(entry['body'])
            result['attacks'][-1].update(**({'excludes': avoid} if avoid else {}), **({'only': only} if only else {}))
        kept = bool(entry['attack'] or row or bounds)
        if re.match(r'Legendary Resistance', entry['name']):
            continue
        if rest:
            result['text'].append({'action': entry['name'], 'group': entry['group'], 'button': kept, 'rest': rest})
        elif not kept:
            result['text'].append({'action': entry['name'], 'group': entry['group'], 'button': False, 'rest': [entry['body']]})
    # A step always opens something: text-only actions get a button that shows their text.
    named = {plain(row['name']) for row in result['actions'] + result['attacks']}
    for row in list(result['actions']):
        steps = [step for variant in row.get('sequence', {}).get('variants', []) for step in variant['steps']]
        options = [option for step in steps for option in step['options']] + [
            option for swap in row.get('sequence', {}).get('replace', []) for option in swap['with']]
        for option in options:
            if option['action'] in named:
                continue
            entry = next((entry for entry in listed if plain(entry['name']) == option['action']), None)
            assert entry, (name, option)
            result['actions'].append({'id': identity(owner, entry), 'name': entry['name'], 'group': entry['group'], 'text': entry['text']})
            named.add(option['action'])
    for index, entry in enumerate(listed):
        if re.search(r'uses one of the following breath weapons', entry['body']):
            shared(result['actions'], entry, [row['name'] for row in listed[index + 1:index + 3]])
        elif re.search(r'the roar is louder', entry['body']) or entry['name'].startswith('Roar (3/Day)'):
            shared(result['actions'], entry, ['First Roar', 'Second Roar', 'Third Roar'])
    return result
