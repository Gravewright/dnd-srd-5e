import {mountSheet} from './sheet.js';
import {lifetime,loadStyles,openModal} from './host.js';
import {createChatRolls} from './chat-rolls.js';
import {createCatalog} from './catalog.js';
import {mountTracker} from './tracker.js';
import {mountEffectPresets} from './effect-presets-ui.js';
import {createActivityUI} from './activity-ui.js';
import {createAreaPlacement} from './area-placement.js';
import {createEffectLinks} from './effect-links.js';
import {createSharedActions} from './shared-actions.js';
import {createSpellSource} from './spell-source.js';
import {createMonsterActions} from './monster-actions-ui.js';
import {createActorUpdates} from './sheet-updates.js';
import {createCharacterSources} from './character-sources.js';
import {mountDeathMarkers} from './death-marker.js';
import {createTableSettings} from './table-settings.js';

const SYSTEM_ID='gravewright.5e-srd';

export default {
  async setup(api){
    const {signal,storage}=api,t=(key,args)=>api.i18n.t(key,args);
    const [{schemas,layouts,locales,actions},[styles,board,tracker,frame]]=await Promise.all([
      api.assets.json('system.json'),loadStyles(api,['styles.css','board.css','tracker.css','window.css'])]);
    api.i18n.register(locales);
    const host={api,signal,storage};
    const system={schemas,layouts,actions,listeners:new Set(),t,styles:[styles,board,tracker]};
    const changed=()=>{for(const listener of system.listeners)listener();};
    system.openModal=(title,options)=>openModal({api,styles:system.styles},title,options);
    system.chatRolls=createChatRolls({api,styles:[styles]});
    system.areas=createAreaPlacement({api,t,signal,styles:[styles,board]});
    system.spellSource=createSpellSource(api);
    system.activityUI=createActivityUI(host,system);
    const {controller}=system.activityUI;
    system.effectLinks=createEffectLinks({api,storage,signal,amend:controller.amend,areas:system.areas,role:api.me.role});
    system.sharedActions=createSharedActions({api,controller,mechanicsOf:system.spellSource,signal,
      attach:(action,messageId)=>system.activityUI.attachShared(action,messageId,document)});
    system.monsterActions=createMonsterActions(host,system,system.activityUI);
    system.actorUpdates=createActorUpdates(api,signal);

    const catalog=createCatalog(api),sources=createCharacterSources({api,storage,signal,i18n:api.i18n}),characters=createCatalog(api,SYSTEM_ID,{sources});
    system.catalog=options=>catalog.load(options);
    system.characterSources=sources;sources.catalog=options=>characters.load(options);
    api.compendiums.onChange(async({state})=>{
      catalog.update(state);sources.updateState(state);
      try{await sources.refresh();if(signal.aborted)return;characters.update(sources.state);}catch(error){if(signal.aborted)return;}
      changed();
    });
    api.onStop(()=>{sources.dispose();system.actorUpdates.dispose();system.chatRolls.stop();system.listeners.clear();});

    api.sheet.replace((root,sheet)=>{
      const {kind,actor,item,token}=sheet,{signal,end}=lifetime(api),view={...(item||actor),data:sheet.data,canEdit:sheet.canEdit};
      const window=sheet.root.closest('.gw-window,.item-sheet');if(window)frame.applyTo(window);
      const context={itemId:item?.id,actorId:actor?.id,actorType:actor?.type,tokenId:token?.id,role:api.me.role};
      // A sheet that cannot be drawn says why; the next one still opens.
      void mountSheet({root,context,api,signal,storage,sheet},system,kind==='item',view).catch(error=>{
        if(signal.aborted)return;
        if(!error.code)console.error(error);
        const notice=document.createElement('p');notice.className='gw5-notice';notice.setAttribute('role','alert');
        notice.textContent=error.code==='source_edition_mismatch'?t('editionUnavailable'):error.code&&api.i18n.has(error.code)?t(error.code):t('sheetError');
        root.replaceChildren(notice);
      });
      return end;
    }).style(...system.styles);

    api.combat.replace(root=>{
      const {signal,end}=lifetime(api);let stop=()=>{},shown;
      // The panel stays while the member moves between scenes; each scene has its own encounter.
      const follow=sceneId=>{
        if(!sceneId||sceneId===shown)return;
        stop();shown=sceneId;const scene=lifetime(api);stop=scene.end;
        void mountTracker({root,api,storage,signal:scene.signal,context:{sceneId,role:api.me.role}},system).catch(error=>{if(!scene.signal.aborted)console.error(error);});
      };
      follow(api.map.scene?.id);
      const watch=api.combat.onChange(payload=>follow(payload.sceneId));
      signal.addEventListener('abort',()=>{watch.remove();stop();},{once:true});
      return end;
    }).style(...system.styles);

    api.tokens.addSection((root,{token})=>{
      if(!token.actorId||token.systemId!==SYSTEM_ID)return;
      const {signal,end}=lifetime(api);
      mountEffectPresets({api,root,signal,system,source:{actorId:token.actorId,tokenId:token.id}});
      return end;
    },{for:'everyone',types:['character','monster']}).style(...system.styles);

    api.map.onOpen(({scene})=>{
      const {signal,end}=lifetime(api),context={sceneId:scene.id,role:api.me.role};
      mountDeathMarkers({api,storage,context,signal},system);
      system.effectLinks.mountScene({context,signal});
      return end;
    });

    system.effectLinks.mount(system.actorUpdates);
    system.activityUI.follow(document);
    if(api.me.role==='gm'){
      system.actorUpdates.subscribe(payload=>void system.sharedActions.actors(payload));
      system.sharedActions.follow(system.chatRolls);
    }

    createTableSettings({api,storage,signal,system,changed});
  },
};
