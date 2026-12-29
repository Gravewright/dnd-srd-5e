import {selectedEdition,matchesEdition,requireEdition} from './edition.js';
import {ABILITIES,skillAbility,derive,defaults,get,set,edit,numeric,signed,mod,effectiveAbilityScore,damage,deathSave,concentrationSave,effectiveSpeed,rollFormula,rollContext,spellRollKind,automaticFailure,legendaryUses,damageTraits} from './rules.js';
import {rollResult,rollOutcome,heroicDice,heroicReroll} from './automation.js';
import {createAutomationUI} from './automation-ui.js';
import {openEffectPresets} from './effect-presets-ui.js';
import {createCharacterSheet,characterTab} from './character-sheet.js';
import {itemEditor} from './item-editor.js';
import {acceptsItemDrop,droppedItem,itemDestination,ownedItem,requiresAdvancement} from './item-drop.js';
import {createMonsterSheet} from './monster-sheet.js';
import {chooseAdvancement} from './advancement-ui.js';
import {removeAdvancement} from './advancement.js';
import {createSheetRefresh} from './sheet-updates.js';
import {isCharacterFieldEditable,isCharacterManualField,canRemoveCharacterItem,canEditCharacterItem} from './character-policy.js';
import {openCreationStart} from './creation-start.js';
import {openCharacterBuilder,openLevelUp} from './character-builder-ui.js';

const ABILITY_LABELS={str:'dnd5e.ui.forca',dex:'dnd5e.ui.destreza',con:'dnd5e.ui.constituicao',int:'dnd5e.ui.inteligencia',wis:'dnd5e.ui.sabedoria',cha:'dnd5e.ui.carisma'};

function element(doc,tag,cls,text) { const e=doc.createElement(tag); if(cls)e.className=cls; if(text!==undefined)e.textContent=text; return e; }
export function openModal(api,doc,title,signal,closeLabel='Close',opener=doc.activeElement) {
  const d=element(doc,'section','gw5-modal');
  d.setAttribute('translate','no');
  d.setAttribute('aria-label',title);d.dataset.movable='';
  const header=element(doc,'header','gw5-modal-title',title), close=element(doc,'button','gw5-close','×');
  header.dataset.moveHandle='';
  close.type='button';close.setAttribute('aria-label',closeLabel);close.onclick=()=>d.close();header.append(close);d.append(header);
  const abort=()=>d.close(true);signal?.addEventListener('abort',abort,{once:true});
  d.addEventListener('close',()=>{
    signal?.removeEventListener('abort',abort);
    queueMicrotask(()=>{if(!signal?.aborted&&opener?.isConnected&&!opener.disabled&&!opener.closest('[inert]'))opener.focus();});
  },{once:true});
  return api.ui.openModal(d,{nested:true});
}

