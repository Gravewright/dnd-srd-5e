"""Stat block actions, death markers and masked names with a GM and two players.

Build the single system ZIP first. Starts its own disposable host unless --seed
names one that review_server.py already serves.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

from character_sources import close_house, save_settings, settings
from combat import start_fixture
from combat_order import action, settled, show_tracker
from i18n import set_language
from review_server import default_archive, host_root
from waiting import until

CAST = {'2014': ['Adult Red Dragon', 'Lich', 'Goblin', 'Hydra', 'Ghoul'], '2024': ['Adult Red Dragon', 'Lich', 'Goblin Warrior', 'Hydra', 'Ghoul']}


def login(browser, seed, who, device=None):
    context = browser.new_context(**(device or {'viewport': {'width': 1500, 'height': 1100}}))
    context.add_cookies([{**seed['sessions'][who], 'url': seed['base']}])
    page = context.new_page()
    page.errors = []
    page.set_default_timeout(12000)
    page.on('pageerror', lambda error: page.errors.append(str(error)))
    page.goto(seed['base'] + '/game/' + seed['campaign'])
    page.wait_for_function('!!window.gravewright && !!window.gravewrightActors')
    page.wait_for_selector('[data-onboarding-ready=true]')
    dismiss_entry(page)
    return page


def dismiss_entry(page):
    entry = page.locator('.entry-preferences-modal')
    if entry.count():
        entry.locator('[data-close]').click()


class Table:
    places = {}

    def __init__(self, gm, seed, edition, output):
        self.gm, self.seed, self.edition, self.output = gm, seed, edition, output
        self.actors, self.tokens = {}, {}

    def js(self, body, args=None):
        return self.gm.evaluate('async args=>{const g=window.gravewright;' + body + '}', args)

    def prepare(self):
        seed = self.seed
        self.js('for(const actor of (await g.actors.state()).actors)await g.actors.delete({id:actor.id,version:actor.version});')
        self.actors = self.js('''const {packs}=await g.compendiums.state(),out={};
          for(const name of args)for(const pack of packs)for(const entry of pack.entries)if(entry.type==='monster'&&entry.name===name)out[name]=(await g.compendiums.import({packId:pack.id,id:entry.id})).id;
          return out;''', CAST[self.edition])
        assert set(self.actors) == set(CAST[self.edition]), self.actors
        heroes = self.js('''const out={};for(const [name,race,user] of args.rows){
            const actor=await g.actors.create({name,type:'character',data:{rulesEdition:args.edition,level:9,race,hpBaseMax:400,bars:{bar_1:{value:400,max:400},bar_2:{value:0,max:0}},abilities:{dex:{score:14},con:{score:14}},conditions:[],effects:[]}});
            const id=actor.id||actor.actor?.id;await g.actors.setPermissions({actorId:id,userId:user,permission:'owner'}).catch(async()=>g.actors.setPermissions({id,permissions:{[user]:'owner'}}));out[name]=id;}return out;''',
            {'edition': self.edition, 'rows': [['Aria', 'High Elf', seed['users']['player']], ['Borin', 'Dwarf', seed['users']['reader']]]})
        self.actors.update(heroes)
        for index, (name, actor) in enumerate(self.actors.items()):
            self.tokens[name] = self.js('const r=await g.tokens.place({mapId:args.scene,actorId:args.actor,gridX:args.x,gridY:args.y});return r.createdIds[0];',
                                        {'scene': seed['scene'], 'actor': actor, **dict(zip('xy', self.places.get(name, (1 + index * 2, 8))))})

    def choose_edition(self):
        """Select the 2024 rules the way the settings window does."""
        modal = settings(self.gm)
        modal.locator('[name=edition]').select_option('2024')
        save_settings(modal)
        close_house(self.gm)
        until(self.gm, '''async()=>{const s=await window.gravewright.compendiums.state();return s.packs.length>0&&s.packs.every(p=>!p.variant||p.variant==='2024');}''', timeout=30000)

    def sheet(self, name):
        return self.js('return (await g.actors.sheet(args.actor,{tokenId:args.token})).data;', {'actor': self.actors[name], 'token': self.tokens[name]})

    def hp(self, name):
        data = self.sheet(name)  # An imported monster gets its bars with the first change.
        return data['bars']['bar_1']['value'] if 'bars' in data else data['hp']['value']

    def patch(self, name, body):
        return self.js('''const view=await g.actors.sheet(args.actor,{tokenId:args.token}),data=view.data;(new Function('data',args.body))(data);
          const linked=!view.tokenId;return await g.actors.saveSheet({actorId:args.actor,tokenId:linked?null:args.token,name:view.name,version:view.version,sheetVersion:view.sheetVersion,data});''',
          {'actor': self.actors[name], 'token': self.tokens[name], 'body': body})

    def action(self, name, action):
        return next(row for row in self.sheet(name)['monsterActions'] if row['name'] == action)

    def token(self, name):
        return self.js('return (await g.tokens.state({mapId:args.scene})).tokens.find(row=>row.id===args.token);', {'scene': self.seed['scene'], 'token': self.tokens[name]})

    def open(self, name):
        self.gm.evaluate('id=>window.gravewrightActors.open(id)', self.actors[name])
        sheet = self.gm.locator('.actor-directory__sheet .gw5-sheet.gw5-monster').last
        expect(sheet).to_be_visible(timeout=20000)
        return sheet

    def close(self):
        for button in reversed(self.gm.locator('.gw5-activity-modal .gw5-close').all()):
            button.click()
        for button in reversed(self.gm.locator('.actor-directory__sheet [data-window=close]').all()):
            button.click()


def row(sheet, action):
    return sheet.locator(f'[data-gw5-monster-action="{action}"]')


def targets(window, name):
    return window.locator('.gw5-activity-target').filter(has_text=name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host-root')
    parser.add_argument('--archive', type=Path, default=default_archive())
    parser.add_argument('--seed', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--edition', choices=('2014', '2024'), default='2014')
    parser.add_argument('--port', type=int, default=30071)
    parser.add_argument('--steps', nargs='*', help='Run only these steps.')
    parser.add_argument('--chromium')
    parser.add_argument('--language', help='Only photograph both stat blocks in this language.')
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
            report = scenario(browser, seed, args.edition, args.output, args.steps, args.language)
            browser.close()
        print(json.dumps(report, ensure_ascii=False, indent=1))
    finally:
        if process:
            process.terminate()
            process.wait(timeout=15)
            log.close()


def settle(window):
    """Wait for the running step of an action window."""
    expect(window.locator('.gw5-modal-body')).not_to_have_attribute('aria-busy', 'true', timeout=30000)


def press(window, selector):
    window.locator(selector).first.click()
    settle(window)


def capture(table, sheet, path):
    """The whole sheet, taller than the window that holds it."""
    frame = table.gm.locator('.actor-directory__sheet').last
    table.gm.set_viewport_size({'width': 1500, 'height': 3400})
    frame.evaluate('node=>{node.style.height="3300px";node.style.top="0px";}')
    table.gm.wait_for_timeout(200)
    sheet.screenshot(path=str(path))
    table.gm.set_viewport_size({'width': 1500, 'height': 1100})
    frame.evaluate('node=>{node.style.height="";node.style.top="";}')


def breath(table, output):
    """One breath, three targets: marked saves, legendary resistance and the damage each one takes."""
    gm, dragon = table.gm, 'Adult Red Dragon'
    for _attempt in range(12):
        sheet = table.open(dragon)
        before = {name: table.hp(name) for name in ('Aria', 'Borin', 'Lich')}
        resistance = table.sheet('Lich')['legendary_resistance']
        row(sheet, 'Fire Breath').locator('[data-gw5-use-action]').click()
        window = gm.locator('.gw5-activity-modal').last
        expect(window.locator('.gw5-activity-batch')).to_be_visible(timeout=20000)
        settle(window)
        assert table.action(dragon, 'Fire Breath')['data']['rechargeRoll']['ready'] is False
        marked = [node.inner_text().split('\n')[0] for node in window.locator('.gw5-activity-target:has([data-gw5-target-mark]:checked)').all()]
        assert {'Aria', 'Borin'} <= set(marked) and 'Lich' not in marked and dragon not in marked, marked
        for name in marked:
            if name not in ('Aria', 'Borin'):
                targets(window, name).locator('[data-gw5-target-mark]').uncheck()
        targets(window, 'Lich').locator('[data-gw5-target-mark]').check()
        press(window, '.gw5-activity-batch button:nth-of-type(1)')
        resisted = targets(window, 'Lich').locator('[data-gw5-resistance]')
        if not resisted.count():  # The lich passed this time; the breath is repeated until it fails.
            window.locator('.gw5-close').click()
            table.patch(dragon, "for(const row of data.monsterActions)if(row.data.rechargeRoll)row.data.rechargeRoll.ready=true;")
            table.close()
            continue
        press(window, '[data-gw5-resistance]')
        assert table.sheet('Lich')['legendary_resistance'] == resistance - 1
        window.screenshot(path=str(output / f'breath-{table.edition}.png'))
        passed = {name: bool(re.search('Success', targets(window, name).inner_text())) for name in before}
        assert passed['Lich'], 'Legendary Resistance turns the failure into a success'
        window.locator('.gw5-activity-options button').last.click()
        settle(window)
        total = int(re.match(r'(\d+)', window.locator('.gw5-activity-results dd').last.inner_text())[1])
        press(window, '.gw5-activity-batch button:nth-of-type(2)')
        window.screenshot(path=str(output / f'breath-applied-{table.edition}.png'))
        lost = {name: before[name] - table.hp(name) for name in before}
        assert lost == {name: total // 2 if passed[name] else total for name in before}, (total, passed, lost)
        table.close()
        return {'total': total, 'passed': passed, 'lost': lost, 'resistance': [resistance, resistance - 1]}
    raise AssertionError('The lich never failed twelve saves')


def multiattack(table, output):
    gm, dragon = table.gm, 'Adult Red Dragon'
    sheet = table.open(dragon)
    row(sheet, 'Multiattack').locator('[data-gw5-sequence]').click()
    window = gm.locator('.gw5-activity-modal').last
    slots = window.locator('[data-gw5-sequence-slot]')
    expect(slots.first).to_be_visible()
    names = [text.split('\n')[0] for text in slots.all_inner_texts()]
    rolled = []
    for index in range(slots.count()):
        use = slots.nth(index).locator('[data-gw5-sequence-use]')
        if use.inner_text() == 'Attack':
            use.click()
            settle(window)
            expect(slots.nth(index).locator('[data-gw5-sequence-continue]')).to_be_visible(timeout=15000)
            rolled.append(slots.nth(index).inner_text().split('\n')[:2])
    window.screenshot(path=str(output / f'multiattack-{table.edition}.png'))
    # The first attack continues to its damage, split by type.
    before = table.hp('Aria')
    window.locator('[data-gw5-sequence-continue]').first.click()
    attack = gm.locator('.gw5-activity-modal').last
    expect(attack.locator('.gw5-activity-options button').last).to_be_visible(timeout=15000)
    attack.locator('.gw5-activity-options button').last.click()
    settle(attack)
    damage = attack.locator('.gw5-activity-results dd').last.inner_text()
    targets(attack, 'Aria').get_by_role('button', name='Apply', exact=True).click()
    settle(attack)
    attack.screenshot(path=str(output / f'attack-damage-{table.edition}.png'))
    total = int(re.match(r'(\d+)', damage)[1])
    assert before - table.hp('Aria') == total, damage
    table.close()
    return {'slots': names, 'rolled': rolled, 'damage': damage}


def current(table):
    state = table.js('return await g.combat.state({sceneId:args});', table.seed['scene'])
    return state, state['combatants'][state['turn']]['token_id']


def tracker_turn(table):
    """Advance one turn with the tracker's own button and wait for the change."""
    before = table.js('return (await g.combat.state({sceneId:args})).version;', table.seed['scene'])
    tracker = show_tracker(table.gm)
    settled(tracker)
    action(tracker, 'turn/next').click()
    until(table.gm, 'async args=>{const s=await window.gravewright.combat.state({sceneId:args[0]});return s.version>args[1];}', arg=[table.seed['scene'], before], timeout=30000)
    settled(tracker)


