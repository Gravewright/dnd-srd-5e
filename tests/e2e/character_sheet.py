"""A whole combat played from the character sheet by a GM and two players.

One player uses a wide screen and the keyboard, the other a phone. Each of the
three rounds is played in another language. Build the single system ZIP first.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

from monster_actions import Table, current, dismiss_entry, login, settle, targets, tracker_turn  # Before the scripts folder joins the path.
from combat import start_fixture
from combat_order import show_tracker
from i18n import set_language
from review_server import default_archive, host_root

GOBLIN = {'2014': 'Goblin', '2024': 'Goblin Warrior'}
LANGUAGES = ('en', 'pt-BR', 'es')
PHONE = {'width': 390, 'height': 844}
# Text that is cut, hidden behind an ellipsis or smaller than 12px.
UNREADABLE = '''root=>[...root.querySelectorAll('*')].filter(node=>{
  if(!node.offsetParent||node.closest('svg')||!node.textContent.trim()||node.matches('select,option,input,textarea'))return false;
  const own=[...node.childNodes].some(child=>child.nodeType===3&&child.textContent.trim());if(!own)return false;
  const style=getComputedStyle(node),box=node.getBoundingClientRect(),frame=root.getBoundingClientRect();
  if(parseFloat(style.fontSize)<12&&parseFloat(style.fontSize)>0)return true;
  if(style.textOverflow==='ellipsis')return true;
  if(box.left<frame.left-1||box.right>frame.right+1)return true;
  return style.display!=='inline'&&style.overflowX!=='visible'&&node.scrollWidth>node.clientWidth+1;
}).map(node=>node.className+': '+node.textContent.trim().slice(0,40))'''


class Seat:
    """One player's page with the character sheet open."""

    def __init__(self, page, table, name, phone):
        self.page, self.table, self.name, self.phone = page, table, name, phone

    @property
    def sheet(self):
        return self.page.locator('.actor-directory__sheet .gw5-sheet').last

    @property
    def window(self):
        return self.page.locator('.gw5-activity-modal').last

    def open(self, language):
        set_language(self.page, language, self.table.seed['campaign'])
        if self.phone:
            self.page.set_viewport_size(PHONE)
        self.page.reload()
        self.page.wait_for_selector('[data-onboarding-ready=true]')
        self.page.wait_for_function('!!window.gravewright && !!window.gravewrightActors')
        self.page.wait_for_timeout(2500)
        dismiss_entry(self.page)
        self.page.evaluate('id=>window.gravewrightActors.open(id)', self.table.actors[self.name])
        expect(self.sheet.locator('.gw5-header')).to_be_visible(timeout=20000)

    def tab_to(self, selector, scope=None):
        """Reach a control with the Tab key alone."""
        target = (scope or self.sheet).locator(selector).first
        expect(target).to_be_visible()
        for _press in range(160):
            if target.evaluate('node=>node===document.activeElement'):
                return target
            self.page.keyboard.press('Tab')
        raise AssertionError(f'{selector} is out of reach of the keyboard')

    def press(self, selector, scope=None):
        if self.phone:
            (scope or self.sheet).locator(selector).first.click()
        else:
            self.tab_to(selector, scope)
            self.page.keyboard.press('Enter')

    def tab(self, name):
        self.press(f'[data-gw5-tab={name}]')
        expect(self.sheet.locator(f'[data-gw5-panel={name}]')).to_be_visible()

    def line(self, text):
        return self.sheet.locator('.gw5-line').filter(has=self.page.locator('.gw5-line-name').filter(has_text=text)).first

    def use(self, text):
        """Use a row by its name and confirm the action window."""
        self.press('.gw5-line-name', self.line(text))
        expect(self.window).to_be_visible(timeout=20000)
        settle(self.window)
        self.press('.gw5-modal-body > button', self.window)
        settle(self.window)

    def roll(self, selector):
        self.press(selector)
        modal = self.page.locator('.gw5-roll-modal').last
        expect(modal).to_be_visible(timeout=15000)
        modal.locator('button[type=submit], .gw5-button').last.click()
        expect(self.page.locator('.gw5-roll-modal')).to_have_count(0, timeout=15000)

    def leave(self):
        for _window in range(self.page.locator('.gw5-activity-modal').count()):
            self.page.locator('.gw5-activity-modal .gw5-close').last.click()

    def type_hp(self, text):
        self.press('[data-gw5-key=hp]')
        self.page.keyboard.type(text)
        self.page.keyboard.press('Enter')

    def expect_hp(self, value):
        expect(self.sheet.locator('[data-gw5-hp]')).to_have_text(re.compile(rf'^{value} / '), timeout=20000)
        self.table.gm.wait_for_function('async args=>(await window.gravewright.actors.sheet(args[0])).data.bars.bar_1.value===args[1]',
                                        arg=[self.table.actors[self.name], value], timeout=15000)

    def read_all(self, output, label):
        """Every tab shows its whole text, and the fields only exist in edit mode."""
        for name in self.sheet.locator('[data-gw5-tab]').evaluate_all('nodes=>nodes.map(node=>node.dataset.gw5Tab)'):
            self.sheet.locator(f'[data-gw5-tab={name}]').click()
            self.page.wait_for_timeout(150)
            unreadable = self.sheet.evaluate(UNREADABLE)
            assert not unreadable, (label, name, unreadable)
            assert not self.sheet.locator('.gw5-content :is(textarea,select:not(.gw5-list-tools *))').count(), (label, name)
        self.sheet.locator('[data-gw5-tab=main]').click()
        self.sheet.screenshot(path=str(output / f'{label}.png'))


