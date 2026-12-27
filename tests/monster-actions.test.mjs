import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {activityFormula,damageAmounts,damageChoice,damagePlan,deriveActivities} from '../activities.js';
import {createActivityController} from '../activity-controller.js';
import {advanceCombatEffects,advanceEffectClocks} from '../combat-rules.js';
import {derive,longRest,shortRest} from '../rules.js';
import {actionBlocked,actionItems,addMissingActions,applyConditionGroups,castingLevels,conditionClock,conditionGroups,creatureExcluded,creatureKind,findAction,monsterSpell,pendingRecharges,resolveRepeat,sequenceSlots,setRecharged,slotOptions,spendAction,spendCasting,takeSlot} from '../monster-actions.js';
import {fixture} from './combat-fixture.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
const schema=read('schemas/monster.schema.json');
const books=Object.fromEntries(['2014','2024'].map(edition=>[edition,new Map(read(`compendiums/monsters-${edition}.json`).packs.flatMap(pack=>pack.entries).map(entry=>[entry.name,entry.data]))]));
const spells=Object.fromEntries(['2014','2024'].map(edition=>[edition,new Map(read(`compendiums/${edition}.json`).packs.flatMap(pack=>pack.entries).filter(entry=>entry.type==='spell').map(entry=>[entry.id,entry]))]));
const monster=(edition,name)=>derive(structuredClone(books[edition].get(name)),'monster',schema,edition);
const action=(d,name,group)=>actionItems(d).find(item=>item.name.split(' (')[0]===name&&(!group||item.data.group===group));
const uuid=(()=>{let next=0;return ()=>`id-${++next}`;})();
const context=(extra={})=>({uuid,name:id=>id,itemName:'Test',origin:'dragon:item',sourceTokenId:'dragon',targetTokenId:'hero',currentTokenId:'dragon',edition:'2014',...extra});

/** Dice as the VTT returns them: a span in the expression and one fact per die. */
export function dice(expression,face){
  const rolls=[];let index=0;
  const values=expression.replace(/(\d+)d(\d+)(kh1|kl1)?/g,(text,count,sides,keep,start)=>{
    const facts=Array.from({length:Number(count)},()=>({id:`f${index}`,face:Math.min(Number(sides),face(index++,Number(sides)))}));
    const kept=keep?[...facts].sort((a,b)=>keep==='kh1'?b.face-a.face:a.face-b.face)[0]:null;
    rolls.push({sourceSpan:{start,end:start+text.length},plan:{initial:{count:Number(count),sides:Number(sides)},operations:[]},facts,selection:Object.fromEntries(facts.map(fact=>[fact.id,!kept||fact===kept?'active':'dropped']))});
    return String(facts.filter(fact=>!kept||fact===kept).reduce((sum,fact)=>sum+fact.face,0));
  });
  assert.match(values,/^(?:max|[\d\s()+*,.-])+$/);
  return {value:{value:Function(`const max=Math.max;return (${values});`)()},rolls};
}

test('every stored activity, sequence and spell of both editions can run',()=>{
  const counted={};
  for(const [edition,entries]of Object.entries(books))for(const name of entries.keys()){
    const d=monster(edition,name),count=counted[edition]??={attacks:0,actions:0};
    assert.equal(new Set(actionItems(d).map(item=>item.id)).size,actionItems(d).length,name);
    for(const [collection,items]of [['attacks',d.attacks],['monsterActions',d.monsterActions]])for(const item of items){
      count[collection==='attacks'?'attacks':'actions']++;
      assert.ok(item.data.description.startsWith(item.name.split(' (')[0]),`${name}: ${item.name} keeps the printed text`);
      for(const activity of deriveActivities(item,{collection})){
        if(activity.attack)assert.match(activityFormula(activity,'attack',d,item),/^1d20 \+ -?\d+$/,name);
        if(activity.damageKind)for(const critical of [false,true]){
          const damageType=damageChoice(activity,d)?.options[0]||'',plan=damagePlan(activity,d,item,{critical,damageType});
          assert.ok(plan.expression.length<=512,name);
          const result=dice(plan.expression,()=>2),parts=damageAmounts(plan,result,result.value.value);
          assert.equal(parts.reduce((sum,part)=>sum+part.amount,0),result.value.value,`${name}: ${item.name}`);
        }
        for(const index of (activity.alternatives||[]).keys())assert.ok(damagePlan(activity,d,item,{alternative:index}).expression);
        if(activity.saveAbility)assert.match(activityFormula(activity,'save',d,item),/^1d20/);
      }
      const sequence=item.data.sequence;
      for(const variant of (sequence?.variants||[]).keys()){
        const plan=sequenceSlots(d,item,{variant,count:4});assert.ok(plan.slots.length,`${name}: ${item.name}`);
        for(const [index,slot]of plan.slots.entries()){assert.ok(slot.options.length,`${name}: ${item.name}`);assert.ok(slotOptions(plan,index,[]).length);}
      }
      for(const [group,row]of (item.data.casting?.groups||[]).entries())for(const [index,spell]of row.spells.entries()){
        const source=spells[edition].get(spell.ref);assert.equal(source?.name,spell.name,name);assert.equal(source.data.level,spell.level,`${name}: ${spell.name}`);
        assert.ok(castingLevels(item,{group,spell:index}).length);
        assert.ok(monsterSpell(source,item,{group,spell:index}).castLevel>=spell.level);
      }
    }
  }
  assert.deepEqual(counted,{2014:{attacks:514,actions:511},2024:{attacks:423,actions:542}});
});

