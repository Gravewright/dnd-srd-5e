/** Limits, sequences, spell lists and conditions of the actions printed in a monster stat block.
 * Every number comes from the stored data; nothing here reads the description. */
import {ABILITIES,DAMAGE_TYPES,RuleError,conditionSet,incapacitated,legendaryUses,numeric} from './rules.js';

export const ACTION_COLLECTIONS=['attacks','monsterActions'];
export const ACTION_GROUPS=['action','bonus','reaction','legendary','trait'];
const list=value=>Array.isArray(value)?value:[];
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const positive=value=>Math.max(0,Math.trunc(numeric(value)));
const plain=name=>String(name||'').replace(/\s*\([^)]*\)/g,'').trim().toLowerCase();

export const actionItems=d=>ACTION_COLLECTIONS.flatMap(key=>list(d?.[key])).filter(item=>object(item)&&object(item.data));
export function findAction(d,ref,name){
  const rows=actionItems(d);
  return rows.find(item=>item.id===ref)||rows.find(item=>plain(item.name)===plain(name))||null;
}

/** Why an action cannot be used now, as a translation key, or null. */
export function actionBlocked(d,item){
  const data=item?.data||{};
  if(data.group&&data.group!=='trait'&&incapacitated(d))return 'incapacitated';
  if(object(data.rechargeRoll)&&data.rechargeRoll.ready===false)return 'monsterNotRecharged';
  if(object(data.uses)&&positive(data.uses.max)>0&&positive(data.uses.value)<1)return 'resource_unavailable';
  if(data.oncePerRound===true&&data.usedThisRound===true)return 'monsterUsedThisRound';
  if(positive(data.legendaryCost)>legendaryUses(d,'actions').value)return 'monsterLegendarySpent';
  return null;
}
function rechargeGroup(d,item){
  const group=item.data.rechargeGroup;
  return group?actionItems(d).filter(row=>row.data.rechargeGroup===group&&object(row.data.rechargeRoll)):[item];
}
export function setRecharged(d,id,ready){
  const item=actionItems(d).find(row=>row.id===id);if(!object(item?.data.rechargeRoll))return d;
  for(const row of rechargeGroup(d,item))row.data.rechargeRoll.ready=ready===true;return d;
}
/** Spend everything the stat block charges for one use. */
export function spendAction(d,item){
  const reason=actionBlocked(d,item);if(reason)throw new RuleError(reason);
  const data=item.data;
  if(object(data.rechargeRoll))for(const row of rechargeGroup(d,item))row.data.rechargeRoll.ready=false;
  if(object(data.uses)&&positive(data.uses.max)>0)data.uses.value=positive(data.uses.value)-1;
  if(positive(data.legendaryCost)){const uses=legendaryUses(d,'actions');d[uses.current]=uses.value-positive(data.legendaryCost);}
  if(data.oncePerRound===true)data.usedThisRound=true;
  return d;
}

// --- Start of the monster's own turn --------------------------------------

/** Actions waiting for a d6, one per group that recharges together. */
export function pendingRecharges(d){
  if(d?.death?.dead||numeric(d?.bars?.bar_1?.value,1)<=0)return [];
  const seen=new Set();
  return actionItems(d).filter(item=>{
    if(!object(item.data.rechargeRoll)||item.data.rechargeRoll.ready!==false)return false;
    const key=item.data.rechargeGroup||item.id;if(seen.has(key))return false;seen.add(key);return true;
  }).map(item=>({id:item.id,name:item.data.rechargeGroup||item.name,min:positive(item.data.rechargeRoll.min)}));
}
export const waitsForTurn=d=>pendingRecharges(d).length>0||actionItems(d).some(item=>item.data.usedThisRound===true||positive(item.data.castsLeft)>0);
export function resetTurnUses(d){
  let changed=false;
  for(const item of actionItems(d))for(const key of ['usedThisRound','castsLeft'])if(Object.hasOwn(item.data,key)){delete item.data[key];changed=true;}
  return changed;
}

// --- Sequences ('Multiattack') ---------------------------------------------

