"""Native baseline contracts: the released host needs no system-specific patch."""
from copy import deepcopy
import json
import os
from pathlib import Path
import uuid
import zipfile

from django.conf import settings
from django.test import TestCase, override_settings

from gravewright.accounts.models import User
from gravewright.actors.models import Actor
from gravewright.campaigns.catalog import list_rulesets
from gravewright.campaigns.models import Campaign, Membership
from gravewright.combat.models import Encounter
from gravewright.maps.models import Scene
from gravewright.modules.frontend import invoke
from gravewright.modules.packages import ModuleFailure, host
from gravewright.tokens.models import Token


class ReleasedHostContractTests(TestCase):
    def setUp(self):
        self.directory = Path(settings.GRAVEWRIGHT_MODULES_ROOT) / uuid.uuid4().hex[:6]
        self.override = override_settings(GRAVEWRIGHT_MODULES_ROOT=self.directory)
        self.override.enable()
        self.addCleanup(self.override.disable)
        self.engine = host()
        self.archive = Path(os.environ['DND_TEST_ARCHIVE'])
        self.manifest = self.engine.install_local(self.archive.read_bytes(), expected_type='system')
        self.gm = User.objects.create_user('owner@dnd.test', 'test-password', role='owner')
        self.player = User.objects.create_user('player@dnd.test', 'test-password')
        self.campaign = Campaign.objects.create(owner=self.gm, name='Original host', system=self.manifest['id'])
        Membership.objects.create(campaign=self.campaign, user=self.gm, role='gm')
        Membership.objects.create(campaign=self.campaign, user=self.player, role='player')

    def test_one_system_installs_without_any_server_selection(self):
        from config.marketplace_apps import selections
        self.assertNotIn('django', self.manifest)
        self.assertFalse(self.manifest['system']['combat']['requiresProvider'])
        self.assertEqual(selections(self.directory), {})
        self.assertNotIn('gravewright_5e', __import__('sys').modules)
        with zipfile.ZipFile(self.archive) as archive:
            self.assertFalse(any(name.endswith(('.py', '.pyc', '.pyd')) for name in archive.namelist()))
        descriptor = next(row for row in list_rulesets() if row['systemId'] == self.manifest['id'])
        self.assertEqual(descriptor['title'], self.manifest['name'])
        self.client.force_login(self.gm)
        installed = self.client.get('/api/module-packages').json()
        self.assertEqual([(row['id'], row['version']) for row in installed],
                         [(self.manifest['id'], self.manifest['version'])])
        self.assertIn('system', installed[0], 'The native library classifies this one archive as a System')
        self.assertNotIn('django', installed[0])
        self.assertNotIn('globalEnabled', installed[0], 'The browser system needs no server activation')

    def test_selected_system_exposes_browser_runtime_and_native_assets(self):
        state = self.engine.configure(self.campaign.pk,
            {self.manifest['id']: self.manifest['version']}, {}, '0')
        self.assertEqual(len(state['modules']), 1)
        descriptor = state['modules'][0]
        self.assertEqual(descriptor['entry'], self.manifest['entry'])
        self.client.force_login(self.gm)
        response = self.client.get(descriptor['baseUrl'] + descriptor['entry'])
        self.assertEqual(response.status_code, 200)
        raw = b''.join(response.streaming_content) if response.streaming else response.content
        with zipfile.ZipFile(self.archive) as archive:
            self.assertEqual(raw, archive.read(descriptor['entry']))
        denied = self.client.get(descriptor['baseUrl'] + 'gravewright_5e/combat.py')
        self.assertEqual(denied.status_code, 404)

    def test_native_combat_allows_gm_without_loading_system_python(self):
        scene = Scene.objects.create(campaign=self.campaign, name='Native encounter', width=100, height=100)
        original = {'effects': [{'id': 'authored', 'data': {'active': True, 'remaining': 3}}]}
        actor = Actor.objects.create(campaign=self.campaign, name='Authored actor', type='character', data=deepcopy(original))
        first = Token.objects.create(scene=scene, actor=actor, linked=True)
        second = Token.objects.create(scene=scene, actor=actor, linked=True)
        encounter = Encounter.objects.create(scene=scene, active=True, round=1,
            combatants=[{'tokenId': str(first.pk)}, {'tokenId': str(second.pk)}])
        payload = {'sceneId': str(scene.pk), 'version': encounter.version}
        result = invoke(self.campaign.pk, self.gm.pk, 'combat', 'nextTurn', payload, uuid.uuid4())
        self.assertEqual(result['turn'], 1)
        actor.refresh_from_db()
        self.assertEqual(actor.data, original, 'Duration changes belong to the package browser operation')
        encounter.refresh_from_db()
        with self.assertRaises(ModuleFailure) as denied:
            invoke(self.campaign.pk, self.player.pk, 'combat', 'nextTurn',
                   {'sceneId': str(scene.pk), 'version': encounter.version}, uuid.uuid4())
        # Native document authorization may mask unavailable actors as not_found.
        self.assertIn(denied.exception.code, {'permission_denied', 'not_found'})
        encounter.refresh_from_db()
        self.assertEqual(encounter.turn, 1)
        actor.refresh_from_db()
        self.assertEqual(actor.data, original)

    def select_edition(self, edition):
        from gravewright.modules.models import ModuleSet, ModuleValue
        row = ModuleValue.objects.filter(campaign=self.campaign, module_id=self.manifest['id'], user_key='', key='rules').first()
        self.engine.storage(self.campaign.pk, self.manifest['id'], '', ModuleSet.objects.get(campaign=self.campaign).revision,
                            'set', 'rules', {'edition': edition}, row.revision if row else None)

    def test_licensed_compendiums_keep_contents_permissions_and_campaign_data(self):
        from gravewright.items.models import Item
        from gravewright.actors.services import sheet
        self.engine.configure(self.campaign.pk, {self.manifest['id']: self.manifest['version']}, {}, '0')
        authored = {'rulesEdition': '2014', 'notes': 'User authored campaign data',
                    'customField': {'keep': True}, 'bars': {'bar_1': {'value': 11, 'max': 20}}}
        actor = Actor.objects.create(campaign=self.campaign, name='Existing character', type='character', data=authored)
        # The table edition limits the catalog; switching reveals the other one intact.
        seen, visible = {}, {}
        for edition, monsters in (('2024', 330), ('2014', 317)):
            self.select_edition(edition)
            directory = invoke(self.campaign.pk, self.gm.pk, 'compendiums', 'state', {})
            packs = [pack for pack in directory['packs'] if pack.get('systemId') == self.manifest['id']]
            item_packs = [pack for pack in packs if pack['entries'][0]['kind'] == 'item']
            monster_packs = [pack for pack in packs if pack['entries'][0]['kind'] == 'actor']
            self.assertEqual((len(packs), len(item_packs)), (11, 10))
            self.assertEqual([len(pack['entries']) for pack in monster_packs], [monsters])
            seen[edition] = sum(len(pack['entries']) for pack in item_packs)
            visible[edition] = {pack['id'] for pack in item_packs}
            self.assertEqual({pack['id'] for pack in invoke(self.campaign.pk, self.player.pk, 'compendiums', 'state', {})['packs']},
                             visible[edition])
        self.assertEqual(sum(seen.values()), 2536)
        self.assertFalse(visible['2014'] & visible['2024'])
        visible_ids = visible['2014']
        first = packs[0]
        payload = {'packId': first['id'], 'id': first['entries'][0]['id']}
        actual = invoke(self.campaign.pk, self.gm.pk, 'compendiums', 'read', payload, uuid.uuid4())
        with zipfile.ZipFile(self.archive) as archive:
            sources = [json.loads(archive.read(name)) for name in self.manifest['content']['compendiums']]
        expected = next(entry for source in sources for pack in source['packs'] for entry in pack['entries']
                        if entry['id'] == payload['id'])
        self.assertEqual(actual, expected)
        invoke(self.campaign.pk, self.gm.pk, 'compendiums', 'setPermissions',
               {'packId': first['id'], 'level': 'read'}, uuid.uuid4())
        readable = invoke(self.campaign.pk, self.player.pk, 'compendiums', 'state', {})
        self.assertEqual({pack['id'] for pack in readable['packs']}, visible_ids | {first['id']})
        self.assertEqual(invoke(self.campaign.pk, self.player.pk, 'compendiums', 'read', payload, uuid.uuid4()), expected)
        with self.assertRaises(ModuleFailure) as denied:
            invoke(self.campaign.pk, self.player.pk, 'compendiums', 'import', payload, uuid.uuid4())
        self.assertEqual(denied.exception.code, 'permission_denied')
        self.assertFalse(Item.objects.filter(campaign=self.campaign).exists())
        self.assertEqual(sheet(self.campaign.pk, self.gm.pk, actor.pk)['data'], authored)
        self.select_edition('2024')
        with self.assertRaises(Exception):
            sheet(self.campaign.pk, self.gm.pk, actor.pk)
        actor.refresh_from_db()
        self.assertEqual(actor.data, authored, 'Hidden documents keep their data')
        self.select_edition('2014')
        self.assertEqual(sheet(self.campaign.pk, self.gm.pk, actor.pk)['data'], authored)

    def trade(self, action, user=None, **payload):
        return invoke(self.campaign.pk, (user or self.player).pk, 'trade', action, payload, uuid.uuid4())

    def stocks(self):
        return {row['kind']: row for row in invoke(self.campaign.pk, self.player.pk, 'trade', 'state', {})['stocks']}

    def open_stock(self, sources, quantity=None, **fields):
        row = self.trade('create', self.gm, **fields)
        row = self.trade('update', self.gm, id=row['id'], version=row['version'], open=True)
        self.trade('addEntries', self.gm, id=row['id'], sources=sources, **({'quantity': quantity} if quantity else {}))
        return {entry['name']: entry for entry in self.stocks()[fields.get('kind', 'merchant')]['entries']}

    def test_merchants_and_chests_change_the_real_sheet(self):
        self.engine.configure(self.campaign.pk, {self.manifest['id']: self.manifest['version']}, {}, '0')
        self.select_edition('2024')
        actor = Actor.objects.create(campaign=self.campaign, name='Buyer', type='character',
            permissions={str(self.player.pk): 'owner'}, data={'rulesEdition': '2024', 'currency': {'gp': 60}})
        found = {entry['name']: {'packId': pack['id'], 'id': entry['id']}
                 for pack in invoke(self.campaign.pk, self.gm.pk, 'compendiums', 'state', {})['packs']
                 for entry in pack['entries'] if entry['kind'] == 'item' and entry['name'] in ('Longsword', 'Arrows', 'Chain Mail')}
        entries = self.open_stock(list(found.values()), name='Mira', money=10000)
        self.assertEqual({name: entry['price'] for name, entry in entries.items()},
                         {'Longsword': 1500, 'Arrows': 100, 'Chain Mail': 7500})
        shop = {'id': self.stocks()['merchant']['id'], 'actorId': str(actor.pk)}
        for name, count in (('Longsword', 2), ('Arrows', 1)):
            self.trade('buy', **shop, entryId=entries[name]['id'], quantity=count, price=entries[name]['price'])
        actor.refresh_from_db()
        self.assertEqual(actor.data['currency']['gp'], 29)
        self.assertEqual([(row['name'], row['quantity']) for row in actor.data['weapons']], [('Longsword', 2)])
        self.assertEqual([(row['name'], row['quantity']) for row in actor.data['inventory']], [('Arrows', 20)],
                         'One purchase brings the pieces the rules sell together')
        with self.assertRaises(ModuleFailure):
            self.trade('buy', **shop, entryId=entries['Chain Mail']['id'], quantity=1, price=7500)
        self.trade('sell', **shop, itemId=actor.data['weapons'][0]['id'], quantity=1, price=1500)
        chest = self.open_stock([found['Longsword']], quantity=3, kind='chest', name='Coffer', money=5000)
        loot = {'id': self.stocks()['chest']['id'], 'actorId': str(actor.pk)}
        self.trade('take', **loot, entryId=chest['Longsword']['id'], quantity=2)
        self.trade('takeMoney', **loot, amount=1000)
        self.trade('split', id=loot['id'], count=1, each=4000)
        actor.refresh_from_db()
        self.assertEqual(sum(row['quantity'] for row in actor.data['weapons']), 3)
        coins = {'pp': 1000, 'gp': 100, 'ep': 50, 'sp': 10, 'cp': 1}
        self.assertEqual(sum(coins[key] * value for key, value in actor.data['currency'].items()), 2900 + 750 + 5000)
