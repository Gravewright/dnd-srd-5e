import {deriveActivities} from './activities.js';
import {createActivityController} from './activity-controller.js';
import {derive,numeric,undecidedTraits} from './rules.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const unavailable=error=>['permission_denied','forbidden','not_found','activity_missing'].includes(error?.code);

export function createActivityUI(host,system,openModal){
  const {api,signal,storage}=host,t=(key,args)=>api.i18n.t(key,args);
  const controller=createActivityController({api,storage,signal,t,derive:(data,view)=>derive(data,view.type||view.actorType,system.schemas[view.type||view.actorType]||system.schemas.character,data.rulesEdition||'2014')});
  const stopped=()=>signal?.aborted;
  const message=cause=>t(api.i18n.has(cause?.code)?cause.code:'activityError');
  function modal(doc,title){const window=openModal(api,doc,title,signal,t('close'));window.classList.add('gw5-activity-modal');const body=el(doc,'div','gw5-modal-body');window.append(body);return {window,body};}
  function select(doc,body,label,choices,value){const caption=t(label),wrap=el(doc,'label','gw5-field',caption),input=el(doc,'select');input.setAttribute('aria-label',caption);for(const [id,text]of choices){const option=el(doc,'option','',text);option.value=String(id);input.append(option);}input.value=String(value??choices[0]?.[0]??'');wrap.append(input);body.append(wrap);return input;}
  function check(doc,body,caption,checked=false){const wrap=el(doc,'label','gw5-checkbox',caption),input=el(doc,'input');input.type='checkbox';input.checked=checked;input.setAttribute('aria-label',caption);wrap.append(input);body.append(wrap);return input;}
  async function targetData(target){return (await api.actors.sheet(target.actorId,{tokenId:target.tokenId})).data;}
  function button(doc,label,run){const b=el(doc,'button','gw5-button',t(label));b.type='button';b.onclick=run;return b;}
  function noticeFor(doc){const notice=el(doc,'p','gw5-notice');notice.setAttribute('role','alert');notice.hidden=true;return notice;}
  function showError(notice,cause){if(stopped())return;notice.textContent=message(cause);notice.hidden=false;}
  async function allowed(action){const view=await api.actors.sheet(action.source.actorId,action.source.tokenId?{tokenId:action.source.tokenId}:{});if(!view.canEdit)throw Object.assign(new Error('permission_denied'),{code:'permission_denied'});return view;}
  function attachMessages(action,doc,messageIds){
    for(const messageId of messageIds){
      const controls=el(doc,'div','gw5-chat-actions');
      controls.append(button(doc,'activityContinue',()=>open({id:action.id,doc})));
      system.chatRolls.add(messageId,controls,signal);
    }
  }
  async function attach(action,doc){
    await allowed(action);const results=await controller.results(action.id);if(stopped())return;
    attachMessages(action,doc,Object.values(results).map(result=>result?.message?.id).filter(Boolean));
  }
  async function restore(doc,{surface=doc,restored=new Set()}={}){
    const visible=new Set([...surface.querySelectorAll('article[data-message-id]')].map(row=>row.dataset.messageId).filter(id=>!restored.has(id)));
    if(!visible.size||stopped())return;
    const {entries}=await controller.history({limit:100,includeLegacy:false}),permissions=new Map();
    for(const action of entries){
      if(stopped())return;
      const ids=action.messageIds.filter(id=>visible.has(id));if(!ids.length)continue;
      const sourceKey=JSON.stringify([action.source.actorId,action.source.tokenId]);
      try{
        // Permission reads are shared only during this restoration pass.
        // Reopening a card always checks its source again.
        if(!permissions.has(sourceKey))permissions.set(sourceKey,allowed(action));
        await permissions.get(sourceKey);if(stopped())return;
        attachMessages(action,doc,ids);ids.forEach(id=>restored.add(id));
      }catch(cause){if(!unavailable(cause))throw cause;}
    }
  }
  async function open({doc,source,collection,item,id}){
    const {window,body}=modal(doc,t(id?'activityContinue':'useActivity')),notice=noticeFor(doc);
    body.append(notice);
    const preparedId=id||crypto.randomUUID();
    let action=null,busy=false,lockedControls=null;
    function lockControls(){
      if(!busy||!lockedControls)return;
      for(const node of body.querySelectorAll('button,input,select')){
        if(!lockedControls.has(node))lockedControls.set(node,node.disabled);
        node.disabled=true;
      }
    }
    async function run(task){
      if(busy||stopped())return;
      busy=true;notice.hidden=true;body.setAttribute('aria-busy','true');
      lockedControls=new Map();lockControls();
      try{await task();if(action)await attach(action,doc);}
      catch(cause){showError(notice,cause);if(!notice.isConnected&&window.isConnected)body.append(notice);}
      finally{busy=false;body.removeAttribute('aria-busy');for(const [node,disabled]of lockedControls)if(node.isConnected)node.disabled=disabled;lockedControls=null;}
    }
    async function draw(){
      if(!window.isConnected||stopped())return;
      await allowed(action);
      const results=await controller.results(action.id);
      if(!window.isConnected||stopped())return;
      body.replaceChildren(el(doc,'h3','',action.activity.label));
      const phases=el(doc,'div','gw5-row'),summary=el(doc,'dl','gw5-activity-results');body.append(summary,phases,notice);
      if(!results.use)phases.append(button(doc,'useActivity',()=>run(async()=>{await controller.use(action.id);await draw();})));
      for(const [phase,key,enabled]of [['attack','activityAttack',action.activity.attack],['damage',action.activity.damageKind==='healing'?'rollHealing':action.activity.damageKind==='temporary'?'rollTemporary':'damage',!!action.activity.damageKind]])if(enabled){
        if(results[phase]){
          const result=results[phase],critical=result.critical?` · ${t('critical')}`:'';
          summary.append(el(doc,'dt','',t(key)),el(doc,'dd','',`${result.total} · ${result.expression}${critical}`));
        }else{
          const critical=phase==='damage'&&action.activity.damageKind==='damage'?el(doc,'input'):null;
          if(critical){critical.type='checkbox';critical.checked=results.attack?.natural===20;critical.setAttribute('aria-label',t('critical'));const label=el(doc,'label','gw5-checkbox',t('critical'));label.append(critical);phases.append(label);}
          phases.append(button(doc,key,()=>run(async()=>{await controller.roll(action.id,phase,{options:{critical:critical?.checked===true}});await draw();})));
        }
      }
      const targets=el(doc,'section','gw5-activity-targets');targets.append(el(doc,'h4','',t('activityTargets')));body.append(targets);
      lockControls();
      if(!action.source.sceneId){targets.append(el(doc,'p','gw5-empty',t('activitySceneRequired')));return;}
      const state=await api.tokens.state({mapId:action.source.sceneId}),seen=new Set();
      if(!window.isConnected||stopped())return;
      for(const token of state.tokens||[]){
        if(!token.actorId)continue;
        const documentKey=token.linkMode==='linked'?`actor-${encodeURIComponent(token.actorId)}`:`token-${encodeURIComponent(token.id)}`;
        if(seen.has(documentKey))continue;seen.add(documentKey);
        const target={actorId:token.actorId,tokenId:token.id,sceneId:action.source.sceneId},row=el(doc,'div','gw5-activity-target');
        row.append(el(doc,'strong','',String(token.name||'').trim()||t('combat.unknownCombatant')));
        // The server sent this token because the member sees it. Its sheet stays private.
        if(!token.canControl){row.append(el(doc,'span','',t('activityGMApplies')));targets.append(row);continue;}
        const saved=results[`save.${documentKey}`],applied=results[`apply.${documentKey}`];
        if(action.activity.saveAbility){
          if(saved)row.append(el(doc,'span','',t(saved.success?'success':'failure')+(saved.total===null?'':` · ${saved.total} / ${saved.dc}`)));
          else{
            const saveMode=select(doc,row,'dnd5e.ui.modo',[['normal',t('dnd5e.ui.normal')],['advantage',t('dnd5e.ui.vantagem')],['disadvantage',t('dnd5e.ui.desvantagem')]],'normal');
            row.append(button(doc,'activitySave',()=>run(async()=>{await controller.roll(action.id,'save',{target,options:{mode:saveMode.value,extraModifier:0,extraDice:''}});await draw();})));
          }
        }
        if(applied)row.append(el(doc,'span','',t('activityApplied',{amount:applied.amount})));
        else if(results.damage){
          const healing=action.activity.damageKind!=='damage';
          const choices=healing?[[1,t('activityFull')]]:[[1,t('activityFull')],[0.5,t('activityHalf')],[2,t('activityDouble')],[0,t('activityNone')]];
          const initial=!healing&&saved?.success?(action.activity.onSave==='half'?0.5:action.activity.onSave==='none'?0:1):1;
          const multiplier=select(doc,row,'activityAmount',choices,initial);
          const undecided=!healing&&action.activity.damageType?undecidedTraits(await targetData(target),[action.activity.damageType],results.damage.source):[];
          const answers=undecided.map(trait=>[trait.index,check(doc,row,t('conditionalDefense',{kind:t(trait.kind),text:trait.text}))]);
          row.append(button(doc,'apply',()=>run(async()=>{await controller.apply(action.id,target,{multiplier:Number(multiplier.value),critical:results.damage.critical===true,accepted:answers.filter(([,input])=>input.checked).map(([index])=>index)});await draw();})));
        }
        targets.append(row);
        lockControls();
      }
      if(!seen.size)targets.append(el(doc,'p','gw5-empty',t('empty')));
    }
    try{
      if(id){action=await controller.read(id);await draw();return window;}
      if(!source?.actorId)throw Object.assign(new Error('activity_invalid'),{code:'activity_invalid'});
      // A saved journal always keeps its original scene. Only a new action may
      // acquire the active scene when opened from a scene-independent sheet.
      source={...source};
      if(!source.sceneId){const maps=await api.maps.state();source.sceneId=host.context?.sceneId||api.context?.sceneId||maps.navigatingMapId||maps.activeMapId||null;}
      await allowed({source});
      const activities=deriveActivities(item,{collection});body.prepend(el(doc,'h3','',item.name));
      const choice=select(doc,body,'activity',activities.map(row=>[row.id,row.label]),activities[0].id);
      const options=el(doc,'div','gw5-activity-options');body.append(options);
      const mode=select(doc,options,'dnd5e.ui.modo',[['normal',t('dnd5e.ui.normal')],['advantage',t('dnd5e.ui.vantagem')],['disadvantage',t('dnd5e.ui.desvantagem')]],'normal');
      const visibility=select(doc,options,'dnd5e.ui.visibilidade',[['public',t('public')],['gm',t('gm')]],'public');
      let slot,pool,castMode,castingAction;
      const spellOptions=el(doc,'div','gw5-activity-options');options.append(spellOptions);
      const level=Number(item.data?.level??0);
      if(activities.some(row=>row.cost.kind==='spell')){
        if(!Number.isInteger(level)||level<0||level>9)throw Object.assign(new Error('spell_unknown_level'),{code:'spell_unknown_level'});
        castMode=select(doc,spellOptions,'castingMode',[['normal',t('castNormal')],...(level>0&&item.data?.ritual?[['ritual',t('castRitual')]]:[]),...(numeric(item.data?.uses?.max)>0?[['innate',t('castInnate')]]:[]),['free',t('castFree')]],'normal');
        slot=select(doc,spellOptions,'slotLevel',Array.from({length:level===0?1:10-level},(_,i)=>[level+i,t('spellLevel'+(level+i))]),level);
        pool=select(doc,spellOptions,'spellSlotPool',[['spell',t('spellSlots')],['pact',t('pactMagic')]],'spell');
        castingAction=select(doc,spellOptions,'castingAction',[['action',t('action')],['bonus',t('bonusAction')],['reaction',t('reaction')],['long',t('longCastingTime')]],item.data?.actionType||'action');
        const updateCasting=()=>{
          const normal=castMode.value==='normal'&&level>0;
          pool.disabled=!normal;slot.disabled=!normal||pool.value==='pact';
          if(!normal)slot.value=String(level);
        };
        castMode.addEventListener('change',updateCasting);pool.addEventListener('change',updateCasting);updateCasting();
      }
      const updateChoice=()=>{spellOptions.hidden=activities.find(row=>row.id===choice.value)?.cost.kind!=='spell';};
      choice.addEventListener('change',updateChoice);updateChoice();
      body.append(button(doc,'useActivity',()=>run(async()=>{
        if(!action){
          const settings={mode:mode.value,visibility:visibility.value};
          if(slot&&!spellOptions.hidden){
            Object.assign(settings,{slotLevel:Number(slot.value),pool:pool.value,castMode:castMode.value==='innate'?'innate':'normal',ritual:castMode.value==='ritual',free:castMode.value==='free',actionType:castingAction.value});
            if(castMode.value==='normal'&&level>0&&pool.value==='pact'){const view=await allowed({source});settings.slotLevel=numeric(view.data.pactSlots?.level);}
            if(!settings.ritual&&settings.actionType!=='long'&&source.sceneId){
              const combat=await api.combat.state({sceneId:source.sceneId});
              const current=combat.combatants?.[combat.turn];
              if(combat.active&&combat.encounterId)settings.turnKey=`${source.sceneId}:${combat.encounterId}:${combat.round}:${current?.id??combat.turn}`;
            }
          }
          action=await controller.prepare({id:preparedId,source,collection,itemId:item.id,activityId:choice.value,options:settings});
        }
        // Draw the durable action before consuming: a lost native reply leaves
        // the same action visible and recoverable, with its original options.
        await draw();await controller.use(action.id);await draw();
      })));
    }catch(cause){showError(notice,cause);if(!notice.isConnected)body.append(notice);}
    return window;
  }
  function mount(block){
    const doc=block.root.ownerDocument,notice=noticeFor(doc);
    block.root.append(notice);
    const parent=block.root.parentElement,surface=parent?.closest('#chat-panel')??parent;
    const restored=new Set();let timer,signature='',running=false,rerun=false,disposed=false;
    async function refresh(){
      timer=null;if(disposed||stopped())return;
      if(running){rerun=true;return;}
      const next=[...surface.querySelectorAll('article[data-message-id]')].map(row=>row.dataset.messageId).join('|');
      if(next===signature)return;signature=next;running=true;
      try{await restore(doc,{surface,restored});}
      catch(cause){signature='';if(!disposed&&!block.signal?.aborted&&block.root.isConnected)showError(notice,cause);}
      finally{running=false;if(rerun){rerun=false;schedule();}}
    }
    function schedule(){if(!disposed&&!timer)timer=doc.defaultView.setTimeout(refresh,100);}
    const observer=surface?new doc.defaultView.MutationObserver(schedule):null;
    observer?.observe(surface,{childList:true,subtree:true});
    function release(){disposed=true;observer?.disconnect();if(timer)doc.defaultView.clearTimeout(timer);block.signal?.removeEventListener('abort',release);signal?.removeEventListener('abort',release);}
    block.signal?.addEventListener('abort',release,{once:true});signal?.addEventListener('abort',release,{once:true});block.onDispose?.(release);
    if(surface)schedule();
  }
  return {open,mount,restore,controller};
}