HERO = '''const {packs}=await g.compendiums.state(),found={};
  for(const pack of packs)for(const entry of pack.entries)if(args.names.includes(entry.name)&&entry.type!=='monster'&&!found[entry.name]){
    const {entries}=await g.compendiums.read({packId:pack.id,ids:[entry.id]});found[entry.name]=structuredClone(entries[0].item||entries[0]);}
  const missing=args.names.filter(name=>!found[name]);if(missing.length)throw Error('Missing '+missing);
  const row=(name,extra)=>({id:name.toLowerCase().replaceAll(' ','-'),name,type:found[name].type,data:found[name].data,...extra});
  const data={rulesEdition:args.edition,level:5,hpBaseMax:60,class:args.className,bars:{bar_1:{value:60,max:60},bar_2:{value:0,max:0}},
    abilities:{str:{score:16},dex:{score:14},con:{score:10},int:{score:16}},conditions:[],effects:[],features:[],weapons:[],inventory:[],spells:[],
    hitDicePools:[{id:'die',die:args.die,value:3,max:5,className:args.className}],slots:args.slots};
  for(const [list,name,extra] of args.rows)data[list].push(row(name,extra));
  const actor=await g.actors.create({name:args.name,type:'character',data}),id=actor.id||actor.actor?.id;
  await g.actors.setPermissions({id,permissions:{[args.user]:'owner'}});return id;'''


def prepare(table):
    """The wizard of the wide screen, the fighter of the phone and a goblin."""
    seed, edition, goblin = table.seed, table.edition, GOBLIN[table.edition]
    table.js('const s=await g.combat.state({sceneId:args});if(s.active)await g.combat.stop({sceneId:args,version:s.version});', seed['scene'])
    table.js('for(const actor of (await g.actors.state()).actors)await g.actors.delete({id:actor.id,version:actor.version});')
    table.actors[goblin] = table.js('''const {packs}=await g.compendiums.state();
      for(const pack of packs)for(const entry of pack.entries)if(entry.type==='monster'&&entry.name===args)return (await g.compendiums.import({packId:pack.id,id:entry.id})).id;''', goblin)
    heroes = {
        'Aria': ('Wizard', 'd6', seed['users']['player'], {'l1': {'value': 4, 'max': 4}, 'l3': {'value': 2, 'max': 2}},
                 [['spells', 'Fire Bolt', {'prepared': True}], ['spells', 'Fireball', {'prepared': True}], ['spells', 'Detect Magic', {'prepared': True}],
                  ['weapons', 'Dagger', {'equipped': True}]]),
        'Borin': ('Fighter', 'd10', seed['users']['reader'], {},
                  [['weapons', 'Longsword', {'equipped': True}], ['inventory', 'Potion of Healing', {'quantity': 3}],
                   ['features', 'Second Wind', {}]]),
    }
    for name, (class_name, die, user, slots, rows) in heroes.items():
        table.actors[name] = table.js(HERO, {'name': name, 'edition': edition, 'className': class_name, 'die': die, 'user': user, 'slots': slots,
                                             'rows': rows, 'names': [row[1] for row in rows]})
    for index, (name, actor) in enumerate(table.actors.items()):
        table.tokens[name] = table.js('const r=await g.tokens.place({mapId:args.scene,actorId:args.actor,gridX:args.x,gridY:8});return r.createdIds[0];',
                                      {'scene': seed['scene'], 'actor': actor, 'x': 1 + index * 2})
    for name, value in (('Aria', 20), (goblin, 15), ('Borin', 10)):
        args = {'scene': seed['scene'], 'token': table.tokens[name], 'value': value}
        table.js('await g.combat.add({sceneId:args.scene,tokenId:args.token,version:(await g.combat.state({sceneId:args.scene})).version});', args)
        table.js('await g.combat.setInitiative({sceneId:args.scene,tokenId:args.token,value:args.value,version:(await g.combat.state({sceneId:args.scene})).version});', args)
    table.js('await g.combat.start({sceneId:args,version:(await g.combat.state({sceneId:args})).version});', seed['scene'])