export async function mountSheet(block, system, isItem=false, initialView) {
  const {root,context,api,signal,storage}=block, doc=root.ownerDocument, t=(key,params)=>api.i18n.t(key,params);
  root.setAttribute('translate','no');
  let view=initialView??(isItem ? await api.items.get(context.itemId) : await api.actors.sheet(context.actorId,context.tokenId?{tokenId:context.tokenId}:{}));
  if(signal.aborted)return;
  const type=view.type || context.actorType, schema=system.schemas[isItem?'item':type];
  const compendiumOnly=!isItem&&type==='character',editableCopies=new WeakSet();
  const writable=path=>!compendiumOnly||isCharacterFieldEditable(path)||player?.editing===true&&isCharacterManualField(path,draft);
  const layout=system.layouts[isItem?`items/${type}`:type];
  if(!layout || !schema)throw Error(t('unsupported'));
  let setting=await storage.table.get('rules'), edition=selectedEdition(setting?.value);
  requireEdition(view.data,edition);
  if(signal.aborted)return;
  let draft=isItem ? defaults(schema,view.data) : derive(view.data,type,schema,edition);
  if(isItem&&view.data.trained===undefined)delete draft.trained;
  if(isItem&&type==='effect'&&!draft.duration)draft.duration={type:'permanent',value:0};
  let name=view.name, changes=0,saved=0,pending,timer,uploadPromise,uploading=false,editing=0,updates,saveState='saved';
  const shell=element(doc,'form','gw5-sheet'), notice=element(doc,'p','gw5-notice');notice.role='status';notice.hidden=true;
  // A new, still empty item opens on its fields; everything else opens to be read.
  const itemState={edit:isItem&&view.canEdit===true&&!['description','source','benefits'].some(key=>String(view.data?.[key]||'').trim())};let editionAvailable=true;
  let dropQueue=Promise.resolve(),actionSource,actionEvent,builderBusy=false;
  const modalWindows=new Set();
  let player;const work=new Set(),rollWindows=new Map(),pendingResolutions=new Set(),heroicControls=new Set(),advancementWindows=new Set();let heroicBusy=false;
  const registerAdvancement=window=>{notice.hidden=true;advancementWindows.add(window);window.addEventListener('close',()=>advancementWindows.delete(window),{once:true});};
  root.replaceChildren(shell);shell.onsubmit=event=>event.preventDefault();
  const indicators=new Set();let retry,conflicted=false;
  /** Saving is silent once it works; only waiting, saving and failures are written. */
  function status(state=saveState){saveState=state;if(retry)retry.hidden=state!=='error'||conflicted;for(const indicator of indicators){indicator.dataset.state=view.canEdit?state:'readonly';const text=view.canEdit?{waiting:'autosaveWaiting',saving:'autosaveSaving',error:'autosaveError'}[state]:'readOnly';indicator.textContent=text?t(text):'';indicator.title=state==='error'?notice.textContent:'';}}
  function saveIndicator(){const indicator=element(doc,'span','gw5-save-status');indicator.setAttribute('role','status');indicator.setAttribute('aria-live','polite');indicators.add(indicator);status();return indicator;}
  const error=e=>{if(signal.aborted)return;conflicted=e.code==='conflict';notice.textContent=t(conflicted?'conflict':e.code?.startsWith('source_')?`characterSources.${e.code}`:'saveError');notice.hidden=false;status('error');};
  const dropError=e=>{if(signal.aborted)return;notice.textContent=t(e.code?.startsWith('source_')?`characterSources.${e.code}`:e.code==='use_level_up'?'character.useLevelUp':e.code==='attunementLimit'?'attunementLimit':e.code==='unsupported_item'?'itemDropUnsupported':'itemDropError');notice.hidden=false;};
  function mark(){ changes++;status('waiting');clearTimeout(timer);timer=setTimeout(()=>void flush().catch(error),450); }
  function changed(path,value,options={}) {
    if(!editionAvailable||path==='sheet.rulesEdition'||!view.canEdit||builderBusy||!options.internal&&!writable(path))return;
    if(path==='core.name')name=String(value);else if(isItem){set(draft,path,value);if(['sheet.damage','sheet.healingFormula'].includes(path))delete draft.formulaProfile;if(path.startsWith('sheet.duration.')&&draft.duration){delete draft.duration.remaining;}}else edit(draft,path,value);
    if(!isItem&&path==='sheet.acMode')draft.acModeExplicit=true;
    // Someone copying a character types the maximum as it is; Constitution typed later does not add to it.
    if(compendiumOnly&&path==='sheet.abilities.con.score'&&!Object.values(draft.advancementLedger?.parents||{}).some(parent=>parent.type==='class'))draft.hpConModifier=mod(effectiveAbilityScore(draft,'con'));
    if(!isItem&&path.startsWith('sheet.skills.')){if(path.endsWith('.prof')&&!value)set(draft,path.replace(/\.prof$/,'.expert'),false);if(path.endsWith('.expert')&&value)set(draft,path.replace(/\.expert$/,'.prof'),true);if(/\.(?:prof|expert)$/.test(path)&&value)set(draft,path.replace(/\.\w+$/,'.half'),false);}
    if(!isItem)draft=derive(draft,type,schema,edition);
    mark();updateComputed();
  }
  const portraitFocus=()=>['x','y'].map((axis,index)=>Math.max(0,Math.min(100,numeric(get(draft,`sheet.portraitFocus.${axis}`,index===0?50:0),index===0?50:0))));
  const portraitPosition=()=>portraitFocus().map(value=>`${value}%`).join(' ');
  function syncHeroic(){for(const control of heroicControls)control.disabled=heroicBusy||!draft.inspiration||control.dataset.gw5RollLocked==='true';}
  function updateComputed() {
    syncHeroic();
    shell.querySelectorAll('input[type=checkbox][data-gw5-path]').forEach(input=>{input.checked=!!get(draft,input.dataset.gw5Path,false);});
    shell.querySelectorAll('[data-gw5-computed]').forEach(e=>{const value=get(draft,e.dataset.gw5Computed,0);e.textContent=e.dataset.gw5Signed?signed(value):String(value);});
    shell.querySelectorAll('.gw5-portrait').forEach(image=>{image.style.objectPosition=portraitPosition();});
  }
  async function drain() {
    if(!editionAvailable){if(saved!==changes)throw Object.assign(Error('source_edition_mismatch'),{code:'source_edition_mismatch'});return;}
    if(saved!==changes)status('saving');
    while(saved!==changes && !signal.aborted) {
      const revision=changes,data=structuredClone(draft),nextName=name;
      if(isItem) {
        const result=await api.items.update({id:view.id,version:view.version,name:nextName,data});
        view={...view,version:result?.item?.version??result?.version??view.version+1,data,name:nextName};
      } else {
        const result=await api.actors.saveSheet({actorId:context.actorId,tokenId:context.tokenId||null,name:nextName,version:view.version,sheetVersion:view.sheetVersion,data});
        view={...view,...result,data,name:nextName};
      }
      saved=revision;
    }
    notice.hidden=true;
    status('saved');
  }
  function flush(){clearTimeout(timer);if(!pending)pending=drain().finally(()=>{pending=undefined;void updates?.resume();});return pending;}
  async function flushAll(){
    for(const window of advancementWindows)void window.close();
    while(!signal.aborted){
      const drops=dropQueue,upload=uploadPromise;
      await Promise.all([drops,upload,...work]);
      for(const finish of rollWindows.values())await finish();
      for(const finish of pendingResolutions)await finish();
      await flush();
      if(drops===dropQueue&&upload===uploadPromise&&!work.size)return;
    }
  }
  root.closest('.gw-window,.item-sheet,.gw5-combat-sheet')?.addEventListener('gravewright:sheet-flush',event=>event.detail.waitUntil(flushAll().catch(e=>{error(e);throw e;})),{signal});
  signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  function managedModal(title,opener=actionSource||doc.activeElement){
    const entryId=opener?.closest('[data-entry-id]')?.dataset.entryId;
    const option=opener?.dataset.gw5Options,label=opener?.getAttribute('aria-label')||opener?.textContent;
    const modal=openModal(api,doc,title,signal,t('close'),opener);editing++;
    modalWindows.add(modal);modal.addEventListener('close',()=>modalWindows.delete(modal),{once:true});
    modal.addEventListener('gravewright:sheet-flush',event=>event.detail.waitUntil((async()=>{await Promise.all([...work]);await flush();})().catch(e=>{error(e);throw e;})));
    modal.addEventListener('close',()=>{
      editing--;void updates?.resume();for(const indicator of indicators)if(!indicator.isConnected)indicators.delete(indicator);
      // Editors redraw their source after close; restore its replacement button.
      queueMicrotask(()=>{
        if(signal.aborted||opener?.isConnected)return;
        const scope=entryId?[...shell.querySelectorAll('[data-entry-id]')].find(row=>row.dataset.entryId===entryId):shell;
        const replacement=[...scope?.querySelectorAll('button')||[]].find(button=>option?button.dataset.gw5Options===option:(button.getAttribute('aria-label')||button.textContent)===label);
        if(replacement&&!replacement.closest('[inert]'))replacement.focus();
      });
    },{once:true});
    return modal;
  }
  // Every control runs with a current edition, one action at a time, inside the save queue's work list.
  async function perform(node,event,run,disabled=false){
    if(node)node.disabled=true;
    try{let result;const prior=actionSource,priorEvent=actionEvent;try{await refreshEdition();if(!editionAvailable)return;actionSource=node||doc.activeElement;actionEvent=event;result=run(event);}finally{actionSource=prior;actionEvent=priorEvent;}if(result?.then){work.add(result);try{await result;}finally{work.delete(result);}}}
    catch(e){error(e);}finally{if(node?.isConnected)node.disabled=disabled||heroicControls.has(node)&&(heroicBusy||!draft.inspiration||node.dataset.gw5RollLocked==='true');}
  }
  function button(label,run,disabled=false) {
    const b=element(doc,'button','gw5-button',label);b.type='button';b.disabled=disabled;b.onclick=event=>perform(b,event,run,disabled);return b;
  }
  function field(node, owner=draft, callback=changed) {
    if(owner===draft&&!isItem&&node.path==='sheet.level'&&Object.values(draft.advancementLedger?.parents||{}).some(parent=>parent.type==='class'))node={...node,type:'readonlyField'};
    const path=node.path, label=t(node.labelKey||'name'), wrap=element(doc,'label','gw5-field',label);
    let value=path==='core.name'?name:get(owner,path,node.type==='numberField'?node.default??0:'');
    if(node.type==='readonlyField') {
      const out=element(doc,'output','',String(value));out.dataset.gw5Computed=path;wrap.append(out);return wrap;
    }
    const input=element(doc,node.type==='selectField'?'select':node.type==='textArea'?'textarea':'input');
    input.dataset.gw5Path=path;input.setAttribute('aria-label',label);input.title=label;
    if(node.type==='selectField') {
      for(const choice of node.options||[]) {const option=element(doc,'option','',choice.text??t(choice.labelKey||choice.label));option.value=String(choice.value);input.append(option);}
      if(value!=='' && ![...input.options].some(o=>o.value===String(value))){const option=element(doc,'option','',String(value));option.value=String(value);input.append(option);}
    } else if(node.type==='numberField') {input.type='number';input.step='any';input.min='-1000000';input.max='1000000';}
    else if(node.type==='checkboxField')input.type='checkbox';else if(node.type!=='textArea')input.type='text';
    if(input.type==='checkbox')input.checked=!!value;else input.value=String(value);
    if(node.type==='textArea'){input.rows=3;input.maxLength=10000;}else if(input.type==='text')input.maxLength=1000;
    const locked=owner!==draft?compendiumOnly&&!editableCopies.has(owner):!writable(path);
    input.disabled=!view.canEdit||locked;
    if(locked){wrap.classList.add('gw5-field--compendium');input.title=t('character.compendiumField');}
    if(input.type==='checkbox'){wrap.classList.add('gw5-checkbox');wrap.title=label;}
    input.addEventListener(input.type==='checkbox'||node.type==='selectField'?'change':'input',()=>{
      if(input.disabled)return;
      if(input.type==='number' && !input.validity.valid)return;
      callback(path,input.type==='checkbox'?input.checked:input.type==='number'?numeric(input.value):input.value);
    },{signal});
    wrap.append(input);return wrap;
  }
  async function refreshEdition() {
    const current=await storage.table.get('rules');if(signal.aborted)return edition;
    const next=selectedEdition(current?.value),available=matchesEdition(view.data,next)&&(changes===saved||matchesEdition(draft,next));
    if(!available){
      editionAvailable=false;clearTimeout(timer);
      for(const window of modalWindows)window.close(true);
      const unavailable=element(doc,'p','gw5-notice',t('editionUnavailable'));unavailable.role='status';root.replaceChildren(unavailable);
      return next;
    }
    const restore=!editionAvailable;editionAvailable=true;
    if(next!==edition||restore){edition=next;if(!isItem)draft=derive(draft,type,schema,edition);root.replaceChildren(shell);render();}
    return edition;
  }
  const lastAttacks=new Map();
  async function roll(actionId,item,ability,overrides={}) {
    const opener=actionSource||doc.activeElement,shortcut=actionEvent?.altKey?'disadvantage':actionEvent?.ctrlKey||actionEvent?.metaKey?'advantage':actionEvent?.shiftKey?'normal':null;
    for(const finish of pendingResolutions)await finish();
    await refreshEdition();if(!editionAvailable)return;requireEdition(item?.data,edition);await flush();
    const metadata=system.actions[actionId];if(!metadata)return;
    const d=managedModal(t(metadata.label?.startsWith('@')?'roll':metadata.label||'roll'),opener);
    d.classList.add('gw5-roll-modal');
    let submitting,finishRoll,retryFinish,deferFinish=false;
    const settle=async()=>{await submitting;if(!deferFinish)await finishRoll?.();};
    rollWindows.set(d,settle);
    d.addEventListener('gravewright:sheet-flush',event=>event.detail.waitUntil(settle()));
    d.addEventListener('close',()=>rollWindows.delete(d),{once:true});
    const form=element(doc,'form','gw5-modal-body');d.append(form);
    const options={kind:'check',mode:metadata.formula.includes('1d20')&&shortcut||'normal',extraModifier:0,extraDice:'',visibility:'public',critical:lastAttacks.get(item?.id)==='critical',...overrides};
    const skill=actionId.startsWith('roll.skill.')?actionId.slice(11):null;
    if(skill)options.skillAbility=skillAbility(draft,skill);
    if(options.concentration){options.kind='save';options.dc=draft.concentration?.pendingDC;}
    const select=(key,label,choices)=>{
      const wrap=element(doc,'label','gw5-field',t(label)),input=element(doc,'select');input.name=key;
      for(const [value,text] of choices){const option=element(doc,'option','',t(text));option.value=value;input.append(option);}
      input.value=String(options[key]??choices[0]?.[0]??'');wrap.append(input);form.append(wrap);input.onchange=()=>options[key]=input.value;return input;
    };
    if(skill)select('skillAbility','ability',ABILITIES.map(value=>[value,ABILITY_LABELS[value]]));
    if(ability&&!options.concentration){
      const kind=select('kind','kind',[['check','abilityCheck'],['save','dnd5e.ui.salvaguarda']]);
      options.kind=actionId.startsWith('roll.save.')?'save':'check';kind.value=options.kind;
      kind.onchange=()=>{options.kind=kind.value;const title=t(system.actions[`roll.${options.kind}.${ability}`].label);d.querySelector('.gw5-modal-title').firstChild.nodeValue=title;d.setAttribute('aria-label',title);};
    }
    if((ability||actionId.startsWith('roll.save.'))&&!options.concentration)select('saveAgainst','saveAgainst',[['','ordinarySave'],['charmed','conditionCharmed'],['poisoned','conditionPoisoned'],['frightened','conditionFrightened'],['magicalSleep','magicalSleep']]);
    if(metadata.formula.includes('1d20')){
      const modes=element(doc,'div','gw5-roll-modes');modes.setAttribute('role','group');modes.setAttribute('aria-label',t('dnd5e.ui.modo'));
      for(const [value,key] of [['normal','dnd5e.ui.normal'],['advantage','dnd5e.ui.vantagem'],['disadvantage','dnd5e.ui.desvantagem']]){
        const choice=element(doc,'button','gw5-button',t(key));choice.type='button';choice.dataset.mode=value;choice.setAttribute('aria-pressed',String(options.mode===value));
        choice.onclick=()=>{options.mode=value;for(const button of modes.children)button.setAttribute('aria-pressed',String(button.dataset.mode===value));updateFormula();};modes.append(choice);
      }
      form.append(modes,element(doc,'small','gw5-roll-shortcuts',t('rollShortcuts')));
    }
    if(actionId.includes('damage')){
      const wrap=element(doc,'label','gw5-checkbox',t('critical')),input=element(doc,'input');input.type='checkbox';input.checked=options.critical;input.onchange=()=>options.critical=input.checked;wrap.append(input);form.append(wrap);
    }
    if(item?.type==='spell'&&numeric(item.data?.level)>0){const level=select('slotLevel','slotLevel',Array.from({length:10-numeric(item.data.level)},(_,index)=>[numeric(item.data.level)+index,'spellLevel'+(numeric(item.data.level)+index)]));options.slotLevel=numeric(draft.lastCast?.sourceId===item.id?draft.lastCast.slotLevel:item.data.level);level.value=String(options.slotLevel);level.onchange=()=>options.slotLevel=numeric(level.value);}
    if(actionId.includes('attack')||actionId.includes('save')||ability){const label=actionId.includes('attack')?'targetAC':'targetDC',wrap=element(doc,'label','gw5-field',t(label)),input=element(doc,'input');input.type='number';input.min='0';input.max='1000';input.placeholder='—';if(options.concentration){input.value=String(options.dc);input.disabled=true;}else input.oninput=()=>options[actionId.includes('attack')?'ac':'dc']=input.value===''?undefined:numeric(input.value);wrap.append(input);form.append(wrap);}
    if(edition==='2014'&&draft.inspiration&&metadata.formula.includes('1d20')){const wrap=element(doc,'label','gw5-checkbox',t('useInspiration')),input=element(doc,'input');input.type='checkbox';input.onchange=()=>options.inspiration=input.checked;wrap.append(input);form.append(wrap);}
    if(actionId.includes('attack')||item?.type==='weapon'||(draft.conditions||[]).includes('frightened')){
      const details=element(doc,'details','gw5-roll-context');details.append(element(doc,'summary','',t('rollContext')));
      const check=(key,label)=>{const wrap=element(doc,'label','gw5-checkbox',t(label)),input=element(doc,'input');input.type='checkbox';input.onchange=()=>options[key]=input.checked;wrap.append(input);details.append(wrap);return input;};
      if((draft.conditions||[]).includes('frightened'))check('fearSourceVisible','fearSourceVisible');
      if(item?.type==='weapon'){check('twoHanded','twoHanded');check('offhand','offhand');check('addOffhandAbility','addOffhandAbility');}
      if(actionId.includes('attack')){
        const wrap=element(doc,'label','gw5-field',t('distanceFeet')),distance=element(doc,'input');distance.type='number';distance.min='0';distance.step='any';distance.oninput=()=>options.distance=distance.value===''?undefined:numeric(distance.value);wrap.append(distance);details.append(wrap);
        check('canSeeTarget','canSeeTarget');check('targetCanSeeAttacker','targetCanSeeAttacker');
        const target=element(doc,'fieldset','gw5-condition-grid');target.append(element(doc,'legend','',t('targetConditions')));options.targetConditions=[];
        for(const id of ['blinded','invisible','paralyzed','petrified','prone','restrained','stunned','unconscious']){const label=element(doc,'label','gw5-checkbox',t('condition'+id[0].toUpperCase()+id.slice(1))),input=element(doc,'input');input.type='checkbox';input.onchange=()=>{options.targetConditions=[...target.querySelectorAll('input:checked')].map(input=>input.value);};input.value=id;label.append(input);target.append(label);}details.append(target);
      }
      form.append(details);
    }
    for(const [key,label,type] of [['extraModifier','dnd5e.ui.modificador.extra','number'],['extraDice','dnd5e.ui.dados.extras','text']]){
      const wrap=element(doc,'label','gw5-field',t(label)),input=element(doc,'input');input.name=key;input.type=type;input.value=String(options[key]);
      if(type==='number'){input.min='-1000000';input.max='1000000';}else input.maxLength=100;
      input.oninput=()=>options[key]=type==='number'?numeric(input.value):input.value;wrap.append(input);form.append(wrap);
    }
    select('visibility','dnd5e.ui.visibilidade',[['public','public'],['gm','gm']]);
    const preview=element(doc,'output','gw5-roll-formula');preview.setAttribute('aria-label',t('rollFormula'));form.append(preview);
    function updateFormula(){try{const id=ability?`roll.${options.kind}.${ability}`:actionId;preview.textContent=rollFormula({...system.actions[id],id},draft,{...options,item,edition});}catch{preview.textContent=t('rollFormulaInvalid');}}
    form.addEventListener('input',updateFormula,{signal});form.addEventListener('change',updateFormula,{signal});updateFormula();
    let rollRequest;
    const message=element(doc,'p','gw5-notice');message.role='alert';message.hidden=true;form.append(message);
    const submit=element(doc,'button','gw5-button',t('roll'));submit.type='submit';form.append(submit);
    form.onsubmit=event=>{
      event.preventDefault();if(submitting)return;
      const task=(async()=>{submit.disabled=true;
      try {
        if(retryFinish){await retryFinish();return;}
        await refreshEdition();
        const id=ability?`roll.${options.kind}.${ability}`:actionId,action={...system.actions[id],id};
        const context=rollContext(draft,action,{...options,item,edition});options.criticalOnHit=context.critical;
        if(context.immune){message.textContent=t('saveImmune');message.hidden=false;submit.disabled=false;return;}
        if(automaticFailure(draft,action)){message.textContent=t('automaticFailure');message.hidden=false;submit.disabled=false;return;}
        const kind=actionId.includes('damage')?(item?.type==='spell'?spellRollKind(item):'damage'):actionId.endsWith('.healing')?'healing':actionId.endsWith('.temporary')?'temporary':null;
        let expression=rollFormula(action,draft,{...options,item,edition});
        if(['damage','healing','temporary'].includes(kind))expression=`max(0, ${expression})`;
        const label=(item?.name || t(action.label) || t('roll')).slice(0,48);
        const payload={label,visibility:options.visibility},signature=JSON.stringify([expression,payload]);
        if(rollRequest&&rollRequest.signature!==signature)throw Object.assign(new Error('rollRetryUnchanged'),{code:'rollRetryUnchanged'});
        rollRequest??={signature,requestId:crypto.randomUUID()};
        let nativeMessage=await api.dice.roll(expression,payload,{requestId:rollRequest.requestId}),parsed=rollResult(nativeMessage);
        for(const control of heroicControls)control.dataset.gw5RollLocked='true';syncHeroic();
        if(options.inspiration){draft.inspiration=false;mark();}
        let finalized,pendingReroll;
        let applied=false,locked=false,controls,changedByRoll=!!options.inspiration;
        const stateful=actionId==='roll.death_save'||options.concentration;
        const concentrationSource=draft.concentration?.sourceId,concentrationCheck=JSON.stringify(draft.concentration?.pendingChecks?.[0]||{dc:draft.concentration?.pendingDC});
        const finish=()=>finalized??=(async()=>{
          if(pendingReroll)await pendingReroll;
          if(!applied){
            if(actionId==='roll.death_save'&&!draft.death?.dead&&!draft.death?.stable&&numeric(draft.bars?.bar_1?.value)===0){deathSave(draft,parsed);changedByRoll=true;}
            if(options.concentration&&draft.concentration?.active&&draft.concentration.pendingDC&&draft.concentration.sourceId===concentrationSource&&JSON.stringify(draft.concentration.pendingChecks?.[0]||{dc:draft.concentration.pendingDC})===concentrationCheck){concentrationSave(draft,parsed);changedByRoll=true;}
            if(actionId.includes('attack'))lastAttacks.set(item?.id,rollOutcome(actionId,parsed,options));
            applied=true;
          }
          if(changedByRoll){draft=derive(draft,type,schema,edition);mark();await flush();render();}
          pendingResolutions.delete(finish);
          if(stateful)controls?.querySelectorAll('[data-heroic-reroll],select,[data-keep-roll]').forEach(control=>{control.disabled=true;control.dataset.gw5RollLocked='true';});
        })().catch(error=>{finalized=undefined;throw error;});
        finishRoll=finish;
        const show=()=>{
          controls=element(doc,'div','gw5-chat-actions');
          const outcome=rollOutcome(actionId,parsed,options);if(outcome)controls.append(element(doc,'strong','gw5-chat-outcome',t(outcome)));
          if(!locked&&(!stateful||!applied)&&edition==='2024'&&draft.inspiration){
            const choices=heroicDice(parsed.result);if(choices.length){
              const wrap=element(doc,'label','gw5-field',t('rerollDie')),selectDie=element(doc,'select');
              for(const [index,choice] of choices.entries()){const option=element(doc,'option','',`d${choice.sides}: ${choice.face}`);option.value=String(index);selectDie.append(option);}wrap.append(selectDie);controls.append(wrap);
              const rerollButton=button(t('heroicReroll'),async()=>{
                if(locked||selectDie.dataset.gw5RollLocked==='true'||heroicBusy||!draft.inspiration)return;
                heroicBusy=true;syncHeroic();
                const previous=controls;previous.querySelectorAll('button,select').forEach(control=>control.disabled=true);
                pendingReroll=(async()=>{const plan=heroicReroll(expression,parsed.result,choices[numeric(selectDie.value)]),message=await api.dice.roll(plan.expression,{label:t('heroicReroll').slice(0,48),visibility:options.visibility,requestId:crypto.randomUUID()}),next=rollResult(message);next.natural=plan.natural(next.result);nativeMessage=message;parsed=next;expression=plan.expression;draft.inspiration=false;mark();await flush();})();
                try{await pendingReroll;}catch(error){previous.querySelectorAll('button,select').forEach(control=>control.disabled=false);throw error;}finally{pendingReroll=undefined;heroicBusy=false;syncHeroic();}
                if(stateful)await finish();else if(actionId.includes('attack'))lastAttacks.set(item?.id,rollOutcome(actionId,parsed,options));
                previous.replaceChildren(element(doc,'span','gw5-chat-replaced',t('rollReplaced')));show();
              });rerollButton.dataset.heroicReroll='';heroicControls.add(rerollButton);heroicControls.add(selectDie);controls.append(rerollButton);
              if(stateful){const keep=button(t('keepRoll'),async()=>{await finish();show();});keep.dataset.keepRoll='';controls.append(keep);}
            }
          }
          if(type==='monster'&&actionId.startsWith('roll.save')||ability&&type==='monster'&&options.kind==='save'){
            const uses=legendaryUses(draft,'resistance').value;
            if(uses>0&&outcome!=='success'){const resist=button(t('monsterUseResistance',{count:uses}),async()=>{
              const left=legendaryUses(draft,'resistance');if(left.value<1)return;
              changed('sheet.'+left.current,left.value-1);await flush();render();resist.replaceWith(element(doc,'strong','gw5-chat-outcome',`${t('success')} · ${t('monsterLegendaryResistance')}`));
            },!view.canEdit);resist.dataset.gw5Resistance='';controls.append(resist);}
          }
          if(kind&&!item?.data?.formulaProfile?.manual)automation.applyResult(controls,{kind,total:parsed.total,damageType:item?.data?.damage_type,critical:options.critical,beforeApply:async()=>{locked=true;await finish();controls.querySelectorAll('select,[data-heroic-reroll]').forEach(control=>{control.disabled=true;control.dataset.gw5RollLocked='true';});}});
          if(controls.childElementCount)system.chatRolls.add(nativeMessage.id,controls,signal);
        };
        retryFinish=async()=>{await finish();show();d.close();};
        deferFinish=!!(stateful&&edition==='2024'&&draft.inspiration&&heroicDice(parsed.result).length);
        if(deferFinish)pendingResolutions.add(finish);else await finish();
        show();d.close();
      }catch(e){message.textContent=t(e.code&&api.i18n.has(e.code)?e.code:'rollError');message.hidden=false;}finally{submit.disabled=false;}
      })();submitting=task;work.add(task);
      void task.finally(()=>{work.delete(task);submitting=undefined;});
    };
    if(shortcut)form.requestSubmit();
  }
  function resource(node,owner=draft,callback=changed) {
    const box=element(doc,'div','gw5-resource');
    box.append(element(doc,'strong','',t(node.labelKey)),field({type:'numberField',path:node.valuePath,labelKey:'current'},owner,callback),element(doc,'span','','/'),field({type:'numberField',path:node.maxPath,labelKey:'maximum'},owner,callback));return box;
  }
  async function editEmbedded(entry,commit,{onClose=render,editable=view.canEdit&&!compendiumOnly}={}) {
    const d=managedModal(entry.name),form=element(doc,'form','gw5-modal-body');d.classList.add('gw5-embedded-editor');d.append(form);
    let copy=defaults(system.schemas.item,entry.data),copyName=entry.name;
    if(editable)editableCopies.add(copy);
    if(entry.data?.trained===undefined)delete copy.trained;
    if(entry.type==='effect'&&!copy.duration)copy.duration={type:'permanent',value:0};
    const embeddedChanged=(path,value)=>{if(!view.canEdit||!editable)return;if(path==='core.name')copyName=String(value);else {set(copy,path,value);if(['sheet.damage','sheet.healingFormula'].includes(path))delete copy.formulaProfile;if(path.startsWith('sheet.duration.')&&copy.duration)delete copy.duration.remaining;}commit({...entry,...(path.startsWith('sheet.duration.')?{duration:undefined}:{}),name:copyName,data:structuredClone(copy)},path,value);};
    const embeddedLayout=system.layouts[`items/${entry.type}`];
    if(embeddedLayout){const editor=itemEditor({doc,t,canEdit:editable,locale:api.i18n.locale,layout:embeddedLayout,type:entry.type,field,button,modifiers,resource:node=>resource(node,copy,embeddedChanged),changed:embeddedChanged,data:()=>copy,name:()=>copyName,edition:()=>edition});editor.classList.add('gw5-sheet');form.append(editor);}else form.append(field({type:'textArea',path:'sheet.description',labelKey:'description'},copy,embeddedChanged));
    const footer=element(doc,'footer','gw5-footer');footer.append(saveIndicator(),button(t('done'),async()=>{await flush();d.close();}));form.append(footer);
    d.addEventListener('close',()=>onClose(),{once:true});
    form.onsubmit=event=>event.preventDefault();
  }
  /** Edit a copy the sheet owns. The stored entry is read again at every change. */
  function editOwned(path,id){
    const find=()=>get(draft,path,[]).find(item=>item.id===id),entry=find();if(!entry)return;
    return editEmbedded(entry,(updated,field,value)=>{
      const list=structuredClone(get(draft,path,[])),item=list.find(row=>row.id===id);if(!item)return;
      if(field==='core.name')item.name=String(value);else{item.data=structuredClone(updated.data);if(field.startsWith('sheet.duration.'))delete item.duration;}
      changed(path,list,{internal:true});
    },{editable:view.canEdit&&(!compendiumOnly||canEditCharacterItem(draft,path,id))});
  }
  function modifiers(node,owner=()=>draft,callback=changed) {
    const box=element(doc,'div','gw5-list');let rows=get(owner(),node.path,[]);if(!Array.isArray(rows))rows=[];
    const targets=(node.targets||[]).filter(x=>x.id!=='damage.self');
    if(compendiumOnly&&!editableCopies.has(owner())){
      for(const entry of rows){const target=targets.find(candidate=>candidate.id===entry.target);box.append(element(doc,'p','',`${target?t(target.labelKey):entry.target} · ${entry.operation} · ${entry.value}`));}
      return box;
    }
    rows.forEach((entry,index)=>{
      const row=element(doc,'div','gw5-row');
      const operations=targets.find(x=>x.id===entry.target)?.operations||targets[0]?.operations||[];
      for(const [key,choices] of [['target',targets.map(x=>[x.id,t(x.labelKey)])],['operation',operations.map(x=>[x.id,t(x.labelKey)])]]){
        const input=element(doc,'select');input.setAttribute('aria-label',t(key==='target'?'modifierTarget':'modifierOperation'));for(const [value,label] of choices){const option=element(doc,'option','',label);option.value=value;input.append(option);}input.value=entry[key]||choices[0]?.[0];input.disabled=!view.canEdit;input.onchange=()=>{entry[key]=input.value;if(key==='target'){entry.operation=targets.find(x=>x.id===entry.target)?.operations[0]?.id||'add';}callback(node.path,structuredClone(rows));if(key==='target')box.replaceChildren(...modifiers(node,owner,callback).childNodes);};row.append(input);
      }
      const value=element(doc,'input');value.setAttribute('aria-label',t('modifierValue'));value.value=entry.value??0;value.maxLength=100;value.disabled=!view.canEdit;value.oninput=()=>{entry.value=value.value;callback(node.path,structuredClone(rows));};row.append(value,button(t('remove'),()=>{rows.splice(index,1);callback(node.path,structuredClone(rows));box.replaceChildren(...modifiers(node,owner,callback).childNodes);},!view.canEdit));box.append(row);
    });
    box.append(button(t('add'),()=>{rows.push({target:node.targets?.[0]?.id||'roll.attack',operation:'add',value:0});callback(node.path,structuredClone(rows));box.replaceChildren(...modifiers(node,owner,callback).childNodes);},!view.canEdit));return box;
  }
  function openRules(){
    const modal=managedModal(t('settings')),body=element(doc,'div','gw5-modal-body');modal.append(body);
    body.append(element(doc,'span','gw5-document-edition',t('edition'+edition)),field({path:'sheet.exhaustion',type:'numberField',labelKey:'exhaustion'}));
    const inspiration=field({path:'sheet.inspiration',type:'checkboxField',labelKey:edition==='2024'?'heroicInspiration':'inspiration'});inspiration.title=t(edition==='2024'?'heroicInspirationHelp':'inspirationHelp');body.append(inspiration);
    const speed=element(doc,'p','gw5-speed',`${t('speed')}: ${effectiveSpeed(draft,edition)}`);
    for(const event of ['input','change'])body.addEventListener(event,()=>{speed.textContent=`${t('speed')}: ${effectiveSpeed(draft,edition)}`;},{signal});
    body.append(speed);
    automation.settings(body);
    body.append(saveIndicator(),button(t('done'),async()=>{await flush();modal.close();}));modal.addEventListener('close',()=>render(),{once:true});
  }
  function tokenOptions() {
    const details=element(doc,'details','gw5-section gw5-token-options');details.append(element(doc,'summary','',t('tokenOptions')));
    const fields=element(doc,'div','gw5-row');
    for(const [path,label] of [['token.display.name','showName'],['token.display.bar_1','showBar1'],['token.display.bar_2','showBar2']])fields.append(field({type:'checkboxField',path,labelKey:label}));
    const size=field({type:'numberField',path:'token.size',labelKey:'tokenSize'});size.querySelector('input').min='1';size.querySelector('input').max='100';size.querySelector('input').disabled=!view.canEdit||context.role!=='gm';fields.append(size);
    details.append(fields);
    for(const kind of ['portrait','token']) {
      const wrap=element(doc,'label','gw5-field',t(kind==='portrait'?'uploadPortrait':'uploadToken')),input=element(doc,'input');input.type='file';input.accept='image/png,image/jpeg,image/webp';input.disabled=!view.canEdit;wrap.append(input);details.append(wrap);
      input.onchange=()=>{
        if(uploading){input.value='';return;}
        const file=input.files?.[0];if(!file)return;
        if(file.size>10000000){error(Error('Too large'));return;}
        uploadPromise=(async()=>{
        const controls=[...shell.querySelectorAll('button,input,select,textarea'),...details.querySelectorAll('button,input,select,textarea')].map(control=>[control,control.disabled]);
        uploading=true;for(const [control] of controls)control.disabled=true;
        try {
          await flush();await block.host.call('actor.image.upload',{id:context.actorId,kind,file});
          view=await api.actors.sheet(context.actorId,context.tokenId?{tokenId:context.tokenId}:{});
          if(!signal.aborted){draft=derive(view.data,type,schema,edition);name=view.name;}
        }catch(e){error(e);throw e;}finally{uploading=false;for(const [control,disabled] of controls)if(control.isConnected)control.disabled=disabled||!view.canEdit;render();if(details.isConnected&&(view.portraitUrl||view.tokenUrl)){details.querySelector('.gw5-portrait-framing')?.remove();details.append(portraitFraming());}}
        })().finally(()=>{uploadPromise=undefined;void updates?.resume();});
        uploadPromise.catch(()=>{});
      };
    }
    if(view.portraitUrl||view.tokenUrl)details.append(portraitFraming());
    return details;
  }
  function portraitFraming(){
    const box=element(doc,'section','gw5-portrait-framing');box.append(element(doc,'h3','',t('portraitFraming')));
    const frame=element(doc,'div','gw5-portrait-preview'),image=element(doc,'img','gw5-portrait-preview-image');image.src=view.portraitUrl||view.tokenUrl;image.alt='';image.style.objectPosition=portraitPosition();frame.append(image);
    const original=shell.querySelector('.gw5-portrait')?.getBoundingClientRect();frame.style.aspectRatio=original?.width&&original.height?String(original.width/original.height):'8 / 3';
    box.append(frame);
    const sliders=[];
    for(const [index,axis] of ['x','y'].entries()){
      const path=`sheet.portraitFocus.${axis}`,label=t(axis==='x'?'portraitPositionX':'portraitPositionY'),wrap=element(doc,'label','gw5-focus-control',label),input=element(doc,'input'),value=element(doc,'output');
      input.type='range';input.min='0';input.max='100';input.step='1';input.value=String(portraitFocus()[index]);input.dataset.gw5Path=path;input.setAttribute('aria-label',label);input.disabled=!view.canEdit;value.textContent=`${input.value}%`;wrap.append(input,value);box.append(wrap);sliders.push([input,value]);
      input.addEventListener('input',()=>{changed(path,Number(input.value));image.style.objectPosition=portraitPosition();value.textContent=`${input.value}%`;},{signal});
    }
    box.append(button(t('portraitReset'),()=>{changed('sheet.portraitFocus.x',50);changed('sheet.portraitFocus.y',0);for(const [index,[input,value]] of sliders.entries()){input.value=String(portraitFocus()[index]);value.textContent=`${input.value}%`;}image.style.objectPosition=portraitPosition();},!view.canEdit));
    return box;
  }
  function openToken(){const modal=managedModal(t('tokenOptions')),body=element(doc,'div','gw5-modal-body');modal.append(body);const options=tokenOptions();options.open=true;body.append(options,saveIndicator());}
  const openPresets=async()=>{await flush();await openEffectPresets({api,doc,signal,system,source:{actorId:context.actorId,tokenId:context.tokenId},openModal:managedModal});};
  async function openRest(kind){
    const source=actionSource;await refreshEdition();if(!editionAvailable)return;await flush();
    const prior=actionSource;try{actionSource=source;automation.rest(kind);}finally{actionSource=prior;}
  }
  /** Saving is silent. Only waiting, saving and failures take space on the player sheet. */
  function saveStatus(){
    const box=element(doc,'span','gw5-save-line');for(const indicator of indicators)if(!indicator.isConnected)indicators.delete(indicator);
    retry=button(t('retrySave'),flush,!view.canEdit);retry.classList.add('gw5-save-retry');box.append(saveIndicator(),retry);return box;
  }
  function render() {
    if(!editionAvailable)return;
    if(signal.aborted)return;
    if(player){player.render(notice);status();return;}
    draft.rulesEdition??=edition;
    shell.replaceChildren(notice,itemEditor({doc,t,canEdit:view.canEdit,locale:api.i18n.locale,layout,type,field,button,modifiers,resource,changed,data:()=>draft,name:()=>name,edition:()=>edition,state:itemState,status:saveStatus}));status();
  }
  const automation=createAutomationUI({doc,t,field,button,api,context,compendiumOnly,modal:managedModal,data:()=>draft,edition:()=>edition,canEdit:()=>view.canEdit,changed,roll,commit:async next=>{draft=derive(next===undefined?draft:structuredClone(next),type,schema,edition);mark();await flush();render();}});
  function advancementParent(id){return Object.values(draft.advancementLedger?.parents||{}).find(parent=>parent.owned?.[0]===id);}
  async function removeEntry(path,id){
    if(!view.canEdit||compendiumOnly&&!canRemoveCharacterItem(draft,path,id))return;
    const parent=advancementParent(id);
    if(parent){const catalog=await system.catalog({draft,item:parent.item,operation:'remove'});if(signal.aborted)return;draft=derive(removeAdvancement(draft,parent.id,catalog).data,type,schema,edition);mark();}
    else changed(path,get(draft,path,[]).filter(item=>item.id!==id),{internal:true});
    render();
  }
  const rollHitPoints=async ({expression,requestId,signal})=>rollResult(await api.dice.roll(expression,{label:t('rollHitPoints'),visibility:'public'},{requestId,signal})).total;
  const rollAbilityScores=async ({expression,repeat,requestId,signal})=>((await api.dice.roll(expression,{repeat,label:t('builderRollAbilities'),visibility:'public'},{requestId,signal})).roll?.batch||[]).map(({result})=>rollResult(result).total);
  async function runCharacterBuilder(mode){
    if(!compendiumOnly||!view.canEdit||builderBusy)return;
    builderBusy=true;shell.inert=true;
    try{
      await refreshEdition();if(!editionAvailable)return;await flush();
      if(mode==='create'){
        await system.characterSources.refresh();if(signal.aborted)return;
        const start=await openCreationStart({doc,t,modal:managedModal,snapshot:system.characterSources.snapshot,signal});if(!start||signal.aborted)return;
        if(start==='manual'){player.editing=true;player.tab='main';render();return;}
      }
      const before=JSON.stringify(draft),version=view.version,sheetVersion=view.sheetVersion;
      const launch=mode==='create'?openCharacterBuilder:openLevelUp;
      const plan=await launch({doc,t,modal:managedModal,draft:structuredClone(draft),edition,type,role:context.role,canEdit:view.canEdit,signal,sources:system.characterSources,catalog:system.characterSources.catalog,rollHitPoints,rollAbilityScores,onOpen:registerAdvancement,normalize:data=>derive(data,type,schema,edition)});
      if(!plan||signal.aborted)return;
      status('saving');
      const current=await api.actors.sheet(context.actorId,context.tokenId?{tokenId:context.tokenId}:{});
      if(!current.canEdit||current.version!==version||current.sheetVersion!==sheetVersion||JSON.stringify(draft)!==before)throw Object.assign(Error('conflict'),{code:'conflict'});
      await system.characterSources.assertCurrent(plan.sourceGeneration);
      if(signal.aborted)return;
      draft=derive(plan.data,type,schema,edition);mark();await flush();render();
    }finally{builderBusy=false;shell.inert=false;void updates?.resume();}
  }
  async function useActivity(path,item){await refreshEdition();if(!editionAvailable)return;requireEdition(item?.data,edition);await flush();const maps=context.sceneId?null:await api.maps.state();return system.activityUI.open({doc,source:{actorId:context.actorId,tokenId:context.tokenId||null,sceneId:context.sceneId||maps?.navigatingMapId||maps?.activeMapId},collection:path.replace(/^sheet\./,''),item});}
  const actionSourceOf=async()=>system.activityUI.context({actorId:context.actorId,tokenId:context.tokenId||null,sceneId:context.sceneId||null});
  const actionError=cause=>{if(signal.aborted)return;notice.textContent=t(cause?.code&&api.i18n.has(cause.code)?cause.code:'activityError');notice.hidden=false;};
  async function runAction(kind,item,address){
    try{
      await refreshEdition();if(!editionAvailable)return;await flush();
      const args={doc,source:await actionSourceOf(),item:get(draft,'sheet.monsterActions',[]).find(row=>row.id===item.id)};
      if(kind==='sequence')await system.monsterActions.openSequence(args);else if(kind==='casting')await system.monsterActions.openCasting(args);else if(kind==='spell')await system.monsterActions.cast({...args,...address});
      else await system.activityUI.open({...args,collection:'monsterActions',direct:true});
    }catch(cause){actionError(cause);}
  }
  async function addCompendiumActions(){
    try{
      await refreshEdition();if(!editionAvailable)return;await flush();
      const next=structuredClone(draft),added=await system.monsterActions.addFromCompendium(next,name);if(signal.aborted)return;
      if(added.length){draft=derive(next,type,schema,edition);mark();await flush();render();}
      notice.textContent=added.length?t(added.length===1?'monsterActionsAddedOne':'monsterActionsAdded',{count:added.length,names:added.join(', ')}):t('monsterActionsNone');notice.hidden=false;
    }catch(cause){actionError(cause);}
  }
  async function repeatSave(entry){
    try{await flush();const result=await system.activityUI.controller.repeat(await actionSourceOf(),entry.data.conditionGroup);
      notice.textContent=`${entry.name} · ${t(result.success?'success':'failure')}${result.total===null?'':` · ${result.total} / ${result.dc}`}`;notice.hidden=false;updates?.invalidate?.();
    }catch(cause){actionError(cause);}
  }
  if(!isItem){
    player=(type==='monster'?createMonsterSheet:createCharacterSheet)({doc,t,api,context,root:shell,signal,storage,field,button,roll,changed,flush,render,dropError,repeatSave,openPresets,openToken,openRules,saveStatus,portraitPosition,removeEntry,useActivity,damageTraits,
      act:perform,openModal:managedModal,itemLayouts:system.layouts,draft:()=>draft,view:()=>view,name:()=>name,edition:()=>edition,rest:openRest,saveIndicator,editOwned,runAction,addFromCompendium:addCompendiumActions,build:mode=>{void runCharacterBuilder(mode).catch(error);},
      hitDice:automation.hitDiceSettings,damageControls:parent=>automation.damageControls(parent),hold:()=>{editing++;let held=true;return()=>{if(held){held=false;editing--;void updates?.resume();}};},
      mutate:change=>{if(!view.canEdit)return;change(draft);draft=derive(draft,type,schema,edition);mark();render();}});
    await player.ready;if(signal.aborted)return;
  }
  if(!isItem){
    const destination=item=>itemDestination(layout,item,{edition,role:context.role,canEdit:view.canEdit});
    const surface=root.closest('.gw-window')||root;
    surface.addEventListener('dragover',event=>{
      if(!view.canEdit||builderBusy||!acceptsItemDrop(event.dataTransfer,context))return;
      event.preventDefault();event.dataTransfer.dropEffect='copy';
    },{signal});
    surface.addEventListener('drop',event=>{
      if(!view.canEdit||builderBusy||!acceptsItemDrop(event.dataTransfer,context))return;
      event.preventDefault();event.stopPropagation();
      // Read the payload while the browser's drag data store is still available.
      const payloads=new Map([...event.dataTransfer.types].map(type=>[type,event.dataTransfer.getData(type)]));
      const transfer={types:[...payloads.keys()],getData:type=>payloads.get(type)};
      dropQueue=dropQueue.then(async()=>{
        if(signal.aborted)return;
        await refreshEdition();
        if(signal.aborted)return;
        let item;
        if(compendiumOnly){
          const raw=transfer.getData('application/x-gravewright-compendium'),own=transfer.getData('application/x-gravewright-item');
          const ref=raw||own?JSON.parse(raw||own):null;
          if(!ref||typeof ref.id!=='string'||(raw?ref.campaign!==context.tableId||ref.kind!=='item'||typeof ref.packId!=='string':ref.tableId!==context.tableId))throw Object.assign(Error('unsupported_item'),{code:'unsupported_item'});
          await system.characterSources.refresh();
          item=raw?{...await system.characterSources.read(ref,{edition}),canOpen:true,canEdit:false}:await system.characterSources.tableItem(ref.id);
        }else item=await droppedItem(transfer,{api,context,accepts:item=>!signal.aborted&&!!destination(item),t});
        if(signal.aborted)return;
        const sourceGeneration=compendiumOnly?system.characterSources.generation:undefined;
        const target=destination(item);
        if(!target||!item.canOpen)throw Object.assign(Error(t('itemDropUnsupported')),{code:'unsupported_item'});
        // Dropping a table item again brings what its author changed since, with the choices already made.
        const known=item.origin==='table'?Object.values(draft.advancementLedger?.parents||{}).find(parent=>parent.source===item.id):null;
        if(compendiumOnly&&!known&&item.type==='class'&&!item.data?.isSubclass&&!item.data?.subclass&&item.data?.classType!=='subclass'&&Object.values(draft.advancementLedger?.parents||{}).some(parent=>parent.type==='class'))throw Object.assign(Error('use_level_up'),{code:'use_level_up'});
        let entry;
        if(type==='character'&&requiresAdvancement(item)){
          notice.textContent=t('advancementLoading');notice.hidden=false;
          const catalog=await system.characterSources.catalog({draft,item,operation:'drop'}),plan=await chooseAdvancement({doc,t,rollHitPoints,modal:managedModal,draft:structuredClone(draft),item,catalog,options:{type,edition,role:context.role,classLevel:1,promptLevel:false,...known?{parentId:known.id,classLevel:known.classLevel,primaryClass:known.primaryClass,resync:true,update:true}:{},onOpen:registerAdvancement},signal});
          notice.hidden=true;
          if(!plan||signal.aborted)return;
          await system.characterSources.assertCurrent(sourceGeneration);
          if(signal.aborted)return;
          draft=derive(plan.data,type,schema,edition);mark();const parent=draft.advancementLedger?.parents?.[plan.parentId];entry=['features','spells','weapons','inventory','equipment','effects'].flatMap(key=>draft[key]||[]).find(entry=>entry.id===parent?.owned?.[0]);
          if(plan.warnings?.length){notice.textContent=t('advancementManualNotice');notice.hidden=false;}
        }else {entry=ownedItem(item,draft);changed(target.path,[...get(draft,target.path,[]),entry],{internal:true});}
        if(type==='character')player.tab=characterTab(target.path);player.reveal(target.path);
        render();
        const row=entry&&shell.querySelector(`[data-entry-id="${entry.id}"]`);
        row?.classList.add('gw5-item--added');row?.scrollIntoView({block:'nearest'});
        setTimeout(()=>row?.classList.remove('gw5-item--added'),1600);
      }).catch(dropError);
    },{signal});
  }
  render();
  const unsubscribe=api.i18n.onChange(()=>{if(editionAvailable)render();});signal.addEventListener('abort',unsubscribe,{once:true});
  const changedEdition=()=>void refreshEdition().catch(error);system.listeners.add(changedEdition);signal.addEventListener('abort',()=>system.listeners.delete(changedEdition),{once:true});
  if(!isItem){
    updates=createSheetRefresh({context,signal,current:()=>view,busy:()=>pending||uploading||editing||builderBusy||changes!==saved,
      read:()=>api.actors.sheet(context.actorId,context.tokenId?{tokenId:context.tokenId}:{}),error,
      apply:current=>{if(current.sheetVersion!==view.sheetVersion||current.version!==view.version||current.canEdit!==view.canEdit){view=current;draft=derive(view.data,type,schema,edition);name=view.name;render();}}});
    const release=system.actorUpdates?system.actorUpdates.subscribe(updates.invalidate):api.events.on('actors.changed',updates.invalidate);
    signal.addEventListener('abort',release,{once:true});
  }
}
