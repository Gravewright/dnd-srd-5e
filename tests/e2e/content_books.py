"""Several content modules beside the SRD, all of them used to build one character.

Four invented books are packed here from renamed SRD entries. Build the single
system ZIP first. Starts its own disposable host.
"""
from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path
import re
import time
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from monster_actions import Table, login  # Before the scripts folder joins the path.
from character_sources import close_house, save_settings, settings
from combat import start_fixture
from review_server import default_archive, host_root
from waiting import until

ROOT = Path(__file__).resolve().parents[2]
MESSAGES = json.loads((ROOT / 'locales/en.json').read_text(encoding='utf-8'))
BOOKS = ('Amber Atlas', 'Briar Ledger', 'Cinder Codex', 'Dune Annals')


CAST = {  # The entries each invented one is renamed from, and what the character starts with.
    '2014': {'race': 'Hill Dwarf', 'style': ('Defense', 'feature'), 'feat': 'Grappler', 'species': 'High Elf'},
    '2024': {'race': 'Dwarf', 'style': ('Defense', 'feat'), 'feat': 'Grappler', 'species': 'Human'},
}


def pack_books(output, edition, filler=900):
    """One ZIP per book: a species, a background, a fighting style, a subclass, a feat and spells."""
    srd = json.loads((ROOT / f'compendiums/{edition}.json').read_text(encoding='utf-8'))
    cast = CAST[edition]
    entries = [entry for pack in srd['packs'] for entry in pack['entries']]

    def like(name, kind, renamed, **data):
        entry = copy.deepcopy(next(row for row in entries if row['name'] == name and row['type'] == kind))
        identifier = renamed.lower().replace(' ', '-')
        entry.update(id='book-' + identifier, name=renamed)
        entry['data'].update(identifier=identifier, **data)
        entry['data'].pop('provenance', None)
        return entry

    subclass = like('Champion', 'feature', 'Cinder Guard')
    subclass['data']['advancement'] = []
    dune = [like(cast['race'], 'race', 'Dunefolk')]
    for index in range(filler):
        dune.append(like('Fire Bolt', 'spell', f'Dune Verse {index}', level=1 + index % 9))
    for entry in dune:  # The last book does not declare an edition.
        entry['data'].pop('rulesEdition')
    content = {
        'Amber Atlas': [like(cast['race'], 'race', 'Amberfolk'), like('Fire Bolt', 'spell', 'Amber Spark')],
        'Briar Ledger': [like('Acolyte', 'background', 'Briar Keeper'), like(*cast['style'], 'Briar Stance')],
        'Cinder Codex': [subclass, like(cast['feat'], 'feat', 'Cinder Resolve', prerequisiteLevel=0)],
        'Dune Annals': dune,
    }
    archives = []
    for name, rows in content.items():
        slug, packs = name.lower().replace(' ', '-'), []
        for kind in sorted({row['type'] for row in rows}):
            packs.append({'id': f'{slug}-{kind}', 'label': kind.title(), 'type': 'spell_pack' if kind == 'spell' else 'item_pack', 'entries': [row for row in rows if row['type'] == kind]})
        manifest = {'id': 'review.' + slug, 'name': name, 'version': '1.0.0', 'sdk': {'requires': '>=1.0.0 <2.0.0', 'tested': '1.0.0'},
                    'description': 'Invented content.', 'author': 'Review', 'license': 'CC-BY-4.0',
                    'content': {'compendiums': ['compendiums/book.json'], 'requiresSystem': {'id': 'gravewright.5e-srd'}}}
        path = output / f'{slug}.zip'
        with ZipFile(path, 'w') as archive:
            archive.writestr('manifest.json', json.dumps(manifest))
            archive.writestr('compendiums/book.json', json.dumps({'name': 'Contents', 'folder': [name], 'packs': packs}))
        archives.append(path)
    return archives


