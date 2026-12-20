import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONDITIONS,derive,rollFormula} from '../rules.js';
import {EFFECT_PRESETS,PRESET_CONDITIONS,createEffectPresetsController,presetActive,presetConditionState,updatePreset} from '../effect-presets.js';
import {openEffectPresets,mountEffectPresets} from '../effect-presets-ui.js';
import systemModule from '../main.js';

const t=key=>key;
const schema=JSON.parse(readFileSync(new URL('../schemas/character.schema.json',import.meta.url),'utf8'));
const source={actorId:'actor',tokenId:'snapshot'};
const initial=()=>({name:'Synthetic actor',systemId:'gravewright.5e-srd',actorType:'character',canEdit:true,version:3,sheetVersion:5,
  data:{rulesEdition:'2024',level:1,acMode:'manual',acModeExplicit:true,ac:13,abilities:Object.fromEntries(['str','dex','con','int','wis','cha'].map(id=>[id,{score:10}])),bars:{bar_1:{value:10,max:10}},conditions:[],notes:'Keep authored data'}});
function fixture({gm=true,view=initial(),system={}}={}){
  const state={view:structuredClone(view),gm,reads:[],saves:[],hook:null};
  const api={i18n:{t},actors:{
    state:async()=>({is_gm:state.gm}),
    sheet:async(...args)=>{state.reads.push(args);return structuredClone(state.view);},
    saveSheet:async(payload,options)=>{
      state.saves.push(structuredClone({payload,requestId:options.requestId}));
      if(state.hook)return state.hook(payload,options);
      assert.equal(payload.sheetVersion,state.view.sheetVersion);assert.equal(payload.version,state.view.version);
      state.view={...state.view,data:structuredClone(payload.data),version:state.view.version+1,sheetVersion:state.view.sheetVersion+1};
      return {version:state.view.version,sheetVersion:state.view.sheetVersion};
    },
  }};
  let count=0;const abort=new AbortController();
  const controller=createEffectPresetsController({api,source,system,signal:abort.signal,newRequestId:()=>`id-${++count}`});
  return {controller,state,abort,api};
}

test('preset conditions use canonical system IDs and distinguish inherited and suppressed conditions',()=>{
  assert.deepEqual(PRESET_CONDITIONS,CONDITIONS);
  assert.deepEqual(presetConditionState({conditions:['paralyzed']},'incapacitated'),{selected:false,effective:true,inherited:true,suppressed:false});
  assert.equal(presetConditionState({conditions:['poisoned'],conditionImmunities:['poisoned']},'poisoned').suppressed,true);
  assert.equal(presetConditionState({death:{unconscious:true}},'unconscious').inherited,true);
});

test('Bless and Shield reuse supported mechanics without taking over the recipient concentration',()=>{
  const data=initial().data;data.concentration={active:true,sourceId:'own-spell'};
  const blessed=updatePreset(data,'bless',true,{t}),shielded=updatePreset(blessed,'shield',true,{t});
  assert.deepEqual(shielded.concentration,data.concentration);assert.equal(data.effects,undefined);
  for(const effect of shielded.effects){assert.equal(effect.data.duration.expires,'manual');assert.equal(effect.data.concentration,false);}
  const derived=derive(shielded,'character',schema,'2024');assert.equal(derived.effective_ac,18);
  const formula=rollFormula({formula:'1d20',id:'roll.save.dex'},derived);assert.match(formula,/\+ 1d4$/);
  assert.equal(EFFECT_PRESETS.some(effect=>effect.id==='bane'),false);
  const disabled=updatePreset(shielded,'shield',false,{t});assert.equal(derive(disabled,'character',schema,'2024').effective_ac,13);
});

test('presets never overwrite unrelated effects, do not stack themselves and preserve edits on reactivation',()=>{
  const unrelated={id:'authored',name:'Custom',enabled:true,data:{modifiers:[{target:'stat.ac',operation:'add',value:2}]}},data={effects:[unrelated]};
  const first=updatePreset(data,'shield',true,{t}),second=updatePreset(first,'shield',true,{t});
  assert.equal(second.effects.length,2);assert.deepEqual(second.effects[0],unrelated);assert.deepEqual(data.effects,[unrelated]);
  second.effects[1].data.description='Custom description';
  const disabled=updatePreset(second,'shield',false,{t}),enabled=updatePreset(disabled,'shield',true,{t});
  assert.equal(presetActive(disabled,'shield'),false);assert.equal(presetActive(enabled,'shield'),true);
  assert.equal(enabled.effects[1].data.description,'Custom description');assert.equal(enabled.effects[1].id,first.effects[1].id);
  assert.throws(()=>updatePreset({effects:Array.from({length:128},()=>({}))},'shield',true,{t}),error=>error.code==='effectPresets.limit');
});

