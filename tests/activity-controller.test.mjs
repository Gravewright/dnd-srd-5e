import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,error} from './combat-fixture.mjs';
import {createActivityController} from '../activity-controller.js';

const source={actorId:'hero',tokenId:'linked',sceneId:'scene'},target={actorId:'monster',tokenId:'enemy',sceneId:'scene'};
const spell={id:'practice',name:'Practice magic',data:{level:1,damage:'1d6',damage_type:'fire',resolution:'save_dex'}};
function setup(extra={}) {
  const world=fixture({data:{hero:{spells:[structuredClone(spell)],slots:{l1:{value:3,max:3}},spell:{mod:3},prof:2},monster:{saves:{dex:{mod:2}},...extra}}});
  const client=world.client();const controller=()=>createActivityController(client);
  return {world,client,controller,prepare:()=>controller().prepare({source,collection:'spells',itemId:'practice',options:{slotLevel:1}})};
}
test('cost is paid once across controller lifetimes and rolls write no source sheet',async()=>{
  const {world,controller,prepare}=setup(),action=await prepare();
  await controller().use(action.id);await controller().use(action.id);
  await controller().roll(action.id,'damage');await controller().roll(action.id,'damage');
  assert.equal(world.docs.get('hero').data.slots.l1.value,2);
  assert.equal(world.count('actors','saveSheet'),1);assert.equal(world.count('dice','roll'),1);
  assert.equal(world.maps.table.size,0);
});
test('lost native and checkpoint replies reuse exact payload and UUID without repeating costs',async()=>{
  for(const mode of ['native','checkpoint']) {
    const {world,controller,prepare}=setup(),action=await prepare();let once=true;
    if(mode==='native')world.hooks.afterNative=call=>{if(once&&call.domain==='actors'){once=false;throw error('network');}};
    else world.hooks.storage=call=>{if(once&&call.when==='before'&&call.key.endsWith('.use')&&call.value.done){once=false;throw error('quota');}};
    await assert.rejects(controller().use(action.id),{code:mode==='native'?'network':'quota'});
    await controller().use(action.id);
    const writes=world.calls.filter(call=>call.domain==='actors');
    assert.equal(writes.length,2);assert.equal(writes[0].requestId,writes[1].requestId);assert.deepEqual(writes[0].payload,writes[1].payload);
    assert.equal(world.docs.get('hero').data.slots.l1.value,2);
  }
});
test('native CAS rejection preserves competing edits, requires retry and rebuilds from fresh data',async()=>{
  const {world,controller,prepare}=setup(),action=await prepare();let once=true;
  world.hooks.beforeNative=call=>{if(once&&call.domain==='actors'){once=false;world.edit('hero',data=>{data.slots.l1.value=1;data.notes='A concurrent edit';});}};
  await assert.rejects(controller().use(action.id),{code:'conflict'});
  assert.equal(world.count('actors','saveSheet'),0);assert.equal(world.docs.get('hero').data.slots.l1.value,1);
  await controller().use(action.id);
  assert.equal(world.docs.get('hero').data.slots.l1.value,0);assert.equal(world.docs.get('hero').data.notes,'A concurrent edit');
  assert.notEqual(world.calls[0].requestId,world.calls[1].requestId);
});
test('linked tokens share application receipts while independent tokens remain distinct',async()=>{
  const {world,controller,prepare}=setup(),action=await prepare();
  await controller().roll(action.id,'damage');
  await controller().apply(action.id,source);
  await controller().apply(action.id,{actorId:'hero'});
  await controller().apply(action.id,{...source,tokenId:'snapshot'});
  assert.equal(world.docs.get('hero').data.bars.bar_1.value,16);assert.equal(world.docs.get('snapshot').data.bars.bar_1.value,16);
  assert.equal(world.count('actors','saveSheet'),3);
});
test('explicit half damage is applied before typed resistance and never duplicated',async()=>{
  const {world,controller,prepare}=setup({damageTraits:{resistances:['fire']}}),action=await prepare();
  world.docs.get('monster').data.resistances=['fire'];
  await controller().roll(action.id,'damage');
  await controller().apply(action.id,target,{multiplier:0.5});
  await controller().apply(action.id,target,{multiplier:1});
  assert.equal(world.docs.get('monster').data.bars.bar_1.value,19);
});
test('saving throws respect automatic failure and hidden target visibility',async()=>{
  const {world,controller,prepare}=setup(),action=await prepare();world.tokens.find(row=>row.id==='enemy').hidden=true;
  const result=await controller().roll(action.id,'save',{target});
  assert.equal(result.dc,13);assert.equal(result.success,false);
  assert.equal(world.calls.find(call=>call.domain==='dice').payload.visibility,'gm');
  world.tokens.find(row=>row.id==='snapshot').conditions=[{status:'paralyzed'}];
  const automatic=await controller().roll(action.id,'save',{target:{...source,tokenId:'snapshot'}});
  assert.equal(automatic.automaticFailure,true);assert.equal(world.count('dice','roll'),1);
  assert.equal(world.docs.get('snapshot').data.conditions,undefined,'Token conditions never become persistent actor conditions.');
});
test('native conditions affect typed damage and block resource consumption without polluting actor data',async()=>{
  const {world,controller,prepare}=setup(),action=await prepare();
  world.tokens.find(row=>row.id==='linked').conditions=[{status:'stunned'}];
  await assert.rejects(controller().use(action.id),{code:'incapacitated'});
  assert.equal(world.docs.get('hero').data.slots.l1.value,3);
  world.tokens.find(row=>row.id==='linked').conditions=[];
  await controller().roll(action.id,'damage');
  world.tokens.find(row=>row.id==='enemy').conditions=[{status:'petrified'}];
  await controller().apply(action.id,target);
  assert.equal(world.docs.get('monster').data.bars.bar_1.value,18);
  assert.equal(world.docs.get('monster').data.conditions,undefined);
});
test('lost application response preserves the frozen HP update despite subsequent actor edits',async()=>{
  const {world,controller,prepare}=setup(),action=await prepare();await controller().roll(action.id,'damage');let once=true;
  world.hooks.afterNative=call=>{if(once&&call.domain==='actors'){once=false;throw error('network');}};
  await assert.rejects(controller().apply(action.id,target),{code:'network'});
  world.edit('monster',data=>{data.bars.bar_1.value=10;});
  await controller().apply(action.id,target);
  assert.equal(world.docs.get('monster').data.bars.bar_1.value,10);
  assert.equal(world.count('actors','saveSheet'),2);
});
test('fresh authorization rejects source costs, target rolls and target application',async()=>{
  const {world,controller,prepare}=setup(),action=await prepare();await controller().roll(action.id,'damage');
  world.hooks.canEdit=false;
  await assert.rejects(controller().apply(action.id,target),{code:'permission_denied'});
  await assert.rejects(controller().roll(action.id,'save',{target}),{code:'permission_denied'});
  assert.equal(world.docs.get('monster').data.bars.bar_1.value,20);
});
test('free weapon use does not save a sheet or repeat a lost dice result',async()=>{
  const {world,controller}=setup();world.docs.get('hero').data.weapons=[{id:'weapon',name:'Practice',data:{damage:'1d6'}}];
  const action=await controller().prepare({source,collection:'weapons',itemId:'weapon'});let once=true;
  world.hooks.afterNative=call=>{if(once&&call.domain==='dice'){once=false;throw error('network');}};
  await assert.rejects(controller().roll(action.id,'attack'),{code:'network'});
  await controller().roll(action.id,'attack');
  assert.equal(world.count('actors','saveSheet'),0);assert.equal(world.count('dice','roll'),1);
});
test('critical damage selection survives a lost response and cannot change during retry',async()=>{
  const {world,controller,prepare}=setup(),action=await prepare();let once=true;
  world.hooks.afterNative=call=>{if(once&&call.domain==='dice'){once=false;throw error('network');}};
  await assert.rejects(controller().roll(action.id,'damage',{options:{critical:true}}),{code:'network'});
  const result=await controller().roll(action.id,'damage',{options:{critical:false}});
  assert.equal(result.critical,true);assert.match(result.expression,/2d6/);
  assert.equal((await controller().results(action.id)).damage.critical,true);
  assert.equal(world.count('dice','roll'),1);
});
test('a damage profile that forbids critical dice retains noncritical application metadata',async()=>{
  const {world,controller}=setup();
  world.docs.get('hero').data.spells[0].data.formulaProfile={version:1,kind:'damage',base:{dice:[{number:1,faces:6}]},critical:false};
  const action=await controller().prepare({source,collection:'spells',itemId:'practice'});
  const result=await controller().roll(action.id,'damage',{options:{critical:true}});
  assert.equal(result.critical,false);assert.match(result.expression,/1d6/);
});
test('history index failure after a completed roll is repaired without rolling again',async()=>{
  const {world,client,controller,prepare}=setup(),action=await prepare(),nativeRoll=client.api.dice.roll;
  client.api.dice.roll=async(expression,options,receipt)=>({...await nativeRoll(expression,options,receipt),id:receipt.requestId});
  let once=true;world.hooks.storage=call=>{if(once&&call.when==='before'&&call.key==='activities.index'&&call.value.some(row=>row.messageIds?.length)){once=false;throw error('quota');}};
  await assert.rejects(controller().roll(action.id,'damage'),{code:'quota'});
  assert.equal((await controller().history()).entries[0].messageIds.length,0);
  const result=await controller().roll(action.id,'damage');
  assert.deepEqual((await controller().history()).entries[0].messageIds,[result.message.id]);
  assert.equal(world.count('dice','roll'),1);assert.equal(world.count('actors','saveSheet'),1);
});
test('older string-only history is loaded by the requested page instead of fetching every journal',async()=>{
  const {world,client,controller,prepare}=setup(),actions=[];
  for(let count=0;count<45;count++)actions.push(await prepare());
  const index=await client.storage.user.get('activities.index');
  await client.storage.user.set('activities.index',actions.map(action=>action.id),{expectedRevision:index.revision});
  let reads=0;world.hooks.storage=call=>{if(call.method==='get')reads++;};
  const last=await controller().history({offset:40,limit:20});
  assert.equal(reads,6);assert.equal(last.entries.length,5);assert.equal(last.total,45);
  reads=0;const compact=await controller().history({limit:100,includeLegacy:false});
  assert.equal(reads,1);assert.equal(compact.entries.length,45);assert.equal(compact.entries.every(row=>row.legacy),true);
});
