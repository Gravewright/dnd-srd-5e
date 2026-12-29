import {selectedEdition} from './edition.js';
import {mountSheet,openModal} from './sheet.js';
import {createChatRolls} from './chat-rolls.js';
import {createCatalog} from './catalog.js';
import {mountTracker} from './tracker.js';
import {createLegacyCompatibility} from './legacy.js';
import {openLegacyMigration} from './legacy-ui.js';
import {mountEffectPresets} from './effect-presets-ui.js';
import {createActivityUI} from './activity-ui.js';
import {createAreaPlacement} from './area-placement.js';
import {createEffectLinks} from './effect-links.js';
import {createSharedActions} from './shared-actions.js';
import {createSpellSource} from './spell-source.js';
import {createMonsterActions} from './monster-actions-ui.js';
import {createActorUpdates} from './sheet-updates.js';
import {createCharacterSources,mergeCharacterRules,SRD_SOURCE_EDITIONS,TABLE_ITEMS} from './character-sources.js';
import {mountDeathMarkers} from './death-marker.js';
import {renderCharacterSources} from './character-sources-ui.js';

/** Follow what this browser keeps for its casters and, for the GM, what players hand over. */
function mountCasting(block,system) {
  const releases=[system.effectLinks.mount(block,system.actorUpdates)];
  if(block.context.role==='gm') {
    const {sharedActions}=system,api=block.api||host.api,surface=block.root.parentElement?.closest('#chat-panel')??block.root.parentElement;
    releases.push(system.actorUpdates.subscribe(payload=>void sharedActions.actors(payload)),api.events.on('chat.message',payload=>void sharedActions.message(payload)));
    const waiting=[...surface?.querySelectorAll('article[data-message-id]:not(.chat-message--roll)')??[]].slice(-20).map(row=>row.dataset.messageId);
    void sharedActions.restore(waiting).catch(()=>{});
  }
  const dispose=()=>{for(const release of releases.splice(0))release?.();};
  block.signal?.addEventListener('abort',dispose,{once:true});return dispose;
}

