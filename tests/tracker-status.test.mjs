import test from 'node:test';
import assert from 'node:assert/strict';
import {mountTracker} from '../tracker.js';
import {fixture,error} from './combat-fixture.mjs';

// The tracker only needs ordinary tree, attribute and event operations. Keeping
// this DOM local lets the tests hold real controller requests without a browser.
class Element {
  constructor(doc,tag) {
    this.ownerDocument=doc;this.tagName=tag;this.children=[];this.dataset={};this.attributes={};
    this.style={};this.className='';this._text='';
    this.classList={add:(...names)=>{this.className=[...new Set([...this.className.split(' ').filter(Boolean),...names])].join(' ');},
      toggle:(name,on)=>{const names=new Set(this.className.split(' ').filter(Boolean));
        if(on??!names.has(name))names.add(name);else names.delete(name);this.className=[...names].join(' ');}};
  }
  get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
  set textContent(value){this._text=String(value);this.children=[];}
  get isConnected(){return this.tagName==='root'||!!this.parentElement?.isConnected;}
  append(...children){for(const child of children){child.remove();child.parentElement=this;this.children.push(child);}}
  insertBefore(child,before){child.remove();child.parentElement=this;this.children.splice(before?this.children.indexOf(before):this.children.length,0,child);return child;}
  replaceChildren(...children){for(const child of this.children)child.parentElement=null;this.children=[];this._text='';this.append(...children);}
  setAttribute(name,value){this.attributes[name]=String(value);}
  getAttribute(name){return this.attributes[name]??null;}
  addEventListener(){}
  contains(node){return node===this||this.children.some(child=>child.contains(node));}
  getClientRects(){return this.isConnected?[{}]:[];}
  remove(){if(this.parentElement){this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}}
}
function document() {
  const doc={activeElement:null};doc.createElement=tag=>new Element(doc,tag);
  doc.createTextNode=text=>{const node=new Element(doc,'text');node.textContent=text;return node;};
  doc.createElementNS=(namespace,tag)=>{const node=new Element(doc,tag);node.namespaceURI=namespace;return node;};
  return doc;
}
const nodes=root=>[root,...root.children.flatMap(nodes)];
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
async function until(predicate) {
  for(let count=0;count<200;count++){if(predicate())return;await new Promise(setImmediate);}
  assert.fail('The tracker did not reach the expected state.');
}
async function mount(value,options={}) {
  const client=value.client(options),doc=document(),root=doc.createElement('root'),abort=new AbortController(),events=new Map();
  const reads={combat:0,actors:0};
  const api={...client.api,
    combat:{...client.api.combat,state:async(...args)=>{reads.combat++;return client.api.combat.state(...args);}},
    actors:{...client.api.actors,state:async(...args)=>{reads.actors++;const result=await client.api.actors.state(...args);return {...result,is_gm:options.currentGM?.()??result.is_gm};}},
    i18n:{t:key=>key,onChange:()=>()=>{}},events:{on:(name,listener)=>{
    if(!events.has(name))events.set(name,new Set());events.get(name).add(listener);return ()=>events.get(name).delete(listener);
  }}};
  const dispose=await mountTracker({root,api,storage:client.storage,context:{sceneId:'scene'},signal:abort.signal},
    {compatibility:{...client.compatibility,current:{state:'absent'},subscribe:()=>()=>{}}});
  const find=action=>nodes(root).find(node=>node.dataset.gw5CombatAction===action);
  return {root,find,reads,dispose:()=>{abort.abort();dispose();},
    text:()=>root.textContent,alerts:()=>nodes(root).filter(node=>node.role==='alert'),
    busy:()=>nodes(root).some(node=>node.getAttribute('aria-busy')==='true'),
    click:action=>{const button=find(action);assert.ok(button,action);assert.equal(!!button.disabled,false,action);
      button.onclick({stopPropagation(){}});},
    emit:(name,payload)=>{for(const listener of events.get(name)||[])listener(payload);},
    subscriptions:()=>[...events.values()].reduce((count,listeners)=>count+listeners.size,0)};
}

