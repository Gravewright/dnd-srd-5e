import {matchesEdition} from './edition.js';
/** Package-owned activities. Authored descriptions never determine mechanics. */
import {ABILITIES,CONDITIONS,DAMAGE_TYPES,RuleError,SKILLS,consumeItem,criticalFormula,get,numeric,spellCast,spellRollKind,spellSaveDC,rollFormula,tracksUses} from './rules.js';
import {chosenDamage,spendAction,spendCasting} from './monster-actions.js';

export const ACTIVITY_COLLECTIONS=['weapons','attacks','spells','features','inventory','equipment','monsterActions'];
const invalid=()=>{throw new RuleError('activity_invalid');};
const formula=value=>{
  if(typeof value!=='string'||value.length>180||!value.trim()||!/^[\d\sdDkhlo!r<>=+*\/%().,-]+$/.test(value))invalid();
  return value;
};

export function findActivityItem(data,{collection,itemId}) {
  if(!ACTIVITY_COLLECTIONS.includes(collection)||typeof itemId!=='string')invalid();
  const item=(data[collection]||[]).find(row=>row.id===itemId);
  if(!item||!matchesEdition(item.data,data.rulesEdition||'2014'))throw new RuleError('activity_item_missing');
  return item;
}

// Damage types a stat block leaves open: the attack's own, the Draconic Origin's, or one of a list.
const OPEN_TYPES=['','attack','chosen','choice'];
const rows=(value,limit,check)=>{if(!Array.isArray(value)||value.length>limit)invalid();value.forEach(check);return structuredClone(value);};
const part=row=>{
  formula(row?.formula);if(![...DAMAGE_TYPES,...OPEN_TYPES].includes(row.type))invalid();
  for(const key of ['perSlot','cantrip'])if(row[key]!==undefined&&!/^\d{1,2}d\d{1,3}$/.test(row[key]))invalid();
  if(row.choice!==undefined)rows(row.choice,13,type=>{if(!DAMAGE_TYPES.includes(type))invalid();});
};
const group=row=>{
  rows(row?.ids,8,id=>{if(!CONDITIONS.includes(id))invalid();});
  if(row.until!==undefined&&(!['turn','minute','hour','day'].includes(row.until?.unit)||!Number.isInteger(row.until.value)||row.until.value<1||row.until.value>1000))invalid();
};
export const AREA_SHAPES=['sphere','cylinder','cone','cube','square','line','emanation'];
const feet=(value,limit=1000)=>Number.isInteger(value)&&value>0&&value<=limit;
function area(row){
  if(!AREA_SHAPES.includes(row?.shape)||!feet(row.size)||row.shape==='line'&&!feet(row.width))invalid();
  for(const key of ['width','space','perSlot'])if(row[key]!==undefined&&!feet(row[key]))invalid();
  if(row.count!==undefined&&!feet(row.count,20))invalid();
  return structuredClone(row);
}
/** Mechanics only stat blocks and spells carry. Absent keys stay absent. */
function detailed(row){
  const result={};
  if(row.parts!==undefined)result.parts=rows(row.parts,8,part);
  if(row.saveParts!==undefined)result.saveParts=rows(row.saveParts,8,part);
  if(row.alternatives!==undefined)result.alternatives=rows(row.alternatives,8,option=>{if(typeof option?.text!=='string')invalid();rows(option.parts,8,part);});
  if(row.extra!==undefined)result.extra=rows(row.extra,8,option=>{if(typeof option?.text!=='string')invalid();rows(option.parts||[],8,part);rows(option.conditions||[],8,group);});
  for(const key of ['conditions','instead','choices'])if(row[key]!==undefined)result[key]=rows(row[key],8,group);
  if(row.second!==undefined)result.second={...row.second,conditions:rows(row.second?.conditions,8,group)};
  if(row.margin!==undefined){if(!Number.isInteger(row.margin?.by)||row.margin.by<1)invalid();result.margin={...row.margin,conditions:rows(row.margin.conditions,8,group)};}
  if(row.saveOptions!==undefined)result.saveOptions=rows(row.saveOptions,6,ability=>{if(!ABILITIES.includes(ability))invalid();});
  if(row.repeat!==undefined){if(!['end','event'].includes(row.repeat))invalid();result.repeat=row.repeat;}
  if(row.check!==undefined){if(!Object.hasOwn(SKILLS,row.check))invalid();result.check=row.check;}
  if(typeof row.labelKey==='string'&&/^[a-zA-Z.]{1,64}$/.test(row.labelKey))result.labelKey=row.labelKey;
  for(const key of ['always','area','longer'])if(row[key]===true)result[key]=true;
  if(row.template!==undefined)result.template=area(row.template);
  for(const key of ['only','excludes'])if(row[key]!==undefined)result[key]=rows(row[key],16,word=>{if(typeof word!=='string'||!/^[a-z]{2,20}$/.test(word))invalid();});
  return result;
}
function explicitActivity(row,index) {
  if(!row||typeof row!=='object'||Array.isArray(row))invalid();
  const id=row.id||`activity-${index+1}`;
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,48}$/.test(id)||typeof row.label!=='string'||!row.label.trim()||row.label.length>120)invalid();
  const kind=row.kind||'utility',damageKind=row.damageKind||(['damage','healing','temporary'].includes(kind)?kind:row.damageFormula||row.parts?.length||row.saveParts?.length?'damage':null);
  if(!['weapon','spell','feature','damage','healing','temporary','utility'].includes(kind)||damageKind&&!['damage','healing','temporary'].includes(damageKind))invalid();
  if(row.saveAbility&&!ABILITIES.includes(row.saveAbility)||row.damageType&&!DAMAGE_TYPES.includes(row.damageType))invalid();
  if(row.onSave&&!['half','none','full','manual'].includes(row.onSave))invalid();
  if(row.attack!==undefined&&typeof row.attack!=='boolean')invalid();
  const cost=row.cost||{kind:'none'},amount=cost.amount??1;
  if(!['none','spell','uses','quantity'].includes(cost.kind)||!Number.isInteger(amount)||amount<1||amount>100)invalid();
  if(row.damageFormula!==undefined)formula(row.damageFormula);
  if(row.attackFormula!==undefined)formula(row.attackFormula);
  if(row.saveDC!==undefined&&(!Number.isInteger(row.saveDC)||row.saveDC<1||row.saveDC>100))invalid();
  return {id,label:row.label,kind,attack:row.attack===true,saveAbility:row.saveAbility||null,
    damageKind,damageType:row.damageType||'',onSave:row.onSave||'manual',cost:{kind:cost.kind,amount},
    ...(row.damageFormula?{damageFormula:row.damageFormula}:{}),...(row.attackFormula?{attackFormula:row.attackFormula}:{}),
    ...(row.saveDC?{saveDC:row.saveDC}:{}),...detailed(row),derived:false};
}

