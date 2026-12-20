import {matchesEdition} from './edition.js';
/** Package-owned activities. Authored descriptions never determine mechanics. */
import {ABILITIES,DAMAGE_TYPES,RuleError,consumeItem,spellCast,spellRollKind,spellSaveDC,rollFormula} from './rules.js';

export const ACTIVITY_COLLECTIONS=['weapons','attacks','spells','features','inventory','equipment'];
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

function explicitActivity(row,index) {
  if(!row||typeof row!=='object'||Array.isArray(row))invalid();
  const id=row.id||`activity-${index+1}`;
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,48}$/.test(id)||typeof row.label!=='string'||!row.label.trim()||row.label.length>120)invalid();
  const kind=row.kind||'utility',damageKind=row.damageKind||(['damage','healing','temporary'].includes(kind)?kind:row.damageFormula?'damage':null);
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
    ...(row.saveDC?{saveDC:row.saveDC}:{}),derived:false};
}

export function deriveActivities(item,{collection}={}) {
  const data=item?.data||{},rows=data.activities;
  if(rows!==undefined&&(!Array.isArray(rows)||rows.length>16))invalid();
  if(rows?.length){const result=rows.map(explicitActivity);if(new Set(result.map(row=>row.id)).size!==result.length)invalid();return result;}
  const kind=['weapons','attacks'].includes(collection)||item?.type==='weapon'?'weapon':collection==='spells'||item?.type==='spell'?'spell':'feature';
  const rollKind=spellRollKind(item),save=String(data.resolution||'').match(/^save_(str|dex|con|int|wis|cha)$/)?.[1]||null;
  const hasRoll=Boolean(data.damage||data.healingFormula||data.formulaProfile?.kind||data.breathWeapon?.scale);
  return [{id:'default',label:String(item?.name||'').slice(0,120),kind,
    attack:kind==='weapon'||/^attack_(melee|ranged)$/.test(data.resolution||''),saveAbility:save,
    damageKind:hasRoll&&rollKind!=='manual'?rollKind:null,damageType:DAMAGE_TYPES.includes(data.damage_type)?data.damage_type:'',
    onSave:['half','none','full'].includes(data.onSave)?data.onSave:'manual',
    cost:{kind:kind==='spell'?'spell':data.uses&&typeof data.uses==='object'&&Number(data.uses.max)>0?'uses':item?.type==='consumable'?'quantity':'none',amount:1},derived:true}];
}

export function activityFormula(activity,phase,data,item,options={}) {
  if(phase==='save') {
    if(!activity.saveAbility)invalid();
    const ability=activity.saveAbility;
    return rollFormula({id:`roll.save.${ability}`,formula:`1d20 + @sheet.saves.${ability}.mod`},data,options);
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
  if(activity.cost.kind==='spell')spellCast(data,item,options);
  else if(activity.cost.kind!=='none')consumeItem(item,{amount:activity.cost.amount,quantity:activity.cost.kind==='quantity'});
  return data;
}
