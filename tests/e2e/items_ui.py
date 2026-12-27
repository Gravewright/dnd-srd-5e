"""Review synthetic library/owned items, sorting, autosave and observer access.

Requires a disposable review_server.py fixture.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from sheet_density import MEASURE, native, sample_data, set_locale, show, window_metrics
from waiting import keep_entry_closed


MODULE=Path(__file__).resolve().parents[2]
TYPES=['weapon','armor','equipment','consumable','spell','feat','feature','race','background','class','effect']


def tab_of(typ):
    return 'spells' if typ=='spell' else 'effects' if typ=='effect' else 'inventory' if typ in ['weapon','armor','equipment','consumable'] else 'features'


OWNED={'weapon':'attacks','feature':'features','effect':'effects'}


def pencil(page,sheet,identifier,label):
    return sheet.locator('[data-entry-id="'+identifier+'"]').first.locator('.gw5-tool[aria-label^="'+label+' · "]')


def compare_names(page,names,locale):
    assert names==page.evaluate('({names,locale})=>[...names].sort(new Intl.Collator(locale,{sensitivity:"base",numeric:true}).compare)',{'names':names,'locale':locale}),names


def assert_layout(record):
    assert not record['tiny'] and not record['overflow'] and not record['cut'],record
    bounds=record['window'];view=record['viewport']
    assert bounds['x']>=-2 and bounds['y']>=-2 and bounds['x']+bounds['width']<=view['width']+2 and bounds['y']+bounds['height']<=view['height']+2,record


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--seed',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--browser-executable',type=Path)
    args=parser.parse_args()
    seed=json.loads(args.seed.read_text(encoding='utf-8'))
    assert seed.get('kind')=='dnd-isolated-review'
    assert (Path(seed['fixture'])/'review.sqlite3').is_file()
    args.output.mkdir(parents=True,exist_ok=True)
    base=seed['base'];records=[];errors=[]
    messages={locale:json.loads((MODULE/f'locales/{locale}.json').read_text(encoding='utf-8')) for locale in ['en','pt-BR','es']}
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(args=['--no-sandbox'],**({'executable_path':str(args.browser_executable)} if args.browser_executable else {}))
        context=browser.new_context(viewport={'width':1366,'height':768})
        context.add_cookies([{**seed['sessions']['gm'],'url':base}])
        page=context.new_page();page.on('pageerror',lambda error:errors.append(str(error)))
        keep_entry_closed(page);page.goto(base+'/game/'+seed['campaign'])
        page.wait_for_function('!!window.gravewrightActors&&!!window.gravewrightItems')
        data={'rulesEdition':'2014','weapons':[],'inventory':[],'spells':[],'features':[],'effects':[]}
        paths={typ:'weapons' if typ=='weapon' else 'spells' if typ=='spell' else 'effects' if typ=='effect' else 'inventory' if typ in ['armor','equipment','consumable'] else 'features' for typ in TYPES}
        identifiers={}
        # Intentionally reverse names; visible ordering must not rewrite this data.
        for typ in TYPES:
            for name in ['Zebra','Élan','Arma 10','Arma 2']:
                entry={'id':str(uuid4()),'name':name+' '+typ,'type':typ,'data':sample_data('2014','populated'),'quantity':2,'prepared':False,'equipped':False,'enabled':True,'source':{'synthetic':True}}
                if typ=='effect':entry['data']['duration']={'type':'permanent','value':0}
                data[paths[typ]].append(entry)
                if name=='Élan':identifiers[typ]=entry['id']
        native(page,'const view=await api.actors.sheet(args.id);return await api.actors.saveSheet({actorId:args.id,name:view.name,version:view.version,sheetVersion:view.sheetVersion,data:args.data});',{'id':seed['actor'],'data':data})
        original=native(page,'return await api.actors.sheet(args);',seed['actor'])
        copies={'rulesEdition':'2014','abilities':{'str':{'score':14}},**{path:[entry for entry in data[paths[typ]] if entry['type']==typ] for typ,path in OWNED.items()}}
        monster=native(page,"return (await api.actors.create({name:'Owned copies',type:'monster',data:args})).id;",copies)
        kept=native(page,'return await api.actors.sheet(args);',monster)
        for locale in ['en','pt-BR','es']:
            set_locale(page,locale,seed['campaign'])
            page.evaluate('id=>window.gravewrightActors.open(id)',seed['actor'])
            window=page.locator('.actor-directory__sheet[data-actor-id="'+seed['actor']+'"]')
            sheet=window.locator('.gw5-sheet');expect(sheet).to_be_visible(timeout=30000)
            show(sheet,'edit')
            for tab in ['spells','inventory','features','effects']:
                sheet.locator('[data-gw5-tab="'+tab+'"]').click()
                sheet.locator('[data-gw5-key="sort-'+tab+'"]').select_option('name')
                for group in sheet.locator('.gw5-group').all():compare_names(page,group.locator('.gw5-line-name>span').all_text_contents(),locale)
            window.locator('[data-window=close]').first.click();expect(window).to_have_count(0)
            # A monster's own copies open the item editor over its sheet.
            page.evaluate('id=>window.gravewrightActors.open(id)',monster)
            window=page.locator('.actor-directory__sheet[data-actor-id="'+monster+'"]')
            sheet=window.locator('.gw5-sheet');expect(sheet).to_be_visible(timeout=30000);show(sheet,'edit')
            for typ in OWNED:
                opener=pencil(page,sheet,identifiers[typ],messages[locale]['edit']);opener.click()
                modal=page.locator('.gw5-embedded-editor');expect(modal).to_be_visible()
                editor=modal.locator('.gw5-item-editor')
                for view in [{'width':1366,'height':768},{'width':390,'height':844}]:
                    page.set_viewport_size(view);page.wait_for_timeout(300)
                    metrics=editor.evaluate(MEASURE);record={'kind':'owned','type':typ,'locale':locale,'viewport':view,'tab':'edit','window':window_metrics(modal),**metrics};records.append(record)
                    assert_layout(record)
                    if locale=='pt-BR':modal.screenshot(path=str(args.output/f'owned-{typ}-{view["width"]}.png'))
                page.set_viewport_size({'width':1366,'height':768})
                page.keyboard.press('Escape');expect(modal).to_have_count(0)
                window.locator('[data-window-action=reset]').click();page.wait_for_timeout(300)
                pencil(page,sheet,identifiers[typ],messages[locale]['edit']).click();expect(modal).to_be_visible();page.keyboard.press('Escape');expect(modal).to_have_count(0)
                expect(pencil(page,sheet,identifiers[typ],messages[locale]['edit'])).to_be_focused()
            window.locator('[data-window=close]').first.click();expect(window).to_have_count(0)
        for actor,before in [(seed['actor'],original),(monster,kept)]:
            final=native(page,'return await api.actors.sheet(args);',actor)
            assert final['data']==before['data'],'Opening, reading and sorting must not rewrite stored item order or metadata.'
            assert final['version']==before['version'] and final['sheetVersion']==before['sheetVersion']
        # Persist an owned weapon ability through the visible form and reopen.
        page.evaluate('id=>window.gravewrightActors.open(id)',monster)
        sheet=page.locator('.actor-directory__sheet .gw5-sheet');expect(sheet).to_be_visible();show(sheet,'edit')
        pencil(page,sheet,identifiers['weapon'],messages['es']['edit']).click()
        modal=page.locator('.gw5-embedded-editor')
        modal.locator('[data-gw5-path="sheet.attack_ability"]').select_option('dex')
        expect(modal.locator('.gw5-save-status').last).to_have_attribute('data-state','saved')
        modal.get_by_role('button',name=messages['es']['done'],exact=True).click();expect(modal).to_have_count(0)
        entry=next(entry for entry in native(page,'return await api.actors.sheet(args);',monster)['data']['attacks'] if entry['id']==identifiers['weapon'])
        assert entry['data']['attack_ability']=='dex' and entry['source']=={'synthetic':True}
        pencil(page,sheet,identifiers['weapon'],messages['es']['edit']).click()
        expect(page.locator('.gw5-embedded-editor [data-gw5-path="sheet.attack_ability"]').first).to_have_value('dex')
        page.keyboard.press('Escape');expect(page.locator('.gw5-embedded-editor')).to_have_count(0)
        page.locator('.actor-directory__sheet [data-window=close]').first.click()
        # All item types remain readable and immutable for an observer.
        documents=[]
        for typ in TYPES:
            data=sample_data('2014','long');data['privateReviewMarker']='Preserve Unicode: Ação / Élan'
            if typ=='effect':data['duration']={'type':'permanent','value':0}
            result=native(page,'return await api.items.create(args);',{'name':'Observer '+typ,'type':typ,'data':data,'permissions':{'default':'read'}})
            documents.append({'id':result['id'],'type':typ,'before':native(page,'return await api.items.get(args);',result['id'])})
        reader=browser.new_context(viewport={'width':1366,'height':768});reader.add_cookies([{**seed['sessions']['reader'],'url':base}])
        readpage=reader.new_page();readpage.on('pageerror',lambda error:errors.append(str(error)))
        keep_entry_closed(readpage);readpage.goto(base+'/game/'+seed['campaign']);readpage.wait_for_function('!!window.gravewrightItems')
        for view in [{'width':1366,'height':768},{'width':390,'height':844}]:
            readpage.set_viewport_size(view)
            for document in documents:
                readpage.evaluate('id=>window.gravewrightItems.open(id)',document['id'])
                window=readpage.locator('.item-sheet[data-item-id="'+document['id']+'"]');editor=window.locator('.gw5-item-editor');expect(editor).to_be_visible(timeout=30000)
                expect(editor.locator('[data-gw5-item-edit]')).to_have_count(0);expect(editor.locator('input,select,textarea')).to_have_count(0)
                readpage.wait_for_timeout(200)
                metrics=editor.evaluate(MEASURE);record={'kind':'observer','type':document['type'],'viewport':view,'tab':'read','window':window_metrics(window),**metrics};records.append(record)
                assert_layout(record)
                window.screenshot(path=str(args.output/f'read-{document["type"]}-{view["width"]}.png'))
                window.locator('header [data-close]').first.click();expect(window).to_have_count(0)
        for document in documents:
            assert native(page,'return await api.items.get(args);',document['id'])==document['before']
        reader.close();context.close();browser.close()
    archive_hashes={path.name:hashlib.sha256(path.read_bytes()).hexdigest() for path in sorted((Path(seed['fixture'])/'modules/archives').glob('*.zip'))}
    report={'package':seed['package'],'host':seed['host'],'archiveSha256':archive_hashes,'checks':len(records),'pageErrors':errors,'records':records,'itemOrderUnchanged':True,'ownedAbilityAutosave':True,'observerDataUnchanged':True,'focusRestored':True,'locales':['en','pt-BR','es']}
    (args.output/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    assert not errors,errors
    print(json.dumps({key:value for key,value in report.items() if key!='records'}),flush=True)


if __name__=='__main__':main()