def combat(table, output):
    """A legendary action out of turn, then the recharge die when the dragon's turn starts."""
    gm, dragon, scene = table.gm, 'Adult Red Dragon', table.seed['scene']
    table.patch(dragon, "data.monsterActions.find(row=>row.name==='Fire Breath').data.rechargeRoll.ready=false;")
    for name in ('Aria', dragon, 'Borin'):
        table.js('await g.combat.add({sceneId:args.scene,tokenId:args.token,version:(await g.combat.state({sceneId:args.scene})).version});', {'scene': scene, 'token': table.tokens[name]})
        table.js('await g.combat.setInitiative({sceneId:args.scene,tokenId:args.token,value:args.value,version:(await g.combat.state({sceneId:args.scene})).version});',
                 {'scene': scene, 'token': table.tokens[name], 'value': {'Aria': 20, dragon: 15, 'Borin': 10}[name]})
    table.js('await g.combat.start({sceneId:args,version:(await g.combat.state({sceneId:args})).version});', scene)
    assert current(table)[1] == table.tokens['Aria']
    legendary = 'Tail Attack' if table.edition == '2014' else 'Pounce'
    before = table.sheet(dragon)['legendary_actions_enabled']
    sheet = table.open(dragon)
    row(sheet, legendary).locator('[data-gw5-sequence]').click()
    window = gm.locator('.gw5-activity-modal').last
    window.locator('[data-gw5-sequence-use]').first.click()
    expect(window.locator('[data-gw5-sequence-continue]')).to_be_visible(timeout=15000)
    assert table.sheet(dragon)['legendary_actions_enabled'] == before - 1
    table.close()
    show_tracker(gm)
    rolls = []
    for _round in range(12):
        tracker_turn(table)
        while current(table)[1] != table.tokens[dragon]:
            tracker_turn(table)
        until(gm, 'async args=>(await window.gravewright.actors.sheet(args)).data.legendary_actions_enabled===3', arg=table.actors[dragon], timeout=20000)
        messages = gm.locator('article[data-message-id]').filter(has_text='Recharge: Fire Breath')
        expect(messages.first).to_be_attached(timeout=15000)
        ready = table.action(dragon, 'Fire Breath')['data']['rechargeRoll']['ready']
        rolls.append(messages.last.inner_text().replace('\n', ' '))
        if ready:
            break
    gm.screenshot(path=str(output / f'recharge-{table.edition}.png'))
    assert ready, rolls
    state, _token = current(table)
    table.js('await g.combat.stop({sceneId:args,version:(await g.combat.state({sceneId:args})).version});', scene)
    return {'legendary': [before, before - 1, 3], 'recharge': rolls, 'round': state['round']}


