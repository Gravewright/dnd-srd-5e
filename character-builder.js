import {ABILITIES} from './rules.js';
import {planAdvancement,syncAdvancementLevel} from './advancement.js';
import {assignAbilityScores} from './character-abilities.js';

export {STANDARD_ARRAY} from './character-abilities.js';
const clone=value=>structuredClone(value);
const fail=code=>{throw Object.assign(new Error(code),{code});};
const subclass=item=>item?.data?.isSubclass===true||item?.data?.classType==='subclass'||item?.data?.subclass===true;
const active=value=>Array.isArray(value)?value.length>0:value&&typeof value==='object'?Object.values(value).some(active):typeof value==='string'?value.trim().length>0:typeof value==='number'?value!==0:value===true;

export function characterClasses(draft){
  return Object.values(draft?.advancementLedger?.parents||{}).filter(parent=>parent.type==='class'&&!subclass(parent.item))
    .map(parent=>({id:parent.id,item:clone(parent.item),level:parent.classLevel,source:parent.source}));
}

export function characterLevel(draft){return characterClasses(draft).reduce((sum,parent)=>sum+parent.level,0);}

// Do not reinterpret an existing manual character as a blank character. Notes,
// appearance and name may already have been entered; the builder preserves them.
export function canCreateCharacter(draft={}){
  if(Number(draft.level||1)!==1||['class','race','background','proficiencies','languages','hitdice'].some(key=>active(draft[key])))return false;
  if(Object.keys(draft.advancementLedger?.parents||{}).length)return false;
  if(['features','inventory','weapons','equipment','spells','effects','conditions','currency','slots','toolProficiencies','toolExpertise','weaponProficiencies','languageIds','mechanicalTraits','abilityScoreBases'].some(key=>active(draft[key])))return false;
  if(ABILITIES.some(id=>Number(draft.abilities?.[id]?.score??10)!==10||draft.saves?.[id]?.prof))return false;
  if(Object.values(draft.skills||{}).some(skill=>skill?.prof||skill?.expert))return false;
  if([draft.hpBaseMax,draft.bars?.bar_1?.max,draft.bars?.bar_1?.value,draft.hp?.max,draft.hp?.value].some(value=>value!==undefined&&![0,10].includes(value)))return false;
  if([draft.xp,draft.exhaustion,draft.init_misc,draft.classHitPointLevels,draft.bars?.bar_2?.value,draft.hp?.temp].some(active))return false;
  if(draft.speed!==undefined&&draft.speed!==30||draft.ac!==undefined&&draft.ac!==10||draft.inspiration)return false;
  return true;
}

export function assignStandardArray(draft,scores){
  return assignAbilityScores(draft,scores);
}

function validateItem(item,type,edition){
  if(!item?.id||item.type!==type||type==='class'&&subclass(item))fail('builder_invalid_source');
  if(item.data?.rulesEdition&&item.data.rulesEdition!==edition)fail('source_edition_mismatch');
}
const cancelled=signal=>signal?.aborted;
function result(data,plans,refs,{normalize=clone,fullHealth=false}={}){
  const next=normalize(clone(data));
  if(fullHealth){
    const maximum=next.bars?.bar_1?.max??next.hpBaseMax;
    if(Number.isFinite(maximum)){
      next.bars??={};next.bars.bar_1={...next.bars.bar_1,max:maximum,value:maximum};
      next.hp={...next.hp,max:maximum,value:maximum};
    }
  }
  return {data:next,summary:plans.flatMap(plan=>plan.summary||[]),warnings:plans.flatMap(plan=>plan.warnings||[]),sourceRefs:clone(refs)};
}
function checkGeneration(sources,generation){if(generation!==undefined&&sources.generation!==generation)fail('source_changed');}

