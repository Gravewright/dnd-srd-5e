import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createActivityUI} from '../activity-ui.js';
import {renderActivityEditor} from '../activity-editor.js';
import {createActivityController} from '../activity-controller.js';
import {fixture} from './combat-fixture.mjs';

class Element {
  constructor(doc,tag){this.ownerDocument=doc;this.tagName=tag;this.children=[];this.parentElement=null;this.dataset={};this.disabled=false;this.classList={add(){}};this.attributes={};}
  get isConnected(){return this===this.ownerDocument.root||Boolean(this.parentElement?.isConnected);}
  append(...nodes){for(const node of nodes){node.remove();node.parentElement=this;this.children.push(node);}}
  prepend(...nodes){this.append(...nodes);this.children=[...nodes,...this.children.filter(node=>!nodes.includes(node))];}
  replaceChildren(...nodes){for(const node of [...this.children])node.remove();this.append(...nodes);}
  remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this);this.parentElement=null;}
  setAttribute(key,value){this.attributes[key]=value;}
  removeAttribute(key){delete this.attributes[key];}
  addEventListener(){}
  querySelectorAll(selector){const selectors=selector.split(','),out=[];for(const child of this.children){if(selectors.some(value=>value===child.tagName||value==='article[data-message-id]'&&child.tagName==='article'&&child.dataset.messageId))out.push(child);out.push(...child.querySelectorAll(selector));}return out;}
}
function document(){const doc={createElement:tag=>new Element(doc,tag)};doc.root=new Element(doc,'root');doc.querySelectorAll=selector=>doc.root.querySelectorAll(selector);return doc;}
const source={actorId:'hero',tokenId:'linked',sceneId:'scene'};
const weapon={id:'practice',name:'Practice weapon',data:{damage:'1d6'}};
const schema=JSON.parse(readFileSync(new URL('../schemas/character.schema.json',import.meta.url),'utf8'));
function setup(){
  const world=fixture({data:{hero:{weapons:[structuredClone(weapon)]}}}),client=world.client();
  client.api.i18n={t:key=>key,has:()=>false};
  const roll=client.api.dice.roll;
  client.api.dice.roll=async(expression,options,receipt)=>({...await roll(expression,options,receipt),id:`message-${receipt.requestId}`});
  return {world,client,controller:createActivityController(client)};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('newly drawn action controls stay disabled until the in-flight action has finished',async()=>{
  const {world,client}=setup(),doc=document();let release;
  const gate=new Promise(resolve=>{release=resolve;}),state=client.api.tokens.state;
  client.api.tokens.state=async(...args)=>{await gate;return state(...args);};
  const ui=createActivityUI(client,{schemas:{character:schema},chatRolls:{add(){}}},()=>{const window=doc.createElement('window');doc.root.append(window);return window;});
  await ui.open({doc,source,collection:'weapons',item:weapon});
  const use=doc.querySelectorAll('button').find(button=>button.textContent==='useActivity');
  const pending=use.onclick();
  for(let attempt=0;attempt<20&&!doc.querySelectorAll('button').some(button=>button.textContent==='activityAttack');attempt++)await tick();
  const attack=doc.querySelectorAll('button').find(button=>button.textContent==='activityAttack');
  assert.ok(attack);assert.equal(attack.disabled,true,'New controls must not advertise an action the busy handler would silently ignore.');
  release();await pending;
  const ready=doc.querySelectorAll('button').find(button=>button.textContent==='activityAttack');
  assert.equal(ready.disabled,false);await ready.onclick();
  assert.equal(world.count('dice','roll'),1);
});

test('restoring visible cards reads one compact index and one permission projection instead of every journal',async()=>{
  const {world,client,controller}=setup(),doc=document(),actions=[];
  for(let index=0;index<100;index++){
    const action=await controller.prepare({source,collection:'weapons',itemId:weapon.id});actions.push(action);
    await controller.roll(action.id,'attack');await controller.roll(action.id,'damage');
  }
  const index=await controller.history({limit:100});assert.equal(index.entries.length,100);
  assert.equal(index.entries.reduce((sum,entry)=>sum+entry.messageIds.length,0),200);
  for(const entry of index.entries.slice(0,5))for(const id of entry.messageIds){const article=doc.createElement('article');article.dataset.messageId=id;doc.root.append(article);}
  let reads=0,writes=0;world.hooks.storage=call=>{if(call.method==='get')reads++;if(call.method==='set'&&call.when==='before')writes++;};
  const previousSheetReads=world.sheetReads.length;
  // Measure the previous restoration algorithm against exactly the same fixture.
  for(const action of await controller.list()){await client.api.actors.sheet(action.source.actorId,{tokenId:action.source.tokenId});await controller.results(action.id);}
  assert.equal(reads,501);assert.equal(world.sheetReads.length-previousSheetReads,100);
  reads=0;writes=0;const before=world.sheetReads.length,attached=[];
  const ui=createActivityUI(client,{schemas:{character:{}},chatRolls:{add:id=>attached.push(id)}},()=>assert.fail('Restoration must not open a modal.'));
  await ui.restore(doc);
  assert.equal(reads,1);assert.equal(world.sheetReads.length-before,1);assert.equal(writes,0);assert.equal(attached.length,10);
  const callsBefore=world.sheetReads.length;
  world.hooks.canEdit=false;attached.length=0;reads=0;
  await ui.restore(doc);
  assert.equal(reads,1);assert.equal(world.sheetReads.length-callsBefore,1);assert.equal(attached.length,0,'Permission results never survive between restoration passes.');
  reads=0;
  const page=await controller.history({offset:80,limit:20});
  assert.equal(reads,1);assert.equal(page.entries.length,20);assert.equal(page.total,100);
  assert.equal(page.entries.at(-1).id,actions[0].id);
});

test('activity controls and editor fields have translated, stable accessible names in every supported locale',async()=>{
  for(const locale of ['en','pt-BR','es']){
    const messages=JSON.parse(readFileSync(new URL(`../locales/${locale}.json`,import.meta.url),'utf8'));
    const {world,client,controller}=setup(),doc=document(),seen=new Set();
    const t=(key,args={})=>{assert.ok(Object.hasOwn(messages,key),`${locale}: missing activity translation ${key}`);seen.add(key);return messages[key].replace(/\{(\w+)\}/g,(match,id)=>String(args[id]??match));};
    client.api.i18n={t,has:key=>Object.hasOwn(messages,key)};
    world.tokens.push({...world.tokens[0],id:'second-linked'});world.tokens.forEach(token=>{token.canControl=true;});
    const system={schemas:{character:schema},chatRolls:{add(){}}};
    const ui=createActivityUI(client,system,()=>{const window=doc.createElement('window');doc.root.append(window);return window;});
    await ui.open({doc,source,collection:'weapons',item:weapon});
    const spell={id:'magic',name:'Authored spell',type:'spell',data:{level:1,ritual:true,uses:{max:2,value:2},damage:'1d6'}};
    await ui.open({doc,source,collection:'spells',item:spell});
    const action=await controller.prepare({source,collection:'weapons',itemId:weapon.id});
    await controller.roll(action.id,'damage');await ui.open({doc,id:action.id});
    assert.ok(doc.querySelectorAll('button').some(node=>node.textContent===messages.apply));
    const amounts=doc.querySelectorAll('select').filter(node=>node.attributes['aria-label']===messages.activityAmount);
    assert.equal(amounts.length,3,'Linked copies deduplicate while independent token and other actor remain distinct.');
    assert.ok(doc.querySelectorAll('select').every(node=>node.attributes['aria-label']));
    const editor=renderActivityEditor({doc,t,data:{activities:[{id:'edit',label:'Authored label',kind:'spell',attack:true,damageKind:'damage',saveAbility:'dex',cost:{kind:'uses',amount:1}}]},canEdit:true});
    for(const input of editor.querySelectorAll('input,select'))assert.ok(input.attributes['aria-label'],`${locale}: missing editor name for ${input.dataset.activityField}`);
    assert.equal(editor.querySelectorAll('input,select').find(node=>node.dataset.activityField==='cost.amount').attributes['aria-label'],messages.amount);
    for(const key of ['apply','activityAmount','castingMode','activityEditorTitle','activityEditorSaveAbility','activityEditorCost'])assert.ok(seen.has(key),`Exercise ${key} in ${locale}`);
  }
});

test('a player targets only delivered tokens and learns no hidden name or hit points',async()=>{
  const {world,client,controller}=setup(),doc=document();
  world.tokens.forEach(token=>{token.canControl=token.actorId==='hero';});
  Object.assign(world.tokens.find(token=>token.id==='enemy'),{name:'',bars:{},actorId:null,linkMode:'snapshot'});
  const action=await controller.prepare({source,collection:'weapons',itemId:weapon.id});
  await controller.roll(action.id,'damage');
  const reads=[],read=client.api.actors.sheet;client.api.actors.sheet=(id,...args)=>{reads.push(id);return read(id,...args);};
  const ui=createActivityUI(client,{schemas:{character:schema},chatRolls:{add(){}}},()=>{const window=doc.createElement('window');doc.root.append(window);return window;});
  await ui.open({doc,id:action.id});
  const names=doc.querySelectorAll('strong,label').filter(node=>node.tagName==='strong'||node.children.some(child=>'gw5TargetMark' in child.dataset)).map(node=>node.textContent);
  assert.ok(names.includes('combat.unknownCombatant'));
  assert.equal(names.length,world.tokens.length);
  assert.ok(doc.querySelectorAll('span').some(node=>node.textContent==='activityGMApplies'));
  assert.equal(doc.querySelectorAll('button').filter(node=>node.textContent==='apply').length,2,'Only controlled targets can receive the result here.');
  assert.ok(doc.querySelectorAll('div').some(node=>node.dataset.documentKey==='token-enemy'),'A token without an actor is still a target.');
  assert.ok(!reads.includes('monster')&&!reads.includes(null),'The enemy sheet is never requested.');
});
