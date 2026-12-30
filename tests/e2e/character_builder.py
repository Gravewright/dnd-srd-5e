"""Exercise character construction on an explicitly disposable review fixture."""
import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from waiting import close_window

from i18n import CATALOGS, set_language


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--seed', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    seed = json.loads(args.seed.read_text())
    assert seed.get('kind') == 'dnd-isolated-review', 'Use a disposable review fixture'
    args.output.mkdir(parents=True, exist_ok=True)
    messages = json.loads((Path(__file__).resolve().parents[2] / 'locales/en.json').read_text())
    errors = []
    failed_resources = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1440, 'height': 1000})
        context.add_cookies([{**seed['sessions']['gm'], 'url': seed['base']}])
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda message: errors.append(message.text) if message.type == 'error' and not message.text.startswith('Failed to load resource:') else None)
        page.on('response', lambda response: failed_resources.append({'status':response.status,'url':response.url}) if response.status >= 400 else None)
        page.set_default_timeout(20000)
        sheet = page.locator('.actor-directory__sheet .gw5-sheet')
        builder = page.locator('.gw5-character-builder')
        advancement = page.locator('.gw5-advancement-modal')

        def read(actor):
            return page.evaluate('async id=>await window.gravewright.actors.sheet(id)', actor)

        def open_actor(actor):
            close = page.locator('.actor-directory__sheet [data-window=close]')
            if close.count():
                close.click()
            page.evaluate('id=>window.gravewrightActors.open(id)', actor)
            expect(sheet).to_be_visible()

        def assert_unchanged(actor, before):
            after = read(actor)
            for key in ['name', 'data', 'version', 'sheetVersion']:
                assert after[key] == before[key], f'Cancelled workflow changed {key}'

        def screenshot(name, width=1440):
            page.set_viewport_size({'width': width, 'height': 1000 if width == 1440 else 844})
            page.screenshot(path=str(args.output / f'{name}-{width}.png'), full_page=True)

        def start_create():
            sheet.locator('[data-gw5-character-action=create]').click()
            page.locator('[data-gw5-creation=guided]').click()
            expect(builder.locator('select[name=builderSpecies]')).to_be_visible()
            values = builder.locator('[data-ability-score]').evaluate_all('(nodes)=>nodes.map(node=>Number(node.value))')
            assert sorted(values) == [8, 10, 12, 13, 14, 15]
            for key, name in [('builderSpecies', 'Human'), ('builderBackground', 'Acolyte'), ('builderClass', 'Fighter')]:
                select = builder.locator(f'select[name={key}]')
                options = select.locator('option').evaluate_all('(nodes)=>nodes.map(node=>({value:node.value,text:node.textContent}))')
                candidate = next((option for option in options if option['text'].split(' · ')[0] == name), None)
                assert candidate, f'{name} unavailable in default SRD: {[option["text"] for option in options]}'
                select.select_option(candidate['value'])
            builder.get_by_role('button', name=messages['builderContinue'], exact=True).click()

        def choose_benefits():
            # All inputs are public UI controls. The bounded loop follows new
            # choice pages (equipment, languages, traits), never planner internals.
            for _ in range(40):
                page.wait_for_function('''()=>Boolean(document.querySelector('.gw5-character-builder .gw5-builder-summary')||document.querySelector('.gw5-advancement-modal'))''')
                if builder.locator('.gw5-builder-summary').count():
                    return
                expect(advancement).to_be_visible()
                choices = advancement.locator('.gw5-advancement-choice')
                for index in range(choices.count()):
                    choice = choices.nth(index)
                    kind = choice.get_attribute('data-choice-kind')
                    if kind == 'HitPoints':
                        choice.get_by_role('button', name=messages['takeAverage'], exact=True).click()
                    elif choice.locator('.gw5-advancement-abilities input').count():
                        text = choice.locator('.gw5-advancement-hint').inner_text()
                        remaining = int(re.search(r'\d+', text).group())
                        inputs = choice.locator('.gw5-advancement-abilities input')
                        for slot in range(inputs.count()):
                            input_ = inputs.nth(slot)
                            amount = min(remaining, int(input_.get_attribute('max')))
                            input_.fill(str(amount)); remaining -= amount
                        assert remaining == 0
                    elif choice.locator('select').count():
                        select = choice.locator('select')
                        options = select.locator('option').evaluate_all('(nodes)=>nodes.filter(node=>node.value).map(node=>node.value)')
                        assert options, f'No choices in {choice.inner_text()}'
                        select.select_option('wealth' if 'wealth' in options else options[0])
                    elif choice.locator('input[type=checkbox]').count():
                        count = int(re.search(r'\d+', choice.locator('.gw5-advancement-hint').inner_text()).group())
                        inputs = choice.locator('input[type=checkbox]')
                        assert count <= inputs.count()
                        for slot in range(inputs.count()):
                            inputs.nth(slot).set_checked(slot < count)
                    elif choice.locator('input[type=number]').count():
                        input_ = choice.locator('input[type=number]')
                        input_.fill(input_.get_attribute('min') or '0')
                advancement.get_by_role('button', name=messages['applyAdvancement'], exact=True).click()
            raise AssertionError('Advancement did not reach review within 40 public choice pages')

        def apply_builder(actor, level):
            expect(builder.locator('.gw5-builder-summary')).to_be_visible()
            builder.get_by_role('button', name=messages['builderApply'], exact=True).click()
            expect(builder).to_have_count(0)
            expect(sheet.locator('.gw5-identity-line')).to_contain_text('Fighter')
            expect(sheet.locator('.gw5-identity-line')).to_contain_text(f'Fighter {level}')
            expect(sheet.locator('.gw5-save-status').last).to_have_attribute('data-state', 'saved')

        def start_level():
            sheet.locator('[data-gw5-character-action=level]').click()
            select = builder.locator('select[name=builderClass]')
            expect(select).to_be_visible()
            options = select.locator('option').evaluate_all('(nodes)=>nodes.map(node=>node.value).filter(value=>value.startsWith("existing:"))')
            assert len(options) == 1
            select.select_option(options[0])
            builder.get_by_role('button', name=messages['builderContinue'], exact=True).click()
            expect(advancement.locator('[data-choice-kind=HitPoints]')).to_be_visible()
            assert advancement.locator('[name=classLevel]').count() == 0, 'Level up must not expose arbitrary class levels'

        try:
            page.goto(seed['base'] + '/game/' + seed['campaign'])
            page.wait_for_function('!!window.gravewright && !!window.gravewrightActors')
            page.wait_for_selector('[data-onboarding-ready=true]')
            entry = page.locator('.entry-preferences-modal')
            if entry.count():
                entry.get_by_role('button', name='Cancel', exact=True).click()
            inherited = read(seed['actor'])
            open_actor(seed['actor'])
            expect(sheet.locator('[data-gw5-character-action=create]')).to_have_count(0)
            assert_unchanged(seed['actor'], inherited)
            actor = page.evaluate('''async()=> (await window.gravewright.actors.create({name:'Builder acceptance',type:'character',data:{}})).id''')
            open_actor(actor)
            initial = read(actor)
            assert initial['data'] == {'rulesEdition':'2014'}, 'Fresh fixture must have no fabricated advancement data'
            expect(sheet.locator('[data-gw5-character-action=create]')).to_be_enabled()
            expect(sheet.locator('[data-gw5-character-action=level]')).to_have_count(0)
            start_create(); choose_benefits()
            screenshot('creation-review')
            screenshot('creation-review', 390)
            builder.get_by_role('button', name=messages['cancel'], exact=True).click()
            expect(builder).to_have_count(0)
            assert_unchanged(actor, initial)
            page.set_viewport_size({'width': 1440, 'height': 1000})
            start_create(); choose_benefits(); apply_builder(actor, 1)
            created = read(actor)
            assert created['data']['race'] and created['data']['background']
            assert created['data']['bars']['bar_1']['value'] == created['data']['bars']['bar_1']['max'], 'New character starts at full HP'
            classes = [parent for parent in created['data']['advancementLedger']['parents'].values() if parent['type'] == 'class']
            assert len(classes) == 1 and classes[0]['classLevel'] == 1
            for kind in ['short', 'long']:
                sheet.locator(f'[data-gw5-rest={kind}]').click()
                rest = page.locator(f'.gw5-rest-modal[data-gw5-rest-modal={kind}]')
                expect(rest).to_be_visible()
                close_window(rest)
                expect(rest).to_have_count(0)
                assert_unchanged(actor, created)
            expect(sheet.locator('[data-gw5-character-action=create]')).to_have_count(0)
            for path in ['sheet.abilities.str.score', 'sheet.hp.max', 'sheet.saves.str.prof', 'sheet.skills.arcana.prof', 'sheet.skills.arcana.expert']:
                expect(sheet.locator(f'[data-gw5-path="{path}"]')).to_have_count(0)
            expect(sheet.locator('[data-gw5-key=hp]')).to_be_enabled()
            expect(sheet.get_by_role('button', name=messages['edit'], exact=True)).to_have_count(0)
            expect(sheet.get_by_role('button', name=messages['add'], exact=True)).to_have_count(0)
            sheet.locator('[data-gw5-tab=bio]').click()
            expect(sheet.locator('input, textarea')).to_have_count(0)
            sheet.locator('[data-gw5-edit-mode]').click()
            notes = sheet.locator('[data-gw5-path="sheet.notes"]'); expect(notes).to_be_enabled()
            notes.fill('Public synthetic biography for browser acceptance.')
            expect(sheet.locator('.gw5-save-status').last).to_have_attribute('data-state', 'saved')
            assert read(actor)['data']['notes'] == 'Public synthetic biography for browser acceptance.'
            sheet.locator('[data-gw5-edit-mode]').click()
            expect(sheet.locator('.gw5-bio-text')).to_contain_text(['Public synthetic biography'])
            sheet.locator('[data-gw5-tab=main]').click()
            before_level = read(actor)
            start_level()
            hp = advancement.locator('[data-choice-kind=HitPoints]')
            expect(hp.locator('.gw5-hp-actions button')).to_have_count(3)
            hp.get_by_role('button', name=messages['takeMaximum'], exact=True).click()
            maximum = int(hp.locator('input').get_attribute('max'))
            expect(hp.locator('input')).to_have_value(str(maximum))
            hp.get_by_role('button', name=messages['takeAverage'], exact=True).click()
            expect(hp.locator('input')).to_have_value(str(maximum // 2 + 1))
            hp.get_by_role('button', name=messages['rollHitPoints'], exact=True).click()
            expect(hp.get_by_role('button', name=messages['rollHitPoints'], exact=True)).to_be_enabled()
            assert 1 <= int(hp.locator('input').input_value()) <= maximum
            screenshot('level-hp')
            screenshot('level-hp', 390)
            choose_benefits()
            builder.get_by_role('button', name=messages['cancel'], exact=True).click()
            expect(builder).to_have_count(0)
            assert_unchanged(actor, before_level)
            page.set_viewport_size({'width': 1440, 'height': 1000})
            start_level(); choose_benefits(); apply_builder(actor, 2)
            leveled = read(actor)
            assert leveled['data']['hpBaseMax'] > before_level['data']['hpBaseMax']
            assert leveled['data']['notes'] == before_level['data']['notes']
            screenshot('character-complete')
            screenshot('character-complete', 390)
            assert_unchanged(seed['actor'], inherited)
            # Official account locale + Translator integration, without replacing
            # production catalogs or injecting a synthetic locale global.
            locale_actor = page.evaluate('''async()=> (await window.gravewright.actors.create({name:'Builder locale acceptance',type:'character',data:{}})).id''')
            for language in ('en', 'pt-BR', 'es'):
                labels = CATALOGS[language]
                set_language(page, language, seed['campaign'])
                page.wait_for_selector('[data-onboarding-ready=true]')
                entry = page.locator('.entry-preferences-modal')
                if entry.count():
                    entry.locator('[data-close]').click()
                open_actor(locale_actor)
                sheet.locator('[data-gw5-character-action=create]').click()
                page.locator('[data-gw5-creation=guided]').click()
                expect(builder.locator('select[name=builderSpecies]')).to_be_visible()
                expect(builder.locator('.gw5-builder-form')).to_contain_text(labels['builderSpecies'])
                expect(builder.locator('.gw5-builder-form')).to_contain_text(labels['builderBackground'])
                expect(builder.locator('.gw5-builder-abilities legend')).to_have_text(labels['builderAbilities'])
                expect(builder.get_by_role('button', name=labels['builderContinue'], exact=True)).to_be_visible()
                screenshot(f'{language}-builder-form', 1440)
                screenshot(f'{language}-builder-form', 390)
                builder.get_by_role('button', name=labels['cancel'], exact=True).click()
                assert read(locale_actor)['data'] == {'rulesEdition':'2014'}
            set_language(page, 'en', seed['campaign'])
            assert not errors, errors
            # The disposable scene has no rendered map tiles. Keep those 404s
            # in the report while rejecting any failed application request.
            unexpected = [failure for failure in failed_resources if failure['status'] != 404 or not re.search(r'/api/maps/[^/]+/tiles/', failure['url'])]
            assert not unexpected, unexpected
            (args.output / 'result.json').write_text(json.dumps({'status':'passed','actor':actor,'createdLevel':created['data']['level'],'finalLevel':leveled['data']['level'],'hpBefore':before_level['data']['hpBaseMax'],'hpAfter':leveled['data']['hpBaseMax'],'locales':['en','pt-BR','es'],'errors':errors,'failedResources':failed_resources}, indent=2))
            print('Character builder browser acceptance passed; creation/level cancellation preserved revisions and data.')
        except Exception:
            page.screenshot(path=str(args.output / 'failure.png'), full_page=True)
            (args.output / 'failure-state.json').write_text(json.dumps({'errors':errors,'failedResources':failed_resources,'visibleText':page.locator('body').inner_text()}, indent=2))
            raise
        finally:
            context.close();browser.close()


if __name__ == '__main__':
    main()
