"""Validate ability generation through public controls on a disposable fixture."""
import argparse
import json
import re
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from i18n import CATALOGS, set_language

ABILITIES = ('str', 'dex', 'con', 'int', 'wis', 'cha')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--seed', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    seed = json.loads(args.seed.read_text())
    assert seed.get('kind') == 'dnd-isolated-review', 'Use a disposable review fixture'
    args.output.mkdir(parents=True, exist_ok=True)
    messages = CATALOGS['en']
    errors, failed_resources, dice_calls = [], [], []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1440, 'height': 1000})
        context.add_cookies([{**seed['sessions']['gm'], 'url': seed['base']}])
        page = context.new_page()
        page.set_default_timeout(30000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda message: errors.append(message.text) if message.type == 'error' and not message.text.startswith('Failed to load resource:') else None)

        def response_received(response):
            if response.status >= 400:
                failed_resources.append({'status': response.status, 'url': response.url})
            if response.request.method != 'POST':
                return
            try:
                request = response.request.post_data_json
            except (ValueError, TypeError):
                return
            if isinstance(request, dict) and request.get('domain') == 'dice' and request.get('method') == 'roll':
                envelope = response.json()
                dice_calls.append({'request': request, 'status': response.status, 'message': envelope.get('value', envelope)})

        page.on('response', response_received)
        sheet = page.locator('.actor-directory__sheet .gw5-sheet')
        builder = page.locator('.gw5-character-builder')
        advancement = page.locator('.gw5-advancement-modal')
        method = builder.locator('select[name=abilityMethod]')

        def read(actor):
            return page.evaluate('async id=>await window.gravewright.actors.sheet(id)', actor)

        def open_actor(actor):
            close = page.locator('.actor-directory__sheet [data-window=close]')
            if close.count():
                close.click()
                expect(page.locator('.actor-directory__sheet')).to_have_count(0)
            name = read(actor)['name']
            page.evaluate('()=>window.gravewrightActors.showDirectory()')
            entry = page.locator('#actors-panel .actor-directory__actor').filter(has=page.get_by_text(name, exact=True))
            expect(entry).to_be_visible(timeout=30000)
            entry.click()
            expect(sheet).to_be_visible(timeout=30000)
            page.evaluate('()=>window.gravewrightActors.toggle()')

        def start_create():
            sheet.locator('[data-gw5-character-action=create]').click()
            page.locator('[data-gw5-creation=guided]').click()
            expect(method).to_be_visible()
            for key, name in [('builderSpecies', 'Human'), ('builderBackground', 'Acolyte'), ('builderClass', 'Fighter')]:
                select = builder.locator(f'select[name={key}]')
                options = select.locator('option').evaluate_all('(nodes)=>nodes.map(node=>({value:node.value,text:node.textContent}))')
                candidate = next((option for option in options if option['text'].split(' · ')[0] == name), None)
                assert candidate, f'{name} is not in the default SRD sources'
                select.select_option(candidate['value'])

        def next_button():
            return builder.get_by_role('button', name=messages['builderContinue'], exact=True)

        def values():
            return builder.locator('[data-ability-score]').evaluate_all('(nodes)=>nodes.map(node=>node.value===""?null:Number(node.value))')

        def fill(scores):
            for ability, score in zip(ABILITIES, scores):
                builder.locator(f'[data-ability-score][name={ability}]').fill(str(score))

        def assert_unchanged(actor, before):
            after = read(actor)
            for key in ('name', 'data', 'version', 'sheetVersion'):
                assert after[key] == before[key], f'Unconfirmed builder changed {key}'

        def cancel(actor, before):
            builder.get_by_role('button', name=messages['cancel'], exact=True).click()
            expect(builder).to_have_count(0)
            assert_unchanged(actor, before)

        def choose_benefits():
            for _ in range(40):
                page.wait_for_function("()=>Boolean(document.querySelector('.gw5-character-builder .gw5-builder-summary')||document.querySelector('.gw5-advancement-modal'))")
                if builder.locator('.gw5-builder-summary').count():
                    return
                expect(advancement).to_be_visible()
                choices = advancement.locator('.gw5-advancement-choice')
                for index in range(choices.count()):
                    choice = choices.nth(index)
                    if choice.get_attribute('data-choice-kind') == 'HitPoints':
                        choice.get_by_role('button', name=messages['takeAverage'], exact=True).click()
                    elif choice.locator('.gw5-advancement-abilities input').count():
                        remaining = int(re.search(r'\d+', choice.locator('.gw5-advancement-hint').inner_text()).group())
                        inputs = choice.locator('.gw5-advancement-abilities input')
                        for slot in range(inputs.count()):
                            control = inputs.nth(slot)
                            amount = min(remaining, int(control.get_attribute('max')))
                            control.fill(str(amount))
                            remaining -= amount
                        assert remaining == 0
                    elif choice.locator('select').count():
                        select = choice.locator('select')
                        options = select.locator('option').evaluate_all('(nodes)=>nodes.filter(node=>node.value).map(node=>node.value)')
                        assert options
                        select.select_option('wealth' if 'wealth' in options else options[0])
                    elif choice.locator('input[type=checkbox]').count():
                        count = int(re.search(r'\d+', choice.locator('.gw5-advancement-hint').inner_text()).group())
                        inputs = choice.locator('input[type=checkbox]')
                        assert count <= inputs.count()
                        for slot in range(inputs.count()):
                            inputs.nth(slot).set_checked(slot < count)
                    elif choice.locator('input[type=number]').count():
                        control = choice.locator('input[type=number]')
                        control.fill(control.get_attribute('min') or '0')
                advancement.get_by_role('button', name=messages['applyAdvancement'], exact=True).click()
            raise AssertionError('Choice pages did not reach review')

        def assert_no_overflow():
            for box in [builder, builder.locator('.gw5-builder-abilities')]:
                dimensions = box.evaluate('''el=>({width:el.clientWidth,scroll:el.scrollWidth,
                    left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,
                    viewport:el.ownerDocument.defaultView.innerWidth})''')
                assert dimensions['scroll'] <= dimensions['width'] + 2, dimensions
                assert dimensions['left'] >= -2 and dimensions['right'] <= dimensions['viewport'] + 2, dimensions

        try:
            page.goto(seed['base'] + '/game/' + seed['campaign'])
            page.wait_for_function('!!window.gravewright && !!window.gravewrightActors')
            page.wait_for_selector('[data-onboarding-ready=true]')
            entry = page.locator('.entry-preferences-modal')
            if entry.count():
                entry.locator('[data-close]').click()
            inherited = read(seed['actor'])
            actor = page.evaluate("async name=> (await window.gravewright.actors.create({name,type:'character',data:{}})).id", 'Ability generation ' + str(uuid4()))
            open_actor(actor)
            initial = read(actor)
            assert initial['data'] == {'rulesEdition':'2014'}
            start_create()
            expect(method).to_have_value('standard')
            assert sorted(values()) == [8, 10, 12, 13, 14, 15]
            expect(next_button()).to_be_enabled()
            print('Standard array controls ready.', flush=True)
            builder.locator('[data-ability-score][name=str]').select_option('14')
            expect(next_button()).to_be_disabled()
            builder.locator('[data-ability-score][name=str]').select_option('15')
            expect(next_button()).to_be_enabled()

            method.select_option('manual')
            manual = [16, 16, 14, 12, 10, 8]
            fill(manual)
            expect(next_button()).to_be_enabled()
            strength = builder.locator('[data-ability-score][name=str]')
            for invalid in ('', '10.5', '0', '31'):
                strength.fill(invalid)
                expect(next_button()).to_be_disabled()
            strength.fill('16')
            expect(next_button()).to_be_enabled()

            method.select_option('pointBuy')
            counter = builder.locator('.gw5-builder-points')
            assert values() == [8] * 6
            expect(counter).to_contain_text('27')
            expect(next_button()).to_be_disabled()
            fill([15] * 6)
            expect(counter).to_contain_text('-27')
            expect(next_button()).to_be_disabled()
            point_buy = [15, 15, 15, 8, 8, 8]
            fill(point_buy)
            expect(counter).to_have_attribute('data-complete', 'true')
            expect(next_button()).to_be_enabled()
            builder.locator('[data-ability-score][name=str]').fill('14')
            expect(counter).to_have_attribute('data-complete', 'false')
            expect(next_button()).to_be_disabled()
            builder.locator('[data-ability-score][name=str]').fill('15')
            method.select_option('manual')
            assert values() == manual
            method.select_option('pointBuy')
            assert values() == point_buy

            print('Manual and point-buy validation passed.', flush=True)
            method.select_option('rolled')
            expect(next_button()).to_be_disabled()
            builder.get_by_role('button', name=messages['builderRollAbilities'], exact=True).click()
            expect(builder.get_by_role('button', name=messages['builderRerollAbilities'], exact=True)).to_be_enabled()
            rolled = values()
            assert len(rolled) == 6 and all(isinstance(score, int) and 3 <= score <= 18 for score in rolled), rolled
            # One request rolls the six scores together.
            assert len(dice_calls) == 1 and dice_calls[0]['request']['payload']['repeat'] == 6, dice_calls
            message = dice_calls[0]['message']
            assert dice_calls[0]['request'].get('requestId') and dice_calls[0]['status'] == 200 and message['visibility'] == 'public', dice_calls
            assert message['roll']['expression'] == '4d6kh3' and len(message['roll']['batch']) == 6, message
            rolled_totals = [entry['result']['value']['value'] for entry in message['roll']['batch']]
            assert sorted(rolled) == sorted(rolled_totals), (rolled, rolled_totals)
            expect(next_button()).to_be_enabled()
            if len(set(rolled)) > 1:
                alternate = next(score for score in rolled if score != rolled[0])
                builder.locator('[data-ability-score][name=str]').select_option(str(alternate))
                expect(next_button()).to_be_disabled()
                builder.locator('[data-ability-score][name=str]').select_option(str(rolled[0]))
            method.select_option('manual')
            assert values() == manual
            method.select_option('rolled')
            assert values() == rolled
            assert_unchanged(actor, initial)
            next_button().click()
            choose_benefits()
            assert_unchanged(actor, initial)
            cancel(actor, initial)
            history = page.evaluate('async()=>await window.gravewright.chat.history()')
            chat = history.get('messages', []) if isinstance(history, dict) else history
            chat_ids = {message['id'] for message in chat}
            assert all(call['message']['id'] in chat_ids for call in dice_calls), 'Cancelled creation must retain native chat rolls'

            print('Native rolls and cancellation passed.', flush=True)

            # A GM-provided array is accepted independently of standard/point-buy rules.
            start_create()
            method.select_option('manual')
            fill(manual)
            next_button().click()
            choose_benefits()
            cancel(actor, initial)

            # Complete point buy through actual origin choices, final review and persistence.
            start_create()
            method.select_option('pointBuy')
            fill(point_buy)
            next_button().click()
            choose_benefits()
            assert_unchanged(actor, initial)
            with page.expect_response(lambda response: response.request.method == 'POST' and isinstance(response.request.post_data_json, dict) and response.request.post_data_json.get('domain') == 'actors' and response.request.post_data_json.get('method') == 'saveSheet') as saved_response:
                builder.get_by_role('button', name=messages['builderApply'], exact=True).click()
            assert saved_response.value.ok, saved_response.value.status
            expect(builder).to_have_count(0)
            expect(sheet.locator('.gw5-identity-line')).to_contain_text('Fighter')
            expect(sheet.locator('.gw5-save-status').last).to_have_attribute('data-state', 'saved')
            created = read(actor)
            scores = [created['data']['abilities'][ability]['score'] for ability in ABILITIES]
            assert scores == [score + 1 for score in point_buy], ('Human origin bonuses must apply after base point buy', scores)
            assert created['data']['level'] == 1
            open_actor(actor)
            assert read(actor)['data']['abilities'] == created['data']['abilities']
            assert_unchanged(seed['actor'], inherited)

            print('Point-buy creation persisted with origin bonuses.', flush=True)
            locale_actor = page.evaluate("async name=> (await window.gravewright.actors.create({name,type:'character',data:{}})).id", 'Ability locale ' + str(uuid4()))
            for language in ('en', 'pt-BR', 'es'):
                labels = CATALOGS[language]
                page.set_viewport_size({'width': 1440, 'height': 1000})
                set_language(page, language, seed['campaign'])
                page.wait_for_selector('[data-onboarding-ready=true]')
                entry = page.locator('.entry-preferences-modal')
                if entry.count():
                    entry.locator('[data-close]').click()
                open_actor(locale_actor)
                sheet.locator('[data-gw5-character-action=create]').click()
                page.locator('[data-gw5-creation=guided]').click()
                expect(method).to_be_visible()
                expect(builder.locator('.gw5-builder-abilities legend')).to_have_text(labels['builderAbilities'])
                for value, key in [('standard', 'builderMethodStandard'), ('rolled', 'builderMethodRolled'), ('manual', 'builderMethodManual'), ('pointBuy', 'builderMethodPointBuy')]:
                    expect(method.locator(f'option[value={value}]')).to_have_text(labels[key])
                    method.select_option(value)
                    if value == 'rolled':
                        expect(builder.get_by_role('button', name=labels['builderRollAbilities'], exact=True)).to_be_visible()
                    for width in (1440, 390):
                        page.set_viewport_size({'width': width, 'height': 1000 if width == 1440 else 844})
                        page.locator('.gw-module-window [data-frame-action=reset]').click()
                        builder.locator('.gw5-builder-abilities').scroll_into_view_if_needed()
                        assert_no_overflow()
                        page.screenshot(path=str(args.output / f'{language}-{value}-{width}.png'), full_page=True)
                builder.get_by_role('button', name=labels['cancel'], exact=True).click()
                assert read(locale_actor)['data'] == {'rulesEdition':'2014'}
            set_language(page, 'en', seed['campaign'])
            unexpected = [failure for failure in failed_resources if failure['status'] != 404 or not re.search(r'/api/maps/[^/]+/tiles/', failure['url'])]
            assert not errors, errors
            assert not unexpected, unexpected
            report = {'status': 'passed', 'actor': actor, 'methods': ['standard', 'rolled', 'manual', 'pointBuy'], 'rolledScores': rolled, 'rollRequestIds': [call['request'].get('requestId') for call in dice_calls], 'rollMessageIds': [call['message']['id'] for call in dice_calls], 'pointBuyBase': point_buy, 'persistedScoresAfterHuman': scores, 'locales': ['en', 'pt-BR', 'es'], 'widths': [1440, 390], 'errors': errors, 'failedResources': failed_resources}
            (args.output / 'result.json').write_text(json.dumps(report, indent=2))
            print('Ability generation browser acceptance passed: four methods, six native rolls, exact point budget, cancellation and persisted origin bonuses.')
        except Exception:
            page.screenshot(path=str(args.output / 'failure.png'), full_page=True)
            (args.output / 'failure-state.json').write_text(json.dumps({'errors': errors, 'failedResources': failed_resources, 'diceCalls': dice_calls, 'visibleText': page.locator('body').inner_text()}, indent=2))
            raise
        finally:
            context.close()
            browser.close()


if __name__ == '__main__':
    main()
