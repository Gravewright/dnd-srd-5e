"""Spells in real browsers: areas on the map, one target per ray, typed damage and conditions that end with concentration.

A GM and two players use the installed package in both editions. Each player works
in another language and one of them on a phone, with touch and with the keyboard.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

# Before the fixture helpers, which put scripts/ and its module of the same name on the path.
from monster_actions import CAST as MONSTERS, Table, dismiss_entry, login, press, settle, targets
from combat import start_fixture
from i18n import set_language
from review_server import default_archive, host_root
from waiting import until

CAST = {'2014': ['Adult Red Dragon', 'Goblin', 'Ogre'], '2024': ['Adult Red Dragon', 'Goblin Warrior', 'Ogre']}
# Squares of each token. The goblin and the ogre stand together; everybody else keeps away from them.
PLACES = {'Adult Red Dragon': (10, 0), 'Goblin': (8, 6), 'Goblin Warrior': (8, 6), 'Ogre': (9, 6), 'Aria': (2, 8), 'Borin': (1, 1)}
SPELLS = {'Aria': ['Fireball', 'Scorching Ray', 'Magic Missile', 'Web', 'Ice Knife', 'Blindness/Deafness'], 'Borin': ['Flame Strike', 'Call Lightning', 'Spirit Guardians']}


class Casting(Table):
    places = PLACES

    def prepare(self):
        MONSTERS[self.edition] = CAST[self.edition]
        super().prepare()
        self.goblin = CAST[self.edition][1]
        for name, spells in SPELLS.items():
            rows = self.js('''const {packs}=await g.compendiums.state(),out=[];
              for(const pack of packs)for(const entry of pack.entries)if(entry.type==='spell'&&args.spells.includes(entry.name)&&(!entry.variant||entry.variant===args.edition)){
                const raw=(await g.compendiums.read({packId:pack.id,ids:[entry.id]})).entries[0],data=raw.data?.data||raw.data;
                out.push({id:entry.name.toLowerCase().replace(/\\W+/g,'-'),type:'spell',name:entry.name,data:{...data,prepared:true}});}
              return out;''', {'spells': spells, 'edition': self.edition})
            self.patch(name, f"data.spells={json.dumps(rows)};data.spell={{ability:'int'}};data.abilities={{...data.abilities,int:{{score:20}},dex:{{score:18}}}};"
                             "data.slots=Object.fromEntries([1,2,3,4,5].map(level=>['l'+level,{value:9,max:9}]));")
        # A goblin this clumsy cannot make the save, so the condition is certain.
        self.patch(self.goblin, "data.abilities.dex={...data.abilities.dex,score:1};data.abilities.wis={...data.abilities.wis,score:1};data.saves={};data.skills={};")
        self.patch('Ogre', "data.abilities.dex={...data.abilities.dex,score:1};data.saves={};")

    def markers(self):
        return self.js('return (await g.maps.layers({mapId:args})).markers||[];', self.seed['scene'])

    def effects(self, name):
        return [row['data'] for row in self.sheet(name).get('effects') or []]


def cast(page, table, who, spell, slot=None):
    """Use a spell from the sheet and return its action window."""
    page.evaluate('id=>window.gravewrightActors.open(id)', table.actors[who])
    sheet = page.locator('.actor-directory__sheet .gw5-sheet').last
    expect(sheet).to_be_visible(timeout=20000)
    sheet.locator('[data-gw5-tab=spells]').click()
    sheet.locator('.gw5-line-name').filter(has_text=re.compile(rf'^{spell}')).first.click()
    window = page.locator('.gw5-activity-modal').last
    use = window.locator('.gw5-modal-body>.gw5-button').last
    expect(use).to_be_visible(timeout=20000)
    if slot:
        window.locator('select').nth(4).select_option(str(slot))
    use.click()
    expect(window.locator('.gw5-activity-targets')).to_be_visible(timeout=20000)
    settle(window)
    return window


def screen_point(page, table, x, y):
    """Where a point of the grid, in squares, lies on the page while an area is being placed."""
    return page.evaluate('''async args=>{const map=(await window.gravewright.maps.state()).maps.find(row=>row.id===args.scene),cell=(map.gridSize||70)*(map.imageScale||1);
      const layer=document.querySelector('.gw5-area'),[,x,y,scale]=/translate\\((\\S+) (\\S+)\\) scale\\((\\S+)\\)/.exec(layer.querySelector('g').getAttribute('transform')).map(Number),box=layer.getBoundingClientRect();
      return {x:box.left+x+((map.gridOffsetX||0)+args.x*cell)*scale,y:box.top+y+((map.gridOffsetY||0)+args.y*cell)*scale};}''', {'scene': table.seed['scene'], 'x': x, 'y': y})


def aim(page, table, window, x, y, how='mouse', photo=None):
    """Place the area with the mouse, a finger or the keyboard and return the window that comes back."""
    window.locator('[data-gw5-area]').click()
    layer = page.locator('.gw5-area')
    expect(layer).to_be_visible(timeout=20000)
    point = screen_point(page, table, x, y)
    if how == 'touch':
        page.touchscreen.tap(point['x'], point['y'])
    else:
        page.mouse.move(point['x'], point['y'])
    if photo:
        page.wait_for_timeout(150)
        page.screenshot(path=str(photo))
    if how == 'mouse':
        page.mouse.click(point['x'], point['y'])
    elif how == 'touch':
        layer.locator('button').first.click()
    else:
        page.keyboard.press('ArrowRight')
        page.keyboard.press('ArrowLeft')
        page.keyboard.press('Enter')
    expect(layer).to_have_count(0, timeout=20000)
    window = page.locator('.gw5-activity-modal').last
    expect(window.locator('.gw5-activity-targets')).to_be_visible(timeout=20000)
    settle(window)
    return window


def marked(window):
    return {node.inner_text().split('\n')[0] for node in window.locator('.gw5-activity-target:has([data-gw5-target-mark]:checked)').all()}


def roll_damage(window):
    window.locator('.gw5-activity-options button').last.click()
    settle(window)
    text = window.locator('.gw5-activity-results dd').last.inner_text()
    return int(re.match(r'(\d+)', text)[1]), text


def hand_over(page, gm, window):
    """The player sends the rolled action; the GM opens it from the chat line."""
    # An action the GM already opened becomes Continue action, so counting buttons would miss the new one.
    last = max(map(int, gm.locator('#chat-panel article[data-message-id]').evaluate_all('rows=>rows.map(row=>row.dataset.messageId)')), default=0)
    sent = gm.locator('#chat-panel article[data-message-id]').filter(has=gm.locator('[data-gw5-shared]')).last
    press(window, '[data-gw5-share]')
    window.locator('.gw5-close').click()
    until(gm, '''last=>[...document.querySelectorAll('#chat-panel article[data-message-id]')].some(row=>Number(row.dataset.messageId)>last&&row.querySelector('[data-gw5-shared]'))''', last)
    if not gm.locator('#chat-panel').is_visible():
        gm.locator('[data-panel=chat]').click()
    sent.locator('[data-gw5-shared]').click()
    received = gm.locator('.gw5-activity-modal').last
    expect(received.locator('.gw5-activity-targets')).to_be_visible(timeout=20000)
    settle(received)
    return received


def close(page):
    for button in reversed(page.locator('.gw5-activity-modal .gw5-close').all()):
        button.click()
    for button in reversed(page.locator('.actor-directory__sheet [data-window=close]').all()):
        button.click()


def fireball(table, player, reader, output):
    """Mouse: the two creatures under the area come marked, and the GM applies the player's damage."""
    names = (table.goblin, 'Ogre')
    before = {name: table.hp(name) for name in names}
    window = aim(player, table, cast(player, table, 'Aria', 'Fireball', 4), 9, 7, photo=output / f'area-{table.edition}.png')
    assert marked(window) == set(names), marked(window)
    assert len(table.markers()) == 1, table.markers()
    total, text = roll_damage(window)
    window.screenshot(path=str(output / f'fireball-{table.edition}.png'))
    received = hand_over(player, table.gm, window)
    assert marked(received) == set(names), marked(received)
    press(received, '.gw5-activity-batch button:nth-of-type(1)')
    received.screenshot(path=str(output / f'received-{table.edition}.png'))
    press(received, '.gw5-activity-batch button:nth-of-type(2)')
    after = {name: table.hp(name) for name in names}
    assert all(after[name] == max(0, before[name] - total) for name in names), (text, before, after)
    until(table.gm, "async id=>!((await window.gravewright.maps.layers({mapId:id})).markers||[]).length", table.seed['scene'])
    for name in names:
        table.patch(name, "data.bars.bar_1.value=data.bars.bar_1.max;delete data.death;")
    close(table.gm), close(player)
    return {'damage': text, 'before': before, 'after': after}


