# DnD 5e SRD

A fifth-edition game system for Gravewright VTT, with **2014 / SRD 5.1** and **2024 / SRD 5.2.1** rules. **0.3.3 Alpha**.

[Português brasileiro](README.pt-BR.md) · [Marketplace](https://github.com/Gravewright/marketplace/releases/tag/gravewright.5e-srd-v0.3.3) · [Download ZIP](https://github.com/Gravewright/dnd-srd-5e/releases/tag/v0.3.3) · [Release notes](docs/releases/0.3.3.md) · [Report an issue](https://github.com/Gravewright/dnd-srd-5e/issues)

One package brings character, monster and item sheets, SRD compendiums, guided character creation, a turn order and automation for both editions.

This is an independent project, not affiliated with or endorsed by Wizards of the Coast. It includes no official artwork, rulebooks or premium content.

## Requirements

| Component | Version |
| --- | --- |
| [Gravewright VTT](https://github.com/Gravewright/gravewright/releases) | **0.5.3 or newer** |
| [Translator](https://github.com/Gravewright/translator), for Portuguese or Spanish | **0.1.8 or newer** |

## Install

1. The host owner opens **Systems → Install system** and installs **DnD 5e SRD** from the Marketplace.
2. Create a table with **DnD 5e SRD**. In an existing table, select the version in **Settings → Extensions** and reload the open pages.
3. The GM chooses the edition in **Settings → Preferences → DnD 5e SRD settings → Rules edition**. The default is 2014.
4. For Portuguese or Spanish, turn on Translator in the table. Each user chooses the language in **Settings → Preferences**.

To install from a file, download the ZIP from the [release](https://github.com/Gravewright/dnd-srd-5e/releases/tag/v0.3.3), check its SHA-256 and use **Systems → Install system → Install from ZIP**.

## Rules edition

The edition applies to the whole table: compendiums, creation, sheets, items, journals, tokens and combat. Changing it converts and deletes nothing. Documents of the other edition stay hidden until it is selected again; documents without an edition are always available.

## Sheets

- **Character:** Main, Spells, Inventory, Features, Effects and Biography tabs. The banner shows the character's portrait. Favorites come first, and any favorite is used with one click.
- **Monster:** abilities, actions, bonus actions, reactions, legendary actions, spells and traits on one page.
- **Items:** eleven types, each with its own sheet.
- **Play and edit:** a sheet opens ready to play. **Edit mode** shows the fields and the settings. **Read**, in the **⋮** menu of a line, shows the full rule.
- **Rolls:** results go to the chat, public or only for the GM. Shift-click rolls normally, Ctrl/Command-click with advantage and Alt-click with disadvantage.
- **Skills:** a check is proficiency, a gold circle is expertise and a half circle is half proficiency. The bard's Jack of All Trades fills in the half circles by itself.
- **Sources of a value:** hover AC, an attack, a DC or a skill to see where the number comes from.

HP, resources, equipment, prepared spells, coins, XP, conditions and notes are edited during play. The pencil opens everything else: abilities, AC, maximum HP, speed, initiative, skills, saves, languages, proficiencies, defenses, spell slots, race, class, background and level.

## Characters

- **New Character** asks how to start and lists the sources in use. **Guided** goes through species or race, background, class, abilities, choices and a final review; nothing is saved before confirmation. **Manual** opens the sheet with every field ready to type.
- A table without the SRD or a content module can create its own races, backgrounds, classes, equipment and spells in **Items**. Guided creation and level up use them, and they can be dropped on the sheet.
- Abilities use the standard array, 4d6 rolls, 27-point buy or values agreed with the GM.
- **Level Up** adds one class level, up to 20, including a new multiclass. It needs a class from a compendium or from the table's items.
- **Character sources**, in **DnD 5e SRD settings**, has one checkbox for the SRD of each edition, one for each installed content module, one for table compendiums and one for the table's items. Everything selected can be used together. A character that uses something from a source needs that source selected to level up.
- Dropping a compendium item on a sheet makes an independent copy.

A content module appears in the list when it brings item compendiums and accepts this system's version. Items without an edition work in both.

## Merchants and treasure

Buying, selling, taking loot and splitting money on the table change the character sheet: coins in **Inventory**, weapons and other items in their lists. An item keeps the price written in it, in PP, GP, EP, SP or CP. **Pieces per cost** is how many pieces that price buys, such as 20 arrows for 1 GP in 2024.

Items whose price the SRD does not give, such as most magic items, need a price from the GM.

## Combat

- **Turn order:** initiative for everyone, only NPCs or only missing ones; rounds, pause and conditions that expire. The GM runs it.
- **Actions with a button:** attacks, saving throws, damage, healing and conditions, applied to each target.
- **Damage types:** each part of the damage uses its own resistance, immunity or vulnerability.
- **Rays and darts:** one target for each.
- **Areas:** the area is placed on the map by mouse, touch or keyboard, and the creatures inside are already marked.
- **Concentration:** the conditions and the area of a spell leave when concentration ends.
- **Send to the GM:** a player rolls the action, and the GM applies it to the monsters from the chat.
- **Monsters:** attack sequences, recharge at the start of the turn, daily uses, legendary actions, Legendary Resistance and spells linked to the compendium. **Add compendium actions** gives them to a monster that is already on the table.
- **Death marker:** a monster gets it at 0 HP; a character, after three failed death saves or instant death. Healing removes it.
- **Rests:** short and long, with the recovery of each edition.
- **What players see:** only tokens in sight can be targeted. An enemy's AC, HP and masked name stay with the GM.

## Compendiums

| | 2014 / SRD 5.1 | 2024 / SRD 5.2.1 |
| --- | ---: | ---: |
| Items, spells, classes and origins | 1,259 | 1,277 |
| of which spells | 319 | 339 |
| Monsters | 317 | 330 |

They appear in the **DnD 5e SRD** folder, one subfolder per edition. Players can read items and spells; monsters are only for the GM until shared. The **⋯** button of a folder shares or hides a whole edition.

The collections are partial and their text is in English. See [coverage and provenance](compendiums/README.md).

## What stays with the table

- Walls and spells with several effects to choose from, such as Command, Prismatic Spray and Symbol: 12 spells in 2014 and 14 in 2024.
- Weapon Mastery, ammunition, cover, occupied hands and material costs.
- Range: the action shows **Out of range**, but is not blocked.
- Monster rules the system could not read with certainty stay as text on the sheet.
- Durations without a defined end do not expire on their own.
- Automation runs in the browser. Conditions on monsters are removed by the GM's browser, and nothing runs after everyone closes the table.

A creature is inside an area when the area covers the center of one of its squares or hexagons. The marks can be changed before applying.

[AUTOMATION.md](AUTOMATION.md), in Portuguese, details each rule and its data format.

## Problems

| Symptom | Check |
| --- | --- |
| Compendiums are missing | The system version selected in the table and the read permissions |
| A character or monster is missing | The table's rules edition |
| A content module is not in **Character sources** | The system versions the module accepts, and whether it is on in the table |
| The interface stays in English | Translator on in the table and the language in **Preferences** |
| A turn stopped halfway | Reconnect and use the retry button in the turn order |
| A change was not saved | Keep the sheet open until the error is resolved |

In an [issue report](https://github.com/Gravewright/dnd-srd-5e/issues), include the versions of the VTT, the system and Translator, the edition and the steps. Remove personal data from logs.

## Develop

Requires **Node.js 22+**, **Python 3.14+**, [uv](https://docs.astral.sh/uv/) and a separate, unchanged checkout of **VTT 0.5.3**. There are no npm dependencies.

```sh
git clone --branch v0.5.3 --depth 1 https://github.com/Gravewright/gravewright.git ../gravewright
export GRAVEWRIGHT_TEST_HOST_ROOT="$(realpath ../gravewright)"
uv sync --project "$GRAVEWRIGHT_TEST_HOST_ROOT" --locked
python scripts/validate_locales.py
python scripts/build.py
python scripts/validate_package.py
npm test
"$GRAVEWRIGHT_TEST_HOST_ROOT/.venv/bin/python" -B -X utf8 tests/run_host_tests.py
```

On Windows, the host's Python is in `.venv\Scripts\python.exe`.

- `scripts/build.py` generates `system.json` and one ZIP with its SHA-256 in `dist/`. The same source always produces the same bytes. Tools, tests and `server/` stay out of the ZIP.
- Interface text lives in `locales/`. The three catalogs need the same keys and placeholders, such as `{count}`.
- `tests/e2e/review_server.py` creates a disposable table for browser tests. Never point them at a real table.
- `server/` is an archived reference and is not part of the system.
- [Combat performance](docs/performance.md) has the measurements and the benchmark.
- The [release notes](docs/releases) have the history of each version.

## Licenses

The software is [MIT](LICENSE.md). SRD content is **CC BY 4.0**, with the attribution and the changes in [NOTICE.md](NOTICE.md). The adapted structured data keeps its [original MIT notice](compendiums/THIRD-PARTY-DATA-LICENSE.txt). The fonts are under the SIL Open Font License. See also the [content policy](CONTENT_POLICY.md).
