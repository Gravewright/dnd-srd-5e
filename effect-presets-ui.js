import {EFFECT_PRESETS,PRESET_CONDITIONS,createEffectPresetsController,presetActive,presetConditionState} from './effect-presets.js';

const create=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};

/** Mount only the system controls; the host owns its surrounding window. */
export function mountEffectPresets({api,root,signal,source,system,onBusyChange,onClose}){
  if(signal?.aborted)return {ready:Promise.resolve(),dispose(){},busy:false};
  const doc=root.ownerDocument,t=(key,args)=>api.i18n.t(key,args);
  const lifetime=new AbortController(),body=create(doc,'div','gw5-effect-presets');root.append(body);
  const controller=createEffectPresetsController({api,source,system,signal:lifetime.signal});
  let closed=false,busy=false,operationError;
  function dispose(){if(closed)return;closed=true;lifetime.abort();signal?.removeEventListener('abort',dispose);body.remove();onBusyChange?.(false);}
  signal?.addEventListener('abort',dispose,{once:true});
  const button=(key,run,disabled=false)=>{const node=create(doc,'button','gw5-button',t(key));node.type='button';node.disabled=disabled;node.onclick=()=>{if(!node.disabled)void run();};return node;};
  async function run(action){
    if(busy||closed)return;
    const focused=doc.activeElement?.dataset,focus=focused?{condition:focused.gw5PresetCondition,preset:focused.gw5EffectPreset}:{};
    busy=true;operationError=undefined;draw();
    try{await action();}catch(error){if(!closed)operationError=error;}
    finally{busy=false;if(!closed){draw();const target=[...body.querySelectorAll('input, button')].find(node=>focus.condition&&node.dataset.gw5PresetCondition===focus.condition||focus.preset&&node.dataset.gw5EffectPreset===focus.preset);if(target&&!target.disabled)target.focus();}}
  }
  function draw(){
    if(closed)return;
    body.replaceChildren();body.setAttribute('aria-busy',String(busy));onBusyChange?.(busy);
    const snapshot=controller.snapshot,locked=busy||controller.pending||!snapshot?.view.canEdit;
    if(snapshot){
      const data=snapshot.view.data;
      body.append(create(doc,'p','gw5-effect-presets-owner',snapshot.view.name));
      if(!snapshot.view.canEdit)body.append(create(doc,'p','gw5-notice',t('readOnly')));
      const conditions=create(doc,'section');conditions.append(create(doc,'h3','',t('manageConditions')));
      const grid=create(doc,'div','gw5-condition-grid');
      for(const id of PRESET_CONDITIONS){
        const state=presetConditionState(data,id),label=create(doc,'label','gw5-checkbox'),input=create(doc,'input');
        input.type='checkbox';input.checked=state.selected||state.inherited;input.disabled=locked||state.inherited;input.dataset.gw5PresetCondition=id;
        input.onchange=()=>void run(()=>controller.setCondition(id,input.checked));
        label.append(input,create(doc,'span','',t('condition'+id[0].toUpperCase()+id.slice(1))));
        if(state.inherited||state.suppressed){const hint=t(state.inherited?'effectPresets.inherited':'effectPresets.suppressed');input.title=hint;label.append(create(doc,'small','gw5-effect-preset-origin',hint));}
        grid.append(label);
      }
      conditions.append(grid);body.append(conditions);
      const effects=create(doc,'section','gw5-effect-preset-list');effects.append(create(doc,'h3','',t('effectPresets.ready')));
      if(!snapshot.isGM)effects.append(create(doc,'p','gw5-notice',t('effectPresets.gmOnly')));
      for(const preset of EFFECT_PRESETS){
        const active=presetActive(data,preset.id),row=create(doc,'article','gw5-effect-preset'),details=create(doc,'div');
        details.append(create(doc,'strong','',t(preset.nameKey)),create(doc,'p','',t(preset.helpKey)));row.append(details);
        const control=button(active?'effectPresets.remove':'effectPresets.apply',()=>run(()=>controller.setPreset(preset.id,!active)),locked||!snapshot.isGM);
        control.dataset.gw5EffectPreset=preset.id;control.setAttribute('aria-label',t(active?'effectPresets.removeNamed':'effectPresets.applyNamed',{name:t(preset.nameKey)}));control.setAttribute('aria-pressed',String(active));row.append(control);effects.append(row);
      }
      body.append(effects);
    }
    const notice=create(doc,'p','gw5-notice');notice.setAttribute('role',operationError?'alert':'status');
    if(operationError){const code=operationError.code,key=['readOnly','unsupported','conflict','effectPresets.gmOnly','effectPresets.limit'].includes(code)?code:snapshot||controller.pending?'saveError':'effectPresets.loadError';notice.textContent=t(key);}
    else if(busy)notice.textContent=t(snapshot?'autosaveSaving':'effectPresets.loading');
    body.append(notice);
    const footer=create(doc,'footer','gw5-row');
    if(controller.pending)footer.append(button('retrySave',()=>run(()=>controller.retry()),busy));
    else if(!snapshot||operationError)footer.append(button('effectPresets.refresh',()=>run(()=>controller.refresh()),busy));
    if(onClose)footer.append(button('close',onClose,busy));
    if(footer.childElementCount)body.append(footer);
  }
  const ready=run(()=>controller.refresh());
  return {ready,dispose,get busy(){return busy;}};
}

/** Sheets retain their existing standalone modal, using the same renderer. */
export async function openEffectPresets({api,doc,signal,source,system,openModal}){
  if(signal?.aborted)return null;
  const t=(key,args)=>api.i18n.t(key,args),window=openModal(t('effectPresets.title'));
  window.classList.add('gw5-effect-presets-modal');
  const body=create(doc,'div','gw5-modal-body');window.append(body);
  let binding;
  const close=window.close.bind(window),abort=()=>window.close(true);
  window.close=force=>force===true||!binding?.busy?close(force):false;
  const cleanup=()=>{binding?.dispose();signal?.removeEventListener('abort',abort);};
  window.addEventListener('close',cleanup,{once:true});
  signal?.addEventListener('abort',abort,{once:true});
  binding=mountEffectPresets({api,root:body,signal,source,system,onClose:()=>window.close(),onBusyChange:busy=>{
    window.setAttribute('aria-busy',String(busy));
    const closeControl=window.querySelector('.gw5-close');if(closeControl)closeControl.disabled=busy;
  }});
  if(signal?.aborted)abort();
  await binding.ready;return window;
}
