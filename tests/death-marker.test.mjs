import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeathMarkers,isDead} from '../death-marker.js';

function table() {
  const record=new Map();let revision=0;
  const storage={table:{
    get:async key=>structuredClone(record.get(key)||null),
    set:async(key,value,{expectedRevision}={})=>{
      if((record.get(key)?.revision??null)!==expectedRevision)throw Object.assign(new Error('conflict'),{code:'conflict'});
      const saved={value:structuredClone(value),revision:String(++revision)};record.set(key,saved);return structuredClone(saved);
    }}};
  const tokens=[],sheets=new Map(),calls=[];
  const api={actors:{sheet:async(id,{tokenId})=>structuredClone(sheets.get(tokenId))},
    tokens:{state:async()=>({tokens:structuredClone(tokens)}),deathMarker:{
      set:async ids=>{calls.push(['set',...ids]);for(const token of tokens)if(ids.includes(token.id))token.deathMarker={};},
      clear:async ids=>{calls.push(['clear',...ids]);for(const token of tokens)if(ids.includes(token.id))token.deathMarker=null;}}}};
  const add=(id,type,value,data={})=>{
    tokens.push({id,actorId:`a-${id}`,actorType:type,systemId:'gravewright.5e-srd',version:1,deathMarker:null,bars:{bar_1:{value,max:10}}});
    sheets.set(id,{type,data:{bars:{bar_1:{value,max:10}},...data}});
  };
  const change=(id,value,data={})=>{
    const token=tokens.find(row=>row.id===id);token.version++;token.bars.bar_1.value=value;
    sheets.get(id).data={...sheets.get(id).data,...data,bars:{bar_1:{value,max:10}}};
  };
  // A new controller is what a page reload creates.
  const open=()=>createDeathMarkers({api,storage,sceneId:'scene'});
  return {open,add,change,calls,tokens,run:markers=>markers.tokens(structuredClone(tokens)),
    marked:id=>!!tokens.find(row=>row.id===id).deathMarker};
}

test('a monster at 0 hit points is marked and healing removes the marker',async()=>{
  const value=table(),markers=value.open();value.add('goblin','monster',7);
  await value.run(markers);assert.deepEqual(value.calls,[]);
  value.change('goblin',0);await value.run(markers);assert.equal(value.marked('goblin'),true);
  await value.run(markers);assert.equal(value.calls.length,1,'The same death is written once.');
  value.change('goblin',3);await value.run(markers);assert.equal(value.marked('goblin'),false);
});

test('a character at 0 hit points is only marked after three failures or instant death',async()=>{
  const value=table(),markers=value.open();value.add('hero','character',0,{death:{unconscious:true,fail:2}});
  await value.run(markers);assert.equal(value.marked('hero'),false);
  value.change('hero',0,{death:{unconscious:true,fail:3,dead:true}});await value.run(markers);
  assert.equal(value.marked('hero'),true);
  value.change('hero',0,{death:{unconscious:true,fail:0,dead:false}});await value.run(markers);
  assert.equal(value.marked('hero'),false,'Revival to an unconscious state removes the marker.');
});

test('a marker the GM removes returns only with a new death, also after a reload',async()=>{
  const value=table();value.add('orc','monster',0);
  await value.run(value.open());assert.equal(value.marked('orc'),true);
  value.tokens[0].deathMarker=null;value.tokens[0].version++;
  await value.run(value.open());assert.equal(value.marked('orc'),false);
  const markers=value.open();value.change('orc',4);await value.run(markers);
  value.change('orc',0);await value.run(markers);assert.equal(value.marked('orc'),true);
});

test('a marker placed by the GM on a living creature stays',async()=>{
  const value=table();value.add('statue','monster',9);value.tokens[0].deathMarker={};
  await value.run(value.open());assert.equal(value.marked('statue'),true);assert.deepEqual(value.calls,[]);
});

test('a third failed save without a hit point change is noticed through the actor index',async()=>{
  const value=table(),markers=value.open();value.add('hero','character',0,{death:{fail:2,unconscious:true}});
  await markers.actors({actors:[{id:'a-hero',sheetVersion:1}]});await value.run(markers);
  assert.equal(value.marked('hero'),false);
  value.tokens[0].version--;value.change('hero',0,{death:{fail:3,dead:true}});
  await markers.actors({actors:[{id:'a-hero',sheetVersion:2}]});assert.equal(value.marked('hero'),true);
});

test('a monster that makes death saves follows the character rule',()=>{
  const data={bars:{bar_1:{value:0,max:10}},deathSavesEnabled:true,death:{fail:1}};
  assert.equal(isDead(data,'monster'),false);
  assert.equal(isDead({...data,death:{fail:3}},'monster'),true);
  assert.equal(isDead({...data,deathSavesEnabled:undefined},'monster'),true);
});
