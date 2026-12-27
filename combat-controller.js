/** D&D combat automation through the unchanged public VTT 0.2.3 APIs.
 * Native commands own permissions, condition timers and receipts. This journal
 * keeps the system's multi-document work recoverable across lost responses.
 */
import {prepareInitiative, advanceCombatEffects, hasCombatEffects} from './combat-rules.js';
import {rollResult} from './automation.js';
import {createCombatRollPacing} from './combat-roll-pacing.js';

const copy = value => structuredClone(value);
const fail = code => Object.assign(new Error(code), {code});
const identity = entry => entry.token_id ? {tokenId:entry.token_id} : {actorId:entry.actor_id};
const sheetContext = entry => entry.token_id ? {tokenId:entry.token_id} : {};
const statusCodes = new Set(['blinded','charmed','deafened','frightened','grappled','incapacitated','invisible',
  'paralyzed','petrified','poisoned','prone','restrained','stunned','unconscious','surprised']);
const conditionIds = values => [...new Set((Array.isArray(values) ? values : []).map(value =>
  typeof value === 'string' ? value : value?.status || value?.conditionId || value?.code).filter(value => statusCodes.has(value)))];
const part = value => {
  const encoded = encodeURIComponent(String(value));
  if (!encoded || encoded.length > 130) throw fail('combat.invalidCommand');
  return encoded;
};
function uuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 15 | 64; bytes[8] = bytes[8] & 63 | 128;
  const text = [...bytes].map(value => value.toString(16).padStart(2,'0')).join('');
  return `${text.slice(0,8)}-${text.slice(8,12)}-${text.slice(12,16)}-${text.slice(16,20)}-${text.slice(20)}`;
}

/** The exact forward phases of a native next-turn/next-round command. */
export function combatPhases(state, method) {
  if (!['nextTurn','nextRound'].includes(method) || !state.active || !state.combatants.length) return [];
  const entries = state.combatants.slice(0,64), previous = entries[state.turn];
  if (!previous) return [];
  const skipped = [];
  let index = state.turn, boundary = method === 'nextRound';
  if (method === 'nextRound') {skipped.push(...entries.slice(index+1)); index = 0;}
  else {
    if (entries.every(entry => entry.defeated)) return [];
    for (let count=0;count<entries.length;count++) {
      if (++index >= entries.length) {index=0; boundary=true;}
      if (!entries[index].defeated) break;
      skipped.push(entries[index]);
    }
  }
  const phase = (name, entry, roundBoundary=false, periodic=false) => ({phase:name, entry, roundBoundary, periodic});
  return [phase('end',previous,boundary), ...skipped.flatMap(entry => [phase('start',entry),phase('end',entry)]),
    phase('start',entries[index],boundary,method==='nextTurn')];
}

