import test from 'node:test';
import assert from 'node:assert/strict';
import {characterSourceState,characterSourceEntries,createCharacterSources,mergeCharacterRules,SRD_SOURCE_EDITIONS} from '../character-sources.js';
import {createCatalog} from '../catalog.js';

const srd=Object.keys(SRD_SOURCE_EDITIONS)[0],systemId='gravewright.5e-srd';
const item=(id,type='race',data={})=>({id,name:'Synthetic '+id,type,data});
const pack=(id,items)=>({id,name:'Synthetic pack',systemId,version:1,entries:items.map(row=>({id:row.id,name:row.name,type:row.type,kind:'item',version:1}))});
const selected=ids=>({version:1,packIds:ids});
function fixture(packs,documents,rules=null){
  let state={packs},stored=rules,calls=[];
  const api={compendiums:{state:async()=>state,read:async request=>{calls.push(request);return request.ids?{entries:request.ids.map(id=>documents[id])}:documents[request.id];}}};
  const storage={table:{get:async()=>stored}},source=createCharacterSources({api,storage});
  return {api,source,calls,setRules(value){stored=value;},setState(value){state=value;},storage};
}

test('default is only the visible known SRD; names cannot opt third-party sources in',()=>{
  const origin=item('origin'),state={packs:[pack(srd,[origin]),{...pack('third-party',[origin]),name:'DnD 5e SRD',folder:['DnD 5e SRD']},{...pack('other',[origin]),systemId:'other'}]};
  const snapshot=characterSourceState(state,{});
  assert.deepEqual(snapshot.selectedIds,[srd]);assert.equal(snapshot.packs.length,2);
  assert.deepEqual(characterSourceEntries(snapshot,{types:['race'],edition:'2014'}).map(row=>row.packId),[srd]);
  assert.equal(characterSourceEntries(snapshot,{types:['race'],edition:'2024'}).length,0);
  for(const value of [selected([]),null,{},selected(['missing'])])assert.equal(characterSourceEntries(characterSourceState(state,{characterSources:value})).length,0);
});

test('index list filters types without reading bodies; only selected entries are read',async()=>{
  const origin=item('origin','race',{rulesEdition:'2024'}),spell=item('spell','spell'),hidden=item('hidden');
  const f=fixture([pack(srd,[hidden]),pack('module',[origin,spell])],{origin,spell,hidden},{revision:1,value:{edition:'2024',characterSources:selected(['module'])}});
  assert.deepEqual((await f.source.list({types:['race']})).map(row=>[row.id,row.packId]),[['origin','module']]);
  assert.equal(f.calls.length,0);
  await assert.rejects(f.source.read({packId:srd,id:'hidden'}),error=>error.code==='source_unavailable');
  assert.equal(f.calls.length,0);
  assert.equal((await f.source.read({packId:'module',id:'origin'},{edition:'2024'})).id,'origin');
  assert.deepEqual(f.calls,[{packId:'module',id:'origin'}]);
  await assert.rejects(f.source.read({packId:'module',id:'origin'},{edition:'2014'}),error=>error.code==='source_edition_mismatch');
});

test('saving rules preserves unrelated settings and distinguishes an empty source selection',()=>{
  const before={revision:8,value:{edition:'2014',optional:{flanking:true},unknown:['preserve'],characterSources:selected(['old'])}};
  const next=mergeCharacterRules(before,{edition:'2024',packIds:[]});
  assert.deepEqual(next,{edition:'2024',optional:{flanking:true},unknown:['preserve'],characterSources:selected([])});
  next.optional.flanking=false;assert.equal(before.value.optional.flanking,true);
});

test('changed source settings reject in-flight reads and explicit empty does not fall back',async()=>{
  const origin=item('origin'),f=fixture([pack(srd,[origin])],{origin});let finish,started;
  const reading=new Promise(resolve=>{started=resolve;});
  f.api.compendiums.read=()=>{started();return new Promise(resolve=>{finish=resolve;});};
  const result=f.source.read({packId:srd,id:'origin'});await reading;
  f.setRules({revision:1,value:{characterSources:selected([])}});finish(origin);
  await assert.rejects(result,error=>error.code==='source_changed');
  assert.deepEqual(await f.source.list(),[]);
});

