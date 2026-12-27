import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deriveActivities,activityFormula,consumeActivity} from '../activities.js';

const hero={prof:2,level:5,abilities:{str:{score:16,mod:3}},spell:{mod:3},saves:{dex:{mod:4}}};
test('weapons reuse ability, proficiency, versatile and critical formulas',()=>{
  const item={name:'Practice weapon',data:{damage:'1d8',versatile:'1d10',damage_type:'slashing',attack_ability:'str'}};
  const activity=deriveActivities(item,{collection:'weapons'})[0];
  assert.equal(activityFormula(activity,'attack',hero,item),'1d20 + 5');
  assert.equal(activityFormula(activity,'damage',hero,item,{twoHanded:true,critical:true}),'max(0, 2d10 + (3))');
});
test('spell activities scale healing, preserve manual application and parse only structured resolution',()=>{
  const item={name:'Practice magic',data:{level:1,damage:'1d8',resolution:'save_dex',formulaProfile:{version:1,kind:'healing',base:{dice:[{number:1,faces:8}],spellModifier:true},scaling:{mode:'slot',dice:[{number:1,faces:8}]}}}};
  const activity=deriveActivities(item,{collection:'spells'})[0];
  assert.equal(activity.saveAbility,'dex');assert.equal(activity.onSave,'manual');
  assert.equal(activityFormula(activity,'damage',hero,item,{slotLevel:2}),'max(0, 1d8 + 3 + 1d8)');
  item.data.formulaProfile.applicationManual=true;
  assert.equal(deriveActivities(item,{collection:'spells'})[0].damageKind,null);
  item.data.description='Half damage on a successful save.';
  assert.equal(deriveActivities(item,{collection:'spells'})[0].onSave,'manual');
});
test('monster attacks and consumable quantity work without custom activity metadata',()=>{
  const attack={data:{damage:'1d4',attack_bonus:5,attack_ability:'none',proficient:false}};
  const activity=deriveActivities(attack,{collection:'attacks'})[0];
  assert.equal(activity.kind,'weapon');assert.equal(activityFormula(activity,'attack',hero,attack),'1d20 + 5');
  const consumable={type:'consumable',quantity:2,data:{healingFormula:'2d4+2'}};
  const drink=deriveActivities(consumable,{collection:'inventory'})[0];
  assert.equal(drink.cost.kind,'quantity');consumeActivity({},consumable,drink);assert.equal(consumable.quantity,1);
});
test('explicit activities reject ambiguous costs, oversized inputs and hostile formulas',()=>{
  const row={id:'burst',label:'Practice burst',kind:'damage',damageFormula:'2d6',damageType:'fire',saveAbility:'dex',onSave:'half',cost:{kind:'uses',amount:1}};
  assert.equal(deriveActivities({data:{activities:[row]}})[0].damageKind,'damage');
  for(const activities of [[{...row,damageFormula:'fetch(1)'}],[{...row,cost:{kind:'quantity',amount:0}}],[row,row],Array(17).fill(row),[{...row,damageType:'banana'}]])
    assert.throws(()=>deriveActivities({data:{activities}}),{code:'activity_invalid'});
});
test('costs use existing innate, normal slot and quantity rules',()=>{
  const item={id:'spell',name:'Practice spell',data:{level:1,damage:'1d6'}};
  const data={slots:{l1:{value:2,max:2}}},activity=deriveActivities(item,{collection:'spells'})[0];
  consumeActivity(data,item,activity,{slotLevel:1});assert.equal(data.slots.l1.value,1);
  const potion={quantity:2,data:{activities:[{label:'Drink',kind:'healing',damageFormula:'1d4',cost:{kind:'quantity'}}]}};
  consumeActivity({},potion,deriveActivities(potion)[0]);assert.equal(potion.quantity,1);
});
test('healing potions, Periapt of Health and Second Wind roll the amount their own SRD text gives',()=>{
  const rows=['2014','2024'].flatMap(edition=>JSON.parse(readFileSync(new URL(`../compendiums/${edition}.json`,import.meta.url),'utf8')).packs.flatMap(pack=>pack.entries));
  const healing=rows.filter(row=>['consumable','equipment'].includes(row.type)&&row.data.healingFormula);
  assert.equal(healing.length,7);
  for(const row of healing)assert.ok(row.data.description.replace(/\s+/g,' ').includes(`${row.data.healingFormula} Hit Points`),row.name);
  const winds=rows.filter(row=>row.name==='Second Wind');assert.equal(winds.length,2);
  const fighter={level:7,prof:3,abilities:{},advancementLedger:{parents:{a:{type:'class',classLevel:5,item:{data:{identifier:'fighter'}}}}}};
  for(const row of winds){
    assert.match(row.data.description,/1d10 (?:\+|plus) your fighter level/i);
    const activity=deriveActivities(row,{collection:'features'})[0],d={...fighter,rulesEdition:row.data.rulesEdition};
    assert.equal(activity.damageKind,'healing');
    assert.equal(activityFormula(activity,'damage',d,row),'max(0, 1d10 + 5)');
    assert.equal(activityFormula(activity,'damage',{...d,advancementLedger:{}},row),'max(0, 1d10 + 7)');
  }
});