/** One row per attack or action the sequence asks for. `count` answers a rolled number. */
export function sequenceSlots(d,item,{variant=0,count}={}){
  const sequence=item?.data?.sequence,chosen=list(sequence?.variants)[variant];if(!chosen)return {slots:[],roll:null};
  const slots=[];let roll=null;
  const lookup=options=>list(options).map(option=>({...option,item:findAction(d,option.ref,option.action)})).filter(option=>option.item);
  const add=(step,extra={})=>{
    let number=step.count;
    if(number==='heads')number=positive(d.heads);
    else if(typeof number==='string'){roll=number;number=Number.isInteger(count)?count:0;}
    for(let index=0;index<Math.min(20,positive(number));index++)slots.push({options:lookup(step.options),optional:step.optional===true,
      when:step.when||'',limit:step.limit||null,different:step.different===true,...extra});
  };
  if(sequence.lead)add(sequence.lead);
  for(const step of list(chosen.steps))add(step);
  const replace=list(sequence.replace).map(row=>({...row,with:lookup(row.with)}));
  return {slots,roll,replace};
}
/** Options left for one slot after what the other slots already used. */
export function slotOptions(plan,index,used){
  const slot=plan.slots[index];if(!slot)return [];
  const others=used.filter((_,key)=>key!==index).filter(Boolean),ids=others.map(row=>row.ref);
  const own=slot.options.filter(option=>{
    if(slot.different&&ids.includes(option.ref))return false;
    return !(slot.limit&&plain(slot.limit.action)===plain(option.action)&&ids.filter(id=>id===option.ref).length>=positive(slot.limit.max));
  }).map(option=>({...option,replaces:false}));
  const swaps=(plan.replace||[]).flatMap((row,key)=>{
    if(row.for&&!slot.options.some(option=>list(row.for).some(name=>plain(name)===plain(option.action))))return [];
    if(others.filter(other=>other.replace===key).length>=positive(row.max))return [];
    if(replaceable(plan,row,used,index).length<positive(row.slots)-1)return [];
    return row.with.map(option=>({...option,replaces:true,replace:key,slots:positive(row.slots)||1,when:row.when||''}));
  });
  return [...own,...swaps];
}
const replaceable=(plan,row,used,index)=>plan.slots.flatMap((slot,key)=>key!==index&&!used[key]&&(!row.for||slot.options.some(option=>list(row.for).some(name=>plain(name)===plain(option.action))))?[key]:[]);
/** Record the option used in one slot. A replacement may take the place of more than one attack. */
export function takeSlot(plan,used,index,option){
  const next=[...used];next[index]={ref:option.ref,...(option.replaces?{replace:option.replace}:{})};
  if(option.replaces&&option.slots>1)for(const key of replaceable(plan,plan.replace[option.replace],next,index).slice(0,option.slots-1))next[key]={skipped:true};
  return next;
}
export const optionName=option=>(option.spell||String(option.item?.name||option.action))+(option.level?` (${option.level})`:'');
export const hasLimits=item=>['rechargeRoll','uses','legendaryCost','oncePerRound'].some(key=>item?.data?.[key]);

// --- Spell lists ------------------------------------------------------------

export function castingSpell(item,{group,spell}){
  const row=item?.data?.casting?.groups?.[group],entry=row?.spells?.[spell];
  if(!entry)throw new RuleError('activity_item_missing');return {casting:item.data.casting,group:row,entry};
}
export function castingUses({group,entry}){return group.kind==='day'?entry.uses:group.kind==='slots'?group.uses:null;}
/** Slot groups able to cast this spell, its own level first. */
export function castingLevels(item,address){
  const {casting,group,entry}=castingSpell(item,address);
  if(group.kind!=='slots')return [{group:address.group,level:positive(entry.castLevel||entry.level),uses:castingUses({group,entry})}];
  return casting.groups.map((row,index)=>({group:index,level:positive(row.level),uses:row.uses,kind:row.kind})).filter(row=>row.kind==='slots'&&row.level>=positive(group.level));
}
export function spendCasting(d,item,{group:index,spell,slot=index}){
  const found=castingSpell(item,{group:index,spell}),{group}=found;
  if(incapacitated(d))throw new RuleError('incapacitated');
  if(positive(item.data.castsLeft)>0){item.data.castsLeft=positive(item.data.castsLeft)-1;return d;}
  const uses=group.kind==='slots'?castingLevels(item,{group:index,spell}).find(row=>row.group===slot)?.uses:castingUses(found);
  if(['day','slots'].includes(group.kind)&&(!uses||positive(uses.value)<1))throw new RuleError(group.kind==='slots'?'spell_slot_unavailable':'resource_unavailable');
  spendAction(d,item);
  if(uses)uses.value=positive(uses.value)-1;
  if(positive(group.casts)>1)item.data.castsLeft=positive(group.casts)-1;
  return d;
}
/** The compendium spell as this monster casts it. */
export function monsterSpell(spell,item,{group,spell:index,level}){
  const {casting,entry}=castingSpell(item,{group,spell:index}),result=structuredClone(spell);
  if(ABILITIES.includes(casting.ability))result.data.spell_ability=casting.ability;
  const dc=positive(casting.dc),attack=Number.isInteger(casting.attack)?casting.attack:dc?dc-8:null;
  return {item:result,dc:dc||null,attack,casterLevel:positive(casting.casterLevel)||null,castLevel:positive(level||entry.castLevel||entry.level)};
}

