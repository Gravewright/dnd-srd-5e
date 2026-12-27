"""Check session improvements through the installed official Translator.

Only disposable review fixtures are accepted. Screenshots contain synthetic
documents or public SRD entries; private packages are inspected as index counts.
"""
import argparse
import json
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from i18n import CATALOGS, native, set_language


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--seed', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    seed = json.loads(args.seed.read_text())
    assert seed['kind'] == 'dnd-isolated-review'
    args.output.mkdir(parents=True, exist_ok=True)
    report = {'locales': []}
    with sync_playwright() as p:
        browser = p.chromium.launch(args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1440, 'height': 1000})
        context.add_cookies([{**seed['sessions']['gm'], 'url': seed['base']}])
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(seed['base'] + '/game/' + seed['campaign'])
        page.wait_for_function('!!window.gravewrightActors && !!window.gravewrightItems')
        page.wait_for_selector('[data-onboarding-ready=true]')
        entry = page.locator('.entry-preferences-modal')
        if entry.count():
            entry.locator('[data-close]').click()
        report['privateIndex'] = native(page, '''
          const state=await api.compendiums.state(),packs=state.packs.filter(p=>p.folder?.some(s=>s.toLowerCase().includes('privad')));
          const kinds={},types={};let entries=0;
          for(const pack of packs)for(const entry of pack.entries){entries++;kinds[entry.kind]=(kinds[entry.kind]||0)+1;if(entry.type)types[entry.type]=(types[entry.type]||0)+1;}
          return {packs:packs.length,entries,kinds,types};''')
        installed = native(page, 'return await api.modules.list();')
        translator = next(item for item in installed if item['id'] == 'gravewright.translator')
        assert not translator.get('revoked')
        report['translator'] = translator['version']
        fixture = native(page, r'''
          const actor=await api.actors.create({name:'Synthetic locale character '+args,type:'character',data:{rulesEdition:'2014',level:1,hpBaseMax:20,bars:{bar_1:{value:20,max:20}},abilities:{con:{score:10}},conditions:[],effects:[]}});
          const pack=await api.compendiums.create({name:'Synthetic locale pack '+args});
          const preview=await api.items.create({name:'Synthetic locale preview',type:'equipment',data:{quantity:2,weight:3,cost:'5 gp',source:'Synthetic source',description:'# Synthetic heading\n\n**Readable emphasis** and `1d4`.\n\n- First choice\n- Second choice'}});
          await api.compendiums.add({packId:pack.id,kind:'item',resourceId:preview.id});
          const state=await api.compendiums.state(),publicPack=state.packs.find(p=>!p.folder?.some(s=>s.toLowerCase().includes('privad'))&&p.entries.length>50);
          return {actor:actor.id,pack:pack.id,publicPack:publicPack.id,total:publicPack.entries.length};''', uuid4().hex[:8])
        for language in ('en', 'pt-BR', 'es'):
            labels = CATALOGS[language]
            set_language(page, language, seed['campaign'])
            page.wait_for_selector('[data-onboarding-ready=true]')
            entry = page.locator('.entry-preferences-modal')
            if entry.count():
                entry.locator('[data-close]').click()
            # All expected host strings come from the production provider.
            messages = native(page, '''return Object.fromEntries(['Contents','Cost','Source','Preview shortened.'].map(key=>[key,api.i18n.t(key,{from:1,to:50,total:args})]));''', fixture['total'])
            if language != 'en':
                assert all(key != value for key, value in messages.items())
            panel = page.locator('#compendiums-panel')
            if not panel.is_visible():
                page.locator('[data-dock-menu-toggle]').click()
                page.locator('[data-native-directory-toggle=content]').click()
            pack = panel.locator('.gw-compendiums__filters select').nth(1)
            pack.select_option(fixture['publicPack'])
            expect(panel.locator('.gw-compendiums__entry')).to_have_count(fixture['total'])
            expect(panel.locator('.gw-compendiums__pagination')).to_have_count(0)
            panel.screenshot(path=str(args.output / f'{language}-srd-list.png'))
            pack.select_option(fixture['pack'])
            panel.locator('.gw-compendiums__name').click()
            preview = page.locator('.gw-compendium-preview')
            expect(preview.get_by_role('heading', name='Synthetic heading', exact=True)).to_be_visible()
            expect(preview.locator('dt')).to_contain_text([native(page, "return api.i18n.t('Quantity');"), native(page, "return api.i18n.t('Weight');"), messages['Cost'], messages['Source']])
            preview.screenshot(path=str(args.output / f'{language}-preview.png'))
            page.keyboard.press('Escape')
            expect(preview).to_have_count(0)
            page.evaluate('id=>window.gravewrightActors.open(id)', fixture['actor'])
            window = page.locator(f'.actor-directory__sheet[data-actor-id="{fixture["actor"]}"]')
            sheet = window.locator('.gw5-sheet')
            expect(sheet).to_be_visible()
            sheet.locator('[data-gw5-tab=effects]').click()
            sheet.get_by_role('button', name=labels['effectPresets.title'], exact=True).click()
            effects = page.locator('.gw5-effect-presets-modal')
            expect(effects.locator('[data-gw5-preset-condition=poisoned]')).to_be_enabled()
            expect(effects.get_by_text(labels['conditionPoisoned'], exact=True)).to_be_visible()
            expect(effects.get_by_text(labels['effectPresets.ready'], exact=True)).to_be_visible()
            effects.screenshot(path=str(args.output / f'{language}-effects.png'))
            effects.get_by_role('button', name=labels['close'], exact=True).last.click()
            window.locator('[data-window=close], :scope > form > header > [data-close]').click()
            report['locales'].append({'locale': language, 'effects': True, 'hostMessages': messages})
        assert not errors, errors
        report['pageErrors'] = len(errors)
        (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps(report, ensure_ascii=False))
        browser.close()


if __name__ == '__main__':
    main()
