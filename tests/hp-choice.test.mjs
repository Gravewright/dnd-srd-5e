import test from 'node:test';
import assert from 'node:assert/strict';
import {createHitPointRoll} from '../hp-choice.js';
import {chooseAdvancement} from '../advancement-ui.js';

test('HP roll coalesces clicks, retries the same receipt after failure, and renews it after success',async()=>{
  const requests=[];let sequence=0,complete;
  const roll=createHitPointRoll({sides:10,newRequestId:()=>`request-${++sequence}`,roll:request=>{
    requests.push(request);return new Promise((resolve,reject)=>{complete={resolve,reject};});
  }});
  const first=roll();assert.equal(roll(),first);await Promise.resolve();
  complete.reject(new Error('Disconnected'));await assert.rejects(first,/Disconnected/);
  const retry=roll();await Promise.resolve();complete.resolve(7);assert.equal(await retry,7);
  assert.equal(requests[0].requestId,requests[1].requestId);
  const next=roll();await Promise.resolve();complete.resolve(4);assert.equal(await next,4);
  assert.notEqual(requests[1].requestId,requests[2].requestId);
  assert.deepEqual(requests.map(request=>request.expression),['1d10','1d10','1d10']);
});

test('HP rolls reject invalid native totals and ignore a response after cancellation',async()=>{
  for(const value of [0,11,3.5,'6',NaN,null,undefined]){
    const roll=createHitPointRoll({sides:10,roll:async()=>value});
    await assert.rejects(roll(),/Invalid native/);
  }
  const controller=new AbortController();let finish;
  const roll=createHitPointRoll({sides:8,signal:controller.signal,roll:()=>new Promise(resolve=>{finish=resolve;})});
  const pending=roll();await Promise.resolve();controller.abort();finish(5);
  assert.equal(await pending,null);assert.equal(await roll(),null);
});

class Element extends EventTarget {
  constructor(tag){super();this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.className='';this._text='';this.validity={valid:true};this.classList={add:value=>{this.className+=' '+value;}};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return this._text+this.children.map(node=>node.textContent).join('');}
  setAttribute(key,value){this.attributes[key]=value;}
  querySelectorAll(selector){return this.children.flatMap(node=>[node,...node.querySelectorAll('*')]).filter(node=>selector==='*'||selector.split(',').some(part=>{
    const key=part.trim();return key.startsWith('.')?node.className.split(' ').includes(key.slice(1)):node.tagName===key;
  }));}
  querySelector(selector){return this.querySelectorAll(selector)[0];}
  reportValidity(){return this.querySelectorAll('input, select').every(input=>!input.required||input.value!=='');}
  close(){this.dispatchEvent(new Event('close'));}
  focus(){}
  scrollIntoView(){}
}
const doc={createElement:tag=>new Element(tag),createTextNode:text=>{const node=new Element('text');node.textContent=text;return node;}};
function mount(rollHitPoints,extra={}){
  const window=new Element('window'),draft={level:1,hpBaseMax:10},source=structuredClone(draft);
  const choice={id:'level-2',type:'number',kind:'HitPoints',min:1,max:10,average:6};
  const planner=(data,item,catalog,answers)=>({data:{...data,level:2,hpBaseMax:10+(answers[choice.id]||0)},choices:Number.isInteger(answers[choice.id])&&answers[choice.id]>=1?[]:[choice],summary:[{kind:'grant',name:'Synthetic training',id:'training'}]});
  const result=chooseAdvancement({doc,modal:()=>window,t:(key,args)=>args?`${key} ${JSON.stringify(args)}`:key,draft,item:{name:'Synthetic class',type:'class'},catalog:new Map(),planner,rollHitPoints,...extra});
  return {window,result,draft,source,form:()=>window.querySelector('form'),button:key=>window.querySelectorAll('button').find(node=>node.textContent===key),hp:()=>window.querySelector('fieldset').querySelector('input'),submit:()=>window.querySelector('form').onsubmit({preventDefault(){}})};
}

test('maximum, average and native HP controls preserve the draft and require review before applying',async()=>{
  const view=mount(async()=>3);
  view.button('takeMaximum').onclick();assert.equal(view.hp().value,'10');
  view.button('takeAverage').onclick();assert.equal(view.hp().value,'6');
  await view.button('rollHitPoints').onclick();assert.equal(view.hp().value,'3');
  view.submit();assert.ok(view.window.querySelector('.gw5-advancement-review'));
  assert.match(view.window.textContent,/"before":10,"after":13/);
  assert.match(view.window.textContent,/Synthetic training/);assert.deepEqual(view.draft,view.source);
  view.button('editAdvancementChoices').onclick();assert.equal(view.hp().value,'3');
  view.button('takeMaximum').onclick();view.submit();view.submit();
  assert.equal((await view.result).data.hpBaseMax,20);assert.deepEqual(view.draft,view.source);
});

test('pending HP roll prevents duplicate submissions; cancel aborts the callback and ignores late results',async()=>{
  let finish,request;
  const view=mount(value=>{request=value;return new Promise(resolve=>{finish=resolve;});});
  const rolling=view.button('rollHitPoints').onclick();await Promise.resolve();
  assert.equal(view.form().attributes['aria-busy'],'true');
  assert.equal(view.button('applyAdvancement').disabled,true);
  assert.equal(view.button('cancel').disabled,undefined);
  view.submit();assert.ok(view.window.querySelector('fieldset'));
  view.button('cancel').onclick();assert.equal(await view.result,null);assert.equal(request.signal.aborted,true);
  finish(9);await rolling;assert.deepEqual(view.draft,view.source);assert.equal(view.hp().value,'');
});

test('failed native HP roll reports an error, keeps prior answers and can be retried',async()=>{
  const requests=[];
  const view=mount(async request=>{requests.push(request);if(requests.length===1)throw new Error('Network failed');return 8;});
  view.button('takeAverage').onclick();await view.button('rollHitPoints').onclick();
  assert.equal(view.hp().value,'6');assert.match(view.window.textContent,/hitPointRollError/);
  await view.button('rollHitPoints').onclick();assert.equal(view.hp().value,'8');
  assert.equal(requests[0].requestId,requests[1].requestId);
  view.window.close();assert.equal(await view.result,null);
});

test('sheet lifetime cancellation closes HP choices without applying the draft',async()=>{
  const lifetime=new AbortController(),view=mount(async()=>5,{signal:lifetime.signal});
  lifetime.abort();assert.equal(await view.result,null);assert.deepEqual(view.draft,view.source);
});
