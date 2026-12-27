#!/usr/bin/env python3
"""Compare every stored monster text and action with the official SRD PDFs.

Needs pypdfium2 and the two PDFs, which are never part of the package:
    python scripts/compare_srd_pdf.py SRD_CC_v5.1.pdf SRD_CC_v5.2.1.pdf
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WINDOW = 60


def letters(text, edition=None):
    """Drop spacing, hyphenation and the running page header."""
    text = re.sub('\x02|\ufffe|\u00ad', '', text)
    if edition == '2014':
        text = re.sub(r'System\s+Reference\s+Document\s+5\.1\s+\d+', '', text)
    elif edition == '2024':
        text = re.sub(r'\d+\s+System\s+Reference\s+Document\s+5\.2\.1', '', text)
    return re.sub(r'[\s\-‐‑–−]+', '', text)


def stored_texts(data):
    for key in ('traits', 'actions_text', 'legendary'):
        text = data[key]
        if key == 'traits' and data['rulesEdition'] == '2014':
            # The ability table is laid out in columns in the PDF.
            text = re.split(r'(?:^|\n)Challenge [^\n]*\n?', text, maxsplit=1)[-1]
        if text.strip():
            yield key, letters(text)
    for action in [*data['attacks'], *data['monsterActions']]:
        yield action['name'], letters(action['data']['description'])


def main(paths):
    import pypdfium2
    different = 0
    for edition, path in zip(('2014', '2024'), paths):
        entries = json.loads((ROOT / f'compendiums/monsters-{edition}.json').read_text(encoding='utf-8'))['packs'][0]['entries']
        expected = entries[0]['data']['provenance']['officialPdfSha256']
        assert hashlib.sha256(Path(path).read_bytes()).hexdigest() == expected, f'{path} is not the official PDF'
        document = pypdfium2.PdfDocument(path)
        pages = [page.get_textpage().get_text_range() for page in document]
        for entry in entries:
            number = entry['data']['provenance']['officialPage']
            printed = letters(' '.join(pages[max(0, number - 2):number + 2]), edition)
            for key, text in stored_texts(entry['data']):
                pieces = [text[start:start + WINDOW] for start in range(0, max(1, len(text) - WINDOW + 1), WINDOW // 2)]
                missing = [piece for piece in [*pieces, text[-WINDOW:]] if piece not in printed]
                if missing:
                    different += 1
                    print(edition, entry['name'], key, missing[0])
        print(f'{edition}: {len(entries)} monsters compared')
    raise SystemExit(1 if different else 0)


if __name__ == '__main__':
    main(sys.argv[1:3])