test('recharge, daily uses and legendary actions are spent once and come back at the right time',async()=>{
  const d=monster('2014','Adult Red Dragon'),breath=action(d,'Fire Breath'),wing=action(d,'Wing Attack');
  spendAction(d,breath);assert.equal(actionBlocked(d,breath),'monsterNotRecharged');assert.throws(()=>spendAction(d,breath),{code:'monsterNotRecharged'});
  spendAction(d,wing);assert.equal(d.legendary_actions_enabled,1);assert.equal(actionBlocked(d,wing),'monsterLegendarySpent');
  const asked=[],turn=result=>advanceCombatEffects(d,{phase:'start',isCurrent:true},{roll:async(expression,_id,options)=>{asked.push([expression,options.recharge]);return result;}});
  const failed=await turn(4);assert.equal(action(failed.data,'Fire Breath').data.rechargeRoll.ready,false);assert.equal(failed.data.legendary_actions_enabled,3);
  const ready=await turn(5);assert.equal(action(ready.data,'Fire Breath').data.rechargeRoll.ready,true);
  assert.deepEqual(asked,[['1d6','Fire Breath'],['1d6','Fire Breath']]);
  const other=await advanceCombatEffects(d,{phase:'start',isCurrent:false},{roll:async()=>assert.fail('another creature\'s turn')});assert.equal(other.changed,false);
  d.bars.bar_1.value=0;assert.deepEqual(pendingRecharges(d),[],'a dead monster does not recharge');
});

test('breath weapons of one group recharge together, and a rest recharges everything',()=>{
  const d=monster('2014','Adult Gold Dragon'),fire=action(d,'Fire Breath'),weak=action(d,'Weakening Breath');
  spendAction(d,fire);assert.equal(actionBlocked(d,weak),'monsterNotRecharged');assert.equal(pendingRecharges(d).length,1);
  setRecharged(d,weak.id,true);assert.equal(actionBlocked(d,fire),null);
  spendAction(d,fire);shortRest(d,'2014');assert.equal(actionBlocked(d,weak),null);
});

test('an action limited to one per round returns on the monster\'s own turn',async()=>{
  const d=monster('2024','Lich'),disrupt=action(d,'Disrupt Life');
  spendAction(d,disrupt);assert.equal(actionBlocked(d,disrupt),'monsterUsedThisRound');
  const {data}=await advanceCombatEffects(d,{phase:'start',isCurrent:true},{});assert.equal(actionBlocked(data,action(data,'Disrupt Life')),null);
});

test('sequences follow the printed attacks, replacements and limits',()=>{
  const names=(d,item,options)=>sequenceSlots(d,item,options).slots.map(slot=>slot.options.map(option=>option.spell||option.action));
  const red=monster('2014','Adult Red Dragon');
  assert.deepEqual(names(red,action(red,'Multiattack')),[['Frightful Presence'],['Bite'],['Claw'],['Claw']]);
  const hydra=monster('2014','Hydra');assert.equal(names(hydra,action(hydra,'Multiattack')).length,5);
  hydra.heads=7;assert.equal(names(hydra,action(hydra,'Multiattack')).length,7,'the GM edits the heads');
  const fungus=monster('2014','Violet Fungus'),plan=sequenceSlots(fungus,action(fungus,'Multiattack'));assert.equal(plan.roll,'1d4');assert.equal(plan.slots.length,0);
  assert.equal(sequenceSlots(fungus,action(fungus,'Multiattack'),{count:3}).slots.length,3);
  const vampire=monster('2014','Vampire'),attacks=sequenceSlots(vampire,action(vampire,'Multiattack')),bite=attacks.slots[0].options.find(option=>option.action==='Bite');
  const used=takeSlot(attacks,[],0,{...bite,replaces:false});assert.ok(!slotOptions(attacks,1,used).some(option=>option.action==='Bite'),'only one attack can be a bite');
  const turtle=monster('2014','Dragon Turtle'),claws=sequenceSlots(turtle,action(turtle,'Multiattack')),tail=slotOptions(claws,1,[]).find(option=>option.replaces);
  assert.equal(tail.action,'Tail');assert.equal(takeSlot(claws,[],1,tail).filter(row=>row?.skipped).length,1,'the tail takes the place of two claws');
});