export function createCombatController({api, storage, sceneId, compatibility, signal, rollPacing, t=key=>key}) {
  const key = `combat.scene.${part(sceneId)}`, intentKey = `${key}.intent`;
  let state, actors, publicRecord, intent, operation, journal, owner, recovery, recoveryKey, nativeVersion, nativeSnapshot, freshJournal=false, settling, earlyTokens, plannedVersion;
  const visitedSteps=new Set(),stepRevisions=new Map();
  // Sheets already read for this encounter, reused while the host reports the same revision.
  const sheets=new Map();
  const pacing=rollPacing||createCombatRollPacing({api,signal});
  const acknowledged = new Set();
  const acknowledgedResources = new Set();
  const currentReceipt = pending => publicRecord?.value.completed?.find(value => value.id===pending.value.id && value.owner===pending.value.owner);
  const isPaused = value => state?.active && value?.paused===true && value.pausedEncounterId===state.encounterId;
  function canResume() {
    const stopping=publicRecord?.value.stopping, pending=stopping||publicRecord?.value.operation;
    if(!actors?.is_gm||!pending||acknowledged.has(pending.id))return false;
    const own=stopping?recovery:(!intent?.value.confirmed&&intent?.value.id===pending.id?intent.value:recovery);
    return !!own && own.id===pending.id && own.owner===pending.owner && own.owner===owner;
  }
  const snapshot = () => ({state:copy(state), isGM:actors?.is_gm===true, paused:isPaused(publicRecord?.value),canResume:canResume(),
    tracker:copy(publicRecord?.value || {schemaVersion:1,paused:false,operation:null}),
    readable:(actors?.actors||[]).filter(actor=>actor.canOpen!==false).map(actor=>actor.id)});
  async function refreshRecovery() {
    const stopping=publicRecord?.value.stopping, pending=stopping||publicRecord?.value.operation;
    if(!actors?.is_gm||!pending){recovery=null;recoveryKey=null;return;}
    const marker=`${stopping?'stop':'operation'}:${pending.id}:${pending.owner}`;
    if(recoveryKey===marker)return;
    recovery=null;
    owner??=(await storage.user.get('combat.owner'))?.value;
    if(owner===pending.owner) {
      const saved=await storage.user.get(stopping?`${key}.stop`:intentKey);
      if(saved&&!saved.value.confirmed&&saved.value.id===pending.id&&saved.value.owner===owner)recovery=saved.value;
    }
    // Public polling does not repeatedly read another GM's private namespace.
    recoveryKey=marker;
  }
  async function refresh(projected={}) {
    // SDK events already contain authenticated projections for this client.
    // Accept only the expected domain/scene shape; other invalidations re-read.
    const combat=projected.state, actorState=projected.actors;
    const supplied= combat?.sceneId===sceneId && Array.isArray(combat.combatants) && Number.isInteger(combat.version);
    const [nextState,nextActors,nextPublic] = await Promise.all([
      supplied ? copy(combat) : api.combat.state({sceneId}),
      typeof actorState?.is_gm==='boolean' && Array.isArray(actorState.actors) ? copy(actorState) : api.actors.state(),
      storage.table.get(key)]);
    // Encounter identity changes on Start/Stop; the scene revision still grows.
    if(!supplied || !state || state.version<=nextState.version)state=nextState;
    actors=nextActors;publicRecord=nextPublic;
    if(!actors.is_gm)sheets.clear();
    await refreshRecovery();
    return snapshot();
  }
  /** Accept a newer encounter from an event before anything is read again. */
  function project(next) {
    if(!state||!actors||next?.sceneId!==sceneId||!Array.isArray(next.combatants)||!(next.version>state.version))return null;
    state=copy(next);return snapshot();
  }
  async function syncPublic() {publicRecord=await storage.table.get(key);await refreshRecovery();return snapshot();}
  function running() {if(isPaused(publicRecord?.value)) throw fail('combat.pausedError');}
  async function writePublic(change,{claim=false,stopId=null,known}={}) {
    for(let attempt=0;attempt<4;attempt++) {
      const previous=attempt===0&&known!==undefined?known:await storage.table.get(key);
      const value=copy(previous?.value || {schemaVersion:1,paused:false,operation:null,completed:[]});
      if(stopId ? value.stopping?.id!==stopId : value.stopping || operation &&
        (value.operation?.id!==operation.id && !(claim&&!value.operation))) throw fail('combat.operationBusy');
      change(value);
      try {publicRecord=await storage.table.set(key,value,{expectedRevision:previous?.revision??null});return;}
      catch(error) {if(error.code!=='conflict'||attempt===3)throw error;}
    }
  }
  async function ownerId() {
    if(owner)return owner;
    let record=await storage.user.get('combat.owner');
    if(!record) {
      try {record=await storage.user.set('combat.owner',uuid(),{expectedRevision:null});}
      catch(error) {if(error.code!=='conflict')throw error;record=await storage.user.get('combat.owner');}
    }
    return owner=record.value;
  }
  function complete(value, pending, cancelled=false) {
    value.completed=[...(value.completed||[]).filter(receipt=>receipt.id!==pending.id),
      {id:pending.id,owner:pending.owner,kind:pending.kind,...(cancelled?{cancelled:true}:{})}].slice(-32);
  }
  async function acknowledge(pending,{compact=false}={}) {
    // A freshly read/written public completion is already authoritative. Avoid
    // re-reading actors, encounter and storage a second time on every command.
    if(!currentReceipt(pending))await refresh();
    if(!currentReceipt(pending))throw fail('combat.operationBusy');
    acknowledged.add(pending.value.id);
    const settle=async()=>{try {
      // The operation owns this exact intent revision. CAS still prevents an older
      // completion from confirming or deleting a later operation's intent.
      let record=compact?pending:await storage.user.get(intentKey);
      if(record?.value.id===pending.value.id) {
        record=await storage.user.set(intentKey,{...record.value,confirmed:true},{expectedRevision:record.revision});
        // Keep one small confirmed intent per scene; the next operation
        // replaces it with CAS. Cleanup must not race that next replacement.
        if(!compact)try {await storage.user.delete(intentKey,{expectedRevision:record.revision});}catch{/* Confirmed receipts remain safe to clean later. */}
      }
    } catch {/* Public completion remains the authoritative confirmation. */}};
    // The controls are free as soon as the completion is public. The next
    // command waits for this private confirmation before replacing the intent.
    settling=settle();if(!compact)await settling;
    return snapshot();
  }
  async function begin(kind, details={}, validate, journalDefaults={}, prepare) {
    await settling;
    // A known GM reads the private intent and the tokens beside the display
    // state. Revisions still reject anything that changed in between.
    const early=actors?.is_gm?Promise.all([ownerId(),storage.user.get(intentKey)]):null;
    early?.catch(()=>{});plannedVersion=undefined;
    earlyTokens=early&&prepare?api.tokens.state({mapId:sceneId}):undefined;earlyTokens?.catch(()=>{});
    await refresh();
    if(!actors.is_gm)throw fail('permission_denied');
    validate?.();
    nativeVersion=state.version;
    nativeSnapshot=state;
    running();await compatibility?.assertReady();
    const publicKind=details.method?`native-${details.method}`:details.scope?`initiative-${details.scope}`:'operation';
    const [owned,previous]=await (early||Promise.all([ownerId(),storage.user.get(intentKey)]));
    let createdIntent=false;
    if(previous && !previous.value.confirmed && !acknowledged.has(previous.value.id)) {
      if(previous.value.kind!==kind || previous.value.owner!==owned)throw fail('combat.operationBusy');
      if(currentReceipt(previous))return {completed:true,intent:previous};
      if(previous.value.stage==='running' && publicRecord?.value.operation?.id!==previous.value.id)throw fail('combat.operationBusy');
      intent=previous;
    } else {
      if(publicRecord?.value.operation)throw fail('combat.operationBusy');
      intent=await storage.user.set(intentKey,{id:uuid(),owner:owned,kind,details:copy(details),
        encounterId:state.encounterId,stage:'prepared',confirmed:false},{expectedRevision:previous?.revision??null});
      createdIntent=true;
    }
    const pending=publicRecord?.value.operation;
    if(pending && (pending.id!==intent.value.id || pending.owner!==owned || pending.kind!==publicKind))throw fail('combat.operationBusy');
    // Shared table storage contains command labels only. Target IDs, formulas
    // and other GM-only arguments stay in the private user intent/journal.
    operation=pending || {id:intent.value.id,owner:owned,kind:publicKind};
    if(!pending)await writePublic(value=>{
      if(value.operation)throw fail('combat.operationBusy');
      if(isPaused(value))throw fail('combat.pausedError');
      value.operation=operation;
    },{claim:true,known:publicRecord});
    const saved=createdIntent?null:await storage.user.get(`${key}.operation.${operation.id}`);
    // Only an intent created here has no checkpoints to look for.
    freshJournal=createdIntent;visitedSteps.clear();stepRevisions.clear();
    journal=saved||{revision:null,value:{
      steps:journalDefaults.initiativeTransport==='native-batch-v1'?[checkpointKey('initiative-batch')]
        :details.method?[checkpointKey('command')]:[],
      plans:{},...journalDefaults}};
    // These writes do not depend on each other and all precede the command. An
    // initiative records its transport now; a turn records its plan; a plain
    // command has nothing to add to its own checkpoint.
    const writes=await Promise.allSettled([
      intent.value.stage==='running'?null:storage.user.set(intentKey,{...intent.value,stage:'running'},{expectedRevision:intent.revision})
        .then(record=>{intent=record;}),
      !saved&&journalDefaults.initiativeTransport?saveJournal(journal.value):createdIntent&&!journalDefaults.initiativeTransport?prepare?.():null]);
    const failed=writes.find(result=>result.status==='rejected');if(failed)throw failed.reason;
    pacing.start();
    return {completed:false,intent};
  }
  async function saveJournal(value) {
    journal=await storage.user.set(`${key}.operation.${operation.id}`,value,{expectedRevision:journal.revision});
  }
  async function invoke(domain,method,payload,requestId) {
    if(domain==='dice')return api.dice.roll(payload.expression,{label:payload.label,visibility:payload.visibility},{requestId,signal});
    return api[domain][method](payload,{requestId,signal});
  }
  async function assertOperation(revalidate=false) {
    if(signal?.aborted)throw fail('cancelled');
    const [record,authorization]=await Promise.all([storage.table.get(key),revalidate?api.actors.state():null]);
    if(signal?.aborted)throw fail('cancelled');
    if(revalidate) {
      actors=authorization;
      if(!actors.is_gm)throw fail('permission_denied');
    }
    if(record?.value.operation?.id!==operation?.id || record?.value.stopping)throw fail('combat.operationBusy');
  }
  const checkpointKey=name=>`${key}.step.${operation.id}.${part(name)}`;
  async function step(name,domain,method,build,{reconcile,perform,final}={}) {
    const stepKey=checkpointKey(name);
    // A journal created by this invocation has no earlier checkpoints. Any
    // resumed journal still reads each checkpoint, including lost SET replies.
    let saved=freshJournal&&!visitedSteps.has(stepKey)?null:await storage.user.get(stepKey);
    visitedSteps.add(stepKey);
    const keep=async(value,revision)=>{
      const record=await storage.user.set(stepKey,value,{expectedRevision:revision});
      stepRevisions.set(stepKey,record.revision);return record;
    };
    for(let attempt=0;attempt<4;attempt++) {
      if(!saved) {
        const requestId=uuid(),payload=await build(requestId);
        saved=await keep({requestId,payload,done:false},null);
      }
      // Register existing steps too: a lost creation response must not leave
      // untracked private checkpoints after a successful recovery.
      if(!journal.value.steps.includes(stepKey)) {
        const next=copy(journal.value);next.steps.push(stepKey);await saveJournal(next);
      }
      if(saved.value.done)return copy(saved.value.result);
      const confirmed=reconcile && await reconcile(saved.value.requestId);
      if(confirmed) {
        saved=await keep({...saved.value,done:true,result:confirmed},saved.revision);
        return confirmed;
      }
      let result;
      if(domain!=='dice')await assertOperation();
      try {
        const send=()=>perform ? perform(saved.value.payload,saved.value.requestId)
          : invoke(domain,method,saved.value.payload,saved.value.requestId);
        if(domain==='dice')result=await pacing.run(saved.value.requestId,send,assertOperation);
        else result=await send();
      } catch(error) {
        if(error.code!=='conflict'||attempt===3) {
          if(domain==='combat'&&['invalid','invalid_input','invalid_data','forbidden','not_found','permission_denied'].includes(error.code))error.combatRejectedStep=stepKey;
          throw error;
        }
        const confirmed=reconcile && await reconcile(saved.value.requestId);
        if(confirmed) {
          saved=await keep({...saved.value,done:true,result:confirmed},saved.revision);return confirmed;
        }
        // Only an explicit native rejection permits a new UUID and revision.
        // Subsequent builds must read current combat state after a CAS conflict.
        if(domain==='combat')nativeVersion=undefined;
        await storage.user.delete(stepKey,{expectedRevision:saved.revision});saved=null;continue;
      }
      // A failed checkpoint is a storage failure, not a rejected native CAS.
      // Preserve the accepted command's UUID and replay its receipt on retry.
      // With nothing left to apply, the public completion is the only fact to
      // record: until it is written, a retry replays this same UUID.
      if(final?.())return result;
      // The projection is only useful now. Recovery reads the live encounter.
      const {combatants,...kept}=result&&typeof result==='object'?result:{};
      saved=await keep({...saved.value,done:true,result:combatants?kept:result},saved.revision);
      return result;
    }
  }
  async function actorStep(name,entry,change) {
    const read=()=>api.actors.sheet(entry.actor_id,sheetContext(entry));
    return step(name,'actors','saveSheet',async()=>{
      const view=await read();if(!view.canEdit)throw fail('permission_denied');
      // Store only revisions/identity, never a full sheet in the bounded journal.
      return {actorId:entry.actor_id,tokenId:entry.token_id??null,version:view.version,sheetVersion:view.sheetVersion};
    },{reconcile:async requestId=>{
      const view=await read();return view.data?.combatAutomation?.receipts?.includes(requestId)
        ? {version:view.version,sheetVersion:view.sheetVersion,reconciled:true} : null;
    },perform:async(payload,requestId)=>{
      const view=await read();if(!view.canEdit)throw fail('permission_denied');
      let data=copy(view.data);
      if(view.version===payload.version && view.sheetVersion===payload.sheetVersion) {
        const changed=await change(data);
        if(changed?.changed===false)return {changed:false};
        data=changed?.data || changed || data;
        data.combatAutomation??={};
        data.combatAutomation.receipts=[...(Array.isArray(data.combatAutomation.receipts)?data.combatAutomation.receipts:[]),requestId].slice(-32);
      }
      // If revisions moved, the unchanged old UUID first checks the native
      // receipt. An unaccepted command then rejects CAS before any sheet write.
      return api.actors.saveSheet({...payload,name:view.name,data},{requestId});
    }});
  }
  async function nativeStep(name,method,payload={},options) {
    const result=await step(name,'combat',method,async()=>({...payload,sceneId,
      version:nativeVersion??(nativeVersion=(await api.combat.state({sceneId})).version)}),options);
    // Native commands return the accepted projection. Recovery may replay an
    // older receipt, so it must never replace a fresher authenticated revision.
    nativeVersion=Number.isInteger(result?.version)?Math.max(nativeVersion??0,result.version):undefined;
    return result;
  }
  async function rollName(name,expression) {
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${name}\0${expression}`));
    const suffix=[...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');
    return `roll-${suffix}`;
  }
  async function rollStep(name,expression,{visibility='gm',label=t('combat.periodicRoll')}={}) {
    const message=await step(await rollName(name,expression),'dice','roll',()=>({expression,visibility,label:String(label).slice(0,48)}));
    return rollResult(message).total;
  }
  async function loadSheets(entries) {
    const loaded=[];
    for(let index=0;index<entries.length;index+=4)loaded.push(...await Promise.all(entries.slice(index,index+4)
      .map(entry=>api.actors.sheet(entry.actor_id,sheetContext(entry)))));
    return loaded;
  }
  /** The sheet behind each combatant: linked tokens share the actor's. */
  function documentsOf(entries,tokenById) {
    const documents=new Map(),documentFor=new Map();
    for(const entry of entries) {
      const token=entry.token_id?tokenById.get(entry.token_id):null;
      if(entry.token_id&&(!token||token.actorId!==entry.actor_id))throw fail('not_found');
      const independent=entry.token_id&&token.linkMode!=='linked';
      const documentKey=independent?`token:${entry.token_id}`:`actor:${entry.actor_id}`;
      documentFor.set(entry,documentKey);
      if(!documents.has(documentKey))documents.set(documentKey,{...entry,token_id:independent?entry.token_id:null});
    }
    return {documents,documentFor};
  }
  async function readDocuments(documents,tokenById) {
    const actorById=new Map(actors.actors.map(actor=>[actor.id,actor]));
    const revisions=new Map([...documents].map(([documentKey,entry])=>{
      const actor=actorById.get(entry.actor_id),own=entry.token_id?tokenById.get(entry.token_id)?.version:actor?.sheetVersion;
      return [documentKey,Number.isInteger(actor?.version)&&Number.isInteger(own)?`${actor.version}:${own}`:null];
    }));
    const missing=[...documents].filter(([documentKey])=>!revisions.get(documentKey)||sheets.get(documentKey)?.revision!==revisions.get(documentKey));
    const loaded=await loadSheets(missing.map(([,entry])=>entry)),fresh=new Map();
    for(const [index,[documentKey]]of missing.entries()) {
      const view=loaded[index],revision=revisions.get(documentKey);fresh.set(documentKey,view);
      // A sheet that moved after its revision was listed is used once, not kept.
      if(revision&&view.version===Number(revision.split(':')[0]))sheets.set(documentKey,{revision,view});else sheets.delete(documentKey);
    }
    return new Map([...documents.keys()].map(documentKey=>[documentKey,fresh.get(documentKey)||sheets.get(documentKey).view]));
  }
  async function readTokens() {
    const reading=earlyTokens||api.tokens.state({mapId:sceneId});earlyTokens=undefined;
    return new Map(((await reading).tokens||[]).map(token=>[token.id,token]));
  }
  async function planEffects(before,phases) {
    const sources=new Map(),plans=[],entries=before.combatants.slice(0,64),tokenById=await readTokens();
    const {documents,documentFor}=documentsOf(entries,tokenById),views=await readDocuments(documents,tokenById);
    for(const documentKey of sheets.keys())if(!documents.has(documentKey))sheets.delete(documentKey);
    for(const [name,entry]of documents) {
      const view=views.get(name);
      plans.push({name,documentKey:entry.token_id?['token',entry.token_id]:['actor',entry.actor_id],actorType:view.actorType||'character',
        entry:{actor_id:entry.actor_id,token_id:entry.token_id}});
    }
    for(const entry of entries)sources.set(entry.id,{actorId:entry.actor_id,tokenId:entry.token_id||'',independent:documentFor.get(entry).startsWith('token:')});
    const events=phases.map(phase=>({phase:phase.phase,roundBoundary:phase.roundBoundary,
      periodic:phase.periodic,...sources.get(phase.entry.id)}));
    const eligible=plans.filter(document=>hasCombatEffects(views.get(document.name).data,events.map(event=>({...event,
      documentKey:document.documentKey,isCurrent:document.documentKey[0]==='token'?document.entry.token_id===event.tokenId
        : !event.independent && document.entry.actor_id===event.actorId})))).map(({name,...document})=>document);
    return {documents:eligible,events};
  }
  async function applyEffects(name,plan) {
    if(!plan.documents.length)return;
    if(!plan.conditionsPinned) {
      const tokens=await api.tokens.state({mapId:sceneId}),next=copy(journal.value);
      const pinned=next.plans[name];
      for(const event of pinned.events)event.conditions=conditionIds(tokens.tokens?.find(token=>token.id===event.tokenId)?.conditions);
      pinned.conditionsPinned=true;await saveJournal(next);plan=pinned;
    }
    for(const [index,document]of plan.documents.entries())await actorStep(`effects-${index}`,document.entry,async data=>{
      let value=data,changed=false;
      const clockKeys=new Set();
      for(const [phaseIndex,event]of plan.events.entries()) {
        const isCurrent=document.documentKey[0]==='token'?document.entry.token_id===event.tokenId
          : !event.independent && document.entry.actor_id===event.actorId;
        const result=await advanceCombatEffects(value,{...event,isCurrent,actorType:document.actorType,
          documentKey:document.documentKey,clockKeys},{prefix:`d${index}p${phaseIndex}`,
          roll:(expression,nodeId,{recharge}={})=>rollStep(`periodic-${index}-${phaseIndex}-${nodeId}`,expression,recharge?{label:t('monsterRechargeRoll',{name:recharge})}:{})});
        value=result.data;changed ||= result.changed;
      }
      return {data:value,changed};
    });
  }
  const clocked=method=>['nextTurn','nextRound'].includes(method);
  async function planCommand(name,method,before) {
    const next=copy(journal.value),stepKey=checkpointKey(name);
    if(!next.steps.includes(stepKey))next.steps.push(stepKey);
    next.plans[name]=await planEffects(before,combatPhases(before,method));await saveJournal(next);
  }
  /** Returns the accepted encounter, or nothing when sheets changed after it. */
  async function clockedStep(name,method,payload={}) {
    if(!clocked(method))return nativeStep(name,method,payload,{final:()=>true});
    const result=await step(name,'combat',method,async()=>{
      const before=nativeSnapshot?.version===nativeVersion?nativeSnapshot:await api.combat.state({sceneId});
      if(plannedVersion!==before.version)await planCommand(name,method,before);
      plannedVersion=undefined;return {...payload,sceneId,version:before.version};
    },{final:()=>journal.value.plans?.[name]?.documents.length===0});
    const plan=journal.value.plans?.[name];if(!plan)throw fail('combat.missingPlan');
    await applyEffects(name,plan);return plan.documents.length?undefined:result;
  }
  async function finish({cancelled=false,projection}={}) {
    const old=operation,metadata=journal,revisions=new Map(stepRevisions);
    await writePublic(value=>{complete(value,old,cancelled);value.operation=null;},{known:publicRecord});
    // One fresh encounter includes resource bars after every sheet write.
    if(projection?.sceneId===sceneId&&Number.isInteger(projection.version)&&Array.isArray(projection.combatants)) {
      if(!state||state.version<projection.version)state=copy(projection);
    } else state=await api.combat.state({sceneId});
    operation=null;journal=null;
    const result=await acknowledge(intent,{compact:true});
    // Completion has committed and the intent is acknowledged. Private cleanup
    // is optional, bounded to four requests and never holds the combat controls.
    void (async()=>{
      const steps=[...new Set(metadata.value.steps)];
      for(let index=0;index<steps.length;index+=4)await Promise.all(steps.slice(index,index+4).map(async stepKey=>{
        try {const revision=revisions.get(stepKey)??(await storage.user.get(stepKey))?.revision;if(revision)await storage.user.delete(stepKey,{expectedRevision:revision});}catch{/* Only cleanup remains after completion. */}
      }));
      if(metadata.revision)try {await storage.user.delete(`${key}.operation.${old.id}`,{expectedRevision:metadata.revision});}catch{/* A completed journal never repeats its work. */}
    })();
    return result;
  }
  async function execute(method,payload={}) {
    const begun=await begin(`native-${method}-${JSON.stringify(payload)}`,{method,payload},undefined,{},clocked(method)?async()=>{
      const before=nativeSnapshot;await planCommand('command',method,before);plannedVersion=before.version;
    }:undefined);
    if(begun.completed)return acknowledge(begun.intent);
    let projection;
    try {projection=await clockedStep('command',method,intent.value.details.payload);}
    catch(error) {
      // A native validation/permission rejection is an explicit non-acceptance,
      // e.g. Previous before any turn history. No phase has started. Transport,
      // storage, formula and post-acceptance failures remain recoverable locks.
      if(error.combatRejectedStep && journal.value.steps.every(key=>key===error.combatRejectedStep)) {
        const rejected=await storage.user.get(error.combatRejectedStep);
        if(rejected && rejected.value.done===false)await finish({cancelled:true});
      }
      throw error;
    }
    return finish({projection});
  }
  function initiativeExpression(formula,data) {
    return formula.replace(/@([a-zA-Z_][a-zA-Z0-9_.]*)/g,(_,path)=>{
      let value=data;
      for(const segment of path.split('.')) {
        if(['__proto__','constructor','prototype'].includes(segment))throw fail('combat.invalidFormula');
        value=value && Object.hasOwn(value,segment)?value[segment]:0;
      }
      if(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>1e6)throw fail('combat.invalidFormula');
      return `(${value})`;
    });
  }
  async function batchInitiativePlan(scope,selected) {
    // A rejected CAS must prepare again from current sources, never just change
    // the expected encounter revision under a previously prepared expression.
    if(nativeVersion===undefined) {
      const [combat,authorization]=await Promise.all([api.combat.state({sceneId}),api.actors.state()]);
      if(!authorization.is_gm)throw fail('permission_denied');
      nativeSnapshot=combat;nativeVersion=combat.version;actors=authorization;
    }
    const before=nativeSnapshot,tokenById=await readTokens();
    const actorById=new Map(actors.actors.map(actor=>[actor.id,actor]));
    const players=actors.players?.map(player=>player.id)||[];
    const entries=before.combatants.slice(0,64).filter(entry=>{
      if(scope==='one'&&entry.id!==selected?.id||scope==='missing'&&entry.initiative!==null&&entry.initiative!==undefined)return false;
      const actor=actorById.get(entry.actor_id);
      return scope!=='npcs'||!players.some(id=>(actor?.permissions?.[id]??actor?.permissions?.default)==='owner');
    });
    if(scope==='one'&&!entries.length)throw fail('not_found');
    // The host checks every source revision again when it accepts the batch.
    const {documents,documentFor}=documentsOf(entries,tokenById),views=await readDocuments(documents,tokenById);
    const targets=entries.map(entry=>{
      const view=views.get(documentFor.get(entry)),token=tokenById.get(entry.token_id);
      if(!view.canEdit)throw fail('permission_denied');
      const prepared=prepareInitiative(before.config?.formula||'',view.data,{conditions:conditionIds(token?.conditions)});
      if(!prepared.formula)throw fail('combat.manualInitiative');
      const expression=initiativeExpression(prepared.formula,prepared.data);
      if(expression.length>512)throw fail('combat.invalidFormula');
      return {...identity(entry),expression,visibility:entry.hidden||token?.hidden?'gm':'public',
        source:{actorVersion:view.version,sheetVersion:view.sheetVersion,...(token?{tokenVersion:token.version}:{})}};
    });
    return targets.length?{sceneId,version:before.version,entries:targets,selectFirst:scope==='all',
      label:String(t('combat.initiativeRoll')).slice(0,48)}:{skip:true};
  }
  async function rollInitiativeBatch(scope,selected) {
    // A pending batch cannot fall back after a timeout or host downgrade: its
    // UUID may already have committed every roll and initiative on the server.
    if(typeof api.combat.rollInitiativeBatch!=='function')throw fail('unavailable');
    const result=await step('initiative-batch','combat','rollInitiativeBatch',()=>batchInitiativePlan(scope,selected),{
      perform:(payload,requestId)=>payload.skip?{skipped:true}:api.combat.rollInitiativeBatch(payload,{requestId,signal})});
    if(Number.isInteger(result?.version))nativeVersion=Math.max(nativeVersion??0,result.version);
    return finish({projection:result});
  }
  async function rollInitiative(scope='all',selected) {
    if(!['all','npcs','missing','one'].includes(scope))throw fail('combat.invalidCommand');
    const begun=await begin(`initiative-${scope}-${selected?.id||''}`,{scope,selected:selected?.id||''},()=>{
      if(!state.config?.formula)throw fail('combat.manualInitiative');
    },{initiativeTransport:typeof api.combat.rollInitiativeBatch==='function'?'native-batch-v1':'legacy-v1'},typeof api.combat.rollInitiativeBatch==='function'?()=>{}:undefined);
    if(begun.completed)return acknowledge(begun.intent);
    // Journals created by older hosts have no transport marker and must finish
    // their original sequence, including already accepted individual rolls.
    if(journal.value.initiativeTransport==='native-batch-v1')return rollInitiativeBatch(scope,selected);
    if(!journal.value.initiative) {
      const tokens=await api.tokens.state({mapId:sceneId}),targets=[];
      const players=actors.players?.map(player=>player.id)||[];
      const tokenById=new Map((tokens.tokens||[]).map(token=>[token.id,token]));
      const actorById=new Map(actors.actors.map(actor=>[actor.id,actor]));
      const entries=state.combatants.slice(0,64).filter(entry=>{
        if(scope==='one'&&entry.id!==selected?.id||scope==='missing'&&entry.initiative!==null&&entry.initiative!==undefined)return false;
        const actor=actorById.get(entry.actor_id);
        return scope!=='npcs'||!players.some(id=>(actor?.permissions?.[id]??actor?.permissions?.default)==='owner');
      });
      const loaded=await loadSheets(entries);
      for(const [index,entry]of entries.entries()) {
        const view=loaded[index],token=tokenById.get(entry.token_id);
        const prepared=prepareInitiative(state.config?.formula||'',view.data,
          {conditions:conditionIds(token?.conditions)});
        if(!prepared.formula)throw fail('combat.manualInitiative');
        const expression=initiativeExpression(prepared.formula,prepared.data);
        if(expression.length>512)throw fail('combat.invalidFormula');
        const hidden=entry.hidden||token?.hidden;
        targets.push({entry:copy(entry),expression,visibility:hidden?'gm':'public'});
      }
      if(scope==='one'&&!targets.length)throw fail('not_found');
      const next=copy(journal.value);next.initiative=targets;
      // Register the known steps together with their frozen input plan. Each
      // command still owns its durable UUID/result and checks the reservation.
      // Older journals without this manifest retain the per-step fallback.
      const names=(await Promise.all(targets.map(async(target,index)=>[
        await rollName(`initiative-roll-${index}`,target.expression),`initiative-save-${index}`]))).flat();
      if(scope==='all')names.push('initiative-set-first');
      next.steps=[...new Set([...next.steps,...names.map(checkpointKey)])];
      await saveJournal(next);
    }
    for(const [index,target]of journal.value.initiative.entries()) {
      const total=await rollStep(`initiative-roll-${index}`,target.expression,{visibility:target.visibility,label:t('combat.initiativeRoll')});
      await nativeStep(`initiative-save-${index}`,'setInitiative',{...identity(target.entry),value:total});
    }
    if(scope==='all')await step('initiative-set-first','combat','setTurn',async()=>{
      // Select from the final native order, with identity and revision from one
      // snapshot. A retry replays this checkpoint instead of rolling again.
      const combat=await api.combat.state({sceneId}),first=combat.combatants[0];
      return combat.active&&first?{sceneId,version:combat.version,...identity(first)}:{skip:true};
    },{perform:(payload,requestId)=>payload.skip?{skipped:true}:api.combat.setTurn(payload,{requestId})});
    return finish();
  }
  async function paused(value) {
    await refresh();if(!actors.is_gm)throw fail('permission_denied');
    if(!state.active)throw fail('combat.notStarted');
    await writePublic(record=>{
      if(record.operation)throw fail('combat.operationBusy');
      record.paused=value;record.pausedEncounterId=value?state.encounterId:'';
    },{known:publicRecord});return snapshot();
  }
  async function stop() {
    await settling;await refresh();if(!actors.is_gm)throw fail('permission_denied');
    const stopKey=`${key}.stop`,owned=await ownerId();
    let saved=await storage.user.get(stopKey);
    if(!saved || saved.value.confirmed) {
      saved=await storage.user.set(stopKey,{id:uuid(),owner:owned,encounterId:state.encounterId,
        operation:copy(publicRecord?.value.operation||null),requestId:uuid(),payload:{sceneId,version:state.version},confirmed:false},
        {expectedRevision:saved?.revision??null});
    }
    let pending=saved.value;
    recovery=pending;
    async function confirmStop() {
      saved=await storage.user.set(stopKey,{...pending,confirmed:true},{expectedRevision:saved.revision});
      operation=null;journal=null;
      await refresh();
      const previous=await storage.user.get(intentKey);
      return previous && previous.value.id===pending.operation?.id ? acknowledge(previous) : refresh();
    }
    if(publicRecord?.value.completed?.some(receipt=>receipt.id===pending.id&&receipt.owner===owned))return confirmStop();
    const isObserved=value=>(value.operation?.id??null)===(pending.operation?.id??null);
    // Stop has a separate durable reservation, so another GM cannot start a new
    // operation between its native receipt and cancellation of the observed one.
    for(let attempt=0;attempt<4;attempt++) {
      const record=await storage.table.get(key),value=copy(record?.value||{schemaVersion:1,completed:[]});
      if(value.stopping && value.stopping.id!==pending.id)throw fail('combat.operationBusy');
      if(!value.stopping) {
        if(!isObserved(value))throw fail('combat.operationBusy');
        const current=await api.combat.state({sceneId});
        if(current.encounterId!==pending.encounterId)throw fail('combat.operationBusy');
        value.stopping={id:pending.id,owner:owned};
        try {publicRecord=await storage.table.set(key,value,{expectedRevision:record?.revision??null});}
        catch(error) {if(error.code==='conflict'&&attempt<3)continue;throw error;}
      }
      break;
    }
    // Only a rejected native CAS may acquire a fresh version and native UUID.
    // Lost responses and storage failures keep the original native receipt.
    for(let attempt=0;attempt<4;attempt++) {
      try {await api.combat.stop(pending.payload,{requestId:pending.requestId});break;}
      catch(error) {
        if(error.code!=='conflict'||attempt===3)throw error;
        const [record,current]=await Promise.all([storage.table.get(key),api.combat.state({sceneId})]);
        if(record?.value.stopping?.id!==pending.id || !isObserved(record.value) || current.encounterId!==pending.encounterId)throw fail('combat.operationBusy');
        saved=await storage.user.set(stopKey,{...pending,requestId:uuid(),payload:{sceneId,version:current.version}},
          {expectedRevision:saved.revision});pending=saved.value;
      }
    }
    await writePublic(value=>{
      if(!isObserved(value))throw fail('combat.operationBusy');
      if(pending.operation)complete(value,pending.operation,true);
      value.operation=null;value.stopping=null;value.paused=false;value.pausedEncounterId='';
      complete(value,{id:pending.id,owner:owned,kind:'stop'});
    },{stopId:pending.id});
    return confirmStop();
  }
  async function setResource(entry,slot,raw) {
    if(!['bar_1','bar_2'].includes(slot)||typeof raw!=='string'||!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()))throw fail('combat.invalidResource');
    const resourceKey=`${key}.resource`,kind=`${entry.actor_id}:${entry.token_id||''}:${slot}:${raw.trim()}`;
    let saved=await storage.user.get(resourceKey);
    if(saved&&!saved.value.confirmed&&saved.value.kind!==kind)throw fail('combat.operationBusy');
    async function confirm(record) {
      record=await storage.user.set(resourceKey,{...record.value,confirmed:true},{expectedRevision:record.revision});
      acknowledgedResources.add(record.value.id);
      try {await storage.user.delete(resourceKey,{expectedRevision:record.revision});}catch{/* Completed cleanup never repeats a relative adjustment. */}
      return refresh();
    }
    if(saved?.value.confirmed&&saved.value.kind===kind&&!acknowledgedResources.has(saved.value.id))return confirm(saved);
    const read=()=>api.actors.sheet(entry.actor_id,sheetContext(entry));
    for(let attempt=0;attempt<4;attempt++) {
      const view=await read();if(!view.canEdit)throw fail('permission_denied');
      if(saved&&!saved.value.confirmed&&view.data?.combatAutomation?.receipts?.includes(saved.value.id))break;
      if(!saved||saved.value.confirmed) {
        saved=await storage.user.set(resourceKey,{id:uuid(),kind,confirmed:false,version:view.version,sheetVersion:view.sheetVersion},
          {expectedRevision:saved?.revision??null});
      }
      const data=copy(view.data),bar=data.bars?.[slot];
      if(!bar||typeof bar.value!=='number'||!Number.isFinite(bar.value))throw fail('combat.invalidResource');
      bar.value=/^[+-]/.test(raw.trim())?bar.value+Number(raw):Number(raw);
      if(!Number.isFinite(bar.value))throw fail('combat.invalidResource');
      if(slot==='bar_1')data.hp={...data.hp,value:bar.value,max:bar.max,temp:data.bars?.bar_2?.value??0};
      else if(data.hp)data.hp.temp=bar.value;
      data.combatAutomation??={};data.combatAutomation.receipts=[...(data.combatAutomation.receipts||[]),saved.value.id].slice(-32);
      try {
        await api.actors.saveSheet({actorId:entry.actor_id,tokenId:entry.token_id??null,name:view.name,
          version:saved.value.version,sheetVersion:saved.value.sheetVersion,data},{requestId:saved.value.id});break;
      } catch(error) {
        if(error.code!=='conflict'||attempt===3)throw error;
        const latest=await read();if(latest.data?.combatAutomation?.receipts?.includes(saved.value.id))break;
        saved=await storage.user.set(resourceKey,{id:uuid(),kind,confirmed:false,version:latest.version,sheetVersion:latest.sheetVersion},
          {expectedRevision:saved.revision});
      }
    }
    return confirm(saved);
  }
  async function resumePending() {
    await settling;
    const stopped=await storage.user.get(`${key}.stop`);
    if(stopped&&!stopped.value.confirmed)return stop();
    const pending=await storage.user.get(intentKey);
    if(!pending||pending.value.confirmed)throw fail('combat.operationBusy');
    if(pending.value.owner!==await ownerId())throw fail('combat.operationBusy');
    await refresh();if(currentReceipt(pending))return acknowledge(pending);
    const details=pending.value.details;
    if(pending.value.kind.startsWith('initiative-'))return rollInitiative(details.scope,{id:details.selected});
    return execute(details.method,details.payload);
  }
  return {refresh,project,syncPublic,snapshot,execute,rollInitiative,setResource,stop,resumePending,retry:resumePending,
    start:()=>execute('start'),next:()=>execute('nextTurn'),previous:()=>execute('previousTurn'),
    nextRound:()=>execute('nextRound'),previousRound:()=>execute('previousRound'),pause:()=>paused(true),resume:()=>paused(false)};
}