test('condition edits read a fresh snapshot and preserve its context, revisions and unrelated fields',async()=>{
  const f=fixture();await f.controller.refresh();f.state.view.data.notes='Changed elsewhere';f.state.view.version=9;f.state.view.sheetVersion=11;
  await f.controller.setCondition('poisoned',true);
  const {payload,requestId}=f.state.saves[0];assert.equal(payload.tokenId,'snapshot');assert.equal(payload.actorId,'actor');
  assert.equal(payload.version,9);assert.equal(payload.sheetVersion,11);assert.equal(payload.data.notes,'Changed elsewhere');assert.deepEqual(payload.data.conditions,['poisoned']);assert.ok(requestId);
  assert.deepEqual(f.state.reads[1].slice(0,2),['actor',{tokenId:'snapshot'}]);
  await f.controller.setCondition('poisoned',true);assert.equal(f.state.saves.length,1);
  await f.controller.setCondition('poisoned',false);assert.deepEqual(f.state.saves[1].payload.data.conditions,[]);
  assert.notEqual(f.state.saves[0].requestId,f.state.saves[1].requestId);
});

test('non-GMs can mark ordinary conditions but cannot add or change active effects; read-only actors cannot write',async()=>{
  const f=fixture({gm:false});await f.controller.setCondition('blinded',true);
  await assert.rejects(f.controller.setPreset('bless',true),error=>error.code==='effectPresets.gmOnly');assert.equal(f.state.saves.length,1);
  f.state.view.canEdit=false;await assert.rejects(f.controller.setCondition('prone',true),error=>error.code==='readOnly');assert.equal(f.state.saves.length,1);
  f.state.view.canEdit=true;f.state.view.systemId='other-system';await assert.rejects(f.controller.refresh(),error=>error.code==='unsupported');
});

test('a retry freezes the original candidate and request ID despite a lost response',async()=>{
  const f=fixture();let calls=0;
  f.state.hook=async(payload)=>{
    if(++calls===1){f.state.view={...f.state.view,data:structuredClone(payload.data),version:4,sheetVersion:6};throw new Error('Lost response');}
    return {version:4,sheetVersion:6};
  };
  await assert.rejects(f.controller.setPreset('bless',true),/Lost response/);assert.equal(f.controller.pending,true);
  await assert.rejects(f.controller.setCondition('prone',true),error=>error.code==='effectPresets.pending');
  await f.controller.retry();assert.deepEqual(f.state.saves[1],f.state.saves[0]);assert.equal(f.controller.pending,false);
  assert.equal(f.controller.snapshot.view.data.effects.length,1);
});

test('a receipt retry does not replace fresher observed state with the old confirmed payload',async()=>{
  const f=fixture();let calls=0;
  f.state.hook=async payload=>{
    if(++calls===1){f.state.view={...f.state.view,data:{...structuredClone(payload.data),notes:'Later edit'},version:8,sheetVersion:10};throw new Error('Lost response');}
    return {version:4,sheetVersion:6};
  };
  await assert.rejects(f.controller.setPreset('shield',true));await f.controller.retry();
  assert.equal(f.controller.snapshot.view.sheetVersion,10);assert.equal(f.controller.snapshot.view.data.notes,'Later edit');
});

test('conflicts refresh state and require a new explicit action rather than rewriting an expected revision',async()=>{
  const f=fixture();f.state.hook=async()=>{f.state.view.version=8;f.state.view.sheetVersion=12;f.state.view.data.notes='Concurrent edit';throw Object.assign(new Error('Conflict'),{code:'conflict'});};
  await assert.rejects(f.controller.setCondition('poisoned',true),error=>error.code==='conflict');
  assert.equal(f.controller.pending,false);assert.equal(f.controller.snapshot.view.sheetVersion,12);assert.equal(f.state.saves.length,1);
  f.state.hook=null;await f.controller.setCondition('poisoned',true);
  assert.equal(f.state.saves[1].payload.sheetVersion,12);assert.equal(f.state.saves[1].payload.data.notes,'Concurrent edit');assert.notEqual(f.state.saves[0].requestId,f.state.saves[1].requestId);
});