/** What the compendium text of a spell adds to its plain roll, and the effects that come later. */
function spellActivities(base,item,mechanics){
  if(!mechanics||typeof mechanics!=='object'||Array.isArray(mechanics))return [base];
  const {more=[],noDamage}=mechanics,extra=detailed(mechanics),typed=Boolean(extra.parts?.length);
  if(mechanics.saveAbility&&!ABILITIES.includes(mechanics.saveAbility)||mechanics.onSave&&!['half','none','full'].includes(mechanics.onSave)||!Array.isArray(more)||more.length>8)invalid();
  const main={...base,...extra,
    ...(mechanics.attack===true?{attack:true}:{}),...(Object.hasOwn(mechanics,'saveAbility')?{saveAbility:mechanics.saveAbility||null}:{}),
    ...(typed?{damageKind:'damage'}:noDamage===true?{damageKind:null}:{}),...(mechanics.onSave?{onSave:mechanics.onSave}:{})};
  return [main,...more.map((row,index)=>({...explicitActivity({...row,id:`later-${index+1}`,label:base.label,kind:'spell',cost:{kind:'none'}},index),labelKey:'spellLater'}))];
}
/** Rays or darts one casting creates, each with a target of its own. */
export function projectileCount(item,data,{slotLevel}={}){
  const {unit,count}=item?.data?.formulaProfile||{};
  if(!unit||!Number.isInteger(count?.base))return 0;
  const steps=count.scalingmode==='cantrip'?(count.thresholds||[5,11,17]).filter(level=>numeric(data?.level)>=level).length
    :Math.max(0,numeric(slotLevel,numeric(item.data.level))-numeric(count.baseLevel,numeric(item.data.level)));
  return Math.min(40,count.base+steps*numeric(count.increment));
}

