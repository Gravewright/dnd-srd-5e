/** Durable, user-private action steps over the released public SDK.
 * Each native command is atomic; the whole multi-document activity is not.
 * Prepared payloads and UUIDs survive lost replies and failed checkpoints.
 */
import {deriveActivities,findActivityItem,activityFormula,activitySaveDC,consumeActivity,damageAmounts,damagePlan,projectileCount} from './activities.js';
import {cleanResults,cleanShared} from './shared-action.js';
import {applyConditionGroups,boundGroups,conditionGroups,monsterSpell,resolveRepeat} from './monster-actions.js';
import {damage,damageSource,heal,grantTemporaryHP,automaticFailure,legendaryUses,scaleParts,RuleError,CONDITIONS} from './rules.js';
import {rollResult} from './automation.js';

const copy=value=>structuredClone(value);
const fail=code=>Object.assign(new Error(code),{code});
const part=value=>{if(typeof value!=='string'||!value||value.length>100)throw fail('activity_invalid');return encodeURIComponent(value);};
const uuid=()=>crypto.randomUUID();
const context=value=>({actorId:part(value?.actorId)&&value.actorId,tokenId:value.tokenId||null,sceneId:value.sceneId||null});
// A target may be a token whose actor the host does not name. The token still identifies it.
const aimAt=value=>value?.actorId==null&&value?.tokenId?{actorId:null,tokenId:part(value.tokenId)&&value.tokenId,sceneId:value.sceneId||null}:context(value);

