import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {matchesEdition,visibleItems} from '../edition.js';
import {createCharacterSources,SRD_SOURCE_EDITIONS} from '../character-sources.js';
import {derive,modifiers,armorState,longRest,rollFormula,spellCast,startConcentration,endConcentration} from '../rules.js';
import {findActivityItem} from '../activities.js';
import {equippedItems} from '../item-drop.js';

const schema=JSON.parse(readFileSync(new URL('../schemas/character.schema.json',import.meta.url)));
const item=(id,edition,type='feature',data={})=>({id,name:id,type,enabled:true,equipped:true,data:{rulesEdition:edition,...data}});

test('inactive embedded items neither contribute mechanics nor change during derive/rest',()=>{
  for(const edition of ['2014','2024']){
    const other=edition==='2014'?'2024':'2014';
    const hidden=item('hidden',other,'armor',{armor_type:'heavy',base_ac:30,modifiers:[{target:'roll.check',operation:'bonus',value:50}],uses:{value:0,max:3},usesProfile:{type:'constant',value:9},recharge:'long'});
    const active=item('active',edition,'armor',{armor_type:'heavy',base_ac:16});
    const hiddenEffect=item('effect',other,'effect',{concentration:true,modifiers:[{target:'roll.check',operation:'bonus',value:50}]});
    const data=derive({rulesEdition:edition,inventory:[hidden,active],effects:[hiddenEffect]},'character',schema,edition);
    assert.deepEqual(data.inventory[0],hidden);
    startConcentration(data,'active-spell');endConcentration(data);
    assert.deepEqual(data.effects[0],hiddenEffect);
    const manualArmor=derive({rulesEdition:edition,ac:14,acMode:'manual',inventory:[hidden]},'character',schema,edition);
    assert.equal(manualArmor.acMode,'manual');assert.equal(manualArmor.effective_ac,14);
    assert.equal(modifiers(data,'roll.check').length,0);
    assert.equal(armorState(data,edition).armor.data.base_ac,16);
    longRest(data,edition);
    assert.deepEqual(data.inventory[0],hidden);
    assert.deepEqual(visibleItems(data.inventory,edition).map(row=>row.id),['active']);
    const updates=equippedItems(data,'sheet.inventory','active',true);
    assert.deepEqual(updates['sheet.inventory']?.[0]??data.inventory[0],hidden);
    assert.throws(()=>findActivityItem(data,{collection:'inventory',itemId:'hidden'}),{code:'activity_item_missing'});
    assert.throws(()=>rollFormula({id:'weapon.attack',formula:'1d20'},data,{item:hidden}),{code:'source_edition_mismatch'});
    assert.throws(()=>spellCast(data,item('spell',other,'spell',{level:0})),{code:'source_edition_mismatch'});
  }
});

test('neutral content remains visible and explicit unknown editions stay excluded',()=>{
  for(const edition of ['2014','2024']){
    for(const rulesEdition of [undefined,null,'',edition])assert(matchesEdition({rulesEdition},edition));
    for(const rulesEdition of ['unknown',2024,false,{}])assert(!matchesEdition({rulesEdition},edition));
  }
});

test('source switches exclude whole packs and mixed entries, and restore saved choices',async()=>{
  const ids=Object.fromEntries(['2014','2024'].map(edition=>[edition,Object.keys(SRD_SOURCE_EDITIONS).find(id=>SRD_SOURCE_EDITIONS[id]===edition)]));
  const entries=edition=>[{id:'source-'+edition,name:'Synthetic '+edition,kind:'item',type:'class',version:1,variant:edition}];
  const packs=['2014','2024'].map(edition=>({id:ids[edition],systemId:'gravewright.5e-srd',variant:edition,entries:entries(edition)}));
  packs.push({id:'mixed',systemId:'gravewright.5e-srd',entries:[...entries('2014'),...entries('2024')]});
  let rules={revision:1,value:{edition:'2014',characterSources:{version:1,packIds:[...Object.values(ids),'mixed']}}},reads=0;
  const source=createCharacterSources({storage:{table:{get:async()=>rules}},api:{compendiums:{state:async()=>({packs}),read:async()=>{reads++;assert.fail('Opposite entry must be rejected before reading');}}}});
  for(const edition of ['2014','2024','2014']){
    rules={...rules,revision:rules.revision+1,value:{...rules.value,edition}};
    const listed=await source.list();
    assert.equal(listed.length,2);assert(listed.every(row=>row.id==='source-'+edition));
    const other=edition==='2014'?'2024':'2014';
    await assert.rejects(source.read({packId:ids[other],id:'source-'+other}),{code:'source_unavailable'});
    await assert.rejects(source.read({packId:'mixed',id:'source-'+other}),{code:'source_unavailable'});
    await assert.rejects(source.read({packId:ids[edition],id:'source-'+edition},{edition:other}),{code:'source_edition_mismatch'});
  }
  assert.equal(reads,0);
});