test('grants changing in flight are detected even without an event',async()=>{
  const origin=item('origin'),f=fixture([pack(srd,[origin])],{origin});
  f.api.compendiums.read=async()=>{f.setState({packs:[]});return origin;};
  await assert.rejects(f.source.read({packId:srd,id:'origin'}),error=>error.code==='source_changed');
});

test('older initial reads cannot replace a newer settings save or compendium event',async()=>{
  const old=item('old'),current=item('current'),f=fixture([pack(srd,[old])],{old,current});let resolveState,resolveRules;
  f.api.compendiums.state=()=>new Promise(resolve=>{resolveState=resolve;});
  f.storage.table.get=()=>new Promise(resolve=>{resolveRules=resolve;});
  const pending=f.source.refresh();
  f.source.updateState({packs:[pack('new',[current])]});f.source.updateRules({revision:2,value:{characterSources:selected(['new'])}});
  resolveState({packs:[pack(srd,[old])]});resolveRules(null);await pending;
  assert.deepEqual(characterSourceEntries(f.source.snapshot).map(row=>row.id),['current']);
});

test('source signatures are order independent and disposal prevents late results',async()=>{
  const a=item('a'),b=item('b'),f=fixture([pack(srd,[a,b])],{a,b});await f.source.refresh();const revision=f.source.generation;
  f.setState({packs:[pack(srd,[b,a])]});await f.source.assertCurrent(revision);
  f.source.dispose();await assert.rejects(f.source.list(),error=>error.code==='cancelled');
});

test('filtered dependencies never read unselected packs and disabled level-up roots fail',async()=>{
  const root=item('root','class',{advancement:[{type:'ItemGrant',configuration:{items:[{id:'allowed'},{id:'forbidden'}]}}]}),allowed=item('allowed','feature'),forbidden=item('forbidden','feature');
  const f=fixture([pack(srd,[root,allowed]),pack('module',[forbidden])],{root,allowed,forbidden});
  const engine=createCatalog(f.api,systemId,{sources:f.source});
  const catalog=await engine.load({item:root,draft:{},operation:'drop'});
  assert(catalog.has('allowed'));assert(!catalog.has('forbidden'));assert.deepEqual(f.calls,[{packId:srd,ids:['allowed']}]);
  f.setRules({revision:1,value:{characterSources:selected([])}});
  await assert.rejects(engine.load({item:root,operation:'sync'}),error=>error.code==='source_unavailable');
  const removal=await engine.load({item:root,operation:'remove'});assert(removal.has('root'));assert(!removal.has('allowed'));
});

test('filtered catalog rejects a changed source during a dependency read and recovers',async()=>{
  const root=item('root','class',{advancement:[{type:'ItemGrant',configuration:{items:[{id:'benefit'}]}}]}),benefit=item('benefit','feature');
  const f=fixture([pack(srd,[root,benefit])],{root,benefit});let first=true;
  f.api.compendiums.read=async()=>{if(first){first=false;f.setRules({revision:1,value:{characterSources:selected([])}});}return {entries:[benefit]};};
  const engine=createCatalog(f.api,systemId,{sources:f.source});
  await assert.rejects(engine.load({item:root}),error=>error.code==='source_changed');
  f.setRules({revision:2,value:{characterSources:selected([srd])}});
  assert((await engine.load({item:root})).has('benefit'));
});

test('class resynchronization cannot reacquire disabled-source roots from ledger snapshots',async()=>{
  const root=item('root','class'),old=item('old','race'),f=fixture([pack(srd,[root]),pack('module',[old])],{root,old});
  const engine=createCatalog(f.api,systemId,{sources:f.source}),draft={advancementLedger:{parents:{old:{item:old}}}};
  await assert.rejects(engine.load({item:root,draft}),error=>error.code==='source_unavailable');
  assert.equal(f.calls.length,0);
  assert((await engine.load({item:old,draft,operation:'remove'})).has('old'));
});
