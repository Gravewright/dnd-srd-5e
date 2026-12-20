import test from 'node:test';
import assert from 'node:assert/strict';
import {openCharacterBuilder,openLevelUp} from '../character-builder-ui.js';
import {planAdvancement} from '../advancement.js';

class Element extends EventTarget{
  constructor(tag){super();this.tagName=tag;this.children=[];this.attributes={};this.className='';this.value='';this._text='';this.classList={add:value=>this.className+=' '+value};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
  setAttribute(key,value){this.attributes[key]=value;}
  hasAttribute(key){return Object.hasOwn(this.attributes,key);}
  querySelectorAll(selector){return this.children.flatMap(child=>[child,...child.querySelectorAll('*')]).filter(child=>selector==='*'||selector.split(',').some(part=>part.trim().startsWith('.')?child.className.split(' ').includes(part.trim().slice(1)):child.tagName===part.trim()));}
  querySelector(selector){return this.querySelectorAll(selector)[0];}
  reportValidity(){return this.querySelectorAll('select').every(select=>!select.required||select.value);}
  close(){this.dispatchEvent(new Event('close'));}
  focus(){}
}
const doc={createElement:tag=>new Element(tag)},tick=()=>new Promise(resolve=>setImmediate(resolve));
const origins=[{id:'race',name:'Synthetic race',type:'race',data:{rulesEdition:'2014'}},{id:'background',name:'Synthetic background',type:'background',data:{rulesEdition:'2014'}},{id:'class',name:'Synthetic class',type:'class',data:{rulesEdition:'2014',hit_die:'d8',identifier:'synthetic'}}];
function open(extra={}){
  const window=new Element('window'),catalog=new Map(origins.map(item=>[item.id,item])),opened=[];
  const sources={generation:1,async list(){return origins.map(item=>({...item,packId:'pack',packName:'Synthetic collection'}));},async read(ref){return catalog.get(ref.id);},async catalog(){return catalog;},async assertCurrent(){}};
  const draft={level:1,abilities:Object.fromEntries(['str','dex','con','int','wis','cha'].map(id=>[id,{score:10}]))};
  const options={doc,t:(key,args)=>args?key+JSON.stringify(args):key,modal:()=>window,draft,sources,onOpen:modal=>opened.push(modal),choose:async input=>planAdvancement(input.draft,input.item,input.catalog,{},input.options),...extra};
  const result=(extra.mode==='level'?openLevelUp:openCharacterBuilder)(options);
  const button=key=>window.querySelectorAll('button').find(control=>control.textContent===key);
  return {window,result,options,draft,opened,button,submit:()=>window.querySelector('form').onsubmit({preventDefault(){}}),selectOrigins(){for(const control of window.querySelectorAll('select'))if(control.name.startsWith('builder')){const type={builderSpecies:'race',builderBackground:'background',builderClass:'class'}[control.name];control.value=JSON.stringify(['pack',type]);control.onchange();}}};
}

test('builder requires explicit final review confirmation and preserves draft until completion',async()=>{
  const view=open(),before=structuredClone(view.draft);let completed=false;view.result.then(()=>{completed=true;});await tick();
  assert.equal(view.opened.length,1);view.selectOrigins();await view.submit();
  assert.match(view.window.textContent,/builderReview/);assert.equal(completed,false);assert.deepEqual(view.draft,before);
  const apply=view.button('builderApply');let closes=0;view.window.addEventListener('close',()=>closes++);
  apply.onclick();apply.onclick();const plan=await view.result;assert.equal(closes,1);
  assert.equal(plan.data.level,1);assert.equal(plan.data.abilities.str.score,15);assert.equal(plan.sourceRefs.length,3);assert.equal(plan.sourceGeneration,1);assert.deepEqual(view.draft,before);
});

test('canceling final review returns null despite completed origin choices',async()=>{
  const view=open(),before=structuredClone(view.draft);await tick();view.selectOrigins();await view.submit();
  view.button('cancel').onclick();assert.equal(await view.result,null);assert.deepEqual(view.draft,before);
});

test('cancel during pending advancement aborts nested lifetime and discards its late result',async()=>{
  let finish,input;const view=open({choose:args=>{input=args;return new Promise(resolve=>{finish=resolve;});}});await tick();view.selectOrigins();
  const pending=view.submit();await tick();assert.equal(view.button('builderContinue').disabled,true);await view.submit();
  view.button('cancel').onclick();assert.equal(await view.result,null);assert.equal(input.signal.aborted,true);
  finish(planAdvancement(input.draft,input.item,input.catalog,{},input.options));await pending;assert.equal(view.window.querySelector('.gw5-builder-summary'),undefined);
});

test('invalid array retains selections for correction and never begins advancement',async()=>{
  let calls=0;const view=open({choose:()=>{calls++;}});await tick();view.selectOrigins();
  const cha=view.window.querySelectorAll('select').find(control=>control.name==='cha');cha.value='10';cha.onchange();await view.submit();
  assert.match(view.window.textContent,/builderInvalidScores/);assert.equal(calls,0);
  assert.equal(view.window.querySelectorAll('select').find(control=>control.name==='builderClass').value,JSON.stringify(['pack','class']));
  assert.equal(view.button('builderContinue').disabled,true);view.window.close();assert.equal(await view.result,null);
});

test('legacy class level-up explains missing advancement and never reads sources',async()=>{
  let reads=0;const view=open({mode:'level',draft:{level:3,class:'Legacy class'},sources:{async list(){reads++;return [];}}});await tick();
  assert.match(view.window.textContent,/builderLegacyClass/);assert.equal(reads,0);assert.equal(view.window.querySelector('form'),undefined);
  view.window.close();assert.equal(await view.result,null);
});

test('network retry resumes completed choices and keeps visible selections',async()=>{
  const catalog=new Map(origins.map(item=>[item.id,item])),choices=[];let failed=false;
  const sources={generation:1,async list(){return origins.map(item=>({...item,packId:'pack'}));},async read(ref){if(ref.id==='background'&&!failed){failed=true;throw Error('Disconnected');}return catalog.get(ref.id);},async catalog(){return catalog;},async assertCurrent(){}};
  const view=open({sources,choose:async input=>{choices.push(input.item.type);return planAdvancement(input.draft,input.item,input.catalog,{},input.options);}});
  await tick();view.selectOrigins();await view.submit();assert.match(view.window.textContent,/builderError/);
  assert.equal(view.window.querySelectorAll('select').find(control=>control.name==='builderSpecies').value,JSON.stringify(['pack','race']));
  await view.submit();assert.deepEqual(choices,['race','background','class']);assert.match(view.window.textContent,/builderReview/);
  view.window.close();assert.equal(await view.result,null);
});

test('sheet lifetime abort closes loading builder and ignores a late source response',async()=>{
  const lifetime=new AbortController();let finish;
  const view=open({signal:lifetime.signal,sources:{list:()=>new Promise(resolve=>{finish=resolve;})}});
  lifetime.abort();assert.equal(await view.result,null);finish(origins.map(item=>({...item,packId:'pack'})));await tick();
  assert.equal(view.window.querySelector('form'),undefined);
});

function method(view,value){const select=view.window.querySelectorAll('select').find(control=>control.name==='abilityMethod');select.value=value;select.onchange();}
function assign(view,values){for(const [index,id] of ['str','dex','con','int','wis','cha'].entries()){const control=view.window.querySelectorAll('input,select').find(control=>control.name===id);control.value=String(values[index]);(control.oninput||control.onchange)();}}

test('point buy blocks remaining and excess points, and continues only at exactly zero',async()=>{
  let calls=0;const view=open({choose:async input=>{calls++;return planAdvancement(input.draft,input.item,input.catalog,{},input.options);}});
  await tick();view.selectOrigins();method(view,'pointBuy');
  assert.match(view.window.querySelector('.gw5-builder-points').textContent,/"remaining":27/);
  assert.equal(view.button('builderContinue').disabled,true);await view.submit();assert.equal(calls,0);
  assign(view,[15,15,14,8,8,8]);assert.equal(view.button('builderContinue').disabled,true);
  assert.match(view.window.querySelector('.gw5-builder-points').textContent,/"remaining":2/);
  assign(view,[15,15,15,9,8,8]);assert.equal(view.button('builderContinue').disabled,true);
  assert.match(view.window.querySelector('.gw5-builder-points').textContent,/"remaining":-1/);
  await view.submit();assert.equal(calls,0);
  assign(view,[15,15,15,8,8,8]);assert.equal(view.button('builderContinue').disabled,false);
  assert.match(view.window.querySelector('.gw5-builder-points').textContent,/"remaining":0/);
  await view.submit();assert.equal(calls,3);view.button('builderApply').onclick();
  const plan=await view.result;assert.equal(plan.data.abilities.con.score,15);assert.equal(plan.data.abilities.cha.score,8);
});

test('manual input accepts a GM array, rejects invalid numbers, and survives method switches and review edits',async()=>{
  const view=open();await tick();view.selectOrigins();method(view,'manual');
  assign(view,[16,16,14,12,10,8]);assert.equal(view.button('builderContinue').disabled,false);
  method(view,'pointBuy');assert.equal(view.button('builderContinue').disabled,true);
  method(view,'manual');assert.equal(view.window.querySelectorAll('input').find(control=>control.name==='str').value,'16');
  for(const invalid of ['',1.5,0,31]){assign(view,[invalid,16,14,12,10,8]);assert.equal(view.button('builderContinue').disabled,true);await view.submit();assert.equal(view.button('builderApply'),undefined);}
  assign(view,[16,16,14,12,10,8]);await view.submit();view.button('builderEdit').onclick();
  assert.equal(view.window.querySelectorAll('select').find(control=>control.name==='abilityMethod').value,'manual');
  assert.equal(view.window.querySelectorAll('input').find(control=>control.name==='str').value,'16');
  await view.submit();view.button('builderApply').onclick();assert.equal((await view.result).data.abilities.dex.score,16);
});

test('rolled values are required and preserve duplicate allocations without changing the character before confirmation',async()=>{
  const requests=[],totals=[16,16,13,10,8,7],view=open({rollAbilityScores:async request=>{requests.push(request);return totals[requests.length-1];}});
  await tick();view.selectOrigins();method(view,'rolled');
  assert.equal(view.button('builderContinue').disabled,true);
  await view.button('builderRollAbilities').onclick();assert.equal(requests.length,6);
  assert.ok(requests.every(request=>request.expression==='4d6kh3'));assert.equal(new Set(requests.map(request=>request.requestId)).size,6);
  assert.equal(view.button('builderContinue').disabled,false);assert.equal(view.draft.abilities.str.score,10);
  assign(view,[16,16,13,10,8,8]);assert.equal(view.button('builderContinue').disabled,true);
  assign(view,[7,16,13,10,8,16]);assert.equal(view.button('builderContinue').disabled,false);
  method(view,'manual');method(view,'rolled');assert.equal(view.window.querySelectorAll('select').find(control=>control.name==='str').value,'7');
  await view.submit();view.button('builderApply').onclick();assert.equal((await view.result).data.abilities.cha.score,16);
});

test('cancel during ability dice aborts the operation and ignores late results',async()=>{
  let complete,request,calls=0;
  const view=open({rollAbilityScores:args=>{calls++;request=args;return new Promise(resolve=>{complete=resolve;});}});await tick();view.selectOrigins();method(view,'rolled');
  const rolling=view.button('builderRollAbilities').onclick();await tick();
  assert.equal(view.button('builderContinue').disabled,true);assert.equal(view.button('builderRollingAbilities').disabled,true);
  await view.button('builderRollingAbilities').onclick();assert.equal(calls,1);
  view.button('cancel').onclick();assert.equal(await view.result,null);assert.equal(request.signal.aborted,true);
  complete(15);await rolling;assert.equal(calls,1);assert.equal(view.draft.abilities.str.score,10);
});

test('ability dice retry resumes its failed receipt and does not reset completed rolls',async()=>{
  let calls=0;const requests=[],view=open({rollAbilityScores:async request=>{requests.push(request);if(++calls===3)throw Error('Disconnected');return 14;}});
  await tick();view.selectOrigins();method(view,'rolled');await view.button('builderRollAbilities').onclick();
  assert.equal(view.button('builderContinue').disabled,true);assert.match(view.window.textContent,/builderAbilityRollError/);
  await view.button('builderRetry').onclick();assert.equal(requests.length,7);assert.equal(requests[2].requestId,requests[3].requestId);
  assert.equal(view.button('builderContinue').disabled,false);await view.submit();view.button('cancel').onclick();assert.equal(await view.result,null);
});