def total(window):
    return int(re.match(r'(\d+)', window.locator('.gw5-activity-results dd').last.inner_text())[1])


def player_attack(seat, name, goblin):
    """Attack and damage from the row; the GM owns the monster's hit points."""
    seat.use(name)
    window = seat.window
    seat.press('.gw5-row > button', window)
    settle(window)
    seat.press('.gw5-activity-options button', window)
    settle(window)
    expect(window.locator('.gw5-activity-results dd')).to_have_count(2)
    assert not targets(window, goblin).locator('button').count(), 'A player may not change the monster'
    rolled = total(window)
    seat.leave()
    return rolled


def goblin_turn(table, seat, goblin):
    """The GM attacks the fighter, whose open sheet follows."""
    gm, before = table.gm, table.hp(seat.name)
    sheet = table.open(goblin)
    sheet.locator('.gw5-weapon-row').first.get_by_role('button', name='Use', exact=True).click()
    window = gm.locator('.gw5-activity-modal').last
    window.get_by_role('button', name='Use', exact=True).click()
    settle(window)
    window.locator('.gw5-row > button').first.click()
    settle(window)
    window.locator('.gw5-activity-options button').last.click()
    settle(window)
    lost = total(window)
    targets(window, seat.name).get_by_role('button', name='Apply', exact=True).click()
    settle(window)
    table.close()
    seat.expect_hp(before - lost)
    return lost


def favorites(aria):
    """The menu and the pointer fill the first section; dragging orders it."""
    sheet, page = aria.sheet, aria.page
    group = sheet.locator('[data-gw5-group=favorites]')
    aria.line('Fireball').locator('.gw5-grid').click(button='right')
    sheet.locator('[data-gw5-menu=favorite]').click()
    expect(group.locator('.gw5-line-name')).to_have_count(1)
    sheet.locator('[data-gw5-skill=arcana]').drag_to(group.locator('h3'))
    expect(group.locator('.gw5-line-name')).to_have_count(2)
    names = group.locator('.gw5-line-name').all_inner_texts()
    assert sheet.locator('[data-gw5-group]').first.get_attribute('data-gw5-group') == 'favorites'
    assert sheet.locator('.gw5-line-name').filter(has_text='Fireball').count() == 1, 'A favorite is not listed twice'
    page.wait_for_timeout(300)
    group.locator('.gw5-line').nth(1).drag_to(group.locator('.gw5-line').nth(0), target_position={'x': 60, 'y': 4})
    expect(group.locator('.gw5-line-name')).to_have_text(list(reversed(names)))
    return list(reversed(names))