test('cancellation between fresh read and save writes nothing, and pending saves block repeated clicks',async()=>{
  const cancelled=fixture();cancelled.api.actors.sheet=async()=>{cancelled.abort.abort();return initial();};
  await assert.rejects(cancelled.controller.setCondition('prone',true),error=>error.code==='cancelled');assert.equal(cancelled.state.saves.length,0);
  const busy=fixture();let release;busy.state.hook=()=>new Promise(resolve=>{release=resolve;});
  const first=busy.controller.setCondition('prone',true);while(!release)await Promise.resolve();
  await assert.rejects(busy.controller.setCondition('poisoned',true),error=>error.code==='effectPresets.busy');
  release({version:4,sheetVersion:6});await first;assert.equal(busy.state.saves.length,1);
});

test('GM preset saves derive the effective armor class using the existing schema',async()=>{
  const f=fixture({system:{schemas:{character:schema}}});await f.controller.setPreset('shield',true);
  assert.equal(f.state.saves[0].payload.data.effective_ac,18);await f.controller.setPreset('shield',false);assert.equal(f.state.saves[1].payload.data.effective_ac,13);
  await assert.rejects(f.controller.setPreset('unsupported',false),error=>error.code==='effectPresets.invalid');
});

class Element extends EventTarget {
  constructor(doc,tag){super();this.ownerDocument=doc;this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.className='';this._text='';this.classList={add:value=>{this.className+=' '+value;}};}
  append(...nodes){for(const node of nodes){node.remove();node.parentElement=this;this.children.push(node);}}
  replaceChildren(...nodes){for(const node of [...this.children])node.remove();this.append(...nodes);this._text='';}
  get childElementCount(){return this.children.length;}
  remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this);this.parentElement=null;}
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return this._text+this.children.map(node=>node.textContent).join('');}
  setAttribute(key,value){this.attributes[key]=value;}
  querySelectorAll(selector){return this.children.flatMap(node=>[node,...node.querySelectorAll('*')]).filter(node=>selector==='*'||selector.split(',').some(part=>{
    const key=part.trim();return key.startsWith('.')?node.className.split(' ').includes(key.slice(1)):node.tagName===key;
  }));}
  querySelector(selector){return this.querySelectorAll(selector)[0];}
  close(){this.closed=true;this.dispatchEvent(new Event('close'));}
  focus(){this.ownerDocument.activeElement=this;}
}
async function mount(f){
  const doc={activeElement:null};doc.createElement=tag=>new Element(doc,tag);
  const window=doc.createElement('window'),close=doc.createElement('button');close.className='gw5-close';window.append(close);
  await openEffectPresets({api:f.api,doc,signal:f.abort.signal,source,system:{},openModal:()=>window});
  return {window,doc,condition:id=>window.querySelectorAll('input').find(node=>node.dataset.gw5PresetCondition===id),preset:id=>window.querySelectorAll('button').find(node=>node.dataset.gw5EffectPreset===id)};
}
async function settled(window){for(let step=0;step<100;step++){if(window.attributes['aria-busy']==='false')return;await new Promise(setImmediate);}assert.fail('Preset UI did not settle');}

test('preset UI keeps inherited conditions and GM controls read-only for players',async()=>{
  const f=fixture({gm:false});f.state.view.data.conditions=['paralyzed'];const ui=await mount(f);
  assert.equal(ui.condition('incapacitated').checked,true);assert.equal(ui.condition('incapacitated').disabled,true);
  assert.equal(ui.preset('bless').disabled,true);assert.match(ui.window.textContent,/effectPresets.gmOnly/);
  const prone=ui.condition('prone');prone.focus();prone.checked=true;prone.onchange();await settled(ui.window);
  assert.deepEqual(f.state.saves[0].payload.data.conditions,['paralyzed','prone']);assert.equal(ui.doc.activeElement,ui.condition('prone'));
  f.abort.abort();assert.equal(ui.window.closed,true);
});

test('preset UI locks controls during saving and exposes a retry for an uncertain result',async()=>{
  const f=fixture();let finish;f.state.hook=()=>new Promise((resolve,reject)=>{finish={resolve,reject};});
  const ui=await mount(f);ui.preset('shield').onclick();while(!finish)await Promise.resolve();
  assert.equal(ui.condition('prone').disabled,true);assert.equal(ui.preset('bless').disabled,true);assert.equal(ui.window.close(),false);
  finish.reject(new Error('Connection lost'));await settled(ui.window);
  const retry=ui.window.querySelectorAll('button').find(node=>node.textContent==='retrySave');assert.ok(retry);assert.equal(ui.condition('prone').disabled,true);
  f.state.hook=null;retry.onclick();await settled(ui.window);assert.equal(ui.preset('shield').attributes['aria-pressed'],'true');
  assert.equal(f.state.saves[1].requestId,f.state.saves[0].requestId);ui.window.close();assert.equal(ui.window.closed,true);
});

