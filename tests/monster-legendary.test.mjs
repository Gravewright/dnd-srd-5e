import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {derive,legendaryUses,longRest,setInLair} from '../rules.js';
import {advanceCombatEffects,hasCombatEffects} from '../combat-rules.js';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
const schema=read('schemas/monster.schema.json');
const entries=edition=>read(`compendiums/monsters-${edition}.json`).packs[0].entries;
const flat=text=>text.replace(/\s+/g,' ');
const turn={phase:'start',isCurrent:true};

test('legendary uses match the SRD number, in and out of the lair',()=>{
  let actions=0,resistances=0;
  for(const edition of ['2014','2024'])for(const {name,data} of entries(edition)){
    const text=flat(data.legendary),printed=text.match(/can take (\d+) legendary actions/)||text.match(/Legendary Action Uses: (\d+)(?: \((\d+) in Lair\))?/);
    assert.equal(!!printed,!!text,name);
    assert.deepEqual([data.legendary_actions_enabled,data.legendary_actions_max||0,data.legendary_actions_lair||0],[Number(printed?.[1]||0),Number(printed?.[1]||0),Number(printed?.[2]||0)],name);
    const resist=flat(data.traits).match(/Legendary Resistance \((\d+)\/Day(?:, or (\d+)\/Day in Lair)?\)/);
    assert.deepEqual([data.legendary_resistance,data.legendary_resistance_lair||0],[Number(resist?.[1]||0),Number(resist?.[2]||0)],name);
    actions+=!!printed;resistances+=!!resist;
  }
  assert.equal(actions,60);assert.equal(resistances,55);
  assert.equal(entries('2024').find(entry=>entry.name==='Ancient Gold Dragon').data.legendary_resistance,4);
});

test('the lair adds and removes its uses without refilling the spent ones',()=>{
  const lich=derive(structuredClone(entries('2024').find(entry=>entry.name==='Lich').data),'monster',schema,'2024');
  lich.legendary_actions_enabled=1;setInLair(lich,true);
  assert.deepEqual([lich.legendary_actions_enabled,legendaryUses(lich,'actions').max,lich.legendary_resistance],[2,4,5]);
  setInLair(lich,false);assert.deepEqual([lich.legendary_actions_enabled,lich.legendary_resistance],[1,4]);
});

test('legendary actions return at the start of its turn and resistances after a long rest',async()=>{
  const lich=derive(structuredClone(entries('2024').find(entry=>entry.name==='Lich').data),'monster',schema,'2024');
  assert.equal(hasCombatEffects(lich,[turn]),false);
  lich.legendary_actions_enabled=0;lich.legendary_resistance=1;
  assert.equal(hasCombatEffects(lich,[{...turn,isCurrent:false}]),false);assert.equal(hasCombatEffects(lich,[turn]),true);
  const {data}=await advanceCombatEffects(lich,turn);
  assert.equal(data.legendary_actions_enabled,3);assert.equal(data.legendary_resistance,1);
  longRest(data,'2024');assert.equal(data.legendary_resistance,4);
});

test('a sheet saved without the maximum keeps its number untouched',async()=>{
  const old=derive({legendary_actions_enabled:1,legendary_resistance:2},'monster',schema,'2014');
  assert.equal(hasCombatEffects(old,[turn]),false);longRest(old,'2014');
  assert.deepEqual([old.legendary_actions_enabled,old.legendary_resistance],[1,2]);
});