// --- Targets ----------------------------------------------------------------

/** What is known about a creature without reading its description. */
export function creatureKind(d,actorType){
  const tags=list(d?.tags).map(tag=>String(tag).toLowerCase());
  if(actorType==='monster')return {type:String(d?.type||'').toLowerCase(),tags};
  const race=list(d?.features).filter(item=>item?.type==='race').map(item=>item.name).concat(typeof d?.race==='string'?[d.race]:[]).join(' ').toLowerCase();
  return {type:race||tags.length?'humanoid':'',tags:[...tags,...(/\belf\b/.test(race)&&!/\bhalf-elf\b/.test(race)?['elf']:[])]};
}
/** true: excluded, false: affected, null: the sheet does not say. */
export function creatureExcluded(item,kind){
  const data=item?.data||{},has=word=>kind.type===word||kind.tags.includes(word);
  if(!kind.type&&!kind.tags.length)return list(data.excludes).length||list(data.only).length?null:false;
  if(list(data.excludes).some(has))return true;
  return list(data.only).length>0&&!data.only.some(has);
}
const SIZES=['tiny','small','medium','large','huge','gargantuan'];
const tooLarge=(d,maximum)=>{const own=SIZES.indexOf(String(d?.size||'').toLowerCase()),limit=SIZES.indexOf(maximum);return own>=0&&limit>=0&&own>limit;};

// --- Conditions -------------------------------------------------------------