test('local commands show contextual progress before and during shared updates without a retry button',async()=>{
  for(const [action,method,key] of [
    ['initiative/roll-all','roll','combat.progressInitiative'],
    ['turn/next','nextTurn','combat.progressTurn'],
    ['round/next','nextRound','combat.progressRound'],
    ['start','start','combat.progressStart'],
    ['end','stop','combat.progressStop'],
  ]) {
    const value=fixture(),gate=deferred(),entered=deferred();
    if(action==='start')value.native.active=false;
    let once=true;
    value.hooks.beforeNative=async call=>{if(once&&call.method===method){once=false;entered.resolve();await gate.promise;}};
    const panel=await mount(value);
    try {
      panel.click(action);
      assert.ok(panel.text().includes(key));assert.equal(panel.find('retry'),undefined);
      await entered.promise;panel.emit('combat.changed');
      await until(()=>panel.busy()&&panel.text().includes(key));
      assert.equal(panel.text().includes('combat.pending'),false);assert.equal(panel.find('retry'),undefined);
      assert.equal(panel.alerts().length,0);
      gate.resolve();await until(()=>!panel.busy());
      assert.equal(value.public().operation??null,null);assert.equal(value.public().stopping??null,null);
      assert.equal(panel.text().includes(key),false);assert.equal(panel.alerts().length,0);
    } finally {gate.resolve();panel.dispose();}
  }
});

test('authorized events reuse projected state and identical renders preserve controls',async()=>{
  const value=fixture(),panel=await mount(value);
  try {
    const first=panel.find('initiative/roll-all'),before={...panel.reads};
    const actors=await value.client().api.actors.state();
    panel.emit('actors.changed',actors);
    panel.emit('combat.changed',{sceneId:'scene',state:structuredClone(value.native)});
    for(let index=0;index<10;index++)await new Promise(setImmediate);
    assert.deepEqual(panel.reads,before,'Both authorized domain payloads replace duplicate HTTP reads.');
    assert.equal(panel.find('initiative/roll-all'),first,'An unchanged projection does not replace focused controls.');
    panel.emit('combat.changed',{sceneId:'another-scene',state:{...structuredClone(value.native),sceneId:'another-scene'}});
    for(let index=0;index<5;index++)await new Promise(setImmediate);
    assert.deepEqual(panel.reads,before,'A different scene cannot refresh this tracker.');
  } finally {panel.dispose();}
});

test('a turn replaces only the combatants it changes and keeps every other control',async()=>{
  const entries=['linked','enemy','snapshot'].map((id,index)=>({id,actor_id:id==='enemy'?'monster':'hero',token_id:id,name:id,initiative:20-index,is_current:index===0}));
  const value=fixture({entries}),panel=await mount(value);
  const row=id=>nodes(panel.root).find(node=>node.dataset.gw5CombatantId===id),part=name=>nodes(panel.root).find(node=>node.className.split(' ').includes(name));
  try {
    const kept={next:panel.find('turn/next'),list:part('gw-combat-list'),snapshot:row('snapshot')},first=row('linked');
    value.hooks.beforeNative=()=>{for(const [index,entry]of value.native.combatants.entries())entry.is_current=index===1;};
    panel.click('turn/next');
    assert.equal(panel.find('turn/next'),kept.next);assert.equal(kept.next.disabled,true,'Controls stay in place and wait.');
    await until(()=>!panel.busy());
    assert.equal(kept.next.disabled,false);assert.equal(part('gw-combat-list'),kept.list);assert.equal(row('snapshot'),kept.snapshot);
    assert.notEqual(row('linked'),first);assert.ok(row('enemy').className.includes('is-current'));
  } finally {panel.dispose();}
});