test('spell lists spend their own uses and keep the printed level, DC and attack',()=>{
  const lich=monster('2014','Lich'),list=action(lich,'Spellcasting'),{groups}=list.data.casting,ninth=groups.findIndex(group=>group.level===9);
  assert.deepEqual([list.data.casting.casterLevel,list.data.casting.dc,list.data.casting.attack],[18,20,12]);
  spendCasting(lich,list,{group:ninth,spell:0});assert.throws(()=>spendCasting(lich,list,{group:ninth,spell:0}),{code:'spell_slot_unavailable'});
  const first=groups.findIndex(group=>group.level===1),missile=groups[first].spells.findIndex(spell=>spell.name==='Magic Missile');
  assert.ok(castingLevels(list,{group:first,spell:missile}).some(row=>row.level===5));
  const fifth=castingLevels(list,{group:first,spell:missile}).find(row=>row.level===5),before=groups[fifth.group].uses.value;
  spendCasting(lich,list,{group:first,spell:missile,slot:fifth.group});assert.equal(groups[fifth.group].uses.value,before-1);
  longRest(lich,'2014');assert.equal(groups[ninth].uses.value,1);
  const ray=groups[0].spells.findIndex(spell=>spell.name==='Ray of Frost'),cast=monsterSpell(spells['2014'].get(groups[0].spells[ray].ref),list,{group:0,spell:ray});
  assert.equal(activityFormula(deriveActivities(cast.item,{collection:'spells'})[0],'damage',{...lich,level:cast.casterLevel},cast.item),'max(0, 1d8 + 3d8)','an 18th-level caster rolls four dice');
  const mage=monster('2024','Mage'),spellcasting=action(mage,'Spellcasting'),rows=spellcasting.data.casting.groups,day=rows.findIndex(group=>group.spells.some(spell=>spell.name==='Fireball')),ball=rows[day].spells.findIndex(spell=>spell.name==='Fireball');
  const fireball=monsterSpell(spells['2024'].get(rows[day].spells[ball].ref),spellcasting,{group:day,spell:ball});
  assert.equal(fireball.castLevel,4);assert.equal(fireball.dc,14);
  assert.equal(activityFormula(deriveActivities(fireball.item,{collection:'spells'})[0],'damage',mage,fireball.item,{slotLevel:4}),'max(0, 8d6 + 1d6)');
  spendCasting(mage,spellcasting,{group:day,spell:ball});assert.equal(rows[day].spells[ball].uses.value,1);
  assert.equal(mage.ac,books['2024'].get('Mage').ac,'"included in AC" leaves the AC alone');
  const fiend=monster('2024','Pit Fiend'),twice=action(fiend,'Hellfire Spellcasting');
  spendCasting(fiend,twice,{group:0,spell:0});assert.equal(actionBlocked(fiend,twice),'monsterNotRecharged');spendCasting(fiend,twice,{group:0,spell:0});
  assert.throws(()=>spendCasting(fiend,twice,{group:0,spell:0}),{code:'monsterNotRecharged'});
});

test('printed exceptions compare only a type the sheet states',()=>{
  const ghoul=monster('2014','Ghoul'),claws=action(ghoul,'Claws');assert.deepEqual(claws.data.excludes,['elf','undead']);
  const elf={features:[{type:'race',name:'High Elf'}]},half={features:[{type:'race',name:'Half-Elf'}]};
  assert.equal(creatureExcluded(claws,creatureKind(elf,'character')),true);assert.equal(creatureExcluded(claws,creatureKind(half,'character')),false);
  assert.equal(creatureExcluded(claws,creatureKind({},'character')),null,'an unknown type stays with the GM');
  assert.equal(creatureExcluded(claws,creatureKind(ghoul,'monster')),true);
});

