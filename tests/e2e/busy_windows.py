"""A rest and a condition being saved keep their window open on a disposable review fixture."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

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
    page=context.new_page();errors=[];held=[];holding=False
    page.on('pageerror',lambda e:errors.append(str(e)))
    def writes(route):
        request=route.request
        if holding and request.method=='POST' and '"data"' in (request.post_data or ''):held.append(route)
        else:route.continue_()
    page.route('**/api/**',writes)
    page.goto(seed['base']+'/game/'+seed['campaign'])
    page.wait_for_function('!!window.gravewright && !!window.gravewrightActors')
    page.wait_for_selector('[data-onboarding-ready=true]')
    entry=page.locator('.entry-preferences-modal')
    if entry.count():entry.get_by_role('button',name='Cancel',exact=True).click()
    page.evaluate('''async id=>{const api=window.gravewright,view=await api.actors.sheet(id);await api.actors.saveSheet({actorId:id,name:view.name,version:view.version,sheetVersion:view.sheetVersion,data:{rulesEdition:'2014',level:1,conditions:[],effects:[],hpBaseMax:20,bars:{bar_1:{value:5,max:20}}}});}''',seed['actor'])
    page.evaluate('id=>window.gravewrightActors.open(id)',seed['actor'])
    sheet=page.locator('.actor-directory__sheet .gw5-sheet');expect(sheet).to_be_visible(timeout=30000)

    def stays_while_saving(window,start):
        global holding
        holding=True;start()
        for _ in range(100):
            if held:break
            page.wait_for_timeout(50)
        assert held,'Nothing was saved'
        frame=page.locator('.gw-module-window').filter(has=window)
        frame.locator('header [data-close]').click();page.keyboard.press('Escape')
        page.wait_for_timeout(200)
        expect(window).to_be_visible();expect(window).to_have_attribute('aria-busy','true')
        frame.screenshot(path=str(args.output/f'busy-{len(done)}.png'))
        holding=False
        while held:held.pop(0).continue_()
        done.append(1)

    done=[]
    sheet.locator('[data-gw5-rest=long]').locator('visible=true').first.click()
    rest=page.locator('.gw5-rest-modal');expect(rest).to_be_visible()
    stays_while_saving(rest,lambda:rest.locator('[data-gw5-rest-confirm]').click())
    expect(rest).to_have_count(0,timeout=15000);expect(sheet).to_be_visible()
    value=page.evaluate('async id=>(await window.gravewright.actors.sheet(id)).data.bars.bar_1.value',seed['actor'])
    assert value>5,value

    sheet.locator('[data-gw5-tab=effects]').click()
    sheet.get_by_role('button',name='Effects and conditions',exact=True).click()
    effects=page.locator('.gw5-effect-presets-modal');expect(effects).to_be_visible()
    poisoned=effects.locator('[data-gw5-preset-condition=poisoned]');expect(poisoned).to_be_enabled(timeout=15000)
    stays_while_saving(effects,lambda:poisoned.click())
    expect(poisoned).to_be_enabled(timeout=15000);expect(poisoned).to_be_checked()
    page.keyboard.press('Escape');expect(effects).to_have_count(0);expect(sheet).to_be_visible()
    assert not errors,errors
    print('ok');browser.close()
