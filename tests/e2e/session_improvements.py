"""Exercise session improvements on an explicitly disposable review fixture."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

from waiting import close_window

parser=argparse.ArgumentParser()
parser.add_argument('--seed',required=True,type=Path)
parser.add_argument('--output',required=True,type=Path)
args=parser.parse_args()
seed=json.loads(args.seed.read_text())
assert seed.get('kind')=='dnd-isolated-review'
args.output.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch(args=['--no-sandbox'])
    context=browser.new_context(viewport={'width':1440,'height':1000})
    context.add_cookies([{**seed['sessions']['gm'],'url':seed['base']}])
    page=context.new_page();errors=[];requests=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    def record(request):
        if request.method=='POST' and '/modules/' in request.url:
            try:requests.append(request.post_data_json)
            except Exception:pass
    page.on('request',record)
    page.goto(seed['base']+'/game/'+seed['campaign'])
    page.wait_for_function('!!window.gravewright && !!window.gravewrightActors')
    page.wait_for_selector('[data-onboarding-ready=true]')
    entry=page.locator('.entry-preferences-modal')
    if entry.count():entry.get_by_role('button',name='Cancel',exact=True).click()
    else:
        buttons=page.get_by_role('button',name='Cancel',exact=True)
        if buttons.count():buttons.last.click()
    # A synthetic weapon avoids publishing/private campaign fixtures.
    page.evaluate('''async id=>{const api=window.gravewright,view=await api.actors.sheet(id);await api.actors.saveSheet({actorId:id,name:view.name,version:view.version,sheetVersion:view.sheetVersion,data:{rulesEdition:'2014',level:1,bars:{bar_1:{value:20,max:20},bar_2:{value:0,max:0}},abilities:{dex:{score:16}},conditions:[],effects:[],weapons:[{id:'session-sword',name:'Session sword',type:'weapon',data:{damage:'1d6',attack_ability:'str',proficient:true}}]}});}''',seed['actor'])
    page.evaluate('id=>window.gravewrightActors.open(id)',seed['actor'])
    sheet=page.locator('.actor-directory__sheet .gw5-sheet');expect(sheet).to_be_visible(timeout=30000)
    initial=page.evaluate('async id=>await window.gravewright.actors.sheet(id)',seed['actor'])
    requests.clear()
    sheet.locator('[data-gw5-key=check-str]').click()
    roll=page.locator('.gw5-roll-modal');expect(roll).to_be_visible()
    expect(roll.locator('.gw5-roll-modes button')).to_have_count(3)
    expect(roll.locator('.gw5-roll-formula')).to_contain_text('1d20')
    roll.screenshot(path=str(args.output/'roll.png'))
    roll.get_by_role('button',name='Roll',exact=True).click()
    expect(roll).to_have_count(0,timeout=20000)
    after=page.evaluate('async id=>await window.gravewright.actors.sheet(id)',seed['actor'])
    assert initial['sheetVersion']==after['sheetVersion'],'A stateless ability roll wrote the sheet'
    assert not [r for r in requests if r.get('domain')=='actors' and r.get('method') in ('saveSheet','sheet.save')]
    # Sheet access to ready effects uses current host permissions.
    sheet.locator('[data-gw5-tab=effects]').click()
    sheet.get_by_role('button',name='Effects and conditions',exact=True).click()
    effects=page.locator('.gw5-effect-presets-modal');expect(effects).to_be_visible()
    expect(effects.locator('[data-gw5-preset-condition=poisoned]')).to_be_enabled(timeout=15000)
    effects.locator('[data-gw5-preset-condition=poisoned]').check()
    expect(effects.locator('[data-gw5-preset-condition=poisoned]')).to_be_enabled(timeout=15000)
    effects.get_by_role('button',name='Apply Bless',exact=True).click()
    expect(effects.get_by_role('button',name='Remove Bless',exact=True)).to_be_enabled(timeout=15000)
    effects.screenshot(path=str(args.output/'effects.png'))
    effects.get_by_role('button',name='Close',exact=True).last.click()
    data=page.evaluate('async id=>(await window.gravewright.actors.sheet(id)).data',seed['actor'])
    assert 'poisoned' in data['conditions']
    assert any(e.get('data',{}).get('modifiers') for e in data['effects'])
    # Characters take new entries from approved compendiums only; a library class changes nothing.
    item=page.evaluate('''async()=>window.gravewright.items.create({name:'Session class',type:'class',data:{identifier:'session-class',hit_die:'d8',advancement:[{id:'hit-points',type:'HitPoints',level:0,configuration:{}}]}})''')
    before_drop=page.evaluate('async id=>await window.gravewright.actors.sheet(id)',seed['actor'])
    transfer=page.evaluate_handle('''ref=>{const d=new DataTransfer();d.setData('application/x-gravewright-item',JSON.stringify(ref));return d;}''',{'id':item['id'],'tableId':seed['campaign']})
    notice=sheet.locator('.gw5-save-status, [role=status], [role=alert]');before_notice=notice.all_inner_texts()
    sheet.dispatch_event('drop',{'dataTransfer':transfer});transfer.dispose()
    page.wait_for_function('([root,before])=>JSON.stringify([...root.querySelectorAll(".gw5-save-status, [role=status], [role=alert]")].map(n=>n.innerText))!==JSON.stringify(before)',arg=[sheet.element_handle(),before_notice],timeout=20000)
    refused=[text for text in notice.all_inner_texts() if text not in before_notice]
    assert refused,'The refusal must be visible';print('Library class refused:',refused)
    expect(page.locator('.gw5-advancement-modal')).to_have_count(0)
    after_drop=page.evaluate('async id=>await window.gravewright.actors.sheet(id)',seed['actor'])
    assert after_drop['sheetVersion']==before_drop['sheetVersion'] and after_drop['data']==before_drop['data']
    # Activity survives closing its originating sheet and a browser reload.
    sheet.locator('[data-gw5-tab=main]').click()
    sheet.locator('[data-entry-id=session-sword] .gw5-line-name').click()
    activity=page.locator('.gw5-activity-modal');expect(activity).to_be_visible()
    activity.get_by_role('button',name='Use',exact=True).click()
    expect(activity.get_by_role('button',name='Attack',exact=True)).to_be_enabled(timeout=20000)
    activity.get_by_role('button',name='Attack',exact=True).click()
    expect(activity.get_by_role('button',name='Attack',exact=True)).to_have_count(0,timeout=20000)
    activity.get_by_role('button',name='Damage',exact=True).click()
    expect(activity.get_by_role('button',name='Damage',exact=True)).to_have_count(0,timeout=20000)
    activity.screenshot(path=str(args.output/'activity.png'))
    close_window(activity)
    page.locator('.actor-directory__sheet [data-window=close]').click()
    page.reload();page.wait_for_function('!!window.gravewright');page.wait_for_selector('[data-onboarding-ready=true]')
    if page.locator('.entry-preferences-modal').count():page.locator('.entry-preferences-modal').get_by_role('button',name='Cancel',exact=True).click()
    # The chat message of an unfinished action keeps its continuation control.
    resume=page.locator('#chat-panel .gw5-chat-actions button').filter(has_text='Continue action').last
    if not resume.is_visible():page.get_by_role('button',name='Chat',exact=True).click()
    expect(resume).to_be_visible(timeout=20000);resume.click()
    resumed=page.locator('.gw5-activity-modal').last
    expect(resumed.locator('.gw5-activity-results dd')).to_have_count(2,timeout=20000)
    damage_total=int(resumed.locator('.gw5-activity-results dd').nth(1).inner_text().split(' · ')[0])
    target=resumed.locator('.gw5-activity-target').filter(has=page.get_by_text('Monster',exact=True))
    before_target=page.evaluate('async id=>(await window.gravewright.actors.sheet(id)).data.bars.bar_1.value',seed['monster'])
    target.get_by_label('Amount',exact=True).select_option('0.5')
    target.get_by_role('button',name='Apply',exact=True).click()
    expect(target.get_by_role('button',name='Apply',exact=True)).to_have_count(0,timeout=20000)
    after_target=page.evaluate('async id=>(await window.gravewright.actors.sheet(id)).data.bars.bar_1.value',seed['monster'])
    assert after_target==max(0,before_target-damage_total//2)
    assert not errors,errors
    (args.output/'report.json').write_text(json.dumps({'statelessRollSheetWrites':0,'activityRecovered':True,'targetDamageAppliedOnce':True,'libraryClassRefused':True,'browserErrors':errors},indent=2)+'\n')
    browser.close()
