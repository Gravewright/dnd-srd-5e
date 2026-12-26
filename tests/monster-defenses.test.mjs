import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONDITIONS,DAMAGE_TYPES,conditionSet,damage,damageSource,derive,incomingParts,scaleParts,undecidedTraits} from '../rules.js';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
const schema=read('schemas/monster.schema.json');
const monsters=Object.fromEntries(['2014','2024'].map(edition=>[edition,new Map(read(`compendiums/monsters-${edition}.json`).packs[0].entries.map(entry=>[entry.name,entry.data]))]));
const monster=(edition,name)=>derive(structuredClone(monsters[edition].get(name)),'monster',schema,edition);
const loss=(data,amount,options)=>{const before=data.hp.value;damage(data,amount,options);return before-data.hp.value;};

test('every defense line of both editions becomes data and keeps the SRD wording',()=>{
  const labels={2014:/^(Damage (?:Vulnerabilit|Resistance|Immunit)|Condition Immunit)/,2024:/^(Vulnerabilities|Resistances|Immunities) /};
  for(const [edition,entries] of Object.entries(monsters))for(const [name,data] of entries){
    const printed=data.description.split(/\n(?:Challenge|CR) /)[0].split('\n').filter(line=>labels[edition].test(line)).length;
    assert.equal(data.resistances?data.resistances.split(' · ').length:0,printed,name);
    for(const values of Object.values(data.damageTraits))assert.ok(values.every(type=>DAMAGE_TYPES.includes(type)),name);
    assert.ok(data.conditionImmunities.every(id=>[...CONDITIONS,'exhaustion'].includes(id)),name);
    const text=data.resistances.toLowerCase();
    for(const word of [...Object.values(data.damageTraits).flat(),...data.conditionImmunities])assert.ok(text.includes(word),`${name}: ${word}`);
    if(printed)assert.ok(Object.values(data.damageTraits).some(values=>values.length)||data.conditionImmunities.length||data.conditionalDamageTraits||data.conditionalConditionImmunities,name);
  }
});

test('resistance, immunity and vulnerability change the damage a monster takes',()=>{
  assert.equal(loss(monster('2014','Adult Red Dragon'),40,{damageType:'fire'}),0);
  assert.equal(loss(monster('2024','Lich'),40,{damageType:'cold'}),20);
  assert.equal(loss(monster('2014','Magma Mephit'),6,{damageType:'cold'}),12);
  assert.equal(loss(monster('2024','Badger'),4,{damageType:'poison'}),2);
});

test('a qualified defense applies only when the attack is known, otherwise the GM chooses',()=>{
  const werewolf=()=>monster('2014','Werewolf'),types=['slashing'];
  assert.equal(undecidedTraits(werewolf(),types,{}).length,1);
  assert.equal(loss(werewolf(),10,{damageType:'slashing'}),10,'unknown does not apply by itself');
  assert.equal(loss(werewolf(),10,{damageType:'slashing',accepted:[0]}),0,'the GM applies it');
  assert.equal(loss(werewolf(),10,{damageType:'slashing',source:{magical:false,silvered:false}}),0);
  for(const source of [{magical:true},{magical:false,silvered:true},damageSource({type:'spell'})]){
    assert.equal(undecidedTraits(werewolf(),types,source).length,0);
    assert.equal(loss(werewolf(),10,{damageType:'slashing',source,accepted:[0]}),10);
  }
  assert.deepEqual(damageSource({type:'weapon',data:{magicBonus:1}}),{spell:false,magical:true});
  assert.equal(damageSource({type:'weapon',data:{magicBonus:0,rarity:''}}).magical,undefined);
  assert.equal(monsters['2014'].get('Pit Fiend').attacks.every(attack=>attack.data.magical===true),true);
});

test('a monster with a chosen damage type resists only that type',()=>{
  const dragon=monster('2024','Half-Dragon');
  assert.equal(undecidedTraits(dragon,['fire']).length,1);
  dragon.chosenDamageType='fire';
  assert.equal(undecidedTraits(dragon,['fire','cold']).length,0);
  assert.equal(loss(dragon,10,{damageType:'fire'}),5);assert.equal(loss(dragon,10,{damageType:'cold'}),10);
});

test('condition immunity removes the condition and exhaustion',()=>{
  const lich=monster('2024','Lich');lich.conditions=['frightened','prone'];
  assert.deepEqual([...conditionSet(lich)],['prone']);
  assert.equal(derive({...structuredClone(monsters['2024'].get('Lich')),exhaustion:3},'monster',schema,'2024').exhaustion,0);
});

test('damage of two types resists each part, in one event',()=>{
  const lich=monster('2024','Lich');lich.concentration={active:true,sourceId:'spell',pendingChecks:[]};
  assert.equal(loss(lich,[{amount:21,type:'cold'},{amount:9,type:'fire'},{amount:8,type:'poison'}]),19);
  assert.equal(lich.concentration.pendingChecks.length,1);assert.equal(lich.lastDamage.amount,19);
  assert.deepEqual(scaleParts([{amount:7,type:'fire'},{amount:5,type:'cold'}],.5).map(part=>part.amount),[4,2]);
  assert.deepEqual(scaleParts([{amount:7,type:'fire'},{amount:4,type:'cold'}],.5).map(part=>part.amount),[3,2]);
  const reduced={effects:[{data:{modifiers:[{target:'damage.received',operation:'reduce',value:3}]}}]};
  assert.deepEqual(incomingParts(reduced,[{amount:2,type:'fire'},{amount:5,type:'cold'}]).map(part=>part.amount),[0,4]);
});