def flame(table, player, reader, output):
    """Touch, on a phone: a dragon immune to fire takes only the radiant part."""
    dragon = 'Adult Red Dragon'
    before = table.hp(dragon)
    window = aim(reader, table, cast(reader, table, 'Borin', 'Flame Strike'), 11, 1, how='touch', photo=output / f'phone-area-{table.edition}.png')
    assert marked(window) == {dragon}, marked(window)
    total, text = roll_damage(window)
    reader.screenshot(path=str(output / f'phone-flame-{table.edition}.png'))
    parts = [int(value) for value in re.findall(r'(\d+) [^\d+·]+', text.split('·')[1])]
    assert len(parts) == 2 and sum(parts) == total, text
    received = hand_over(reader, table.gm, window)
    press(received, '.gw5-activity-batch button:nth-of-type(1)')
    passed = 'Success' in targets(received, dragon).inner_text()
    press(received, '.gw5-activity-batch button:nth-of-type(2)')
    radiant = parts[1] if table.edition == '2024' or True else 0
    lost = before - table.hp(dragon)
    assert lost == (radiant // 2 if passed else radiant), (text, passed, lost)
    close(table.gm), close(reader)
    return {'damage': text, 'saved': passed, 'lost': lost}


def web(table, player, reader, output):
    """Keyboard: whoever fails is restrained until the caster stops concentrating, and the area leaves the map."""
    goblin = table.goblin
    window = aim(player, table, cast(player, table, 'Aria', 'Web'), 9, 7, how='keyboard')
    assert goblin in marked(window), marked(window)
    received = hand_over(player, table.gm, window)
    press(received, '.gw5-activity-batch button:nth-of-type(1)')
    press(received, '.gw5-activity-batch button:nth-of-type(2)')
    received.screenshot(path=str(output / f'web-{table.edition}.png'))
    held = [row for row in table.effects(goblin) if row.get('castId')]
    assert held and 'restrained' in json.dumps(held), table.effects(goblin)
    assert len(table.markers()) == 1, 'The area stays while the caster concentrates'
    close(table.gm), close(player)
    player.evaluate('id=>window.gravewrightActors.open(id)', table.actors['Aria'])
    sheet = player.locator('.actor-directory__sheet .gw5-sheet').last
    sheet.locator('.gw5-side-end').click()
    until(table.gm, '''async args=>{const g=window.gravewright,sheet=await g.actors.sheet(args.actor,{tokenId:args.token});
      return !(sheet.data.effects||[]).some(row=>row.data?.castId)&&!((await g.maps.layers({mapId:args.scene})).markers||[]).length;}''',
          {'actor': table.actors[goblin], 'token': table.tokens[goblin], 'scene': table.seed['scene']})
    until(table.gm, "async id=>!((await window.gravewright.actors.sheet(id,{})).data.concentrationTargets||[]).length", table.actors['Aria'])
    close(player)
    return {'conditions': held}


def rays(table, player, reader, output):
    """Three rays, two targets; each hit takes its own damage."""
    goblin = table.goblin
    before = {name: table.hp(name) for name in (goblin, 'Ogre')}
    window = cast(player, table, 'Aria', 'Scorching Ray')
    rows = window.locator('[data-gw5-ray]')
    expect(rows).to_have_count(3)
    for index, name in enumerate((goblin, 'Ogre', 'Ogre')):
        rows.nth(index).locator('select').first.select_option(label=name)
        settle(window)
    press(window, '.gw5-activity-batch button')
    for index in range(3):  # The player does not know the armor class and says which rays hit.
        hit = rows.nth(index).locator('[data-gw5-hit]')
        hit.check() if index != 1 else hit.uncheck()
    press(window, '.gw5-activity-batch button')
    window.screenshot(path=str(output / f'rays-{table.edition}.png'))
    amounts = [int(re.search(r'(\d+) Fogo', rows.nth(index).inner_text())[1]) if index != 1 else 0 for index in range(3)]
    received = hand_over(player, table.gm, window)
    received.screenshot(path=str(output / f'rays-gm-{table.edition}.png'))
    expect(received.locator('[data-gw5-ray] option:checked').filter(has_text='No target')).to_have_count(0)
    received.get_by_role('button', name='Apply all').click()
    settle(received)
    after = {name: table.hp(name) for name in (goblin, 'Ogre')}
    assert after[goblin] == max(0, before[goblin] - amounts[0]) and after['Ogre'] == before['Ogre'] - amounts[2], (amounts, before, after)
    close(table.gm), close(player)
    return {'amounts': amounts, 'before': before, 'after': after}


def missiles(table, player, reader, output):
    """A higher slot adds darts, and no dart asks for an attack."""
    window = cast(player, table, 'Aria', 'Magic Missile', 3)
    expect(window.locator('[data-gw5-ray]')).to_have_count(5)
    expect(window.locator('[data-gw5-hit]')).to_have_count(0)
    close(player)
    return 5


def knife(table, player, reader, output):
    """2024: the shard hits one creature; the burst asks everybody else for a save."""
    if table.edition != '2024':
        return None
    before = table.hp('Ogre')
    window = cast(player, table, 'Aria', 'Ice Knife')
    window.locator('.gw5-row>.gw5-button').first.click()
    settle(window)
    total, text = roll_damage(window)
    targets(window, 'Ogre').locator('[data-gw5-target-mark]').check()
    received = hand_over(player, table.gm, window)
    row = targets(received, 'Ogre')
    press(received, '.gw5-activity-batch button:nth-of-type(1)')
    received.screenshot(path=str(output / 'ice-knife-2024.png'))
    row.locator('button').last.click()
    settle(received)
    assert table.hp('Ogre') == max(0, before - total), (text, before, table.hp('Ogre'))
    close(table.gm), close(player)
    return text


def breath(table, player, reader, output):
    """The cone of a dragon turns with the pointer and marks whom it covers."""
    sheet = table.open('Adult Red Dragon')
    sheet.locator('[data-gw5-monster-action="Fire Breath"] [data-gw5-use-action]').click()
    window = table.gm.locator('.gw5-activity-modal').last
    expect(window.locator('[data-gw5-area]')).to_be_visible(timeout=20000)
    settle(window)
    window = aim(table.gm, table, window, 9, 7, photo=output / f'breath-{table.edition}.png')
    inside = marked(window)
    assert {table.goblin, 'Ogre'} <= inside and 'Borin' not in inside and 'Adult Red Dragon' not in inside, inside
    window.locator('.gw5-activity-area button').last.click()
    settle(window)
    assert not table.markers()
    expect(window.locator('.gw5-activity-area button')).to_have_count(1)
    close(table.gm)
    return sorted(inside)


def give_up(table, player, reader, output):
    """Escape leaves the map as it was and brings the action back."""
    window = cast(player, table, 'Aria', 'Fireball')
    window.locator('[data-gw5-area]').click()
    expect(player.locator('.gw5-area')).to_be_visible(timeout=20000)
    count = len(table.markers())
    player.keyboard.press('Escape')
    expect(player.locator('.gw5-area')).to_have_count(0)
    window = player.locator('.gw5-activity-modal').last
    expect(window.locator('.gw5-activity-targets')).to_be_visible(timeout=20000)
    assert len(table.markers()) == count and not marked(window)
    close(player)
    return True


def choice(table, player, reader, output):
    """The effect of the spell is chosen per target, and only the chosen one lands."""
    goblin = table.goblin
    window = cast(player, table, 'Aria', 'Blindness/Deafness')
    targets(window, goblin).locator('[data-gw5-target-mark]').check()
    received = hand_over(player, table.gm, window)
    row = targets(received, goblin)
    # A Constitution save may pass; the GM may still decide otherwise.
    row.locator('select').last.select_option('1')
    row.get_by_role('button', name='Apply', exact=True).click()
    settle(received)
    received.screenshot(path=str(output / f'choice-{table.edition}.png'))
    taken = [effect.get('conditionId') for effect in table.effects(goblin)]
    assert taken == ['deafened'], taken
    close(table.gm), close(player)
    return taken


def running(table, player, reader, output):
    """A spell already running goes on for free, and an emanation needs no aiming."""
    slots = lambda: {level: row['value'] for level, row in table.sheet('Borin')['slots'].items()}
    close_after = cast(reader, table, 'Borin', 'Call Lightning')
    expect(close_after.locator('[data-gw5-area]')).to_be_visible()
    close(reader)
    spent, first = slots(), table.sheet('Borin')['concentration']['castId']
    cast(reader, table, 'Borin', 'Call Lightning')
    assert slots() == spent and table.sheet('Borin')['concentration']['castId'] == first
    close(reader)
    window = cast(reader, table, 'Borin', 'Spirit Guardians')
    types = window.locator('.gw5-activity-options select option').evaluate_all('nodes=>nodes.map(node=>node.value)')
    assert sorted(types) == ['necrotic', 'radiant'], types
    window.locator('[data-gw5-area]').click()
    window = reader.locator('.gw5-activity-modal').last
    expect(window.locator('.gw5-activity-area button')).to_have_count(3, timeout=20000)
    marker = table.markers()
    assert len(marker) == 1 and marker[0]['kind'] == 'circle', marker
    assert slots() != spent, 'A new spell spends its slot'
    reader.screenshot(path=str(output / f'phone-guardians-{table.edition}.png'))
    close(reader)
    table.patch('Borin', 'data.concentration={active:false,sourceId:"",pendingDC:0,pendingChecks:[]};')
    until(table.gm, "async id=>!((await window.gravewright.maps.layers({mapId:id})).markers||[]).length", table.seed['scene'])
    return types


def old_copy(table, player, reader, output):
    """A sheet from before 0.3.0 keeps its copy of the spell and gets the area from the compendium."""
    table.patch('Aria', "for(const spell of data.spells)delete spell.data.mechanics;")
    window = cast(player, table, 'Aria', 'Fireball')
    expect(window.locator('[data-gw5-area]')).to_be_visible()
    assert not any('mechanics' in spell['data'] for spell in table.sheet('Aria')['spells']), 'The sheet keeps its own data'
    close(player)
    return True


STEPS = (fireball, flame, web, rays, missiles, knife, breath, give_up, choice, running, old_copy)


def scenario(browser, seed, edition, output, steps=None):
    gm, player = (login(browser, seed, who) for who in ('gm', 'player'))
    reader = login(browser, seed, 'reader', {'viewport': {'width': 390, 'height': 844}, 'has_touch': True, 'is_mobile': True})
    table, report = Casting(gm, seed, edition, output), {'edition': edition}
    if edition == '2024':
        table.choose_edition()
    table.prepare()
    for page, language in ((player, 'pt-BR'), (reader, 'es')):
        set_language(page, language, seed['campaign'])
        page.wait_for_selector('[data-onboarding-ready=true]')
        dismiss_entry(page)
    for step in STEPS:
        if steps and step.__name__ not in steps:
            continue
        report[step.__name__] = step(table, player, reader, output)
        print(step.__name__, 'ok', flush=True)
    report['errors'] = {name: page.errors for name, page in (('gm', gm), ('player', player), ('reader', reader))}
    assert not any(report['errors'].values()), report['errors']
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host-root')
    parser.add_argument('--archive', type=Path, default=default_archive())
    parser.add_argument('--seed', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--edition', choices=('2014', '2024'), default='2014')
    parser.add_argument('--port', type=int, default=30081)
    parser.add_argument('--steps', nargs='*', help='Run only these steps.')
    parser.add_argument('--chromium')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    process = log = None
    if args.seed:
        seed = json.loads(args.seed.read_text(encoding='utf-8'))
    else:
        process, log, seed = start_fixture(host_root(args.host_root, allow_current=True), args.output.resolve(), args.archive.resolve(), args.port)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(args=['--no-sandbox'], **({'executable_path': args.chromium} if args.chromium else {}))
            report = scenario(browser, seed, args.edition, args.output, args.steps)
            browser.close()
        print(json.dumps(report, ensure_ascii=False, indent=1))
    finally:
        if process:
            process.terminate()
            process.wait(timeout=15)
            log.close()


if __name__ == '__main__':
    main()