/** Condition groups one target receives. `failed` answers the saving throw, null before it. */
export function conditionGroups(activity,{failed=null,total=null,dc=null,instead=false,extra=[],choice=null}={}){
  if(instead)return list(activity.instead);
  const chosen=Number.isInteger(choice)?list(activity.choices).slice(choice,choice+1):[];
  let groups=[...list(activity.conditions),...chosen].filter(group=>group.on!=='failure'||failed===true);
  groups=[...groups,...extra.flatMap(index=>list(activity.extra?.[index]?.conditions))];
  const margin=activity.margin;
  if(margin&&failed===true&&Number.isFinite(total)&&Number.isFinite(dc)&&total<=dc-margin.by){
    if(margin.instead)return list(margin.conditions);
    groups=groups.map(group=>group.on==='failure'?{...group,ids:[...new Set([...group.ids,...margin.conditions.flatMap(row=>row.ids)])]}:group);
  }
  if(failed===true&&(activity.repeat||activity.second))groups=groups.map(group=>group.on==='failure'?{...group,
    save:{ability:activity.saveAbility,dc,when:activity.repeat||'end'},...(activity.second?{second:list(activity.second.conditions)}:{})}:group);
  return groups.map(group=>group.save&&!group.save.dc?{...group,save:{...group.save,dc}}:group);
}
/** SRD durations as the clocks the tracker already counts. One minute is ten rounds. */
export function conditionClock(until,{sourceTokenId,sourceActorId,targetTokenId,currentTokenId}={}){
  if(!object(until))return {type:'permanent'};
  if(until.unit==='minute'&&until.value===1)return {type:'rounds',value:10,remaining:10,expires:'end'};
  if(until.unit!=='turn')return {type:'minutes',value:until.value*({minute:1,hour:60,day:1440}[until.unit]||1),expires:'manual'};
  const source=until.of==='source',owner=source?sourceTokenId:targetTokenId;
  // "The end of its next turn" is not the end of the turn being played now.
  const value=until.value+(until.expires==='end'&&!until.current&&owner&&owner===currentTokenId?1:0);
  return {type:'rounds',value,remaining:value,expires:until.expires,...(source?{...(sourceTokenId?{sourceTokenId}:{sourceActorId})}:{})};
}
export function endConditionGroup(d,group){
  const before=list(d.effects).length;d.effects=list(d.effects).filter(effect=>effect?.data?.conditionGroup!==group);return before!==d.effects.length;
}
/** Remove what a spell left on this creature once nobody concentrates on it any more. */
export function endCast(d,castId){
  const before=list(d.effects).length;
  d.effects=list(d.effects).filter(effect=>effect?.data?.castId!==castId||!(effect.data.bound||list(effect.data.second).some(group=>group.bound)));
  return before!==d.effects.length;
}
export const boundGroups=groups=>groups.some(group=>group.bound||list(group.second).some(row=>row.bound));
/** Add the groups to one sheet as effects. Returns what the creature took and what it resisted. */
export function applyConditionGroups(d,groups,context){
  const result={applied:[],immune:[],tooLarge:[]};
  d.effects=list(d.effects);
  for(const group of groups){
    if(group.maxSize&&tooLarge(d,group.maxSize)){result.tooLarge.push(...group.ids);continue;}
    const ids=group.ids.filter(id=>{const free=conditionSet({...d,conditions:[id]}).has(id);if(!free)result.immune.push(id);return free;});
    if(!ids.length)continue;
    // The same action of the same creature renews its conditions instead of piling them up.
    d.effects=d.effects.filter(effect=>!(effect?.data?.conditionOrigin===context.origin&&ids.includes(effect.data.conditionId)));
    if(d.effects.length+ids.length>128)throw new RuleError('activity_limit');
    const key=context.uuid();
    for(const id of ids){
      d.effects.push({id:context.uuid(),source:'monster-action',name:`${context.name(id)} · ${context.itemName}`,type:'effect',enabled:true,data:{
        ...(context.edition?{rulesEdition:context.edition}:{}),category:'condition',description:context.description||'',conditionId:id,modifiers:[],
        duration:conditionClock(group.until,context),conditionGroup:key,conditionOrigin:context.origin,
        ...(context.sourceTokenId?{sourceTokenId:context.sourceTokenId}:{}),
        ...(context.castId?{castId:context.castId}:{}),...(group.bound?{bound:true}:{}),
        ...(group.escapeDC?{escapeDC:group.escapeDC}:{}),...(group.save?{repeatSave:group.save}:{}),
        ...(group.second?{second:group.second}:{})}});
      result.applied.push(id);
    }
  }
  return result;
}
/** Answer the saving throw a condition repeats. */
export function resolveRepeat(d,group,success,context){
  const effect=list(d.effects).find(row=>row?.data?.conditionGroup===group);if(!effect)throw new RuleError('activity_item_missing');
  if(!success&&!list(effect.data.second).length)return {applied:[],immune:[],tooLarge:[],ended:false};
  endConditionGroup(d,group);
  if(success)return {applied:[],immune:[],tooLarge:[],ended:true};
  return {...applyConditionGroups(d,effect.data.second,{...context,origin:effect.data.conditionOrigin,description:effect.data.description,
    itemName:effect.name.split(' · ').slice(1).join(' · '),sourceTokenId:effect.data.sourceTokenId,castId:effect.data.castId,edition:effect.data.rulesEdition}),ended:true};
}

// --- Compendium ---------------------------------------------------------------

/** Copy the actions this sheet does not have yet. Existing rows and values stay as they are. */
export function addMissingActions(d,source){
  const added=[],edition=d.rulesEdition||'2014';
  for(const key of ACTION_COLLECTIONS){
    const names=new Set(list(d[key]).filter(item=>!item?.data?.rulesEdition||item.data.rulesEdition===edition).map(item=>`${item.data?.group||''}:${plain(item.name)}`));
    const ids=new Set(list(d[key]).map(item=>item.id));
    for(const item of list(source?.[key])){
      const name=`${item.data?.group||''}:${plain(item.name)}`;if(names.has(name)||ids.has(item.id))continue;
      d[key]=[...list(d[key]),structuredClone(item)];added.push(item.name);names.add(name);
    }
  }
  if(added.length&&source.heads&&!positive(d.heads))d.heads=source.heads;
  // A sheet that already records its legendary maximum keeps its own.
  for(const prefix of ['legendary_actions','legendary_resistance'])if(positive(source?.[prefix+'_max'])&&!positive(d[prefix+'_max'])){
    d[prefix+'_max']=source[prefix+'_max'];if(source[prefix+'_lair'])d[prefix+'_lair']=source[prefix+'_lair'];
  }
  return added;
}
export const chosenDamage=d=>DAMAGE_TYPES.includes(d?.chosenDamageType)?d.chosenDamageType:'';
export const choosesDamage=d=>actionItems(d).some(item=>list(item.data.activities).some(activity=>list(activity.parts).some(part=>part.type==='chosen')))||list(d?.conditionalDamageTraits).some(trait=>trait.requires?.chosen);