test('conditions follow the failed save, the margin, the size and the immunity',()=>{
  const drow=deriveActivities(action(monster('2014','Drow'),'Hand Crossbow'),{collection:'attacks'})[0];
  assert.deepEqual(conditionGroups(drow,{failed:false}),[]);
  assert.deepEqual(conditionGroups(drow,{failed:true,total:10,dc:13})[0].ids,['poisoned']);
  assert.deepEqual(conditionGroups(drow,{failed:true,total:8,dc:13})[0].ids,['poisoned','unconscious']);
  const target=derive({bars:{bar_1:{value:20,max:20}}},'character',read('schemas/character.schema.json'),'2014');
  const wing=deriveActivities(action(monster('2014','Adult Red Dragon'),'Wing Attack'),{collection:'monsterActions'})[0];
  assert.deepEqual(applyConditionGroups(target,conditionGroups(wing,{failed:true}),context()).applied,['prone']);
  assert.deepEqual(applyConditionGroups(target,[{ids:['prone']}],context()).applied,['prone']);assert.equal(target.effects.length,1,'the same action does not pile up');
  const undead=monster('2014','Zombie');assert.deepEqual(applyConditionGroups(undead,[{ids:['poisoned']}],context()).immune,['poisoned']);assert.equal(undead.effects.length,0);
  const giant=monster('2014','Hill Giant');assert.deepEqual(applyConditionGroups(giant,[{ids:['grappled'],maxSize:'large'}],context()).tooLarge,['grappled']);
});

test('durations count the turns the SRD names',()=>{
  const minute=conditionClock({unit:'minute',value:1},context());assert.deepEqual([minute.type,minute.value,minute.expires],['rounds',10,'end']);
  const lich=conditionClock({unit:'turn',value:1,expires:'start',of:'source'},context());assert.equal(lich.sourceTokenId,'dragon');assert.equal(lich.value,1);
  assert.equal(conditionClock({unit:'turn',value:1,expires:'end',of:'source'},context()).value,2,'the end of the NEXT turn skips the current one');
  assert.equal(conditionClock({unit:'turn',value:1,expires:'end',of:'target'},context()).value,1);
  const d={effects:[]};applyConditionGroups(d,[{ids:['paralyzed'],until:{unit:'turn',value:1,expires:'start',of:'source'}}],context());
  assert.equal(advanceEffectClocks(d,{phase:'start',tokenId:'other',isCurrent:true}).changed,false);
  assert.equal(advanceEffectClocks(d,{phase:'start',tokenId:'dragon'}).data.effects[0].enabled,false);
});

test('a repeated save ends the condition, and a second failure brings the next one',()=>{
  for(const edition of ['2014','2024']){
    const basilisk=monster(edition,'Basilisk'),gaze=deriveActivities(action(basilisk,'Petrifying Gaze'),{collection:'monsterActions'})[0],target={effects:[],conditions:[]};
    applyConditionGroups(target,conditionGroups(gaze,{failed:true,dc:12}),context({edition}));
    assert.deepEqual(target.effects.map(effect=>effect.data.conditionId),['restrained'],edition);assert.equal(target.effects[0].data.repeatSave.dc,12);
    const ended=structuredClone(target);resolveRepeat(ended,ended.effects[0].data.conditionGroup,true,context());assert.equal(ended.effects.length,0);
    resolveRepeat(target,target.effects[0].data.conditionGroup,false,context());assert.deepEqual(target.effects.map(effect=>effect.data.conditionId),['petrified'],edition);
  }
});

test('a Draconic Origin damage type is chosen, never guessed',()=>{
  const d=monster('2024','Half-Dragon'),breath=action(d,'Dragon’s Breath'),activity=deriveActivities(breath,{collection:'monsterActions'})[0];
  assert.equal(damagePlan(activity,d,breath).spans[0].type,'');assert.equal(damagePlan(activity,d,breath,{damageType:'cold'}).spans[0].type,'cold');
  d.chosenDamageType='acid';assert.equal(damagePlan(activity,d,breath).spans[0].type,'acid');
});

test('compendium actions are added once and leave every stored value alone',()=>{
  const source=books['2014'].get('Adult Red Dragon'),old=structuredClone(source);
  delete old.monsterActions;old.attacks=old.attacks.slice(0,1);old.attacks[0].data.damage='9d9';old.legendary_actions_enabled=1;delete old.legendary_actions_max;
  const d=derive(old,'monster',schema,'2014'),kept=structuredClone(d.attacks[0]),added=addMissingActions(d,source);
  assert.equal(added.length,source.attacks.length-1+source.monsterActions.length);assert.deepEqual(d.attacks[0],kept);assert.equal(d.legendary_actions_enabled,1);assert.equal(d.legendary_actions_max,3);
  assert.deepEqual(addMissingActions(d,source),[]);
  const steps=sequenceSlots(d,action(d,'Multiattack')).slots;assert.ok(steps.every(slot=>slot.options.length));
  assert.equal(findAction(d,'missing','Bite').data.damage,'9d9','a step finds an attack stored under another id by name');
});