/** A resumable private draft. The injected choose callback never receives the caller's object. */
export function createCharacterBuildSession({draft,scores,abilityMethod='standard',rolledScores=[],selections,sources,choose,edition='2014',role='gm',canEdit=true,signal,normalize,onStep}){
  if(!canEdit)fail('builder_readonly');
  if(!canCreateCharacter(draft))fail('builder_not_empty');
  // `null` says that no source has a species or a background; the class is always needed.
  const types=['race','background','class'].filter(type=>type==='class'||selections?.[type]!==null);
  const refs=types.map(type=>{
    const reference=selections?.[type];if(!reference?.packId||!reference?.id)fail('builder_invalid_source');
    return {packId:reference.packId,id:reference.id};
  });
  let data=assignAbilityScores(draft,scores,{method:abilityMethod,rolledScores}),stage=0,pending,finished=false;const plans=[],generation=sources.generation;
  data.rulesEdition=edition;
  async function run(){
    if(finished||cancelled(signal))return null;
    while(stage<refs.length){
      const type=types[stage];onStep?.({type,stage:stage+1,total:types.length});
      const item=await sources.read(refs[stage],{edition});
      if(cancelled(signal))return null;checkGeneration(sources,generation);validateItem(item,type,edition);
      const catalog=await sources.catalog({draft:clone(data),item,operation:'drop',options:{level:1}});
      if(cancelled(signal))return null;checkGeneration(sources,generation);
      const plan=await choose({draft:clone(data),item,catalog,signal,options:{type:'character',edition,role,canEdit,classLevel:1,promptLevel:false},stage:stage+1,total:types.length});
      if(!plan||cancelled(signal)){finished=true;return null;}
      if(plan.choices?.length)fail('builder_unresolved');
      data=clone(plan.data);plans.push(clone(plan));stage++;
    }
    if(characterLevel(data)!==1)fail('builder_invalid_level');
    await sources.assertCurrent?.(generation);if(cancelled(signal))return null;checkGeneration(sources,generation);
    const plan={...result(data,plans,refs,{normalize,fullHealth:true}),sourceGeneration:generation};finished=true;return plan;
  }
  return {run(){if(pending)return pending;pending=run().finally(()=>{pending=undefined;});return pending;}};
}

export function levelUpStatus(draft){
  const classes=characterClasses(draft),level=characterLevel(draft);
  if(!classes.length||classes.some(parent=>!Number.isInteger(parent.level)||parent.level<1)||level!==Number(draft.level))return {available:false,code:'builder_legacy_class',level,classes};
  if(level>=20)return {available:false,code:'builder_level_cap',level,classes};
  return {available:true,level,classes};
}

export async function planCharacterLevelUp({draft,selection,sources,choose,edition=draft.rulesEdition||'2014',role='gm',canEdit=true,signal,normalize}){
  if(!canEdit)fail('builder_readonly');
  const status=levelUpStatus(draft);if(!status.available)fail(status.code);
  const generation=sources.generation;
  if(cancelled(signal))return null;
  const reference=selection?.reference;if(!reference?.packId||!reference?.id)fail('builder_invalid_source');
  const parent=selection.parentId?status.classes.find(candidate=>candidate.id===selection.parentId):null;
  // A class written at the table advances from the copy the character carries, even when its player cannot open the item.
  const visible=parent?.item.origin==='table'?parent.item:await sources.read(reference,{edition});if(cancelled(signal))return null;checkGeneration(sources,generation);validateItem(visible,'class',edition);
  if(selection.parentId&&(!parent||parent.source!==reference.id&&parent.item.id!==reference.id))fail('builder_invalid_source');
  const item=parent?parent.item:visible;
  const identity=value=>value.data?.classIdentifier||value.data?.identifier||value.id;
  if(!parent&&status.classes.some(candidate=>identity(candidate.item)===identity(item)))fail('builder_class_exists');
  const catalog=await sources.catalog({draft:clone(draft),item,operation:parent?'sync':'drop',options:{level:status.level+1}});
  if(cancelled(signal))return null;checkGeneration(sources,generation);
  const classLevel=parent?parent.level+1:1;
  const planner=parent?(data,item,book,answers)=>syncAdvancementLevel(data,parent.id,classLevel,book,answers):planAdvancement;
  const plan=await choose({draft:clone(draft),item,catalog,planner,signal,options:{type:'character',edition,role,canEdit,classLevel,promptLevel:false,update:!!parent},stage:1,total:1});
  if(!plan||cancelled(signal))return null;
  if(plan.choices?.length)fail('builder_unresolved');
  if(characterLevel(plan.data)!==status.level+1||plan.data.level!==status.level+1)fail('builder_invalid_level');
  await sources.assertCurrent?.(generation);if(cancelled(signal))return null;checkGeneration(sources,generation);
  return {...result(plan.data,[plan],[reference],{normalize}),sourceGeneration:generation};
}