class Builder:
    def __init__(self, page):
        self.page = page
        self.window = page.locator('.gw5-character-builder')
        self.choices = page.locator('.gw5-advancement-modal')
        self.sheet = page.locator('.actor-directory__sheet .gw5-sheet').last
        self.offered = {}

    def pick(self, field, text):
        options = self.window.locator(f'select[name={field}] option')
        labels = options.all_inner_texts()
        self.offered[field] = labels
        self.window.locator(f'select[name={field}]').select_option(index=next(index for index, label in enumerate(labels) if label == text))

    def answer(self, wanted=()):
        """Take the wanted options where they are offered and the first ones elsewhere."""
        for _page in range(40):
            self.page.wait_for_function('''()=>document.querySelector('.gw5-character-builder .gw5-builder-summary')||document.querySelector('.gw5-advancement-modal')''')
            if self.window.locator('.gw5-builder-summary').count():
                return
            for choice in self.choices.locator('.gw5-advancement-choice').all():
                select = choice.locator('select')
                if choice.get_attribute('data-choice-kind') == 'HitPoints':
                    choice.get_by_role('button', name=MESSAGES['takeAverage'], exact=True).click()
                elif choice.locator('.gw5-advancement-abilities input').count():
                    left = int(re.search(r'\d+', choice.locator('.gw5-advancement-hint').inner_text())[0])
                    for field in choice.locator('.gw5-advancement-abilities input').all():
                        amount = min(left, int(field.get_attribute('max')))
                        field.fill(str(amount))
                        left -= amount
                elif select.count():
                    labels = select.locator('option').all_inner_texts()
                    self.offered[choice.inner_text().split('\n')[0]] = labels
                    select.select_option(index=next((index for index, label in enumerate(labels) if label in wanted), 1))
                else:
                    labels = [node.inner_text() for node in choice.locator('label').all()]
                    self.offered[choice.inner_text().split('\n')[0]] = labels
                    count = int(re.search(r'\d+', choice.locator('.gw5-advancement-hint').inner_text())[0])
                    order = sorted(range(len(labels)), key=lambda index: labels[index] not in wanted)[:count]
                    for index in order:
                        choice.locator('input[type=checkbox]').nth(index).check()
            self.choices.get_by_role('button', name=MESSAGES['applyAdvancement'], exact=True).click()
        raise AssertionError('The choices never ended')

    def create(self, species, background, class_name, wanted=()):
        self.sheet.locator('[data-gw5-character-action=create]').click()
        self.page.locator('[data-gw5-creation=guided]').click()
        expect(self.window.locator('select[name=builderSpecies]')).to_be_visible(timeout=30000)
        for field, text in (('builderSpecies', species), ('builderBackground', background), ('builderClass', class_name)):
            self.pick(field, text)
        started = time.monotonic()
        self.window.locator('button[type=submit]').click()
        self.answer(wanted)
        return round(time.monotonic() - started, 1)

    def level(self, actor, number, wanted=()):
        self.sheet.locator('[data-gw5-character-action=level]').click()
        expect(self.window.locator('select[name=builderClass]')).to_be_visible(timeout=30000)
        self.window.locator('select[name=builderClass]').select_option(index=1)
        self.window.locator('button[type=submit]').click()
        self.answer(wanted)
        self.apply()
        until(self.page, 'async args=>(await window.gravewright.actors.sheet(args[0])).data.level===args[1]', [actor, number])

    def apply(self):
        self.window.locator('.gw5-builder-summary ~ footer button').last.click()
        expect(self.window).to_have_count(0, timeout=30000)
        expect(self.sheet.locator('.gw5-save-status').last).to_have_attribute('data-state', 'saved', timeout=30000)


def new_character(page, name):
    actor = page.evaluate("async name=>(await window.gravewright.actors.create({name,type:'character',data:{}})).id", name)
    close_sheets(page)
    page.wait_for_timeout(800)  # The table learns about the new actor first.
    page.evaluate('id=>window.gravewrightActors.open(id)', actor)
    builder = Builder(page)
    expect(builder.sheet.locator('[data-gw5-character-action=create]')).to_be_enabled(timeout=20000)
    return actor, builder


def close_sheets(page):
    for close in page.locator('.actor-directory__sheet [data-window=close]').all():
        close.click()