test('the toolbar offers what applies to the encounter, with turns between rounds',async()=>{
  const value=fixture();value.native.active=false;const panel=await mount(value);
  const main=()=>nodes(panel.root).find(node=>node.className==='gw-combat-toolbar').children.map(node=>node.dataset.gw5CombatAction);
  try {
    assert.deepEqual(main(),['start']);
    panel.click('start');await until(()=>!panel.busy());
    assert.deepEqual(main(),['round/previous','turn/previous','turn/next','round/next','pause','end']);
    panel.click('pause');await until(()=>!panel.busy());
    assert.deepEqual(main().slice(-2),['resume','end']);assert.equal(panel.find('turn/next').disabled,true);
    panel.click('end');await until(()=>!panel.busy());assert.deepEqual(main(),['start']);
    for(const action of ['initiative/roll-all','initiative/roll-npcs','initiative/roll-missing','combatants/add','initiative/configure'])assert.ok(panel.find(action),action);
  } finally {panel.dispose();}
});

test('a command coalesces event bursts without competing display reads and observes the final change',async()=>{
  const quietValue=fixture(),quiet=await mount(quietValue),quietBefore={...quiet.reads};
  quiet.click('initiative/roll-all');await until(()=>!quiet.busy());
  const quietReads={combat:quiet.reads.combat-quietBefore.combat,actors:quiet.reads.actors-quietBefore.actors};quiet.dispose();
  const value=fixture(),gate=deferred(),entered=deferred();let once=true;
  value.hooks.beforeNative=async call=>{if(once&&call.domain==='dice'){once=false;entered.resolve();await gate.promise;}};
  const panel=await mount(value);
  try {
    const initial={...panel.reads};
    panel.click('initiative/roll-all');await entered.promise;const before={...panel.reads};
    for(let index=0;index<20;index++)panel.emit('combat.changed',{sceneId:'scene',state:structuredClone(value.native)});
    panel.emit('actors.changed',await value.client().api.actors.state());
    for(let index=0;index<10;index++)await new Promise(setImmediate);
    assert.deepEqual(panel.reads,before,'Local journal work owns controller reads while busy.');
    gate.resolve();await until(()=>!panel.busy());
    for(let index=0;index<10;index++)await new Promise(setImmediate);
    assert.equal(value.count('dice','roll'),2);assert.equal(value.public().operation,null);
    assert.equal(panel.reads.combat-initial.combat,quietReads.combat+1,'The entire burst adds only one display refresh to normal command reads.');
    assert.equal(panel.reads.actors-initial.actors,quietReads.actors+1,'The final display refresh revalidates permissions after the command.');
  } finally {gate.resolve();panel.dispose();}
});

test('an older actor event cache cannot restore GM controls after a command revalidates revoked access',async()=>{
  const value=fixture();let gm=true;const panel=await mount(value,{currentGM:()=>gm});
  try {
    panel.emit('actors.changed',await value.client().api.actors.state());
    panel.emit('combat.changed',{sceneId:'scene',state:structuredClone(value.native)});
    for(let index=0;index<10;index++)await new Promise(setImmediate);
    assert.ok(panel.find('initiative/roll-all'));
    gm=false;panel.click('turn/next');await until(()=>!panel.busy());
    assert.equal(panel.find('initiative/roll-all'),undefined);
    panel.emit('combat.changed',{sceneId:'scene',state:structuredClone(value.native)});
    for(let index=0;index<10;index++)await new Promise(setImmediate);
    assert.equal(panel.find('initiative/roll-all'),undefined);
    assert.equal(value.count('combat','nextTurn'),0);
  } finally {panel.dispose();}
});

test('a real failed initiative keeps an enabled owner retry and hides it during recovery',async()=>{
  const value=fixture();let once=true;
  value.hooks.beforeNative=call=>{if(once&&call.domain==='dice'){once=false;throw error('network');}};
  const panel=await mount(value);
  try {
    panel.click('initiative/roll-all');
    await until(()=>!panel.busy()&&panel.alerts().length===1);
    assert.ok(panel.text().includes('combat.pending'));assert.ok(value.public().operation);
    assert.equal(panel.find('retry').disabled,false);
    panel.click('retry');assert.equal(panel.find('retry'),undefined);
    assert.ok(panel.text().includes('combat.progressInitiative'));
    await until(()=>!panel.busy()&&value.public().operation===null);
    assert.equal(panel.alerts().length,0);assert.equal(panel.find('retry'),undefined);
    assert.equal(value.count('dice','roll'),2);
  } finally {panel.dispose();}
});

