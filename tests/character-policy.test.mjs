import test from 'node:test';
import assert from 'node:assert/strict';
import {isCharacterFieldEditable,isCharacterItemFieldEditable,canRemoveCharacterItem} from '../character-policy.js';

test('character field policy permits session state and narrative, never construction or whole-object replacement',()=>{
  for(const path of ['core.name','sheet.hp.value','sheet.hp.temp','sheet.bars.bar_1.value','sheet.xp','sheet.currency.gp','sheet.inspiration','sheet.exhaustion','sheet.conditions','sheet.death.fail','sheet.hitDicePools.10.value','sheet.slots.l9.value','sheet.pactSlots.value','sheet.resources.focus.value','sheet.resources.focus.spent','sheet.notes','sheet.traits.ideals','sheet.portraitFocus.x'])assert.equal(isCharacterFieldEditable(path),true,path);
  for(const path of ['sheet.level','sheet.hp.max','sheet.bars.bar_1.max','sheet.hpBaseMax','sheet.hpConModifier','sheet.abilities.str.score','sheet.saves.str.prof','sheet.skills.arcana.expert','sheet.prof','sheet.ac','sheet.speed','sheet.class','sheet.race','sheet.background','sheet.proficiencies','sheet.languages','sheet.rulesEdition','sheet.slots.l9.max','sheet.slots.l0.value','sheet.pactSlots.level','sheet.hitDicePools.0.die','sheet.hitDicePools.0.max','sheet.resources.focus.max','sheet.resources','sheet.resources.__proto__.value','sheet.advancementLedger','sheet.spells','core','sheet',undefined])assert.equal(isCharacterFieldEditable(path),false,String(path));
  for(const path of ['prepared','equipped','quantity','attuned','data.uses.value'])assert.equal(isCharacterItemFieldEditable(path),true,path);
  for(const path of ['data','name','data.damage','data.uses.max','data.activities'])assert.equal(isCharacterItemFieldEditable(path),false,path);
});

test('removal keeps parents and shared grants intact while allowing ordinary possessions',()=>{
  const data={inventory:[{id:'rope',type:'equipment'},{id:'linked',type:'equipment',advancementParentIds:['origin']}],features:[{id:'class',type:'class'},{id:'child',type:'feature'},{id:'parent',type:'feature'},{id:'old-origin',type:'race'}],spells:[{id:'spell',type:'spell'}],advancementLedger:{parents:{origin:{owned:['parent']}},grants:{child:{owners:['origin','other']}}}};
  for(const [path,id] of [['sheet.inventory','rope'],['spells','spell']])assert.equal(canRemoveCharacterItem(data,path,id),true);
  for(const [path,id] of [['sheet.inventory','linked'],['sheet.features','class'],['sheet.features','child'],['sheet.features','parent'],['sheet.features','old-origin'],['sheet.inventory','missing'],['__proto__','x']])assert.equal(canRemoveCharacterItem(data,path,id),false);
});