export function deriveActivities(item,{collection,mechanics}={}) {
  const data=item?.data||{},rows=data.activities;
  if(rows!==undefined&&(!Array.isArray(rows)||rows.length>16))invalid();
  if(rows?.length){const result=rows.map(explicitActivity);if(new Set(result.map(row=>row.id)).size!==result.length)invalid();return result;}
  const kind=['weapons','attacks'].includes(collection)||item?.type==='weapon'?'weapon':collection==='spells'||item?.type==='spell'?'spell':'feature';
  const rollKind=spellRollKind(item),save=String(data.resolution||'').match(/^save_(str|dex|con|int|wis|cha)$/)?.[1]||null;
  const hasRoll=Boolean(data.damage||data.healingFormula||data.formulaProfile?.kind||data.breathWeapon?.scale);
  const base={id:'default',label:String(item?.name||'').slice(0,120),kind,
    attack:kind==='weapon'||/^attack_(melee|ranged)$/.test(data.resolution||''),saveAbility:save,
    damageKind:hasRoll&&rollKind!=='manual'?rollKind:null,damageType:DAMAGE_TYPES.includes(data.damage_type)?data.damage_type:'',
    onSave:['half','none','full'].includes(data.onSave)?data.onSave:'manual',
    cost:{kind:kind==='spell'?'spell':tracksUses(item)?'uses':item?.type==='consumable'?'quantity':'none',amount:1},derived:true};
  return kind==='spell'?spellActivities(base,item,data.mechanics||mechanics):[base];
}

const openType=type=>OPEN_TYPES.includes(type);
/** Damage types the player still has to name for this roll. */
export function damageChoice(activity,data,{alternative=null,extra=[],raised=true}={}){
  // A part that only a higher slot adds asks nothing while the slot is the spell's own.
  const open=[...damageParts(activity,{alternative,extra}).map(entry=>entry.part),...(activity.saveParts||[])].filter(part=>openType(part.type)&&activity.damageKind==='damage'&&(raised||part.formula!=='0'));
  if(!open.length)return null;
  return {required:open.some(part=>part.choice),options:open.find(part=>part.choice)?.choice||DAMAGE_TYPES,value:open.some(part=>part.type==='chosen')?chosenDamage(data):''};
}
function damageParts(activity,{alternative=null,extra=[]}={}){
  const main=Number.isInteger(alternative)?activity.alternatives?.[alternative]?.parts:activity.parts;
  if(!main&&Number.isInteger(alternative))invalid();
  return [...(main||[]).map((part,index)=>({part,first:index===0,alternative:Number.isInteger(alternative)})),...extra.flatMap(index=>activity.extra?.[index]?.parts||[]).map(part=>({part}))];
}
/** The dice of one part once the slot, the caster level and the ability modifier are known. */
function grown(part,data,item,{slotLevel}={}){
  const terms=part.formula==='0'?[]:[part.formula],level=numeric(item?.data?.level);
  const steps=part.perSlot?Math.max(0,numeric(slotLevel,level)-level):part.cantrip?[5,11,17].filter(value=>numeric(data.level)>=value).length:0;
  if(steps){const [,count,faces]=/^(\d+)d(\d+)$/.exec(part.perSlot||part.cantrip);terms.push(`${count*steps}d${faces}`);}
  if(part.mod===true){const ability=item?.data?.spell_ability;terms.push(String(ABILITIES.includes(ability)?get(data,`abilities.${ability}.mod`,0):numeric(data.spell?.mod)));}
  return terms.join(' + ').replace(/\+ -/g,'- ');
}
/** One expression for every damage type of a hit, and where each part sits inside it. */
export function damagePlan(activity,data,item,options={}){
  const critical=options.critical===true&&(activity.attack||activity.always===true),healing=activity.damageKind!=='damage';
  const type=part=>{
    if(healing)return '';if(!openType(part.type))return part.type;
    const answer=options.damageType||(part.type==='chosen'?chosenDamage(data):'');
    if(part.choice&&!part.choice.includes(answer))throw new RuleError('monsterDamageTypeRequired');
    return DAMAGE_TYPES.includes(answer)?answer:'';
  };
  let expression='';const spans=[];
  const add=(text,entry)=>{if(expression)expression+=' + ';const start=expression.length;expression+=text;spans.push({start,end:expression.length,...entry});};
  const spell=activity.kind==='spell';
  const listed=damageParts(activity,options).map(entry=>spell?{...entry,part:{...entry.part,formula:grown(entry.part,data,item,options)}}:entry).filter(entry=>entry.part.formula);
  for(const [index,{part,first:printed,alternative}]of listed.entries()){
    const first=spell?index===0:printed;
    if(first){
      const weapon=activity.kind==='weapon',id=weapon?'weapon.damage':spell?`spell.${activity.damageKind}`:`activity.${activity.damageKind}`;
      const own=weapon&&!alternative&&typeof item.data?.damage==='string'&&item.data.damage.trim();
      const text=rollFormula({id,formula:own||part.formula},data,{...options,critical,slotLevel:undefined,
        // The parts replace the single formula stored on the spell, so its bonuses still find the roll.
        item:spell?{...item,data:{...item.data,damage:part.formula,healingFormula:'',formulaProfile:null}}:item});
      add(`max(0, ${text})`,{group:'main',type:own&&DAMAGE_TYPES.includes(item.data.damage_type)?item.data.damage_type:type(part),open:true});
    }else add(critical?criticalFormula(part.formula):formula(part.formula),{group:'main',type:type(part)});
  }
  // Damage behind the saving throw of a hit is not the attack's own damage, so a critical hit leaves it alone.
  for(const part of activity.saveParts||[])add(formula(spell?grown(part,data,item,options):part.formula),{group:'save',type:type(part)});
  if(!spans.length)invalid();
  return {expression,spans,critical};
}
/** Split one native roll into the parts of its plan. */
export function damageAmounts({expression,spans},result,total){
  const dice=(result?.rolls||[]).filter(roll=>Number.isInteger(roll.sourceSpan?.start));
  const read=({start,end})=>{
    let text=expression.slice(start,end);
    for(const roll of dice.filter(roll=>roll.sourceSpan.start>=start&&roll.sourceSpan.end<=end).sort((a,b)=>b.sourceSpan.start-a.sourceSpan.start)){
      const value=roll.facts.filter(fact=>roll.selection?.[fact.id]==='active').reduce((sum,fact)=>sum+fact.face,0);
      text=text.slice(0,roll.sourceSpan.start-start)+value+text.slice(roll.sourceSpan.end-start);
    }
    if(!/^[\d\s+-]+$/.test(text))throw new RuleError('activity_invalid');
    return (text.replace(/\s+/g,'').match(/[+-]?\d+/g)||[]).reduce((sum,value)=>sum+Number(value),0);
  };
  const amounts=spans.map(span=>span.open?null:Math.max(0,read(span))),known=amounts.reduce((sum,value)=>sum+(value||0),0);
  return spans.map((span,index)=>({amount:amounts[index]??Math.max(0,total-known),type:span.type,group:span.group}));
}