def spell(table, output):
    """Fireball from the lich's list: the printed DC and level, one use less, and the compendium damage."""
    gm = table.gm
    sheet = table.open('Lich')
    capture(table, sheet, output / f'lich-{table.edition}.png')
    expect(row(sheet, 'Spellcasting')).to_have_count(0)  # Its spells are on the sheet; the text stays in edit mode.
    before = {name: table.hp(name) for name in ('Aria', 'Borin')}
    slots = [group.get('uses', {}).get('value') for group in table.action('Lich', 'Spellcasting')['data']['casting']['groups']]
    sheet.locator('[data-gw5-monster-spell="Fireball"]').click()
    window = gm.locator('.gw5-activity-modal').last
    expect(window.locator('.gw5-activity-batch')).to_be_visible(timeout=20000)
    settle(window)
    after = [group.get('uses', {}).get('value') for group in table.action('Lich', 'Spellcasting')['data']['casting']['groups']]
    for name in before:
        targets(window, name).locator('[data-gw5-target-mark]').check()
    press(window, '.gw5-activity-batch button:nth-of-type(1)')
    text = targets(window, 'Aria').inner_text()
    assert '/ 20' in text, text
    window.locator('.gw5-activity-options button').last.click()
    settle(window)
    damage = window.locator('.gw5-activity-results dd').last.inner_text()
    press(window, '.gw5-activity-batch button:nth-of-type(2)')
    window.screenshot(path=str(output / f'fireball-{table.edition}.png'))
    lost = {name: before[name] - table.hp(name) for name in before}
    total = int(re.match(r'(\d+)', damage)[1])
    assert all(value in (total, total // 2) for value in lost.values()), (damage, lost)
    table.close()
    return {'damage': damage, 'lost': lost, 'uses': [slots, after]}


def ghoul(table, output):
    """The printed exception: the elf comes unchecked beside 'Does not affect'."""
    gm = table.gm
    sheet = table.open('Ghoul')
    name = 'Claws' if table.edition == '2014' else 'Claw'
    row(sheet, name).locator('[data-gw5-use-action]').click()
    window = gm.locator('.gw5-activity-modal').last
    window.get_by_role('button', name='Use', exact=True).click()
    settle(window)
    line = window.locator('[data-gw5-exclusion]').inner_text()
    aria, borin = targets(window, 'Aria'), targets(window, 'Borin')
    boxes = [aria.locator('[data-gw5-conditions]').is_checked(), aria.inner_text(), borin.inner_text()]
    assert 'Not affected' in boxes[1] and 'Not affected' not in boxes[2] and not boxes[0], boxes
    window.screenshot(path=str(output / f'exclusion-{table.edition}.png'))
    # The condition lands on the dwarf, whose own sheet repeats the save that ends it.
    borin.locator('[data-gw5-conditions]').check()
    borin.get_by_role('button', name='Apply', exact=True).click()
    settle(window)
    table.close()
    condition = table.sheet('Borin')['effects']
    assert [row['data']['conditionId'] for row in condition] == ['paralyzed'], condition
    if table.edition == '2024':  # SRD 5.2.1: until the end of its next turn, with no other save.
        assert condition[0]['data']['duration'] == {'type': 'rounds', 'value': 1, 'remaining': 1, 'expires': 'end'}
        return [line]
    gm.evaluate('id=>window.gravewrightActors.open(id)', table.actors['Borin'])
    hero = gm.locator('.actor-directory__sheet .gw5-sheet').last
    hero.locator('[data-gw5-tab=effects]').click()
    again = hero.get_by_role('button', name=re.compile('Repeat save'))
    expect(again).to_be_visible(timeout=15000)
    hero.screenshot(path=str(output / f'repeat-save-{table.edition}.png'))
    again.click()
    expect(hero.locator('.gw5-notice:visible').first).to_contain_text(re.compile('Paralyzed.*(Success|Failure)'), timeout=20000)
    notice = hero.locator('.gw5-notice:visible').first.inner_text()
    left = [row['data']['conditionId'] for row in table.sheet('Borin')['effects'] if row.get('enabled') is not False]
    assert left == ([] if 'Success' in notice else ['paralyzed']), (notice, left)
    table.close()
    return [line, notice]


def old_sheet(table):
    """A sheet saved before 0.3.0 receives only what it lacks."""
    name = 'Hydra'
    table.patch(name, "delete data.monsterActions;delete data.heads;data.attacks[0].data.damage='9d9';data.bars={bar_1:{value:7,max:172},bar_2:{value:0,max:0}};")
    sheet = table.open(name)
    notices = []
    for attempt in range(2):
        if attempt:  # A sheet that already has actions keeps the button in edit mode.
            sheet.locator('[data-gw5-edit-mode]').click()
        sheet.locator('[data-gw5-add-actions]').click()
        expect(sheet.locator('[data-gw5-monster-action="Multiattack"]')).to_be_visible(timeout=20000)
        table.gm.wait_for_timeout(700)
        notices.append(sheet.locator('.gw5-notice:visible').first.inner_text())
    data = table.sheet(name)
    assert data['attacks'][0]['data']['damage'] == '9d9' and data['bars']['bar_1']['value'] == 7 and data['heads'] == 5
    assert len({row['id'] for row in data['monsterActions']}) == len(data['monsterActions'])
    sheet.locator('[data-gw5-edit-mode]').click()
    sheet.locator('[data-gw5-heads] button').click()
    sheet.locator('[data-gw5-heads] input').fill('6')
    sheet.locator('[data-gw5-heads] input').press('Enter')
    until(table.gm, 'async id=>(await window.gravewright.actors.sheet(id)).data.heads===6', arg=table.actors[name], timeout=15000)
    row(sheet, 'Multiattack').locator('[data-gw5-sequence]').click()
    window = table.gm.locator('.gw5-activity-modal').last
    expect(window.locator('[data-gw5-sequence-slot]')).to_have_count(6)
    table.close()
    return notices


def skulls(table, player):
    """Death markers and what a player's own screen receives about the monsters."""
    goblin = CAST[table.edition][2]
    marker = lambda name, expected: until(table.gm, '''async a=>{const t=(await window.gravewright.tokens.state({mapId:a[0]})).tokens.find(t=>t.id===a[1]);return !!t.deathMarker===a[2];}''',
                                                               arg=[table.seed['scene'], table.tokens[name], expected], timeout=20000)
    table.patch(goblin, 'data.bars={...data.bars,bar_1:{max:data.hp.max,...data.bars?.bar_1,value:0}};')
    marker(goblin, True)
    table.patch(goblin, 'data.bars.bar_1.value=5;data.death={success:0,fail:0,stable:false,dead:false,unconscious:false};')
    marker(goblin, False)
    table.patch(goblin, 'data.bars={...data.bars,bar_1:{max:data.hp.max,...data.bars?.bar_1,value:0}};')
    marker(goblin, True)
    table.js('await g.tokens.deathMarker.clear(args);', table.tokens[goblin])
    table.gm.wait_for_timeout(1500)
    marker(goblin, False)
    table.patch('Borin', 'data.bars.bar_1.value=0;')
    table.gm.wait_for_timeout(1500)
    marker('Borin', False)
    table.patch('Borin', 'data.death={...data.death,fail:3,dead:true};')
    marker('Borin', True)
    seen = player.evaluate('''async a=>{const t=(await window.gravewright.tokens.state({mapId:a[0]})).tokens.find(t=>t.id===a[1]);let sheet=null;try{sheet=await window.gravewright.actors.sheet(a[2]);}catch(e){sheet=String(e.code||e);}return {token:t?{name:t.name,canControl:t.canControl}:null,sheet};}''',
                           [table.seed['scene'], table.tokens['Adult Red Dragon'], table.actors['Adult Red Dragon']])
    assert not isinstance(seen['sheet'], dict), 'A player read the monster sheet'
    return {'player sees': seen}


def masked(table, player, output):
    """A monster whose name the GM hides stays unnamed in the player's tracker and target list."""
    dragon, scene = 'Adult Red Dragon', table.seed['scene']
    table.patch(dragon, 'data.token={...data.token,display:{...data.token?.display,name:false}};')
    table.patch('Aria', "data.weapons=[{id:'blade',name:'Blade',type:'weapon',data:{attackBonus:5,damage:'1d8',damageType:'slashing',equipped:true}}];")
    version = "version:(await g.combat.state({sceneId:args.scene})).version"
    for name in ('Aria', dragon):
        table.js('await g.combat.add({sceneId:args.scene,tokenId:args.token,' + version + '});', {'scene': scene, 'token': table.tokens[name]})
    table.js('await g.combat.start({sceneId:args.scene,' + version + '});', {'scene': scene})
    tracker = show_tracker(player)
    expect(tracker).to_contain_text('Unknown combatant', timeout=20000)
    shown = [tracker.inner_text()]
    tracker.screenshot(path=str(output / f'player-tracker-{table.edition}.png'))
    player.evaluate('id=>window.gravewrightActors.open(id)', table.actors['Aria'])
    sheet = player.locator('.actor-directory__sheet .gw5-sheet').last
    expect(sheet).to_be_visible(timeout=20000)
    sheet.locator('.gw5-line-name').filter(has_text='Blade').click()
    window = player.locator('.gw5-activity-modal').last
    window.get_by_role('button', name='Use', exact=True).click()
    expect(window.locator('.gw5-activity-target').first).to_be_visible(timeout=20000)
    shown.append(window.inner_text())
    window.screenshot(path=str(output / f'player-targets-{table.edition}.png'))
    data = table.sheet(dragon)
    assert 'Unknown combatant' in shown[1], shown[1]
    for text in shown:
        assert dragon not in text and str(data['hp']['max']) not in text, text
    table.js('await g.combat.stop({sceneId:args.scene,' + version + '});', {'scene': scene})
    return shown


def scenario(browser, seed, edition, output, steps=None, language=None):
    gm, player, reader = (login(browser, seed, who) for who in ('gm', 'player', 'reader'))
    table, report = Table(gm, seed, edition, output), {'edition': edition}
    if edition == '2024':
        table.choose_edition()
    table.prepare()
    if language:
        set_language(gm, language, seed['campaign'])
        gm.wait_for_selector('[data-onboarding-ready=true]')
        dismiss_entry(gm)
        for name in ('Adult Red Dragon', 'Lich'):
            capture(table, table.open(name), output / f"{name.split()[-1].lower()}-{edition}-{language}.png")
            table.close()
        set_language(gm, 'en', seed['campaign'])
        assert not gm.errors, gm.errors
        return report
    sheet = table.open('Adult Red Dragon')
    capture(table, sheet, output / f'red-dragon-{edition}.png')
    table.close()
    for step in (breath, multiattack, combat, spell, ghoul):
        if steps and step.__name__ not in steps:
            continue
        report[step.__name__] = step(table, output)
        print(step.__name__, 'ok', flush=True)
    if not steps or 'old_sheet' in steps:
        report['old_sheet'] = old_sheet(table)
        print('old_sheet ok', flush=True)
    if not steps or 'skulls' in steps:
        report['skulls'] = skulls(table, player)
        print('skulls ok', flush=True)
    if not steps or 'masked' in steps:
        report['masked'] = masked(table, player, output)
        print('masked ok', flush=True)
    chat = player.locator('article[data-message-id]').all_inner_texts() + reader.locator('article[data-message-id]').all_inner_texts()
    assert not any(re.search('Recharge:', text) for text in chat), 'The recharge die belongs to the GM'
    report['errors'] = {name: page.errors for name, page in (('gm', gm), ('player', player), ('reader', reader))}
    assert not any(report['errors'].values()), report['errors']
    return report


if __name__ == '__main__':
    main()
