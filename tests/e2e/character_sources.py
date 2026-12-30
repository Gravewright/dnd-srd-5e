"""Exercise source settings through native customization on a disposable fixture.

Run after character_builder.py: this scenario changes table rules through the UI,
then restores the visible SRD sources. It never reads private document bodies.
"""
import argparse
import json
import re
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from waiting import close_window

from i18n import CATALOGS, MODULE, native, set_language

SYSTEM = 'gravewright.5e-srd'
SRD_EDITIONS = dict(re.findall(r"'(native:[a-f0-9-]+)':'(2014|2024)'", (MODULE / 'content-sources.js').read_text()))
SRD_IDS = list(SRD_EDITIONS)
TABLE_ITEMS = 'table-items'


def enter(browser, seed, role='gm'):
    context = browser.new_context(viewport={'width': 1440, 'height': 1000})
    context.add_cookies([{**seed['sessions'][role], 'url': seed['base']}])
    page = context.new_page()
    page.goto(seed['base'] + '/game/' + seed['campaign'])
    ready(page)
    return context, page


def ready(page):
    page.wait_for_function('!!window.gravewrightActors && !!window.gravewrightItems')
    page.wait_for_selector('[data-onboarding-ready=true]')
    entry = page.locator('.entry-preferences-modal')
    if entry.count():
        entry.locator('[data-close]').click()


def settings(page):
    if not page.locator('.house-menu').is_visible():
        page.locator('.game-menubar__logo').click()
    page.locator('[data-house-section=preferences]').click()
    page.locator('.gw5-settings-open').click()
    modal = page.locator('.gw5-modal').filter(has=page.locator('.gw5-character-sources'))
    expect(modal).to_be_visible(timeout=30000)
    return modal


def reveal_packs(modal):
    closed = modal.locator('.gw5-character-source-open[aria-expanded=false]')
    while closed.count():
        closed.first.click()


def select_sources(modal, pack_ids):
    reveal_packs(modal)
    for checkbox in modal.locator('[data-character-source]').all():
        checkbox.set_checked(checkbox.get_attribute('data-character-source') in pack_ids)


def close_settings(modal):
    close_window(modal)
    expect(modal).to_have_count(0)


def save_settings(modal):
    modal.locator('form > button[type=submit]').click()
    expect(modal).to_have_count(0, timeout=20000)