export function activityFormula(activity,phase,data,item,options={}) {
  if(phase==='save') {
    if(!activity.saveAbility)invalid();
    const ability=activity.saveOptions?.includes(options.saveAbility)?options.saveAbility:activity.saveAbility;
    return rollFormula({id:`roll.save.${ability}`,formula:`1d20 + @sheet.saves.${ability}.mod`},data,options);
  }
  if(phase==='check'){
    if(!activity.check)invalid();
    return rollFormula({id:`roll.skill.${activity.check}`,formula:'1d20'},data,options);
  }
  const prefix=['weapon','spell'].includes(activity.kind)?activity.kind:'feature';
  if(phase==='attack') {
    if(!activity.attack)invalid();
    return rollFormula({id:activity.attackFormula?'activity.attack':`${prefix}.attack`,formula:activity.attackFormula||'1d20'},data,{...options,item});
  }
  if(phase!=='damage'||!activity.damageKind)invalid();
  const id=activity.damageFormula?`activity.${activity.damageKind}`:`${prefix}.${activity.damageKind}`;
  const expression=rollFormula({id,formula:activity.damageFormula||(prefix==='weapon'?'@item.data.damage':'0')},data,{...options,item});
  return `max(0, ${expression})`;
}

export function activitySaveDC(activity,data,item){return activity.saveDC??spellSaveDC(data,item);}

export function consumeActivity(data,item,activity,options={}) {
  // A stat block charges its own limits; the damage it deals later belongs to the same use.
  if(options.casting){
    const owner=(data.monsterActions||[]).find(row=>row.id===options.casting.itemId);if(!owner)throw new RuleError('activity_item_missing');
    spendCasting(data,owner,options.casting);
    if(item.data?.concentration&&activity.id==='default')spellCast(data,item,{slotLevel:options.slotLevel,free:true,castId:options.castId,edition:options.edition});
    return data;
  }
  if((data.monsterActions||[]).includes(item)||(data.attacks||[]).includes(item)){if(!activity.labelKey)spendAction(data,item);return data;}
  if(activity.cost.kind==='spell')spellCast(data,item,options);
  else if(activity.cost.kind!=='none')consumeItem(item,{amount:activity.cost.amount,quantity:activity.cost.kind==='quantity'});
  return data;
}