def tick(page, names, value):
    close_sheets(page)
    modal = settings(page)
    for name in names:
        modal.locator('.gw5-character-source-head').filter(has_text=name).locator('input').set_checked(value)
    return modal


def offers(builder, text):
    return any(text in labels for labels in builder.offered.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host-root')
    parser.add_argument('--archive', type=Path, default=default_archive())
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--port', type=int, default=30073)
    parser.add_argument('--edition', choices=tuple(CAST), default='2014')
    parser.add_argument('--chromium')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    output = args.output.resolve()
    process, log, seed = start_fixture(host_root(args.host_root, allow_current=True), output, args.archive.resolve(), args.port, pack_books(output, args.edition))
    srd, species = f'SRD {args.edition}', CAST[args.edition]['species']
    report = {'edition': args.edition}
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(args=['--no-sandbox'], **({'executable_path': args.chromium} if args.chromium else {}))
            page = login(browser, seed, 'gm')
            page.set_default_timeout(30000)
            if args.edition == '2024':
                Table(page, seed, '2024', output).choose_edition()
            # Only the SRD at first: installed books wait for their box.
            _actor, builder = new_character(page, 'SRD only')
            report['seconds with the SRD'] = builder.create(f'{species} · {srd}', f'Acolyte · {srd}', f'Fighter · {srd}')
            assert not any(book in label for labels in builder.offered.values() for label in labels for book in BOOKS), builder.offered
            builder.window.locator('[data-builder-cancel]').click()
            modal = tick(page, BOOKS, True)
            modal.screenshot(path=str(output / 'sources.png'))
            save_settings(modal)
            modal = settings(page)
            boxes = {row.inner_text().split('\n')[0]: row.locator('input').is_checked() for row in modal.locator('.gw5-character-source-head').all()}
            assert boxes[srd] and all(boxes[book] for book in BOOKS), boxes
            report['boxes'] = boxes
            modal.locator('.gw5-close').click()
            close_house(page)
            # Every book reaches the same character.
            actor, builder = new_character(page, 'Four books')
            wanted = ('Amber Spark · Amber Atlas', 'Briar Stance · Briar Ledger', 'Cinder Guard · Cinder Codex', 'Cinder Resolve · Cinder Codex', *(('Wizard',) if args.edition == '2024' else ()))  # Magic Initiate asks for a spell list first.
            report['seconds with four books'] = builder.create(f'{species} · {srd}', 'Briar Keeper · Briar Ledger', f'Fighter · {srd}', wanted)
            for folk in ('Amberfolk · Amber Atlas', 'Dunefolk · Dune Annals'):
                assert folk in builder.offered['builderSpecies'], builder.offered['builderSpecies']
            builder.apply()
            for number in (2, 3, 4):
                builder.level(actor, number, wanted)
            missing = [text for text in wanted if not offers(builder, text)]
            assert not missing, (missing, {key: value[:12] for key, value in builder.offered.items()})
            data = page.evaluate('async id=>(await window.gravewright.actors.sheet(id)).data', actor)
            owned = {row['name'] for key in ('features', 'spells') for row in data[key]}
            assert {'Amber Spark', 'Briar Keeper', 'Briar Stance', 'Cinder Guard', 'Cinder Resolve'} <= owned, owned
            assert data['level'] == 4
            builder.sheet.locator('[data-gw5-tab=features]').click()
            builder.sheet.screenshot(path=str(output / 'character.png'))
            # An unchecked book leaves the next character's choices.
            modal = tick(page, ('Briar Ledger',), False)
            save_settings(modal)
            close_house(page)
            _actor, builder = new_character(page, 'Three books')
            builder.create(f'{species} · {srd}', f'Acolyte · {srd}', f'Fighter · {srd}', wanted)
            assert offers(builder, wanted[0]) and not offers(builder, wanted[1]), builder.offered
            assert not page.errors, page.errors
            browser.close()
        print(json.dumps(report, ensure_ascii=False, indent=1))
    finally:
        process.terminate()
        process.wait(timeout=15)
        log.close()


if __name__ == '__main__':
    main()