def close_house(page):
    if page.locator('.house-menu').is_visible():
        page.locator('.house-menu__close').click()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--seed', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    seed = json.loads(args.seed.read_text())
    assert seed['kind'] == 'dnd-isolated-review' and seed['base'].startswith('http://127.0.0.1:')
    args.output.mkdir(parents=True, exist_ok=True)
    report = {'locales': []}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=['--no-sandbox'])
        context, page = enter(browser, seed)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        fixture = native(page, '''
          const pack=await api.compendiums.create({name:'Synthetic character source '+args});
          const item=await api.items.create({name:'Synthetic source equipment',type:'equipment',data:{rulesEdition:'2014',description:'Synthetic author text.'}});
          const entry=await api.compendiums.add({packId:pack.id,kind:'item',resourceId:item.id});
          const actor=await api.actors.create({name:'Synthetic source character '+args,type:'character',data:{rulesEdition:'2014',level:1,inventory:[]}});
          return {pack:pack.id,entry:entry.id,item:item.id,actor:actor.id};''', uuid4().hex[:8])
        set_language(page, 'en', seed['campaign'])
        ready(page)
        modal = settings(page)
        selected = modal.locator('[data-character-source]:checked').evaluate_all('nodes=>nodes.map(node=>node.dataset.characterSource)')
        assert TABLE_ITEMS in selected and set(selected) - {TABLE_ITEMS} <= set(SRD_IDS) and len(selected) > 1, 'Default sources are the public SRD and the items of the table'
        expect(modal.locator(f'[data-character-source="{fixture["pack"]}"]')).not_to_be_checked()
        report['startingSrdCount'] = len(selected)
        select_sources(modal, [])
        expect(modal.get_by_text(CATALOGS['en']['characterSources.none'], exact=True)).to_be_visible()
        save_settings(modal)
        modal = settings(page)
        expect(modal.locator('[data-character-source]:checked')).to_have_count(0)
        close_settings(modal)
        close_house(page)
        page.evaluate('id=>window.gravewrightActors.open(id)', fixture['actor'])
        window = page.locator(f'.actor-directory__sheet[data-actor-id="{fixture["actor"]}"]')
        sheet = window.locator('.gw5-sheet')
        expect(sheet).to_be_visible()
        before = native(page, 'return await api.actors.sheet(args);', fixture['actor'])
        reads = []
        def observe(request):
            if request.method != 'POST':
                return
            try:
                payload = request.post_data_json
            except (ValueError, TypeError):
                return
            if isinstance(payload, dict) and payload.get('domain') == 'compendiums' and payload.get('method') == 'read':
                reads.append(payload)
        page.on('request', observe)
        transfer = page.evaluate_handle('''ref=>{const data=new DataTransfer();data.setData('application/x-gravewright-compendium',JSON.stringify(ref));return data;}''', {'campaign': seed['campaign'], 'packId': fixture['pack'], 'id': fixture['entry'], 'kind': 'item'})
        sheet.dispatch_event('drop', {'dataTransfer': transfer})
        transfer.dispose()
        expect(sheet.get_by_text(CATALOGS['en']['characterSources.source_unavailable'], exact=True)).to_be_visible(timeout=20000)
        assert not reads, 'A disabled source must be rejected before reading its document'
        after = native(page, 'return await api.actors.sheet(args);', fixture['actor'])
        assert after['sheetVersion'] == before['sheetVersion']
        window.locator('[data-window=close], :scope > form > header > [data-close]').click()
        report['emptyRejectsDropWithoutRead'] = True
        # Save an explicit source and confirm persistence in a fresh settings view.
        modal = settings(page)
        select_sources(modal, [fixture['pack']])
        save_settings(modal)
        modal = settings(page)
        expect(modal.locator('[data-character-source]:checked')).to_have_count(1)
        expect(modal.locator(f'[data-character-source="{fixture["pack"]}"]')).to_be_checked()
        close_settings(modal)
        report['explicitSelectionPersists'] = True
        close_house(page)
        page.evaluate('id=>window.gravewrightActors.open(id)', fixture['actor'])
        window = page.locator(f'.actor-directory__sheet[data-actor-id="{fixture["actor"]}"]')
        sheet = window.locator('.gw5-sheet')
        expect(sheet).to_be_visible()
        reads.clear()
        transfer = page.evaluate_handle('''ref=>{const data=new DataTransfer();data.setData('application/x-gravewright-compendium',JSON.stringify(ref));return data;}''', {'campaign': seed['campaign'], 'packId': fixture['pack'], 'id': fixture['entry'], 'kind': 'item'})
        # Confirm the source read and durable save, rather than polling a
        # client view while the debounced sheet save is still pending.
        def operation(request, domain, method):
            return (request.method == 'POST' and isinstance(request.post_data_json, dict)
                    and request.post_data_json.get('domain') == domain
                    and request.post_data_json.get('method') == method)
        with page.expect_response(lambda response: operation(response.request, 'actors', 'saveSheet')) as persisted:
            with page.expect_request(lambda request: operation(request, 'compendiums', 'read')):
                sheet.dispatch_event('drop', {'dataTransfer': transfer})
        assert persisted.value.ok, 'Selected compendium item must be saved successfully'
        transfer.dispose()
        saved = native(page, 'return await api.actors.sheet(args);', fixture['actor'])
        assert len([item for item in saved['data']['inventory'] if item.get('source') == fixture['entry']]) == 1
        assert reads and all(request.get('payload', {}).get('packId') == fixture['pack']
                             and request.get('payload', {}).get('id') == fixture['entry'] for request in reads), 'Opt-in reads must stay within the selected source'
        report['optInDocumentReadRequests'] = len(reads)
        window.locator('[data-window=close], :scope > form > header > [data-close]').click()
        report['optInAllowsSnapshotDrop'] = True
        # A second GM view keeps an old revision. Conflict refreshes controls and
        # never silently overwrites the first save with the stale selection.
        other_context, other = enter(browser, seed)
        old = settings(other)
        modal = settings(page)
        modal.locator('[name=edition]').select_option('2024')
        save_settings(modal)
        old.locator('form > button[type=submit]').click()
        expect(old.locator('form > [role=alert]')).to_have_text(CATALOGS['en']['conflict'])
        expect(old.locator('[name=edition]')).to_have_value('2024')
        # Each edition keeps its own selection: emptying 2014 never cleared the 2024 sources.
        assert set(old.locator('[data-character-source]:checked').evaluate_all('nodes=>nodes.map(node=>node.dataset.characterSource)')) - {fixture['pack']} == {
            pack for pack, edition in SRD_EDITIONS.items() if edition == '2024'}
        close_settings(old)
        other_context.close()
        report['conflictRefreshesWithoutOverwrite'] = True
        # UI labels use the real official account-language preference/provider.
        for language in ('en', 'pt-BR', 'es'):
            set_language(page, language, seed['campaign'])
            ready(page)
            modal = settings(page)
            expect(modal.get_by_role('heading', name=CATALOGS[language]['characterSources.title'], exact=True)).to_be_visible()
            # Mask operator source names while preserving their layout. Only
            # public SRD and this test's synthetic source remain legible.
            masks = [row.locator('span') for row in modal.locator('.gw5-character-source-packs > label').all()
                     if row.locator('input').get_attribute('data-character-source') not in [*SRD_IDS, TABLE_ITEMS, fixture['pack']]]
            modal.screenshot(path=str(args.output / f'{language}-sources.png'), mask=masks)
            close_settings(modal)
            report['locales'].append(language)
        player_context, player = enter(browser, seed, 'player')
        readonly = settings(player)
        expect(readonly.locator('[name=edition]')).to_be_disabled()
        expect(readonly.locator('form > button[type=submit]')).to_be_disabled()
        assert readonly.locator('[data-character-source]').count() > 0
        assert readonly.locator('[data-character-source]:enabled').count() == 0
        close_settings(readonly)
        player_context.close()
        report['playerSettingsReadOnly'] = True
        # Leave explicit SRD settings and the original default edition for any
        # subsequent independent fixture inspection.
        modal = settings(page)
        modal.locator('[name=edition]').select_option('2014')
        save_settings(modal)
        modal = settings(page)
        select_sources(modal, selected)
        save_settings(modal)
        modal = settings(page)
        assert set(modal.locator('[data-character-source]:checked').evaluate_all('nodes=>nodes.map(node=>node.dataset.characterSource)')) == set(selected)
        close_settings(modal)
        assert not errors, errors
        report['pageErrors'] = len(errors)
        (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps(report, ensure_ascii=False))
        context.close()
        browser.close()


if __name__ == '__main__':
    main()