def scenario(browser, seed, edition, output):
    gm, player, reader = (login(browser, seed, who) for who in ('gm', 'player', 'reader'))
    table, goblin, report = Table(gm, seed, edition, output), GOBLIN[edition], {'edition': edition, 'rounds': []}
    if edition == '2024':
        table.choose_edition()
    prepare(table)
    show_tracker(gm)
    aria, borin = Seat(player, table, 'Aria', False), Seat(reader, table, 'Borin', True)
    order = None
    for number, language in enumerate(LANGUAGES, 1):
        aria.open(language)
        borin.open(language)
        assert current(table)[1] == table.tokens['Aria']
        entry = {'language': language}
        if number == 1:
            order = favorites(aria)
        else:  # The order survives the reload, whatever the language.
            assert 'Fireball' in ' '.join(aria.sheet.locator('[data-gw5-group=favorites] .gw5-line-name').all_inner_texts())
        # Wizard, with the keyboard.
        if number == 1:
            entry['fire bolt'] = player_attack(aria, 'Fire Bolt', goblin)
            messages = gm.locator('article[data-message-id]')
            count = messages.count()
            aria.roll('[data-gw5-key=check-int]')
            expect(messages.nth(count)).to_be_attached(timeout=15000)
            entry['check'] = messages.nth(count).inner_text().split('\n')
        elif number == 2:
            aria.use('Fireball')
            seat_slots = table.sheet('Aria')['slots']['l3']
            assert seat_slots == {**seat_slots, 'value': 1, 'max': 2}, seat_slots
            aria.leave()
            expect(aria.line('Fireball')).to_contain_text('1/2')
        else:
            aria.use('Detect Magic')
            aria.leave()
            expect(aria.sheet.locator('.gw5-concentration')).to_contain_text('Detect Magic', timeout=15000)
            aria.type_hp('-12')
            aria.expect_hp(48)
            expect(aria.sheet.locator('[data-gw5-key=concentration]')).to_contain_text('10')
            aria.press('[data-gw5-key=end-concentration]')
            expect(aria.sheet.locator('.gw5-concentration')).to_have_count(0, timeout=15000)
        aria.read_all(output, f'aria-{edition}-{language}')
        tracker_turn(table)
        # Goblin, played by the GM.
        assert current(table)[1] == table.tokens[goblin]
        entry['goblin'] = goblin_turn(table, borin, goblin)
        tracker_turn(table)
        # Fighter, on the phone.
        assert current(table)[1] == table.tokens['Borin']
        if number == 1:
            entry['longsword'] = player_attack(borin, 'Longsword', goblin)
            borin.type_hp('20')
            borin.expect_hp(20)
            borin.use('Second Wind')
            borin.press('.gw5-activity-options button', borin.window)
            settle(borin.window)
            healed = total(borin.window)
            targets(borin.window, 'Borin').locator('button').last.click()
            settle(borin.window)
            borin.leave()
            borin.expect_hp(20 + healed)
            assert next(row for row in table.sheet('Borin')['features'] if row['name'] == 'Second Wind')['data']['uses']['value'] == 0
        elif number == 2:
            before = table.hp('Borin')
            borin.use('Potion of Healing')
            borin.press('.gw5-activity-options button', borin.window)
            settle(borin.window)
            healed = total(borin.window)
            targets(borin.window, 'Borin').locator('button').last.click()
            settle(borin.window)
            borin.leave()
            borin.expect_hp(min(60, before + healed))
            assert next(row for row in table.sheet('Borin')['inventory'] if row['name'] == 'Potion of Healing')['quantity'] == 2
            borin.press('.gw5-chevron', borin.line('Potion of Healing'))  # A narrow row keeps the count in its detail.
            expect(borin.line('Potion of Healing')).to_contain_text('×2')
            borin.press('.gw5-chevron', borin.line('Potion of Healing'))
        else:
            borin.type_hp('0')
            borin.expect_hp(0)
            borin.roll('[data-gw5-key=death-save]')
            table.gm.wait_for_function('''async id=>{const {data}=await window.gravewright.actors.sheet(id);return data.death.success+data.death.fail>0||data.bars.bar_1.value>0;}''', arg=table.actors['Borin'], timeout=20000)
            borin.sheet.screenshot(path=str(output / f'borin-zero-{edition}.png'))
            borin.type_hp('+5')
            expect(borin.sheet.locator('[data-gw5-key=death-save]')).to_have_count(0, timeout=15000)
        borin.read_all(output, f'borin-{edition}-{language}')
        tracker_turn(table)
        report['rounds'].append(entry)
    # The goblin falls and the combat ends.
    table.patch(goblin, 'data.bars={...data.bars,bar_1:{max:data.hp.max,...data.bars?.bar_1,value:0}};')
    gm.wait_for_function('''async a=>!!(await window.gravewright.tokens.state({mapId:a[0]})).tokens.find(t=>t.id===a[1]).deathMarker''', arg=[seed['scene'], table.tokens[goblin]], timeout=20000)
    state, _token = current(table)
    assert state['round'] == 4, state['round']
    table.js('await g.combat.stop({sceneId:args,version:(await g.combat.state({sceneId:args})).version});', seed['scene'])
    report['favorites'] = order
    # Edit mode shows the fields; leaving it hides them again.
    aria.press('[data-gw5-edit-mode]')
    expect(aria.sheet.locator('.gw5-name input')).to_be_visible()
    aria.sheet.screenshot(path=str(output / f'edit-{edition}.png'))
    aria.press('[data-gw5-edit-mode]')
    expect(aria.sheet.locator('.gw5-name input')).to_have_count(0)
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
    parser.add_argument('--port', type=int, default=30072)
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
            report = scenario(browser, seed, args.edition, args.output)
            browser.close()
        print(json.dumps(report, ensure_ascii=False, indent=1))
    finally:
        if process:
            process.terminate()
            process.wait(timeout=15)
            log.close()


if __name__ == '__main__':
    main()