test('a remounted owner can resume while other GMs and players see neutral shared progress',async()=>{
  const value=fixture();let once=true;
  value.hooks.afterNative=call=>{if(once&&call.domain==='dice'){once=false;throw error('network');}};
  await assert.rejects(value.controller().rollInitiative('all'),{code:'network'});
  const owner=await mount(value),observer=await mount(value,{user:'other-gm'}),player=await mount(value,{user:'player',gm:false});
  try {
    for(const panel of [owner,observer,player]) {
      assert.ok(panel.text().includes('combat.progressInitiative'));
      assert.equal(panel.text().includes('combat.pending'),false);assert.equal(panel.alerts().length,0);
    }
    assert.equal(owner.find('retry').disabled,false);assert.equal(owner.find('retry').title,'combat.resumePending');
    assert.equal(observer.find('retry'),undefined);assert.equal(player.find('retry'),undefined);
    owner.click('retry');await until(()=>!owner.busy()&&value.public().operation===null);
    observer.emit('combat.changed');player.emit('combat.changed');
    await until(()=>!observer.text().includes('combat.progressInitiative')&&!player.text().includes('combat.progressInitiative'));
    assert.equal(value.count('dice','roll'),2,'The accepted first roll is recovered, not rolled again.');
  } finally {for(const panel of [owner,observer,player])panel.dispose();}
  assert.equal(owner.root.children.length,0);assert.equal(owner.subscriptions(),0);
});

test('a masked combatant is named as unknown in the list, header and labels',async()=>{
  const value=fixture({entries:[
    {id:'linked',actor_id:'hero',token_id:'linked',name:'Hero',initiative:20,is_next:true},
    {id:'enemy',actor_id:null,token_id:'enemy',name:'',initiative:10,is_current:true}]});
  value.native.current_name='';value.native.next_name='Hero';
  const panel=await mount(value,{user:'player',gm:false});
  try {
    const named=nodes(panel.root).filter(node=>node.className.includes('gw-combat-combatant__name')).map(node=>node.textContent);
    assert.deepEqual(named,['Hero','combat.unknownCombatant']);
    assert.equal(nodes(panel.root).find(node=>node.className==='gw-combat-header__current').textContent,'combat.unknownCombatant');
    assert.equal(nodes(panel.root).some(node=>node.dataset.gw5CombatMenu==='enemy'),false,'An unreadable combatant has no sheet action.');
  } finally {panel.dispose();}
});

test('table storage is checked every 60 seconds instead of every 2, and on demand while a command runs elsewhere',async t=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  const settle=async()=>{for(let count=0;count<30;count++)await new Promise(setImmediate);};
  const value=fixture();let reads=0;
  const panel=await mount(value);
  try {
    value.hooks.storage=call=>{if(call.method==='get'&&call.scope==='table')reads++;};
    t.mock.timers.tick(59999);await settle();assert.equal(reads,0,'No idle reading between checks.');
    t.mock.timers.tick(1);await settle();assert.equal(reads,1);
    // The host repeats combat.changed after a reconnection.
    panel.emit('combat.changed',{sceneId:'scene',state:structuredClone(value.native)});await settle();
    assert.equal(reads,2);
    const table=value.maps.table,key='combat.scene.scene',busy={schemaVersion:1,paused:false,completed:[],operation:{id:'other',owner:'other',kind:'native-nextTurn'}};
    table.set(key,{value:busy,revision:'900'});
    panel.emit('combat.changed',{sceneId:'scene',state:structuredClone(value.native)});await settle();
    assert.ok(panel.text().includes('combat.progressTurn'));
    table.set(key,{value:{...busy,operation:null},revision:'901'});
    t.mock.timers.tick(1000);await settle();
    assert.equal(panel.text().includes('combat.progressTurn'),false,'The finished command clears without waiting a minute.');
    const quiet=reads;t.mock.timers.tick(50000);await settle();assert.equal(reads,quiet);
  } finally {panel.dispose();}
});