function inline(f){
  const doc={activeElement:null};doc.createElement=tag=>new Element(doc,tag);
  const root=doc.createElement('section'),native=doc.createElement('form');native.textContent='Existing native controls';root.append(native);
  const binding=mountEffectPresets({api:f.api,root,signal:f.abort.signal,source,system:{}});
  return {doc,root,native,binding,body:root.children[1]};
}

test('inline presets augment the existing native Conditions window without another Close or menu button',async()=>{
  const f=fixture({gm:false}),ui=inline(f);await ui.binding.ready;
  assert.equal(ui.root.children[0],ui.native);assert.equal(ui.native.textContent,'Existing native controls');
  assert.equal(ui.root.querySelectorAll('button').some(node=>node.textContent==='close'||node.attributes.role==='menuitem'),false);
  assert.equal(ui.root.querySelectorAll('window').length,0);
  const prone=ui.root.querySelectorAll('input').find(node=>node.dataset.gw5PresetCondition==='prone');
  prone.checked=true;prone.onchange();await settled(ui.body);
  assert.deepEqual(f.state.saves[0].payload.data.conditions,['prone']);
  assert.equal(ui.root.querySelectorAll('button').find(node=>node.dataset.gw5EffectPreset==='bless').disabled,true);
  ui.binding.dispose();ui.binding.dispose();assert.deepEqual(ui.root.children,[ui.native]);
  prone.onchange();await Promise.resolve();assert.equal(f.state.saves.length,1);
});

test('closing the native window cancels a pending read and prevents late content or writes',async()=>{
  const f=fixture();let release;
  f.api.actors.sheet=()=>new Promise(resolve=>{release=resolve;});
  const ui=inline(f);assert.equal(ui.binding.busy,true);f.abort.abort();
  assert.deepEqual(ui.root.children,[ui.native]);
  release(initial());await ui.binding.ready;
  assert.deepEqual(ui.root.children,[ui.native]);assert.equal(f.state.saves.length,0);
});

test('an in-flight inline command is aborted when its host surface is disposed',async()=>{
  const f=fixture();let finish,requestSignal;
  f.state.hook=(_payload,options)=>{requestSignal=options.signal;return new Promise(resolve=>{finish=resolve;});};
  const ui=inline(f);await ui.binding.ready;
  const prone=ui.root.querySelectorAll('input').find(node=>node.dataset.gw5PresetCondition==='prone');prone.checked=true;prone.onchange();
  while(!finish)await Promise.resolve();ui.binding.dispose();assert.equal(requestSignal.aborted,true);
  finish({version:4,sheetVersion:6});await new Promise(setImmediate);
  assert.deepEqual(ui.root.children,[ui.native]);prone.onchange();assert.equal(f.state.saves.length,1);
});

test('an already disposed native surface never starts loading or appends controls',async()=>{
  const f=fixture();f.abort.abort();const ui=inline(f);await ui.binding.ready;
  assert.deepEqual(ui.root.children,[ui.native]);assert.equal(f.state.reads.length,0);ui.binding.dispose();
});

test('system integration registers only the inline token.conditions augmentation and returns its cleanup',async context=>{
  const f=fixture(),previousFetch=globalThis.fetch;
  globalThis.fetch=async url=>({ok:true,json:async()=>String(url).includes('module-packages')?[]:{authenticated:false}});
  context.after(()=>{systemModule.stop();globalThis.fetch=previousFetch;});
  const api={...f.api,capabilities:()=>({surfaces:['token.menu','token.conditions']}),events:{on:()=>()=>{}}};
  await systemModule.start({api,signal:f.abort.signal,i18n:{register(){},t},assets:{json:async()=>({schemas:{},layouts:{},actions:{},locales:{}})},styles:{use(){}}});
  const registrations=new Map();systemModule.register({register:(name,value)=>registrations.set(name,value)});
  assert.equal(registrations.has('token.menu'),false);assert.equal(registrations.get('token.conditions').mode,'augment');
  const doc={activeElement:null};doc.createElement=tag=>new Element(doc,tag);const root=doc.createElement('section'),surface=new AbortController();
  const cleanup=await registrations.get('token.conditions').mount({root,api:f.api,signal:surface.signal,context:{...source,systemId:'gravewright.5e-srd',canEdit:true}});
  assert.ok(root.querySelectorAll('input').some(node=>node.dataset.gw5PresetCondition==='prone'));
  assert.equal(typeof cleanup,'function');cleanup();assert.equal(root.children.length,0);
  const reads=f.state.reads.length;
  await registrations.get('token.conditions').mount({root,api:f.api,signal:surface.signal,context:{...source,systemId:'another-system'}});
  assert.equal(f.state.reads.length,reads);assert.equal(root.children.length,0);
});
