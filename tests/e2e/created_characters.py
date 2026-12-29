"""Build characters in a table without any compendium: guided from items created there, and by hand with the pencil.

Serve a disposable fixture with review_server.py and its Translator archive first.
"""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from character_sources import close_house, save_settings, select_sources, settings
from i18n import CATALOGS, set_language
from waiting import keep_entry_closed, until


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--seed', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--browser-executable', type=Path)
    parser.add_argument('--language', choices=tuple(CATALOGS), default='pt-BR')
    parser.add_argument('--part', choices=('all', 'forms', 'guided', 'manual'), default='all', help='Run one part against its own fixture')
    args = parser.parse_args()
    seed = json.loads(args.seed.read_text(encoding='utf-8'))
    assert seed.get('kind') == 'dnd-isolated-review'
    args.output.mkdir(parents=True, exist_ok=True)
    errors, text = [], CATALOGS[args.language]
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=['--no-sandbox'], **({'executable_path': str(args.browser_executable)} if args.browser_executable else {}))
        context = browser.new_context(viewport={'width': 1366, 'height': 768})
        context.add_cookies([{**seed['sessions']['gm'], 'url': seed['base']}])
        page = context.new_page()
        page.set_default_timeout(8000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        keep_entry_closed(page)
        page.goto(f"{seed['base']}/game/{seed['campaign']}")
        page.wait_for_function('!!window.gravewrightActors&&!!window.gravewrightItems')
        set_language(page, args.language, seed['campaign'])
        page.reload()
        page.wait_for_function('!!window.gravewrightActors&&!!window.gravewrightItems')

        def api(code, arg=None):
            return page.evaluate('async args=>{const api=window.gravewright;' + code + '}', arg)

        def shot(name):
            page.wait_for_timeout(250)
            page.screenshot(path=str(args.output / f'{name}.png'))

        # Only what the table creates may be used.
        modal = settings(page)
        select_sources(modal, set())
        save_settings(modal)
        close_house(page)

        def choose(form, path, *ids):
            box = form.locator(f'[data-gw5-choice="sheet.{path}"]')
            if box.locator('details').get_attribute('open') is None:
                box.locator('summary').click()
            for value in ids:
                box.locator(f'input[type=checkbox][value="{value}"]').check()
            return box

        def option(form, path, value):
            form.locator(f'select[data-gw5-path="sheet.{path}"]').select_option(value)

        def close_item():
            page.locator('.item-sheet header [data-close]').first.click()
            expect(page.locator('.item-sheet')).to_have_count(0)

        def runs(part):
            return args.part in ('all', part)

        if runs('forms'):
            # ---- the class form: every closed list is a choice
            job = api("return (await api.items.create({name:'Ofício',type:'class',data:{}})).id;")
            page.evaluate('id=>window.gravewrightItems.open(id)', job)
            form = page.locator('.gw5-item-editor[data-item-type=class]')
            expect(form).to_be_visible()

            assert form.locator('.gw5-item-field-grid input[type=text]').count() == form.locator('.gw5-choice-other input').count(), 'No field of a class is free text'
            option(form, 'hit_die', 'd10')
            choose(form, 'primary_ability', 'str')
            shot('class-form')
            for path, ids in {'saving_throws': ['str', 'con'], 'armor_proficiencies': ['light', 'shield'], 'weapon_proficiencies': ['simple', 'longsword'], 'skills': ['athletics', 'history', 'perception']}.items():
                choose(form, path, *ids)
            option(form, 'spellcasting_ability', 'wis')
            option(form, 'spellcasting.progression', 'half')
            saved = until(page, "async id=>{const item=await window.gravewright.items.get(id);return item.data.spellcasting?.progression==='half'&&item.data;}", job)
            assert saved['saving_throws'] == 'str, con' and saved['weapon_proficiencies'] == 'simple, longsword', saved
            shot('class-form-filled')

            close_item()
        ids = api("""const made={};for(const [key,item] of Object.entries(args))made[key]=(await api.items.create(item)).id;return made;""", {
            'class': {'name': 'Relógio', 'type': 'class', 'data': {'hit_die': 'd10', 'primary_ability': 'str', 'saving_throws': 'str, con', 'armor_proficiencies': 'light, shield', 'weapon_proficiencies': 'simple, longsword', 'skills': 'athletics, history, perception', 'spellcasting_ability': 'wis', 'spellcasting': {'progression': 'half'}}},
            'race': {'name': 'Povo da Névoa', 'type': 'race', 'data': {'size': 'small', 'speed': 25, 'movement': {'fly': 20}, 'senses': {'darkvision': 60}, 'languages': 'common, Língua das Nuvens', 'ability_bonuses': {'dex': 2}}},
            'background': {'name': 'Faroleiro', 'type': 'background', 'data': {'skill_proficiencies': 'survival, nature', 'languages': 'elvish'}},
            'sword': {'name': 'Lâmina do Faroleiro', 'type': 'weapon', 'data': {'category': 'martial', 'weaponGroup': 'martial', 'attack_type': 'melee', 'attack_ability': 'auto', 'damage': '1d8', 'damage_type': 'slashing', 'range': '5 ft', 'cost': '15 gp'}},
            'spell': {'name': 'Luz do Farol', 'type': 'spell', 'data': {'level': 1, 'school': 'evocation', 'casting_time': 'Action', 'range': '60 ft', 'duration': 'Instantaneous', 'damage': '2d6', 'resolution': 'save_dex'}}})
        if runs('forms'):
            for key in ('race', 'background', 'sword', 'spell'):
                page.evaluate('id=>window.gravewrightItems.open(id)', ids[key])
                editor = page.locator('.gw5-item-editor').last
                expect(editor).to_be_visible()
                if editor.get_attribute('data-edit') != 'true':
                    editor.locator('[data-gw5-item-edit]').click()
                shot(f'form-{key}')
                cut = editor.locator('select').evaluate_all('''nodes=>nodes.filter(node=>{const css=getComputedStyle(node),pen=document.createElement('canvas').getContext('2d');pen.font=css.font;return pen.measureText(node.selectedOptions[0]?.textContent||'').width>node.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight)+1;}).map(node=>node.selectedOptions[0].textContent)''')
                assert not cut, (key, cut)
                close_item()

        def character(name):
            actor = api("return (await api.actors.create({name:args,type:'character',data:{}})).id;", name)
            page.evaluate('()=>window.gravewrightActors.showDirectory()')
            page.locator('#actors-panel .actor-directory__actor').filter(has=page.get_by_text(name, exact=True)).click()
            page.evaluate('()=>window.gravewrightActors.toggle()')
            sheet = page.locator(f'.actor-directory__sheet[data-actor-id="{actor}"] .gw5-sheet')
            expect(sheet).to_be_visible()
            return actor, sheet

        def drop(sheet, item):
            transfer = page.evaluate_handle("ref=>{const d=new DataTransfer();d.setData('application/x-gravewright-item',JSON.stringify(ref));return d;}", {'id': item, 'tableId': seed['campaign']})
            sheet.dispatch_event('drop', {'dataTransfer': transfer})

        def close_sheet():
            page.locator('.actor-directory__sheet [data-window=close]').first.click()

        if runs('guided'):
            # ---- guided, from the table's own items
            actor, sheet = character('Guiada')
            sheet.locator('[data-gw5-character-action=create]').click()
            start = page.locator('.gw5-creation-start')
            expect(start.locator('.gw5-creation-source')).to_have_text([text['characterSources.items']])
            shot('creation-start')
            start.locator('[data-gw5-creation=guided]').click()
            builder = page.locator('.gw5-character-builder')
            for key, name in (('builderSpecies', 'Povo da Névoa'), ('builderBackground', 'Faroleiro'), ('builderClass', 'Relógio')):
                select = builder.locator(f'select[name={key}]')
                expect(select.locator('option').filter(has_text=name)).to_have_count(1)
                select.select_option(next(row['value'] for row in select.locator('option').evaluate_all('nodes=>nodes.map(node=>({value:node.value,text:node.textContent}))') if row['text'].startswith(name)))
            shot('guided')
            builder.get_by_role('button', name=text['builderContinue'], exact=True).click()
            choices = page.locator('.gw5-advancement-modal')
            expect(choices).to_be_visible()
            for box in choices.locator('input[type=checkbox]').all()[:2]:
                box.check()
            shot('choices')
            choices.locator('button[type=submit]').click()
            expect(choices.get_by_role('heading', name=text['advancementReview'], exact=True)).to_be_visible()
            choices.get_by_role('button', name=text['applyAdvancement'], exact=True).click()
            builder.get_by_role('button', name=text['builderApply'], exact=True).click()
            data = until(page, "async id=>{const view=await window.gravewright.actors.sheet(id);return view.data.class&&view.data;}", actor)
            assert data['race'] == 'Povo da Névoa' and data['class'] == 'Relógio 1' and data['speed'] == 25 and data['saves']['con']['prof'], data
            for item in (ids['sword'], ids['spell']):
                drop(sheet, item)
                page.wait_for_timeout(500)
            until(page, "async id=>{const {data}=await window.gravewright.actors.sheet(id);return data.weapons?.length===1&&data.spells?.length===1;}", actor)
            sheet.locator('[data-gw5-tab=main]').click()
            shot('guided-sheet')
            close_sheet()

        if runs('manual'):
            # ---- by hand: the pencil is already on
            actor, sheet = character('Manual')
            sheet.locator('[data-gw5-character-action=create]').click()
            page.locator('[data-gw5-creation=manual]').click()
            expect(sheet.locator('.gw5-identity-edit')).to_be_visible()

            def entry(path):
                return sheet.locator(f'[data-gw5-key="entry-sheet.{path}"]')

            shot('manual-empty')
            for path, value in (('race', 'Povo da Névoa'), ('class', 'Relógio'), ('background', 'Faroleiro'), ('level', '5'), ('ac', '17'), ('hp.max', '38'), ('init_misc', '-1'), ('speed', '35')):
                entry(path).fill(value)
                page.keyboard.press('Tab')
                page.wait_for_timeout(60)
            entry('abilities.str.score').click()
            for value in ('16', '14', '15', '8', '12', '10'):
                page.keyboard.press('Control+a')
                page.keyboard.type(value)
                page.keyboard.press('Tab')
                if value != '10':
                    page.keyboard.press('Tab')
                    page.keyboard.press('Tab')
                page.wait_for_timeout(80)
            sheet.locator('[data-gw5-key=save-prof-str]').click()
            for skill, marks in (('athletics', ['trained']), ('stealth', ['trained', 'expert']), ('arcana', ['trained', 'expert', 'half'])):
                for mark in marks:
                    sheet.locator(f'[data-gw5-key=rank-{skill}]').click()
                    expect(sheet.locator(f'[data-gw5-key=rank-{skill}] .gw5-rank')).to_have_attribute('data-rank', mark)
            shot('manual-skills')
            entry('size').select_option('medium')
            entry('movement.swim').fill('20')
            page.keyboard.press('Tab')
            choose(sheet, 'languageIds', 'common', 'orc')
            data = until(page, "async id=>{const {data}=await window.gravewright.actors.sheet(id);return data.languageIds?.length===2&&data;}", actor)
            assert {key: row['score'] for key, row in data['abilities'].items()} == {'str': 16, 'dex': 14, 'con': 15, 'int': 8, 'wis': 12, 'cha': 10}, data['abilities']
            assert data['level'] == 5 and data['ac'] == 17 and data['acMode'] == 'manual' and data['hp'] == {**data['hp'], 'value': 38, 'max': 38}, data['hp']
            assert data['init_misc'] == -1 and data['speed'] == 35 and data['movement']['swim'] == 20 and data['hitDice']['max'] == 5
            assert data['saves']['str']['prof'] and data['skills']['athletics']['prof'] and data['skills']['stealth']['expert'] and data['skills']['stealth']['prof'] and data['skills']['arcana']['half']
            shot('manual-filled')
            sheet.locator('[data-gw5-tab=spells]').click()
            entry('slots.l1.max').fill('4')
            page.keyboard.press('Tab')
            until(page, "async id=>{const {data}=await window.gravewright.actors.sheet(id);return data.slots?.l1?.max===4&&data.slots.l1.value===4;}", actor)
            shot('manual-spells')
            for item in (ids['sword'], ids['race']):
                drop(sheet, item)
                page.wait_for_timeout(600)
            data = until(page, "async id=>{const {data}=await window.gravewright.actors.sheet(id);return data.weapons?.length===1&&data.features?.length===1&&data;}", actor)
            assert data['abilities']['dex']['score'] == 16 and data['speed'] == 25, 'A race dropped later adds to what was typed'
            # The copy of a table item opens on its whole form.
            sheet.locator('[data-gw5-tab=inventory]').click()
            sheet.locator(f"[data-entry-id=\"{data['weapons'][0]['id']}\"]").first.locator('.gw5-tool').first.click()
            editor = page.locator('.gw5-embedded-editor')
            expect(editor.locator('input[data-gw5-path="sheet.damage"]')).to_be_enabled()
            editor.locator('input[data-gw5-path="sheet.damage"]').fill('1d10')
            until(page, "async id=>(await window.gravewright.actors.sheet(id)).data.weapons[0].data.damage==='1d10'", actor)
            shot('owned-editor')
            page.keyboard.press('Escape')
            sheet.locator('[data-gw5-edit-mode]').click()
            sheet.locator('[data-gw5-tab=main]').click()
            shot('manual-sheet')
            expect(sheet.locator('.gw5-entry')).to_have_count(0)

            # ---- narrow screens
            page.set_viewport_size({'width': 390, 'height': 844})
            sheet.locator('[data-gw5-edit-mode]').click()
            shot('manual-390')
        browser.close()
    assert not errors, errors
    print(json.dumps({'passed': True, 'output': str(args.output)}))


if __name__ == '__main__':
    main()