let host, system, settingsModal,releaseCatalog;
export default {
  async start(context) {
    if(!context.i18n?.register||!context.api?.i18n?.t)throw new Error('DnD 5e SRD requires Gravewright VTT 0.5.0 or newer with the official Translator i18n API.');
    if(context.signal.aborted)throw Object.assign(new Error('cancelled'),{code:'cancelled'});
    host=context;
    const {schemas,layouts,locales,actions}=await context.assets.json('system.json');
    if(context.signal.aborted)throw Object.assign(new Error('cancelled'),{code:'cancelled'});
    context.i18n.register(locales);context.styles.use('styles.css');context.styles.use('board.css');context.styles.use('tracker.css');
    system={schemas,layouts,actions,listeners:new Set(),chatRolls:createChatRolls(),t:(key,args)=>context.i18n.t(key,args)};
    system.areas=createAreaPlacement({api:context.api,t:system.t});system.spellSource=createSpellSource(context.api);
    system.activityUI=createActivityUI(context,system,openModal);
    system.effectLinks=createEffectLinks({api:context.api,storage:context.storage,amend:system.activityUI.controller.amend,areas:system.areas,signal:context.signal});
    system.sharedActions=createSharedActions({api:context.api,controller:system.activityUI.controller,mechanicsOf:system.spellSource,signal:context.signal,
      attach:(action,messageId)=>system?.activityUI.attachShared(action,messageId,document)});
    system.monsterActions=createMonsterActions(context,system,system.activityUI);
    system.actorUpdates=createActorUpdates(context.api,context.signal);
    system.compatibility=createLegacyCompatibility(context);
    await system.compatibility.refresh().catch(error=>{if(context.signal.aborted||error.code==='cancelled')throw error;});
    if(context.signal.aborted)throw Object.assign(new Error('cancelled'),{code:'cancelled'});
    const catalog=createCatalog(context.api);
    system.catalog=options=>catalog.load(options);
    const sources=createCharacterSources(context);system.characterSources=sources;
    const characterCatalog=createCatalog(context.api,'gravewright.5e-srd',{sources});
    sources.catalog=options=>characterCatalog.load(options);
    releaseCatalog=context.api.events.on('compendiums.changed',async({state})=>{
      if(context.signal.aborted)return;catalog.update(state);sources.updateState(state);
      try{await sources.refresh();if(context.signal.aborted)return;characterCatalog.update(sources.state);for(const listener of system?.listeners||[])listener();}
      catch(error){if(!context.signal.aborted)for(const listener of system?.listeners||[])listener();}
    });
  },
  register({register}) {
    register('actor.sheet',{mode:'replace',types:['character','monster'],mount:block=>mountSheet(block,system)});
    register('item.sheet',{mode:'replace',mount:block=>mountSheet(block,system,true)});
    register('chat.log',{mode:'augment',mount:block=>{system.chatRolls.mount(block);system.activityUI.mount(block);mountCasting(block,system);}});
    register('scene.overlay',{mode:'augment',mount:block=>system.areas.mount(block)});
    if(host.api.capabilities?.().surfaces?.includes('token.conditions'))register('token.conditions',{mode:'augment',mount:async block=>{
      const {root,context,signal}=block;
      if(!context.actorId||context.systemId!=='gravewright.5e-srd')return;
      const binding=mountEffectPresets({api:block.api||host.api,root,signal,system,source:{actorId:context.actorId,tokenId:context.tokenId}});
      await binding.ready;return binding.dispose;
    }});
    register('combat.tracker',{mode:'replace',mount:block=>mountTracker(block,system)});
    register('scene.controls',{mode:'augment',mount:block=>{mountDeathMarkers(block,system);system.effectLinks.mountScene(block);}});
  },
  async customize() {
    if(settingsModal?.isConnected){settingsModal.focus();return;}
    await system.compatibility.refresh().catch(error=>{if(host.signal.aborted||error.code==='cancelled')throw error;});
    if(host.signal.aborted)throw Object.assign(new Error('cancelled'),{code:'cancelled'});
    const t=(key,params)=>host.i18n.t(key,params),state=await host.api.actors.state();
    await system.characterSources.refresh();
    let current=system.characterSources.current;
    const storedIds=()=>[...(current?.value?.characterSources?.packIds||Object.keys(SRD_SOURCE_EDITIONS)),...current?.value?.characterSources?.tableItems===false?[]:[TABLE_ITEMS]];
    let packIds=[...storedIds()];
    if(host.signal.aborted)return;
    const d=openModal(host.api,document,t('settings'),host.signal,t('close'));settingsModal=d;
    d.querySelector('button').setAttribute('aria-label',t('close'));
    const form=document.createElement('form');form.className='gw5-modal-body';d.append(form);
    const label=document.createElement('label');label.className='gw5-field';label.textContent=t('edition');
    const select=document.createElement('select');select.name='edition';
    for(const edition of ['2014','2024']){const option=document.createElement('option');option.value=edition;option.textContent=t('edition'+edition);select.append(option);}
    select.value=current?.value?.edition||'2014';select.disabled=!state.is_gm;label.append(select);form.append(label);
    let sourceEditor;
    const drawSources=()=>{
      const {packs}=system.characterSources.snapshot,shown=new Set([...packs.map(pack=>pack.id),...Object.keys(SRD_SOURCE_EDITIONS)]);
      const next=renderCharacterSources({doc:document,t,snapshot:{packs,selectedIds:packIds.filter(id=>shown.has(id))},srdEditions:SRD_SOURCE_EDITIONS,edition:select.value,canEdit:state.is_gm,onChange:ids=>{packIds=[...packIds.filter(id=>!shown.has(id)),...ids];}});
      if(sourceEditor)sourceEditor.replaceWith(next);else form.append(next);sourceEditor=next;
    };drawSources();
    select.onchange=()=>drawSources();
    if(system.compatibility.current.state!=='absent') {
      const migration=document.createElement('button');migration.type='button';migration.className='gw5-button';migration.textContent=t('legacy.title');
      migration.onclick=()=>void openLegacyMigration(host,system);form.append(migration);
    }
    const notice=document.createElement('p');notice.role='alert';form.append(notice);
    const submit=document.createElement('button');submit.type='submit';submit.className='gw5-button';submit.textContent=t('save');submit.disabled=!state.is_gm;form.append(submit);
    form.onsubmit=async event=>{
      event.preventDefault();if(submit.disabled)return;
      const controls=[...form.querySelectorAll('input, select, button')],disabled=controls.map(control=>control.disabled);
      controls.forEach(control=>control.disabled=true);form.setAttribute('aria-busy','true');
      try {
        current=await host.storage.table.set('rules',mergeCharacterRules(current,{edition:select.value,packIds,tableItems:packIds.includes(TABLE_ITEMS)}),{expectedRevision:current?.revision??null});
        if(!d.isConnected||host.signal.aborted)return;
        system.characterSources.updateRules(current);
        for(const listener of system?.listeners||[])listener();d.close();
      }catch(error){
        if(!d.isConnected)return;
        notice.textContent=t(error.code==='conflict'?'conflict':'saveError');
        if(error.code==='conflict'){
          try{await system.characterSources.refresh();if(!d.isConnected)return;current=system.characterSources.current;packIds=[...storedIds()];select.value=current?.value?.edition||'2014';drawSources();}
          catch{if(d.isConnected)notice.textContent=t('saveError');}
        }
      }
      finally{controls.forEach((control,index)=>control.disabled=disabled[index]);form.setAttribute('aria-busy','false');}
    };
  },
  stop() {settingsModal?.close(true);settingsModal=null;releaseCatalog?.();releaseCatalog=null;system?.characterSources?.dispose();system?.actorUpdates.dispose();system?.compatibility.dispose();system?.chatRolls.stop();system?.listeners.clear();system=null;host=null;},
};
