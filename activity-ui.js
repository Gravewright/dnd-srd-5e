import {damageChoice,deriveActivities} from './activities.js';
import {createActivityController} from './activity-controller.js';
import {ACTION_COLLECTIONS,conditionGroups,creatureExcluded,creatureKind} from './monster-actions.js';
import {derive,legendaryUses,numeric,undecidedTraits} from './rules.js';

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
  const sheetOf=target=>api.actors.sheet(target.actorId,target.tokenId?{tokenId:target.tokenId}:{});
  const typeName=type=>type?t('damageType'+type[0].toUpperCase()+type.slice(1)):t('damageUntyped');
  const conditionName=id=>t('condition'+id[0].toUpperCase()+id.slice(1));
  const amounts=parts=>parts.map(part=>`${part.amount} ${typeName(part.type)}`).join(' + ');
  const kindName=word=>t('creature'+word[0].toUpperCase()+word.slice(1));
  /** Whom the printed text leaves out, as one line beside the targets. */
  function exclusions(doc,item){
    const data=item?.data||{},rows=[['monsterExcludes',data.excludes],['monsterOnly',data.only]].filter(([,words])=>Array.isArray(words)&&words.length);
    return rows.map(([key,words])=>{const line=el(doc,'p','gw5-activity-exclusion',t(key,{types:words.map(kindName).join(', ')}));line.dataset.gw5Exclusion='';return line;});
  }
  async function context(source){
    const next={...source};
    if(!next.sceneId){const maps=await api.maps.state();next.sceneId=host.context?.sceneId||api.context?.sceneId||maps.navigatingMapId||maps.activeMapId||null;}
    return next;
  }
  async function open({doc,source,collection,item,id,spell,casting,direct=false,options:preset={}}){
    const {window,body}=modal(doc,id?t('activityContinue'):spell?.name||item?.name||t('useActivity')),notice=noticeFor(doc);
    body.append(notice);
    const preparedId=id||crypto.randomUUID();
    let action=null,busy=false,lockedControls=null;
    // Marks and the sheets behind them last as long as this window.
    const marks=new Map(),known=new Map();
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
    async function learn(rows){
      const missing=rows.filter(row=>!known.has(row.documentKey));
      for(let index=0;index<missing.length;index+=6)await Promise.all(missing.slice(index,index+6).map(async row=>{
        const view=await sheetOf(row.target);
        known.set(row.documentKey,{data:derive(structuredClone(view.data),view.actorType||row.token.actorType,system.schemas[view.actorType||row.token.actorType]||system.schemas.character,view.data.rulesEdition||'2014'),type:view.actorType||row.token.actorType});
      }));
    }
    async function draw(){
      if(!window.isConnected||stopped())return;
      const view=await allowed(action);
      const results=await controller.results(action.id);
      if(!window.isConnected||stopped())return;
      const activity=action.activity,stat=ACTION_COLLECTIONS.includes(action.collection);
      const owned=stat?(view.data[action.collection]||[]).find(row=>row.id===action.itemId):null,used=action.item||owned;
      body.replaceChildren(el(doc,'h3','',activity.labelKey?`${activity.label} · ${t(activity.labelKey)}`:activity.label));
      if(stat&&used?.data?.description){const text=el(doc,'details','gw5-activity-text');text.append(el(doc,'summary','',t('monsterActionText')),el(doc,'p','gw5-item-description',used.data.description));body.append(text);}
      const phases=el(doc,'div','gw5-row'),summary=el(doc,'dl','gw5-activity-results');body.append(summary,phases,notice);
      if(!results.use)phases.append(button(doc,'useActivity',()=>run(async()=>{await controller.use(action.id);await draw();})));
      if(activity.check){
        if(results.check)summary.append(el(doc,'dt','',t('advancement.skill.'+activity.check)),el(doc,'dd','',`${results.check.total} · ${results.check.expression}`));
        else phases.append(button(doc,'roll',()=>run(async()=>{await controller.roll(action.id,'check',{});await draw();})));
      }
      if(activity.attack){
        if(results.attack){const result=results.attack;summary.append(el(doc,'dt','',t('activityAttack')),el(doc,'dd','',`${result.total} · ${result.expression}${result.critical?` · ${t('critical')}`:''}`));}
        else phases.append(button(doc,'activityAttack',()=>run(async()=>{await controller.roll(action.id,'attack',{options:{}});await draw();})));
      }
      if(activity.damageKind){
        const key=activity.damageKind==='healing'?'rollHealing':activity.damageKind==='temporary'?'rollTemporary':'damage',result=results.damage;
        if(result){
          const critical=result.critical?` · ${t('critical')}`:'',split=result.parts&&activity.damageKind==='damage'?` · ${amounts(result.parts)}`:'';
          summary.append(el(doc,'dt','',t(key)),el(doc,'dd','',`${result.total}${split} · ${result.expression}${critical}`));
        }else{
          const settings=el(doc,'div','gw5-activity-options');
          const variant=activity.alternatives?.length?select(doc,settings,'damage',[['',t('activityFull')],...activity.alternatives.map((option,index)=>[index,`${option.parts.map(part=>part.formula).join(' + ')} · ${option.text}`])],''):null;
          const extra=(activity.extra||[]).map((option,index)=>[index,check(doc,settings,`${option.parts?.length?`+${option.parts.map(part=>part.formula).join(' + ')} · `:''}${option.text}`)]);
          const open=damageChoice(activity,view.data,{extra:(activity.extra||[]).map((_,index)=>index)});
          const type=open?select(doc,settings,'damageType',[['',t('damageUntyped')],...open.options.map(id=>[id,typeName(id)])],open.value):null;
          const critical=activity.damageKind==='damage'&&(!stat||activity.attack||activity.always)?check(doc,settings,t('critical'),results.attack?.natural===20):null;
          const roll=button(doc,key,()=>run(async()=>{
            await controller.roll(action.id,'damage',{options:{critical:critical?.checked===true,...(stat&&!action.item?{alternative:variant&&variant.value!==''?Number(variant.value):null,extra:extra.filter(([,input])=>input.checked).map(([index])=>index),damageType:type?.value||''}:{})}});await draw();}));
          settings.append(roll);phases.append(settings);
        }
      }
      // Actions that touch nobody end here.
      if(stat&&!activity.saveAbility&&!activity.damageKind&&!activity.conditions?.length&&!activity.instead?.length&&!activity.attack){lockControls();return;}
      const targets=el(doc,'section','gw5-activity-targets');targets.append(el(doc,'h4','',t('activityTargets')),...exclusions(doc,used));body.append(targets);
      lockControls();
      if(!action.source.sceneId){targets.append(el(doc,'p','gw5-empty',t('activitySceneRequired')));return;}
      const state=await api.tokens.state({mapId:action.source.sceneId}),rows=[],seen=new Set();
      if(!window.isConnected||stopped())return;
      for(const token of state.tokens||[]){
        if(!token.actorId)continue;
        const documentKey=token.linkMode==='linked'?`actor-${encodeURIComponent(token.actorId)}`:`token-${encodeURIComponent(token.id)}`;
        if(seen.has(documentKey))continue;seen.add(documentKey);
        rows.push({token,documentKey,target:{actorId:token.actorId,tokenId:token.id,sceneId:action.source.sceneId}});
      }
      if(!rows.length){targets.append(el(doc,'p','gw5-empty',t('empty')));return;}
      const batch=stat&&(!!activity.saveAbility||activity.area===true)&&!activity.attack;
      if(stat){await learn(rows.filter(row=>row.token.canControl));if(!window.isConnected||stopped())return;}
      const self=action.source.tokenId||'',own=(state.tokens||[]).find(token=>token.id===self||!self&&token.actorId===action.source.actorId);
      for(const row of rows){
        const sheet=known.get(row.documentKey);row.sheet=sheet;
        row.excluded=sheet&&stat?creatureExcluded(owned,creatureKind(sheet.data,sheet.type))===true:false;
        if(batch&&!marks.has(row.documentKey)&&row.token.canControl){
          const opponent=own&&row.token!==own&&(row.token.disposition!==own.disposition||row.token.actorType!==own.actorType);
          marks.set(row.documentKey,!!(activity.area&&opponent&&!row.excluded&&!sheet?.data.death?.dead&&activity.damageKind!=='healing'));
        }
      }
      const pending=[];
      if(batch){
        const bar=el(doc,'div','gw5-row gw5-activity-batch');targets.append(bar);
        const chosen=()=>pending.filter(row=>marks.get(row.documentKey));
        if(activity.saveAbility)bar.append(button(doc,'monsterRollMarked',()=>run(async()=>{try{for(const row of chosen())if(row.save)await row.save();}finally{await draw();}})));
        bar.append(button(doc,'monsterApplyMarked',()=>run(async()=>{try{for(const row of chosen())if(row.apply)await row.apply();}finally{await draw();}})));
      }
      for(const entry of rows){
        const {token,documentKey,target,sheet}=entry,row=el(doc,'div','gw5-activity-target'),name=String(token.name||'').trim()||t('combat.unknownCombatant');
        row.dataset.documentKey=documentKey;
        const mark=batch&&token.canControl?check(doc,row,name,marks.get(documentKey)===true):null;
        if(mark){mark.dataset.gw5TargetMark='';mark.onchange=()=>marks.set(documentKey,mark.checked);}else row.append(el(doc,'strong','',name));
        // The server sent this token because the member sees it. Its sheet stays private.
        if(!token.canControl){row.append(el(doc,'span','',t('activityGMApplies')));targets.append(row);continue;}
        if(entry.excluded)row.append(el(doc,'span','gw5-item-detail',t('monsterNotAffected')));
        const rolled=results[`save.${documentKey}`],resisted=results[`resist.${documentKey}`],saved=rolled&&resisted?{...rolled,success:true}:rolled,applied=results[`apply.${documentKey}`];
        if(activity.saveAbility){
          if(saved){
            row.append(el(doc,'span','',t(saved.success?'success':'failure')+(saved.total===null?'':` · ${saved.total} / ${saved.dc}`)+(resisted?` · ${t('monsterLegendaryResistance')}`:'')));
            const uses=sheet&&!saved.success&&!applied?legendaryUses(sheet.data,'resistance').value:0;
            if(uses>0){const resist=el(doc,'button','gw5-button',t('monsterUseResistance',{count:uses}));resist.type='button';resist.dataset.gw5Resistance='';resist.onclick=()=>run(async()=>{await controller.resist(action.id,target);known.delete(documentKey);await draw();});row.append(resist);}
          }else{
            const ability=activity.saveOptions?.length?select(doc,row,'ability',activity.saveOptions.map(id=>[id,t('advancement.ability.'+id)]),activity.saveAbility):null;
            const saveMode=select(doc,row,'dnd5e.ui.modo',[['normal',t('dnd5e.ui.normal')],['advantage',t('dnd5e.ui.vantagem')],['disadvantage',t('dnd5e.ui.desvantagem')]],'normal');
            entry.save=()=>controller.roll(action.id,'save',{target,options:{mode:saveMode.value,extraModifier:0,extraDice:'',...(ability?{saveAbility:ability.value}:{})}});
            row.append(button(doc,'activitySave',()=>run(async()=>{await entry.save();await draw();})));
          }
        }
        if(applied){
          const taken=applied.conditions,parts=[...(applied.kind?[t('activityApplied',{amount:applied.amount})]:[]),...(taken?.applied.length?[taken.applied.map(conditionName).join(', ')]:[]),...(taken?.immune.length?[t('monsterImmune',{conditions:taken.immune.map(conditionName).join(', ')})]:[]),...(taken?.tooLarge.length?[t('monsterTooLarge')]:[])];
          row.append(el(doc,'span','',parts.join(' · ')||t('activityApplied',{amount:0})));
          for(const effect of repeatingEffects(sheet?.data,`${action.source.tokenId||action.source.actorId}:${action.itemId}`))row.append(repeatButton(doc,effect,()=>run(async()=>{await controller.repeat(target,effect.data.conditionGroup);known.delete(documentKey);await draw();})));
        }else{
          const failed=saved?!saved.success:null,extra=results.damage?.extra||[],main=results.damage;
          const instead=activity.instead?.length?check(doc,row,t('monsterInstead',{conditions:activity.instead.flatMap(group=>group.ids).map(conditionName).join(', ')})):null;
          const possible=stat?conditionGroups(activity,{failed:true,extra}):[];
          const groups=stat?conditionGroups(activity,{failed,total:saved?.total??null,dc:saved?.dc??null,extra}):[];
          if(main||possible.length||instead){
            const healing=activity.damageKind!=='damage',independent=activity.attack||activity.always===true;
            const bySave=saved?.success?(activity.onSave==='half'?0.5:activity.onSave==='none'?0:1):1;
            const choices=healing?[[1,t('activityFull')]]:[[1,t('activityFull')],[0.5,t('activityHalf')],[2,t('activityDouble')],[0,t('activityNone')]];
            const hasMain=main&&(!main.parts||main.parts.some(part=>part.group==='main')),hasSave=main?.parts?.some(part=>part.group==='save');
            const multiplier=hasMain?select(doc,row,'activityAmount',choices,!healing&&!independent?bySave:1):null;
            const saveMultiplier=hasSave?select(doc,row,'monsterSaveAmount',choices,bySave):null;
            const types=main?.parts?[...new Set(main.parts.map(part=>part.type).filter(Boolean))]:activity.damageType?[activity.damageType]:[];
            const undecided=main&&!healing&&types.length?undecidedTraits(sheet?.data||await targetData(target),types,main.source):[];
            const answers=undecided.map(trait=>[trait.index,check(doc,row,t('conditionalDefense',{kind:t(trait.kind),text:trait.text}))]);
            // The box starts checked only when the text already decides it: a hit, or a failed save.
            const shown=groups.length?groups:possible;
            const affected=shown.length?check(doc,row,shown.flatMap(group=>group.ids).map(conditionName).join(', '),groups.length>0&&!entry.excluded):null;
            if(affected)affected.dataset.gw5Conditions='';
            if(entry.excluded&&multiplier&&!independent)multiplier.value='0';
            entry.apply=()=>controller.apply(action.id,target,{multiplier:Number(multiplier?.value??1),saveMultiplier:Number(saveMultiplier?.value??1),critical:main?.critical===true,accepted:answers.filter(([,input])=>input.checked).map(([index])=>index),
              ...(instead?.checked?{instead:true,conditions:true}:affected?.checked?{conditions:true,failed:groups.length?failed??undefined:true}:{})}).then(()=>known.delete(documentKey));
            if(!main&&!affected&&!instead)entry.apply=null;
            else{const apply=button(doc,'apply',()=>run(async()=>{if(!main&&!affected?.checked&&!instead?.checked)return;await entry.apply();await draw();}));row.append(apply);if(!main){const guarded=entry.apply;entry.apply=async()=>{if(affected?.checked||instead?.checked)await guarded();};}}
          }
        }
        pending.push(entry);targets.append(row);
        lockControls();
      }
    }
    try{
      if(id){action=await controller.read(id);await draw();return window;}
      if(!source?.actorId)throw Object.assign(new Error('activity_invalid'),{code:'activity_invalid'});
      // A saved journal always keeps its original scene. Only a new action may
      // acquire the active scene when opened from a scene-independent sheet.
      source=await context(source);
      await allowed({source});
      const listed=spell?deriveActivities(spell,{collection:'spells'}):deriveActivities(item,{collection});
      const activities=spell?listed.map(row=>({...row,cost:{kind:'none',amount:1}})):listed;
      const start=settings=>run(async()=>{
        if(!action)action=await controller.prepare({id:preparedId,source,collection,itemId:item.id,activityId:settings.activityId,spell,options:{...preset,...settings.options,...(casting?{casting}:{})}});
        // Draw the durable action before consuming: a lost native reply leaves
        // the same action visible and recoverable, with its original options.
        await draw();await controller.use(action.id);await draw();
      });
      if(direct&&activities.length===1&&!activities[0].attack){await start({activityId:activities[0].id,options:{mode:'normal'}});return window;}
      body.prepend(el(doc,'h3','',spell?.name||item.name));
      const choice=select(doc,body,'activity',activities.map(row=>[row.id,row.labelKey?t(row.labelKey):row.label]),activities[0].id);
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
      body.append(button(doc,'useActivity',async()=>{
        const settings={mode:mode.value,visibility:visibility.value};
        if(slot&&!spellOptions.hidden){
          Object.assign(settings,{slotLevel:Number(slot.value),pool:pool.value,castMode:castMode.value==='innate'?'innate':'normal',ritual:castMode.value==='ritual',free:castMode.value==='free',actionType:castingAction.value});
          return run(async()=>{
            if(!action){
              if(castMode.value==='normal'&&level>0&&pool.value==='pact'){const view=await allowed({source});settings.slotLevel=numeric(view.data.pactSlots?.level);}
              if(!settings.ritual&&settings.actionType!=='long'&&source.sceneId){
                const combat=await api.combat.state({sceneId:source.sceneId});
                const current=combat.combatants?.[combat.turn];
                if(combat.active&&combat.encounterId)settings.turnKey=`${source.sceneId}:${combat.encounterId}:${combat.round}:${current?.id??combat.turn}`;
              }
              action=await controller.prepare({id:preparedId,source,collection,itemId:item.id,activityId:choice.value,options:settings});
            }
            await draw();await controller.use(action.id);await draw();
          });
        }
        return start({activityId:choice.value,options:settings});
      }));
    }catch(cause){showError(notice,cause);if(!notice.isConnected)body.append(notice);}
    return window;
  }
  /** Effects whose saving throw the creature repeats, one per group. */
  function repeatingEffects(data,origin){
    const seen=new Set();
    return (data?.effects||[]).filter(effect=>effect?.enabled!==false&&effect.data?.repeatSave&&(!origin||effect.data.conditionOrigin===origin)&&!seen.has(effect.data.conditionGroup)&&seen.add(effect.data.conditionGroup));
  }
  function repeatButton(doc,effect,run){
    const save=effect.data.repeatSave,b=el(doc,'button','gw5-button',t('monsterRepeatSave',{dc:save.dc,ability:t('advancement.ability.'+save.ability)}));b.type='button';b.dataset.gw5Repeat=effect.data.conditionGroup;b.onclick=run;return b;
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
  return {open,mount,restore,controller,attach,context,modal,select,button,noticeFor,showError,repeatingEffects,repeatButton};
}