test('one breath hits three targets: saves, resistance, legendary resistance and conditions',async()=>{
  const world=fixture(),{docs,tokens,hooks}=world,actor=(id,type,data)=>{docs.set(id,{id,tokenId:null,name:id,actorType:type,version:1,sheetVersion:1,canEdit:true,data});tokens.push({id:`${id}-token`,actorId:id,actorType:type,conditions:[],version:1,linkMode:'linked'});};
  const character=read('schemas/character.schema.json');
  actor('dragon','monster',monster('2014','Adult Red Dragon'));actor('knight','character',{...derive({bars:{bar_1:{value:100,max:100}}},'character',character,'2014'),damageTraits:{resistances:['fire'],immunities:[],vulnerabilities:[]}});
  actor('rogue','character',derive({bars:{bar_1:{value:100,max:100}}},'character',character,'2014'));actor('lich','monster',monster('2014','Lich'));
  let face=1;hooks.diceResult=call=>dice(call.payload.expression,()=>face);
  const controller=createActivityController({...world.client(),t:key=>key}),source={actorId:'dragon',tokenId:'dragon-token',sceneId:'scene'},target=id=>({actorId:id,tokenId:`${id}-token`,sceneId:'scene'});
  const breath=action(docs.get('dragon').data,'Fire Breath'),prepared=await controller.prepare({source,collection:'monsterActions',itemId:breath.id});
  await controller.use(prepared.id);assert.equal(action(docs.get('dragon').data,'Fire Breath').data.rechargeRoll.ready,false);
  face=20;assert.equal((await controller.roll(prepared.id,'save',{target:target('knight')})).success,false);
  assert.equal((await controller.roll(prepared.id,'save',{target:target('rogue')})).dc,21);
  face=1;assert.equal((await controller.roll(prepared.id,'save',{target:target('lich')})).success,false);
  await controller.resist(prepared.id,target('lich'));assert.equal(docs.get('lich').data.legendary_resistance,2);
  await assert.rejects(controller.resist(prepared.id,target('knight')),{code:'resource_unavailable'});
  face=3;const rolled=await controller.roll(prepared.id,'damage');assert.deepEqual(rolled.parts,[{amount:54,type:'fire',group:'main'}]);
  await controller.apply(prepared.id,target('knight'));await controller.apply(prepared.id,target('rogue'),{multiplier:.5});
  assert.equal(docs.get('knight').data.bars.bar_1.value,73);assert.equal(docs.get('rogue').data.bars.bar_1.value,73);
  await assert.rejects(controller.prepare({source,collection:'monsterActions',itemId:breath.id}).then(next=>controller.use(next.id)),{code:'monsterNotRecharged'});

  const presence=await controller.prepare({source,collection:'monsterActions',itemId:action(docs.get('dragon').data,'Frightful Presence').id});
  face=1;await controller.roll(presence.id,'save',{target:target('rogue')});await controller.apply(presence.id,target('rogue'),{conditions:true});
  const effect=docs.get('rogue').data.effects[0];assert.equal(effect.data.conditionId,'frightened');assert.equal(effect.data.repeatSave.dc,19);
  face=20;const repeated=await controller.repeat(target('rogue'),effect.data.conditionGroup);assert.equal(repeated.success,true);assert.equal(docs.get('rogue').data.effects.length,0);
});

test('an attack splits its damage by type and adds the saving throw rider on its own',()=>{
  const d=monster('2014','Adult Red Dragon'),bite=action(d,'Bite'),activity=deriveActivities(bite,{collection:'attacks'})[0],plan=damagePlan(activity,d,bite,{critical:true});
  assert.equal(plan.expression,'max(0, 4d10+8) + 4d6');
  const result=dice(plan.expression,()=>2);assert.deepEqual(damageAmounts(plan,result,result.value.value).map(part=>[part.amount,part.type]),[[16,'piercing'],[8,'fire']]);
  const spider=monster('2014','Giant Spider'),poison=action(spider,'Bite'),hit=damagePlan(deriveActivities(poison,{collection:'attacks'})[0],spider,poison,{critical:true});
  assert.equal(hit.expression,'max(0, 2d8+3) + 2d8');assert.deepEqual(hit.spans.map(span=>span.group),['main','save']);
  bite.data.damage='1d4';assert.match(damagePlan(activity,d,bite).expression,/^max\(0, 1d4\)/,'the editable damage field still rules the first part');
});
