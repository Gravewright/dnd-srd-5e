import {damageChoice,deriveActivities,findActivityItem} from './activities.js';
import {rangeFeet} from './area-template.js';
import {createActivityController} from './activity-controller.js';
import {ACTION_COLLECTIONS,conditionGroups,creatureExcluded,creatureKind} from './monster-actions.js';
import {continuesSpell,derive,legendaryUses,numeric,undecidedTraits} from './rules.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const unavailable=error=>['permission_denied','forbidden','not_found','activity_missing'].includes(error?.code);

const RAYS={beam:'spellBeam',dart:'spellDart'};
// The host leaves the actor out of a token whose name is hidden from this member.
const documentKeyOf=token=>token.actorId&&token.linkMode==='linked'?`actor-${encodeURIComponent(token.actorId)}`:`token-${encodeURIComponent(token.id)}`;

export function createActivityUI(host,system,openModal){
  const {api,signal,storage}=host,t=(key,args)=>api.i18n.t(key,args);
  const controller=createActivityController({api,storage,signal,t,onBind:(source,ended)=>void system.effectLinks?.watch(source,ended),derive:(data,view)=>derive(data,view.type||view.actorType,system.schemas[view.type||view.actorType]||system.schemas.character,data.rulesEdition||'2014')});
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
  /** An action a player handed over is applied from its own chat line. */
  function attachShared(action,messageId,doc){
    if(!messageId)return;const controls=el(doc,'div','gw5-chat-actions'),apply=button(doc,'apply',()=>open({id:action.id,doc}));
    apply.dataset.gw5Shared='';controls.append(apply);system.chatRolls.add(messageId,controls,signal);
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
  /** What a later moment of the spell rolls, so two of them can be told apart. */
  const laterText=row=>[...(row.parts||[]).map(part=>`${part.formula} ${part.choice?part.choice.map(typeName).join('/'):typeName(part.type)}`),...(row.saveAbility?[t('advancement.ability.'+row.saveAbility)]:[]),...(row.conditions||[]).flatMap(group=>group.ids).map(conditionName)].join(' + ');
  /** The formula as a person reads it, without the guard against a negative result. */
  const readable=text=>String(text||'').replace(/max\(0, ([^()]+)\)/g,'$1');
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
  /** The native windows of these sheets, out of the way while somebody aims at the map. */
  async function clearView(doc,task){
    const windows=[...doc.querySelectorAll('.gw-window')].filter(node=>node.querySelector('.gw5-sheet')),before=windows.map(node=>node.style.visibility);
    for(const node of windows)node.style.visibility='hidden';
    try{return await task();}finally{windows.forEach((node,index)=>{node.style.visibility=before[index];});}
  }
  async function open({doc,source,collection,item,id,spell,casting,direct=false,options:preset={},failure=null}){
    const {window,body}=modal(doc,id?t('activityContinue'):spell?.name||item?.name||t('useActivity')),notice=noticeFor(doc);
    body.append(notice);
    const preparedId=id||crypto.randomUUID();
    let action=null,busy=false,lockedControls=null;
    // Marks and the sheets behind them last as long as this window.
    const marks=new Map(),known=new Map(),aims=new Map(),hits=new Map(),choices=new Map();
    function lockControls(){
      if(!busy||!lockedControls)return;
      for(const node of body.querySelectorAll('button,input,select')){
        if(!lockedControls.has(node))lockedControls.set(node,node.disabled);
        node.disabled=true;
      }
    }
    async function run(task,rolled=true){
      if(busy||stopped())return;
      busy=true;notice.hidden=true;body.setAttribute('aria-busy','true');
      lockedControls=new Map();lockControls();
      try{await task();if(action&&rolled)await attach(action,doc);}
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
      let used=action.item||null;
      if(!used)try{used=findActivityItem(view.data,action);}catch{used=null;}
      const magic=activity.kind==='spell',raised=numeric(action.options.slotLevel)>numeric(used?.data?.level);
      body.replaceChildren(el(doc,'h3','',activity.labelKey?`${activity.label} · ${t(activity.labelKey)}`:activity.label));
      if(stat&&used?.data?.description){const text=el(doc,'details','gw5-activity-text');text.append(el(doc,'summary','',t('monsterActionText')),el(doc,'p','gw5-item-description',used.data.description));body.append(text);}
      const phases=el(doc,'div','gw5-row'),summary=el(doc,'dl','gw5-activity-results');body.append(summary,phases,notice);
      if(!results.use)phases.append(button(doc,'useActivity',()=>run(async()=>{await controller.use(action.id);await draw();})));
      if(activity.check){
        if(results.check)summary.append(el(doc,'dt','',t('advancement.skill.'+activity.check)),el(doc,'dd','',`${results.check.total} · ${results.check.expression}`));
        else phases.append(button(doc,'roll',()=>run(async()=>{await controller.roll(action.id,'check',{});await draw();})));
      }
      const rays=activity.projectiles||0;
      if(activity.attack&&!rays){
        if(results.attack){const result=results.attack;summary.append(el(doc,'dt','',t('activityAttack')),el(doc,'dd','',`${result.total} · ${result.expression}${result.critical?` · ${t('critical')}`:''}`));}
        else phases.append(button(doc,'activityAttack',()=>run(async()=>{await controller.roll(action.id,'attack',{options:{}});await draw();})));
      }
      if(activity.damageKind&&!rays){
        const key=activity.damageKind==='healing'?'rollHealing':activity.damageKind==='temporary'?'rollTemporary':'damage',result=results.damage;
        if(result){
          const critical=result.critical?` · ${t('critical')}`:'',split=result.parts&&activity.damageKind==='damage'?` · ${amounts(result.parts)}`:'';
          summary.append(el(doc,'dt','',t(key)),el(doc,'dd','',`${result.total}${split} · ${readable(result.expression)}${critical}`));
        }else{
          const settings=el(doc,'div','gw5-activity-options');
          const variant=activity.alternatives?.length?select(doc,settings,'damage',[['',t('activityFull')],...activity.alternatives.map((option,index)=>[index,`${option.parts.map(part=>part.formula).join(' + ')} · ${option.text}`])],''):null;
          const extra=(activity.extra||[]).map((option,index)=>[index,check(doc,settings,`${option.parts?.length?`+${option.parts.map(part=>part.formula).join(' + ')} · `:''}${option.text}`)]);
          const open=damageChoice(activity,view.data,{raised,extra:(activity.extra||[]).map((_,index)=>index)});
          const type=open?select(doc,settings,'damageType',[...(open.required?[]:[['',t('damageUntyped')]]),...open.options.map(id=>[id,typeName(id)])],open.value||(open.required?open.options[0]:'')):null;
          const critical=activity.damageKind==='damage'&&(!stat&&!magic||activity.attack||activity.always)?check(doc,settings,t('critical'),results.attack?.natural===20):null;
          const roll=button(doc,key,()=>run(async()=>{
            await controller.roll(action.id,'damage',{options:{critical:critical?.checked===true,...(variant||extra.length||type||stat&&!action.item?{alternative:variant&&variant.value!==''?Number(variant.value):null,extra:extra.filter(([,input])=>input.checked).map(([index])=>index),damageType:type?.value||''}:{})}});await draw();}));
          settings.append(roll);phases.append(settings);
        }
      }
      // Actions that touch nobody end here.
      if((stat||magic)&&!activity.saveAbility&&!activity.damageKind&&!activity.conditions?.length&&!activity.choices?.length&&!activity.instead?.length&&!activity.attack&&!activity.template){lockControls();return;}
      const kinds={data:{excludes:activity.excludes||used?.data?.excludes,only:activity.only||used?.data?.only}};
      const targets=el(doc,'section','gw5-activity-targets');targets.append(el(doc,'h4','',t('activityTargets')),...exclusions(doc,kinds));body.append(targets);
      lockControls();
      if(!action.source.sceneId){targets.append(el(doc,'p','gw5-empty',t('activitySceneRequired')));return;}
      const state=await api.tokens.state({mapId:action.source.sceneId}),rows=[],byKey=new Map();
      if(!window.isConnected||stopped())return;
      for(const token of state.tokens||[]){
        const documentKey=documentKeyOf(token),first=byKey.get(documentKey);
        if(first){first.ids.push(token.id);continue;}
        const row={token,ids:[token.id],documentKey,target:{actorId:token.actorId??null,tokenId:token.id,sceneId:action.source.sceneId}};
        byKey.set(documentKey,row);rows.push(row);
      }
      const self=action.source.tokenId||'',own=(state.tokens||[]).find(token=>token.id===self||!self&&token.actorId===action.source.actorId);
      const area=action.area||null,healing=activity.damageKind==='healing'||activity.damageKind==='temporary';
      if(activity.template&&results.use&&system.areas?.available(action.source.sceneId))targets.append(areaBar(activity,used,own,raised));
      if(!rows.length){targets.append(el(doc,'p','gw5-empty',t('empty')));return;}
      const adopted=Array.isArray(action.marks),batch=!rays&&((stat||magic)&&(!!activity.saveAbility||activity.area===true||!!activity.template)&&!activity.attack||adopted);
      // Somebody who cannot open a target's sheet hands the rolled action to the GM.
      const shareable=!action.item&&!adopted&&(!own||own.linkMode==='linked')&&rows.some(row=>!row.token.canControl);
      if(stat||magic||adopted){await learn(rows.filter(row=>row.token.canControl));if(!window.isConnected||stopped())return;}
      for(const row of rows){
        const sheet=known.get(row.documentKey);row.sheet=sheet;
        row.excluded=sheet&&(stat||magic)?creatureExcluded(kinds,creatureKind(sheet.data,sheet.type))===true:false;
        row.markable=batch||shareable&&!rays&&!row.token.canControl;
        if(!row.markable||marks.has(row.documentKey))continue;
        const friend=!own||row.token.disposition===own.disposition,opponent=own&&row.token!==own&&(!friend||row.token.actorType!==own.actorType);
        const affected=!row.excluded&&!sheet?.data.death?.dead&&(healing?friend:true);
        marks.set(row.documentKey,adopted?action.marks.some(id=>row.ids.includes(id)):area?affected&&row.ids.some(id=>area.tokens.includes(id)):!!(row.token.canControl&&activity.area&&opponent&&affected&&!healing));
      }
      if(adopted)rows.sort((left,right)=>Number(marks.get(right.documentKey))-Number(marks.get(left.documentKey)));
      if(rays){drawRays({targets,rows,byKey,results,activity,own});drawShare();return;}
      const pending=[];let updateBatch=()=>{};
      if(batch){
        const bar=el(doc,'div','gw5-row gw5-activity-batch');targets.append(bar);
        const chosen=()=>pending.filter(row=>marks.get(row.documentKey));
        // A player whose marks are all the GM's to resolve has nothing to roll or apply here.
        updateBatch=()=>{bar.hidden=shareable&&!rows.some(row=>row.token.canControl&&marks.get(row.documentKey));};updateBatch();
        if(activity.saveAbility)bar.append(button(doc,'monsterRollMarked',()=>run(async()=>{try{for(const row of chosen())if(row.save)await row.save();}finally{await draw();}})));
        bar.append(button(doc,'monsterApplyMarked',()=>run(async()=>{try{for(const row of chosen())if(row.apply)await row.apply();if(chosen().length&&!results.use?.castId&&/^inst/i.test(used?.data?.duration||'instantaneous'))await clearArea();}finally{await draw();}})));
      }
      for(const entry of rows){
        const {token,documentKey,target,sheet}=entry,row=el(doc,'div','gw5-activity-target'),name=String(token.name||'').trim()||t('combat.unknownCombatant');
        row.dataset.documentKey=documentKey;
        const mark=entry.markable?check(doc,row,name,marks.get(documentKey)===true):null;
        if(mark){mark.dataset.gw5TargetMark='';mark.onchange=()=>{marks.set(documentKey,mark.checked);updateBatch();};}else row.append(el(doc,'strong','',name));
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
          const possible=conditionGroups(activity,{failed:true,extra}),options=activity.choices||[];
          const groups=conditionGroups(activity,{failed,total:saved?.total??null,dc:saved?.dc??null,extra});
          if(main||possible.length||instead||options.length){
            const plain=activity.damageKind!=='damage',independent=activity.attack||activity.always===true;
            const bySave=saved?.success?(activity.onSave==='half'?0.5:activity.onSave==='none'?0:1):1;
            const amountChoices=plain?[[1,t('activityFull')]]:[[1,t('activityFull')],[0.5,t('activityHalf')],[2,t('activityDouble')],[0,t('activityNone')]];
            const hasMain=main&&(!main.parts||main.parts.some(part=>part.group==='main')),hasSave=main?.parts?.some(part=>part.group==='save');
            const multiplier=hasMain?select(doc,row,'activityAmount',amountChoices,!plain&&!independent?bySave:1):null;
            const saveMultiplier=hasSave?select(doc,row,'monsterSaveAmount',amountChoices,bySave):null;
            const types=main?.parts?[...new Set(main.parts.map(part=>part.type).filter(Boolean))]:activity.damageType?[activity.damageType]:[];
            const undecided=main&&!plain&&types.length?undecidedTraits(sheet?.data||await targetData(target),types,main.source):[];
            const answers=undecided.map(trait=>[trait.index,check(doc,row,t('conditionalDefense',{kind:t(trait.kind),text:trait.text}))]);
            // The box starts checked only when the text already decides it: a hit, or a failed save.
            const shown=groups.length?groups:possible;
            const affected=shown.length?check(doc,row,shown.flatMap(group=>group.ids).map(conditionName).join(', '),groups.length>0&&!entry.excluded):null;
            if(affected)affected.dataset.gw5Conditions='';
            const effect=options.length?select(doc,row,'effectChoice',[['',t('activityNone')],...options.map((group,index)=>[index,group.ids.map(conditionName).join(', ')])],choiceFor(entry,options,failed)):null;
            if(effect)effect.addEventListener('change',()=>choices.set(documentKey,effect.value));
            const takes=()=>affected?.checked===true||!!effect&&effect.value!=='';
            if(entry.excluded&&multiplier&&!independent)multiplier.value='0';
            entry.apply=()=>controller.apply(action.id,target,{multiplier:Number(multiplier?.value??1),saveMultiplier:Number(saveMultiplier?.value??1),critical:main?.critical===true,accepted:answers.filter(([,input])=>input.checked).map(([index])=>index),
              ...(instead?.checked?{instead:true,conditions:true}:takes()?{conditions:true,failed:groups.length?failed??undefined:true,...(effect&&effect.value!==''?{choice:Number(effect.value)}:{})}:{})}).then(()=>known.delete(documentKey));
            if(!main&&!affected&&!instead&&!effect)entry.apply=null;
            else{const apply=button(doc,'apply',()=>run(async()=>{if(!main&&!takes()&&!instead?.checked)return;await entry.apply();await draw();}));row.append(apply);if(!main){const guarded=entry.apply;entry.apply=async()=>{if(takes()||instead?.checked)await guarded();};}}
          }
        }
        pending.push(entry);targets.append(row);
        lockControls();
      }
      drawShare();

      /** One choice for every target; a limit in hit points picks it for each creature. */
      function choiceFor(entry,options,failed){
        if(choices.has(entry.documentKey))return choices.get(entry.documentKey);
        if(failed!==true||entry.excluded)return '';
        if(options.some(group=>group.hp)){
          const hp=entry.sheet?.data?.bars?.bar_1?.value??entry.sheet?.data?.hp?.value,index=options.findIndex(group=>numeric(hp,Infinity)<=group.hp);
          return index<0?'':index;
        }
        return [...choices.values()].find(value=>value!=='')??0;
      }
      async function clearArea(){
        if(!action.area?.markers.length)return;
        await system.areas.remove(action.source.sceneId,action.area.markers);
        await controller.setArea(action.id,{...action.area,markers:[]});action=await controller.read(action.id);
      }
      function areaBar(activity,item,own,raised){
        const bar=el(doc,'div','gw5-row gw5-activity-area'),kept=action.area?.markers.length,place=button(doc,kept?'areaMove':'areaPlace',()=>aim(activity,item,own,raised));
        place.dataset.gw5Area='';bar.append(place);
        if(kept)bar.append(button(doc,'areaRemove',()=>run(async()=>{await clearArea();await draw();})));
        return bar;
      }
      /** An open modal blocks the map, so the window leaves and comes back with the targets marked. */
      async function aim(activity,item,own,raised){
        if(busy)return;
        const {id,source:{sceneId},area:before}=action,{template}=activity;let cause=null;
        window.close();
        try{
          const placed=await clearView(doc,()=>system.areas.place({sceneId,casterId:own?.id||null,template,steps:raised?numeric(action.options.slotLevel)-numeric(item?.data?.level):0,range:template.self?null:rangeFeet(item?.data?.range)}));
          if(placed){
            if(before?.markers.length)await system.areas.remove(sceneId,before.markers);
            const markers=await system.areas.show(sceneId,placed.markers,{title:activity.label,secret:own?.hidden===true});
            await controller.setArea(id,{markers,tokens:placed.tokens});
          }
        }catch(error){cause=error;}
        if(!stopped())await open({doc,id,failure:cause});
      }
      function drawShare(){
        if(!shareable||!(results.attack||results.damage||rays||activity.saveAbility||activity.conditions?.length||activity.choices?.length))return;
        const bar=el(doc,'div','gw5-row gw5-activity-area'),send=button(doc,action.sharedAt?'activityShareAgain':'activityShare',()=>run(async()=>{
          // The server does not tell a player which sheet a hidden target uses, so tokens name them.
          const aimed=new Set(Object.entries(results).filter(([name])=>/^(attack|damage)\.p/.test(name)).map(([,row])=>row?.target?.tokenId));
          const chosen=rows.filter(row=>!row.token.canControl&&(rays?row.ids.some(id=>aimed.has(id)):marks.get(row.documentKey))).map(row=>row.token.id);
          if(!chosen.length)throw Object.assign(new Error('activityNoMarks'),{code:'activityNoMarks'});
          await controller.share(action.id,{marks:chosen,text:t('activitySharedLine',{name:activity.label})});
          action=await controller.read(action.id);await draw();
        }));
        send.dataset.gw5Share='';bar.append(send);if(action.sharedAt)bar.append(el(doc,'span','',t('activityShared')));
        targets.append(bar);lockControls();
      }
      /** Every ray or dart has its own target, hit and damage. */
      function drawRays({targets,rows,byKey,results,activity,own}){
        const count=activity.projectiles,title=index=>t(RAYS[activity.unit]||RAYS.beam,{number:index+1}),repeated=new Map(),shots=[];
        const names=rows.filter(row=>row.token!==own).map(row=>{const name=String(row.token.name||'').trim()||t('combat.unknownCombatant'),number=(repeated.get(name)||0)+1;repeated.set(name,number);return [row.documentKey,number>1?`${name} (${number})`:name];});
        const bar=el(doc,'div','gw5-row gw5-activity-batch');targets.append(bar);
        for(let index=0;index<count;index++){
          const attack=results[`attack.p${index}`],damage=results[`damage.p${index}`],applied=results[`apply.p${index}`],shotAt=(damage?.target||attack?.target)?.tokenId,rolled=shotAt&&rows.find(row=>row.ids.includes(shotAt))?.documentKey;
          const row=el(doc,'div','gw5-activity-target gw5-activity-ray');row.dataset.gw5Ray=String(index);row.append(el(doc,'strong','',title(index)));
          const chosen=rolled||(aims.has(index)?aims.get(index):[...aims.entries()].filter(([key])=>key<index).at(-1)?.[1])||'';
          const target=select(doc,row,'activityTarget',[['',t('activityNoTarget')],...names],byKey.has(chosen)?chosen:'');
          target.disabled=!!(attack||damage);target.onchange=()=>{aims.set(index,target.value);void run(()=>draw(),false);};
          const entry=byKey.get(target.value),sheet=entry&&known.get(entry.documentKey),shot={index,attack:null,damage:null,apply:null};shots.push(shot);
          const place=entry?{target:entry.target}:{};
          if(activity.attack){
            if(attack)row.append(el(doc,'span','',`${attack.total}${attack.natural===20?` · ${t('critical')}`:''}`));
            else{shot.attack=()=>controller.roll(action.id,'attack',{...place,options:{index}});row.append(button(doc,'activityAttack',()=>run(async()=>{await shot.attack();await draw();})));}
          }
          if(damage)row.append(el(doc,'span','',`${damage.total} ${typeName(damage.parts?.[0]?.type||activity.damageType)}`));
          else if(!activity.attack||attack){
            const ac=numeric(sheet?.data?.effective_ac??undefined,NaN),lands=!attack||(attack.natural===20||attack.natural!==1&&(!Number.isFinite(ac)||attack.total>=ac));
            const hit=attack?check(doc,row,t('activityHit'),hits.get(index)??lands):null;if(hit){hit.dataset.gw5Hit='';hit.onchange=()=>hits.set(index,hit.checked);}
            const roll=()=>controller.roll(action.id,'damage',{...place,options:{index,critical:attack?.natural===20}});
            if(hits.get(index)!==false)shot.damage=async()=>{if(!hit||hit.checked)await roll();};
            row.append(button(doc,'damage',()=>run(async()=>{await roll();await draw();})));
          }
          if(applied)row.append(el(doc,'span','',t('activityApplied',{amount:applied.amount})));
          else if(damage&&entry){
            if(!entry.token.canControl)row.append(el(doc,'span','',t('activityGMApplies')));
            else{
              const amount=select(doc,row,'activityAmount',[[1,t('activityFull')],[0.5,t('activityHalf')],[2,t('activityDouble')],[0,t('activityNone')]],1);
              const types=damage.parts?[...new Set(damage.parts.map(part=>part.type).filter(Boolean))]:activity.damageType?[activity.damageType]:[];
              const answers=undecidedTraits(sheet?.data||{},types,damage.source).map(trait=>[trait.index,check(doc,row,t('conditionalDefense',{kind:t(trait.kind),text:trait.text}))]);
              shot.apply=()=>controller.apply(action.id,entry.target,{index,multiplier:Number(amount.value),critical:damage.critical===true,accepted:answers.filter(([,input])=>input.checked).map(([key])=>key)}).then(()=>known.delete(entry.documentKey));
              row.append(button(doc,'apply',()=>run(async()=>{await shot.apply();await draw();})));
            }
          }
          targets.append(row);
        }
        const all=(label,phase)=>{if(!shots.some(shot=>shot[phase]))return;bar.append(button(doc,label,()=>run(async()=>{try{for(const shot of shots)if(shot[phase])await shot[phase]();}finally{await draw();}})));};
        all('rayAttackAll','attack');if(!shots.some(shot=>shot.attack))all('rayDamageAll','damage');all('rayApplyAll','apply');
        lockControls();
      }
    }
    try{
      if(id){await run(async()=>{action=await controller.read(id);await draw();},false);if(failure)showError(notice,failure);return window;}
      if(!source?.actorId)throw Object.assign(new Error('activity_invalid'),{code:'activity_invalid'});
      // A saved journal always keeps its original scene. Only a new action may
      // acquire the active scene when opened from a scene-independent sheet.
      source=await context(source);
      const sheet=(await allowed({source})).data,mechanics=!spell&&collection==='spells'?await system.spellSource?.(item,sheet.rulesEdition||'2014'):undefined;
      if(stopped()||!window.isConnected)return window;
      const listed=spell?deriveActivities(spell,{collection:'spells'}):deriveActivities(item,{collection,mechanics}),running=!spell&&collection==='spells'&&continuesSpell(sheet,item);
      const activities=spell?listed.map(row=>({...row,cost:{kind:'none',amount:1}})):listed;
      const start=settings=>run(async()=>{
        if(!action)action=await controller.prepare({id:preparedId,source,collection,itemId:item.id,activityId:settings.activityId,spell,mechanics,options:{...preset,...settings.options,...(casting?{casting}:{})}});
        // Draw the durable action before consuming: a lost native reply leaves
        // the same action visible and recoverable, with its original options.
        await draw();await controller.use(action.id);await draw();
      });
      if(direct&&activities.length===1&&!activities[0].attack){await start({activityId:activities[0].id,options:{mode:'normal'}});return window;}
      body.prepend(el(doc,'h3','',spell?.name||item.name));
      const choice=select(doc,body,'activity',activities.map(row=>[row.id,row.labelKey==='spellLater'?`${t(row.labelKey)} · ${laterText(row)}`:row.labelKey?t(row.labelKey):row.label]),activities[0].id);
      const options=el(doc,'div','gw5-activity-options');body.append(options);
      const mode=select(doc,options,'dnd5e.ui.modo',[['normal',t('dnd5e.ui.normal')],['advantage',t('dnd5e.ui.vantagem')],['disadvantage',t('dnd5e.ui.desvantagem')]],'normal');
      const visibility=select(doc,options,'dnd5e.ui.visibilidade',[['public',t('public')],['gm',t('gm')]],'public');
      let slot,pool,castMode,castingAction;
      const spellOptions=el(doc,'div','gw5-activity-options');options.append(spellOptions);
      const level=Number(item.data?.level??0);
      if(activities.some(row=>row.cost.kind==='spell')){
        if(!Number.isInteger(level)||level<0||level>9)throw Object.assign(new Error('spell_unknown_level'),{code:'spell_unknown_level'});
        castMode=select(doc,spellOptions,'castingMode',[...(running?[['continue',t('castContinue')]]:[]),['normal',t('castNormal')],...(level>0&&item.data?.ritual?[['ritual',t('castRitual')]]:[]),...(numeric(item.data?.uses?.max)>0?[['innate',t('castInnate')]]:[]),['free',t('castFree')]],running?'continue':'normal');
        slot=select(doc,spellOptions,'slotLevel',Array.from({length:level===0?1:10-level},(_,i)=>[level+i,t('spellLevel'+(level+i))]),level);
        pool=select(doc,spellOptions,'spellSlotPool',[['spell',t('spellSlots')],['pact',t('pactMagic')]],'spell');
        castingAction=select(doc,spellOptions,'castingAction',[['action',t('action')],['bonus',t('bonusAction')],['reaction',t('reaction')],['long',t('longCastingTime')]],item.data?.actionType||'action');
        const updateCasting=()=>{
          const normal=castMode.value==='normal'&&level>0;
          pool.disabled=!normal;slot.disabled=!normal||pool.value==='pact';
          if(!normal)slot.value=String(castMode.value==='continue'?numeric(sheet.concentration?.slotLevel)||level:level);
        };
        castMode.addEventListener('change',updateCasting);pool.addEventListener('change',updateCasting);updateCasting();
      }
      const updateChoice=()=>{spellOptions.hidden=activities.find(row=>row.id===choice.value)?.cost.kind!=='spell';};
      choice.addEventListener('change',updateChoice);updateChoice();
      body.append(button(doc,'useActivity',async()=>{
        const settings={mode:mode.value,visibility:visibility.value};
        if(slot&&!spellOptions.hidden){
          Object.assign(settings,{slotLevel:Number(slot.value),pool:pool.value,castMode:['innate','continue'].includes(castMode.value)?castMode.value:'normal',ritual:castMode.value==='ritual',free:castMode.value==='free',actionType:castingAction.value});
          return run(async()=>{
            if(!action){
              if(castMode.value==='normal'&&level>0&&pool.value==='pact'){const view=await allowed({source});settings.slotLevel=numeric(view.data.pactSlots?.level);}
              if(!settings.ritual&&settings.actionType!=='long'&&source.sceneId){
                const combat=await api.combat.state({sceneId:source.sceneId});
                const current=combat.combatants?.[combat.turn];
                if(combat.active&&combat.encounterId)settings.turnKey=`${source.sceneId}:${combat.encounterId}:${combat.round}:${current?.id??combat.turn}`;
              }
              action=await controller.prepare({id:preparedId,source,collection,itemId:item.id,activityId:choice.value,mechanics,options:settings});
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
  return {open,mount,restore,controller,attach,attachShared,context,modal,select,button,noticeFor,showError,repeatingEffects,repeatButton};
}