export function createActivityController({api,storage,signal,derive=data=>data,t=key=>key,onBind=()=>{}}) {
  const indexKey='activities.index';
  let queue=Promise.resolve();
  const serial=fn=>{const pending=queue.then(fn,fn);queue=pending.catch(()=>{});return pending;};
  const key=id=>`activities.${part(id)}`;
  const stepKey=(id,name)=>`${key(id)}.${name}`;
  function active(){if(signal?.aborted)throw fail('cancelled');}
  async function record(id){const saved=await storage.user.get(key(id));if(!saved)throw fail('activity_missing');return saved;}
  async function read(id){return copy((await record(id)).value);}
  async function sheet(source) {
    active();const view=await api.actors.sheet(source.actorId,source.tokenId?{tokenId:source.tokenId}:{});
    if(!view.canEdit)throw fail('permission_denied');return view;
  }
  async function targetDocument(target) {
    const selected=aimAt(target);
    if(!selected.tokenId)return {...selected,documentKey:`actor-${part(selected.actorId)}`};
    if(!selected.sceneId)throw fail('activity_invalid');
    const state=await api.tokens.state({mapId:selected.sceneId});
    const token=state.tokens?.find(row=>row.id===selected.tokenId&&(!row.actorId||!selected.actorId||row.actorId===selected.actorId));
    if(!token)throw fail('not_found');
    const independent=token.linkMode!=='linked';
    const actorId=token.actorId??selected.actorId;
    return {...selected,actorId,tokenId:independent?selected.tokenId:null,conditionTokenId:selected.tokenId,hidden:token.hidden===true,
      documentKey:independent?`token-${part(selected.tokenId)}`:`actor-${part(actorId)}`};
  }
  async function withConditions(data,source,change) {
    const tokenId=source.conditionTokenId||source.tokenId;
    if(!tokenId)return change(data);
    if(!source.sceneId)throw fail('activity_invalid');
    const state=await api.tokens.state({mapId:source.sceneId});
    const token=state.tokens?.find(row=>row.id===tokenId&&(!row.actorId||!source.actorId||row.actorId===source.actorId));
    if(!token)throw fail('not_found');
    const previous=data.conditions,had=Object.hasOwn(data,'conditions');
    const conditions=(token.conditions||[]).map(row=>typeof row==='string'?row:row?.status||row?.conditionId||row?.code).filter(code=>CONDITIONS.includes(code));
    data.conditions=[...new Set([...(Array.isArray(previous)?previous:[]),...conditions])];
    try{return await change(data);}finally{if(had)data.conditions=previous;else delete data.conditions;}
  }
  async function updateIndex(change) {
    for(let attempt=0;attempt<5;attempt++) {
      const previous=await storage.user.get(indexKey);
      let remainingMessages=200;
      const next=change(previous?.value||[]).slice(0,100).map(row=>{
        if(typeof row==='string')return row;
        const messageIds=remainingMessages>0?(row.messageIds||[]).slice(-remainingMessages):[];
        remainingMessages-=messageIds.length;return {...row,messageIds};
      });
      if(JSON.stringify(next)===JSON.stringify(previous?.value||[]))return previous;
      try{return await storage.user.set(indexKey,next,{expectedRevision:previous?.revision??null});}
      catch(error){if(error.code!=='conflict'||attempt===4)throw error;}
    }
  }
  const indexId=row=>typeof row==='string'?row:row.id;
  const summary=action=>({id:action.id,source:copy(action.source),activity:{label:action.activity.label},createdAt:action.createdAt,messageIds:[]});
  // A stat block spell is not on the sheet: its compendium copy travels with the action.
  /** Change a sheet outside the numbered steps. The change must be safe to repeat. */
  async function amend(source,change){
    for(let attempt=0;;attempt++){
      const view=await sheet(source),data=copy(view.data),before=JSON.stringify(data);change(data);
      if(JSON.stringify(data)===before)return;
      try{await api.actors.saveSheet({actorId:source.actorId,tokenId:source.tokenId||null,name:view.name,version:view.version,sheetVersion:view.sheetVersion,data},{requestId:uuid(),signal});return;}
      catch(error){if(error.code!=='conflict'||attempt===3)throw error;}
    }
  }
  /** What ends with the concentration of one casting, kept on the caster's own sheet. */
  async function bind(source,link){
    const same=row=>row.castId===link.castId&&(link.markers?Boolean(row.markers):row.actorId===link.actorId&&(row.tokenId||null)===(link.tokenId||null));
    let ended=false;
    await amend(source,data=>{
      ended=!(data.concentration?.active&&data.concentration.castId===link.castId);
      const kept=(data.concentrationTargets||[]).filter(row=>!same(row));
      data.concentrationTargets=[...kept,...(link.markers&&!link.markers.length?[]:[link])].slice(-64);
    });
    onBind(source,ended);
  }
  function described(item,data,{collection,activityId,mechanics,options}){
    const activity=deriveActivities(item,{collection,mechanics}).find(row=>row.id===activityId);
    if(!activity)return null;
    const count=activity.kind==='spell'&&activityId==='default'?projectileCount(item,data,options):0;
    return count>1?{...activity,projectiles:count,unit:item.data.formulaProfile.unit}:activity;
  }
  const itemOf=(data,action)=>action.item?copy(action.item):findActivityItem(data,action);
  const conditionName=id=>t('condition'+id[0].toUpperCase()+id.slice(1));
  async function prepare({id=uuid(),source,collection,itemId,activityId='default',options={},spell,mechanics}) {
    active();const existing=await storage.user.get(key(id));
    if(existing){await updateIndex(rows=>rows.some(row=>indexId(row)===id)?rows:[summary(existing.value),...rows].slice(0,100));return copy(existing.value);}
    source=context(source);const view=await sheet(source),data=derive(copy(view.data),view),item=findActivityItem(data,{collection,itemId});
    let activity,cast;
    if(spell){
      cast=monsterSpell(spell,item,options.casting);
      activity=deriveActivities(cast.item,{collection:'spells'}).find(row=>activityId==='default'||row.id===activityId);
      const count=activity?.id==='default'?projectileCount(cast.item,{level:cast.casterLevel},{slotLevel:cast.castLevel}):0;
      if(count>1)activity={...activity,projectiles:count,unit:cast.item.data.formulaProfile.unit};
      if(activity)activity={...activity,cost:{kind:'none',amount:1},...(activity.saveAbility&&cast.dc?{saveDC:cast.dc}:{}),...(activity.attack&&cast.attack!==null?{attackFormula:`1d20 + ${cast.attack}`}:{})};
      options={...options,casting:{...options.casting,itemId},slotLevel:cast.castLevel,casterLevel:cast.casterLevel};
    }else activity=described(item,data,{collection,activityId,mechanics,options});
    if(!activity)throw fail('activity_invalid');
    const value={id,source,collection,itemId,activity,options:copy(options),createdAt:Date.now(),steps:[],
      ...(cast?{item:cast.item}:{}),itemName:item.name};
    await storage.user.set(key(id),value,{expectedRevision:null});
    await updateIndex(rows=>[summary(value),...rows.filter(row=>indexId(row)!==id)].slice(0,100));
    return copy(value);
  }
  async function registerStep(id,name) {
    for(let attempt=0;attempt<5;attempt++) {
      const saved=await record(id);if(saved.value.steps.includes(name))return;
      if(saved.value.steps.length>=400)throw fail('activity_limit');
      try {await storage.user.set(key(id),{...saved.value,steps:[...saved.value.steps,name]}, {expectedRevision:saved.revision});return;}
      catch(error){if(error.code!=='conflict'||attempt===4)throw error;}
    }
  }
  async function step(id,name,build,send) {
    active();await registerStep(id,name);const address=stepKey(id,name);
    let saved=await storage.user.get(address);
    if(saved?.value.done)return copy(saved.value.result);
    if(!saved||saved.value.rejected) {
      const payload=await build(),value={requestId:uuid(),payload,done:false};
      try {saved=await storage.user.set(address,value,{expectedRevision:saved?.revision??null});}
      catch(error){if(error.code!=='conflict')throw error;saved=await storage.user.get(address);if(!saved)throw error;}
    }
    if(saved.value.done)return copy(saved.value.result);
    active();let result;
    try {result=await send(copy(saved.value.payload),saved.value.requestId);}
    catch(error) {
      if(error.code==='conflict') {
        // This native CAS explicitly rejected the write. A later user retry
        // prepares a new logical operation from a fresh sheet and new UUID.
        await storage.user.set(address,{...saved.value,rejected:true},{expectedRevision:saved.revision});
      }
      throw error;
    }
    // A checkpoint failure must keep the original prepared UUID and payload.
    await storage.user.set(address,{requestId:saved.value.requestId,done:true,result}, {expectedRevision:saved.revision});
    return copy(result);
  }
  async function actorStep(id,name,target,change) {
    return step(id,name,async()=>{
      const view=await sheet(target),data=derive(copy(view.data),view),before=JSON.stringify(data);
      const detail=await change(data);
      if(JSON.stringify(data)===before)return {skip:true,result:detail||{changed:false}};
      return {actorId:target.actorId,tokenId:target.tokenId||null,name:view.name,version:view.version,
        sheetVersion:view.sheetVersion,data,detail:detail||{changed:true}};
    },async(payload,requestId)=>{
      await sheet(target);
      if(payload.skip)return payload.result;
      const {detail,...command}=payload;
      const result=await api.actors.saveSheet(command,{requestId,signal});
      return {...detail,version:result.version,sheetVersion:result.sheetVersion};
    });
  }
  async function use(id) {
    const action=await read(id);await sheet(action.source);
    return actorStep(id,'use',action.source,data=>withConditions(data,action.source,data=>{
      const item=itemOf(data,action);consumeActivity(data,item,action.activity,{...action.options,castId:id,edition:data.rulesEdition});
      const focus=item.data?.concentration&&data.concentration?.active&&data.concentration.sourceId===item.id?data.concentration.castId:null;
      return {used:true,...(focus?{castId:focus}:{})};
    }));
  }
  async function roll(id,phase,{target,options={}}={}) {
    if(!['attack','damage','save','check'].includes(phase))throw fail('activity_invalid');
    const action=await read(id);
    if(phase==='attack'&&!action.activity.attack||phase==='damage'&&!action.activity.damageKind||phase==='save'&&!action.activity.saveAbility)throw fail('activity_invalid');
    const recipient=await targetDocument(phase==='save'?target:action.source);
    await sheet(recipient);await use(id);
    const index=options.index,one=Number.isInteger(index);
    if(one&&(!['attack','damage'].includes(phase)||index<0||index>=(action.activity.projectiles||0)))throw fail('activity_invalid');
    const aimed=one&&target?{target:aimAt(target),documentKey:(await targetDocument(target)).documentKey}:{};
    const name=phase==='save'?`save.${recipient.documentKey}`:one?`${phase}.p${index}`:phase;
    const result=await step(id,name,async()=>{
      const source=await sheet(action.source),sourceData=derive(copy(source.data),source),item=itemOf(sourceData,action);
      // Cantrips grow with the caster level the stat block prints, not with a class level.
      if(action.item)sourceData.level=action.options.casterLevel||1;
      const view=phase==='save'?await sheet(recipient):source,data=phase==='save'?derive(copy(view.data),view):sourceData;
      const settings={...action.options,...options};
      const dc=phase==='save'?activitySaveDC(action.activity,sourceData,item):null;
      return withConditions(data,recipient,data=>{
        if(phase==='save'&&automaticFailure(data,{id:`roll.save.${action.activity.saveAbility}`}))return {automaticFailure:true,dc};
        const plan=phase==='damage'&&(action.activity.parts||action.activity.saveParts)?damagePlan(action.activity,data,item,settings):null;
        return {...aimed,expression:plan?plan.expression:activityFormula(action.activity,phase,data,item,settings),
          ...(plan?{plan,extra:settings.extra||[]}:{}),
          label:String(action.activity.label||t('activity')).slice(0,48),visibility:recipient.hidden?'gm':settings.visibility||'public',dc,
          ...(phase==='damage'?{source:damageSource(item,action.activity.kind)}:{}),
          critical:plan?plan.critical:phase==='damage'&&action.activity.damageKind==='damage'&&settings.critical===true&&
            item.data?.formulaProfile?.critical!==false&&!(action.activity.kind==='feature'&&item.data?.breathWeapon)};
      });
    },async(payload,requestId)=>{
      await sheet(recipient);
      if(payload.automaticFailure)return {automaticFailure:true,success:false,total:null,dc:payload.dc};
      const message=await api.dice.roll(payload.expression,{label:payload.label,visibility:payload.visibility},{requestId,signal});
      const result=rollResult(message);
      return {message,...(payload.target?{target:payload.target,documentKey:payload.documentKey}:{}),total:result.total,natural:result.natural??null,expression:payload.expression,
        critical:payload.critical===true,...(payload.plan?{parts:damageAmounts(payload.plan,result.result,result.total),extra:payload.extra}:{}),...(payload.source?{source:payload.source}:{}),
        ...(payload.dc!==null?{dc:payload.dc,success:result.total>=payload.dc}:{})};
    });
    const messageId=result.message?.id;
    if(messageId)await updateIndex(rows=>{
      const row=rows.find(row=>indexId(row)===id),entry=!row||typeof row==='string'?summary(action):row;
      return [{...entry,messageIds:[...new Set([...(entry.messageIds||[]),String(messageId)])].slice(-200)},...rows.filter(row=>indexId(row)!==id)];
    });
    return result;
  }
  /** The saving throw of one target, after a legendary resistance turned it around. */
  async function outcome(id,documentKey){
    const [saved,resisted]=await Promise.all(['save','resist'].map(name=>storage.user.get(stepKey(id,`${name}.${documentKey}`))));
    if(!saved?.value.done)return null;
    return {...saved.value.result,...(resisted?.value.done?{success:true}:{})};
  }
  async function resist(id,target){
    const action=await read(id);await sheet(action.source);
    const recipient=await targetDocument(target),saved=await outcome(id,recipient.documentKey);
    if(!saved||saved.success)throw fail('activity_roll_required');
    return actorStep(id,`resist.${recipient.documentKey}`,recipient,data=>{
      const uses=legendaryUses(data,'resistance');if(uses.value<1)throw new RuleError('resource_unavailable');
      data[uses.current]=uses.value-1;return {resisted:true,remaining:uses.value-1};
    });
  }
  async function playedToken(sceneId){
    if(!sceneId||!api.combat?.state)return null;
    const combat=await api.combat.state({sceneId});
    return combat.active?combat.combatants?.[combat.turn]?.token_id||null:null;
  }
  async function apply(id,target,{multiplier=1,saveMultiplier=1,critical=false,accepted=[],conditions=false,failed,instead=false,choice=null,index}={}) {
    if(![0,0.5,1,2].includes(multiplier)||![0,0.5,1,2].includes(saveMultiplier)||!Array.isArray(accepted))throw fail('activity_invalid');
    const action=await read(id);await sheet(action.source);
    const one=Number.isInteger(index),rolled=await storage.user.get(stepKey(id,one?`damage.p${index}`:'damage')),damaged=rolled?.value.done&&action.activity.damageKind&&!instead;
    if(!damaged&&!conditions)throw fail('activity_roll_required');
    const recipient=await targetDocument(target),saved=await outcome(id,recipient.documentKey),result=damaged?rolled.value.result:null;
    const parts=result?.parts?[...scaleParts(result.parts.filter(part=>part.group==='main'),multiplier),...scaleParts(result.parts.filter(part=>part.group==='save'),saveMultiplier)]:null;
    const amount=!damaged?0:parts?parts.reduce((sum,part)=>sum+part.amount,0):Math.max(0,Math.floor(result.total*multiplier));
    const item=action.item||null;let owned=item,groups=[],castId;
    if(conditions){
      const view=await sheet(action.source),data=derive(copy(view.data),view);owned=itemOf(data,action);
      groups=conditionGroups(action.activity,{failed:failed??(saved?!saved.success:null),total:saved?.total??null,
        dc:saved?.dc??(action.activity.kind==='spell'?activitySaveDC(action.activity,data,owned):action.activity.saveDC??null),instead,extra:result?.extra||[],choice});
      // A higher slot stretches these spells, so only their concentration or the GM ends them.
      if(action.activity.longer&&Number(action.options.slotLevel)>Number(owned.data?.level))groups=groups.map(({until,...group})=>group);
      castId=(await storage.user.get(stepKey(id,'use')))?.value.result?.castId;
    }
    const currentTokenId=groups.length?await playedToken(action.source.sceneId):null;
    const done=await actorStep(id,one?`apply.p${index}`:`apply.${recipient.documentKey}`,recipient,data=>withConditions(data,recipient,data=>{
      const kind=action.activity.damageKind,taken=groups.length?applyConditionGroups(data,groups,{uuid,name:conditionName,itemName:action.item?.name||action.itemName||action.activity.label,
        description:'',edition:data.rulesEdition,origin:`${action.source.tokenId||action.source.actorId}:${action.itemId}`,sourceTokenId:action.source.tokenId,sourceActorId:action.source.actorId,
        targetTokenId:target.tokenId||null,currentTokenId,castId}):null;
      if(!damaged)return {applied:true,amount:0,multiplier,kind:null,documentKey:recipient.documentKey,...(taken?{conditions:taken}:{})};
      if(kind==='healing')heal(data,amount);
      else if(kind==='temporary')grantTemporaryHP(data,amount);
      else damage(data,parts||amount,{damageType:action.activity.damageType,critical,source:result.source,accepted});
      return {applied:true,amount,multiplier,kind,documentKey:recipient.documentKey,...(taken?{conditions:taken}:{})};
    }));
    if(castId&&done.conditions?.applied.length&&boundGroups(groups))
      await bind(action.source,{castId,sourceId:owned.id,actorId:recipient.actorId,tokenId:recipient.tokenId||null,sceneId:target.sceneId||null});
    return done;
  }
  async function revise(id,change){
    for(let attempt=0;;attempt++){
      const saved=await record(id);
      try{await storage.user.set(key(id),{...saved.value,...change},{expectedRevision:saved.revision});return;}
      catch(error){if(error.code!=='conflict'||attempt===4)throw error;}
    }
  }
  /** Remember where the area of this action lies. A concentration spell takes its markers with it. */
  async function setArea(id,area){
    const action=await read(id);await revise(id,{area});
    const castId=(await storage.user.get(stepKey(id,'use')))?.value.result?.castId;
    if(castId){const view=await sheet(action.source),item=itemOf(view.data,action);await bind(action.source,{castId,sourceId:item.id,sceneId:action.source.sceneId,markers:area?.markers||[]});}
    return Boolean(castId);
  }
  /** Leave the rolled action on the caster's sheet, where the GM's browser finds it. */
  async function share(id,{marks=[],text}){
    const action=await read(id);await sheet(action.source);
    if(action.item)throw fail('activity_invalid');
    const rolled=cleanResults(await results(id)),message=await api.chat.send({text},{requestId:uuid()}),messageId=String(message?.id??message?.message?.id??'');
    const entry={id,tokenId:action.source.tokenId,sceneId:action.source.sceneId,collection:action.collection,itemId:action.itemId,activityId:action.activity.id,
      slotLevel:Number.isInteger(action.options.slotLevel)?action.options.slotLevel:null,marks:[...marks].slice(0,200),results:rolled,messageId,...(action.area?{area:action.area}:{})};
    await amend(action.source,data=>{data.sharedActions=[entry,...(data.sharedActions||[]).filter(row=>row?.id!==id)].slice(0,5);});
    await revise(id,{sharedAt:Date.now()});return messageId;
  }
  /** Take over an action a player shared. Its rolls stay as they are; its item is read from the sheet. */
  async function adopt(value,actorId,{mechanics}={}){
    active();const entry=cleanShared(value),source={actorId,tokenId:entry.tokenId,sceneId:entry.sceneId},view=await sheet(source),data=derive(copy(view.data),view);
    const item=findActivityItem(data,entry),options=entry.slotLevel===null?{}:{slotLevel:entry.slotLevel},activity=described(item,data,{...entry,mechanics,options});
    if(!activity)throw fail('activity_invalid');
    const saved=await storage.user.get(key(entry.id));let steps=saved?.value.steps||[];
    for(const [name,result]of Object.entries(entry.results)){
      const address=stepKey(entry.id,name),known=await storage.user.get(address);
      if(!known)await storage.user.set(address,{requestId:uuid(),done:true,result},{expectedRevision:null});
      if(!steps.includes(name))steps=[...steps,name];
    }
    const next={id:entry.id,source,collection:entry.collection,itemId:entry.itemId,activity,options,createdAt:saved?.value.createdAt||Date.now(),steps,itemName:item.name,
      marks:entry.marks,adopted:true,...(entry.area?{area:entry.area}:{})};
    await storage.user.set(key(entry.id),next,{expectedRevision:saved?.revision??null});
    await updateIndex(rows=>[{...summary(next),messageIds:entry.messageId?[entry.messageId]:[]},...rows.filter(row=>indexId(row)!==entry.id)]);
    return copy(next);
  }
  /** The saving throw an ongoing condition repeats, outside the action that caused it. */
  async function repeat(target,group,{mode='normal'}={}){
    active();const recipient=await targetDocument(target),view=await sheet(recipient),data=derive(copy(view.data),view);
    const effect=(data.effects||[]).find(row=>row?.data?.conditionGroup===group),save=effect?.data.repeatSave;if(!save)throw fail('activity_item_missing');
    const rolled=await withConditions(data,recipient,async data=>{
      if(automaticFailure(data,{id:`roll.save.${save.ability}`}))return {total:null,success:false};
      const expression=activityFormula({saveAbility:save.ability},'save',data,null,{mode});
      const message=await api.dice.roll(expression,{label:effect.name.slice(0,48),visibility:recipient.hidden?'gm':'public'},{requestId:uuid(),signal});
      const {total}=rollResult(message);return {total,success:total>=save.dc};
    });
    const currentTokenId=await playedToken(target.sceneId);
    // The roll already happened, so a concurrent edit rereads the sheet instead of rolling again.
    for(let attempt=0;;attempt++){
      const latest=attempt?await sheet(recipient):view,next=derive(copy(latest.data),latest);
      const result=resolveRepeat(next,group,rolled.success,{uuid,name:conditionName,targetTokenId:target.tokenId||null,currentTokenId});
      if(!result.ended)return {...rolled,dc:save.dc,...result};
      try{await api.actors.saveSheet({actorId:recipient.actorId,tokenId:recipient.tokenId||null,name:latest.name,version:latest.version,sheetVersion:latest.sheetVersion,data:next},{requestId:uuid(),signal});return {...rolled,dc:save.dc,...result};}
      catch(error){if(error.code!=='conflict'||attempt===3)throw error;}
    }
  }
  async function list({offset=0,limit=100}={}) {
    const ids=(await storage.user.get(indexKey))?.value||[],values=await Promise.all(ids.slice(offset,offset+Math.min(100,limit)).map(row=>storage.user.get(key(indexId(row)))));
    return values.filter(Boolean).map(row=>copy(row.value));
  }
  async function history({offset=0,limit=20,includeLegacy=true}={}) {
    if(!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>100)throw fail('activity_invalid');
    const rows=(await storage.user.get(indexKey))?.value||[];
    const entries=await Promise.all(rows.slice(offset,offset+limit).map(async row=>{
      if(typeof row!=='string')return copy(row);
      if(!includeLegacy)return {id:row,legacy:true,messageIds:[]};
      const saved=await storage.user.get(key(row));
      return saved?summary(saved.value):null;
    }));
    return {entries:entries.filter(Boolean),total:rows.length,offset,limit};
  }
  async function results(id) {
    const action=await read(id),rows=await Promise.all(action.steps.map(name=>storage.user.get(stepKey(id,name))));
    return Object.fromEntries(action.steps.map((name,index)=>[name,rows[index]?.value.done?copy(rows[index].value.result):null]));
  }
  return {amend,prepare:args=>serial(()=>prepare(args)),read,list,history,results,
    use:id=>serial(()=>use(id)),roll:(...args)=>serial(()=>roll(...args)),apply:(...args)=>serial(()=>apply(...args)),
    resist:(...args)=>serial(()=>resist(...args)),setArea:(...args)=>serial(()=>setArea(...args)),share:(...args)=>serial(()=>share(...args)),adopt:(...args)=>serial(()=>adopt(...args)),repeat:(...args)=>serial(()=>repeat(...args))};
}
