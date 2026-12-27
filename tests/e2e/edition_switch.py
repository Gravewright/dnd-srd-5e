"""Table-wide edition switching on an explicitly disposable native fixture."""
import argparse
import json
from pathlib import Path
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect
from character_sources import enter, settings, save_settings, close_settings, close_house, ready
from i18n import native, set_language, CATALOGS
from waiting import until

parser=argparse.ArgumentParser()
parser.add_argument('--seed',type=Path,required=True)
parser.add_argument('--output',type=Path,required=True)
args=parser.parse_args()
seed=json.loads(args.seed.read_text());assert seed['kind']=='dnd-isolated-review'
args.output.mkdir(parents=True,exist_ok=True)
report={'switches':[],'errors':[]}
with sync_playwright() as pw:
    browser=pw.chromium.launch(args=['--no-sandbox'])
    gm,page=enter(browser,seed)
    observer,other=enter(browser,seed)
    for tab in (page,other):tab.on('pageerror',lambda error:report['errors'].append(str(error)))
    def state(tab):
        return native(tab,'return {actors:await api.actors.state(),items:await api.items.state(),packs:await api.compendiums.state(),tokens:await api.tokens.state({mapId:args})};',seed['scene'])
    def open_actor(tab,actor_id):
        close_house(tab)
        name=native(tab,'return (await api.actors.sheet(args)).name;',actor_id)
        tab.evaluate('()=>window.gravewrightActors.showDirectory()')
        row=tab.locator('#actors-panel .actor-directory__actor').filter(has=tab.get_by_text(name,exact=True))
        expect(row).to_have_count(1,timeout=20000)
        row.click()
        sheet=tab.locator(f'.actor-directory__sheet[data-actor-id="{actor_id}"] .gw5-sheet')
        expect(sheet).to_be_visible(timeout=20000)
        tab.evaluate('()=>window.gravewrightActors.toggle()')
        return sheet
    def switch(edition):
        for close in page.locator('.actor-directory__sheet [data-window=close]').all():close.click()
        modal=settings(page)
        expect(modal.locator('[name=edition]')).to_have_count(1)
        modal.locator('[name=edition]').select_option(edition)
        save_settings(modal)
        close_house(page)
        for tab in (page,other):
            until(tab, '''async edition=>{const s=await window.gravewright.compendiums.state();return s.packs.length>0&&s.packs.every(p=>!p.variant||p.variant===edition)&&s.packs.every(p=>p.entries.every(e=>!e.variant||e.variant===edition));}''',arg=edition,timeout=30000)
        report['switches'].append(edition)
        print('Switched to '+edition,flush=True)
    try:
        set_language(page,'en',seed['campaign']);ready(page)
        set_language(other,'en',seed['campaign']);ready(other)
        switch('2014')
        print('Initial edition verified',flush=True)
        before=native(page,'return await api.actors.sheet(args);',seed['actor'])
        initial=state(page)
        assert len(initial['packs']['packs'])==11
        assert all(pack.get('variant')=='2014' for pack in initial['packs']['packs'])
        pack=next(pack for pack in initial['packs']['packs'] if pack['entries'][0]['kind']=='item')
        old_ref={'packId':pack['id'],'id':pack['entries'][0]['id']}
        old_item=native(page,"return await api.items.create({name:'Synthetic edition2014',type:'equipment',data:{rulesEdition:'2014',description:'Preserved synthetic item'}});")
        mixed=native(page,"""return await api.actors.create({name:'Synthetic mixed inventory '+args,type:'character',data:{rulesEdition:'2014',weapons:[{id:'active-weapon',name:'Visible synthetic weapon',type:'weapon',data:{rulesEdition:'2014'}},{id:'hidden-weapon',name:'Hidden synthetic weapon',type:'weapon',data:{rulesEdition:'2024'}}],effects:[{id:'hidden-effect',name:'Hidden synthetic effect',type:'effect',enabled:true,data:{rulesEdition:'2024',concentration:true}}]}});""",uuid4().hex[:8])
        mixed_before=native(page,'return await api.actors.sheet(args);',mixed['id'])
        mixed_sheet=open_actor(page,mixed['id'])
        expect(mixed_sheet.locator('.gw5-line-name').filter(has_text='Visible synthetic weapon')).to_be_visible()
        assert 'Hidden synthetic weapon' not in mixed_sheet.inner_text()
        mixed_sheet.locator('[data-gw5-tab=effects]').click()
        expect(mixed_sheet.locator('.gw5-line')).to_have_count(0)
        assert 'Hidden synthetic effect' not in mixed_sheet.inner_text()
        page.locator('.actor-directory__sheet [data-window=close]').click()
        mixed_after=native(page,'return await api.actors.sheet(args);',mixed['id'])
        assert mixed_before['data']==mixed_after['data']
        open_actor(other,seed['actor'])
        switch('2024')
        for tab in (page,other):
            current=state(tab)
            assert seed['actor'] not in [row['id'] for row in current['actors']['actors']]
            assert old_item['id'] not in [row['id'] for row in current['items']['items']]
            assert not {seed['linkedToken'],seed['snapshotToken'],seed['monsterToken']} & {row['id'] for row in current['tokens']['tokens']}
            blocked=native(tab,'''const denied=[];for(const [kind,id] of [['actor',args.actor],['item',args.item],['pack',args.ref]]){try{if(kind==='actor')await api.actors.sheet(id);else if(kind==='item')await api.items.get(id);else await api.compendiums.read(id);denied.push(false);}catch(error){denied.push(error.code==='not_found');}}return denied;''',{'actor':seed['actor'],'item':old_item['id'],'ref':old_ref})
            assert blocked==[True,True,True],blocked
        expect(other.locator('.actor-directory__sheet .gw5-sheet')).to_have_count(0,timeout=20000)
        current=state(page)
        assert all(pack.get('variant')=='2024' for pack in current['packs']['packs'])
        # A content add-on is optional here; when installed, its catalogs join their edition only.
        assert (len(current['packs']['packs'])>11)==bool(seed.get('content')),len(current['packs']['packs'])
        created=native(page,"return await api.actors.create({name:'Synthetic edition2024 '+args,type:'character',data:{notes:'Preserved 2024'}});",uuid4().hex[:8])
        newer=native(page,'return await api.actors.sheet(args);',created['id'])
        assert newer['data']['rulesEdition']=='2024'
        sheet=open_actor(page,created['id'])
        assert sheet.locator('[data-gw5-path="sheet.rulesEdition"]').count()==0
        sheet.locator('[data-gw5-tab=bio]').click()
        page.screenshot(path=str(args.output/'edition2024.png'))
        switch('2014')
        for tab in (page,other):
            current=state(tab)
            assert seed['actor'] in [row['id'] for row in current['actors']['actors']]
            assert created['id'] not in [row['id'] for row in current['actors']['actors']]
            assert old_item['id'] in [row['id'] for row in current['items']['items']]
            assert {seed['linkedToken'],seed['snapshotToken'],seed['monsterToken']} <= {row['id'] for row in current['tokens']['tokens']}
            assert len(current['packs']['packs'])==11
        restored=native(page,'return await api.actors.sheet(args);',seed['actor'])
        assert {k:restored[k] for k in ['data','version','sheetVersion']}=={k:before[k] for k in ['data','version','sheetVersion']}
        switch('2024')
        restored=native(page,'return await api.actors.sheet(args);',created['id'])
        assert {k:restored[k] for k in ['data','version','sheetVersion']}=={k:newer[k] for k in ['data','version','sheetVersion']}
        # Native customization uses the official language provider.
        for language in ['en','pt-BR','es']:
            set_language(page,language,seed['campaign']);ready(page)
            modal=settings(page)
            expect(modal.locator('[name=edition]')).to_have_value('2024')
            expect(modal.get_by_role('combobox',name=CATALOGS[language]['edition'],exact=True)).to_be_visible()
            expect(modal.locator('[data-character-source-group=srd][data-edition="2014"] small')).to_have_text(CATALOGS[language]['characterSources.otherEdition'].replace('{edition}','2014'))
            for width in [1440,390]:
                page.set_viewport_size({'width':width,'height':1000})
                modal.screenshot(path=str(args.output/f'{language}-edition-{width}.png'))
            close_settings(modal)
        page.set_viewport_size({'width':1440,'height':1000})
        set_language(page,'en',seed['campaign']);ready(page);switch('2014')
        assert not report['errors'],report['errors']
        report.update(status='passed',oldActorRestoredUnchanged=True,newActorRestoredUnchanged=True,contentAddonInstalled=bool(seed.get('content')),twoSessions=True)
        (args.output/'report.json').write_text(json.dumps(report,indent=2))
        print('Edition switching passed in two live sessions, including restoration of hidden documents.')
    except Exception:
        page.screenshot(path=str(args.output/'failure.png'))
        (args.output/'failure.json').write_text(json.dumps({'report':report,'text':page.locator('body').inner_text()},indent=2))
        raise
    finally:
        gm.close();observer.close();browser.close()
