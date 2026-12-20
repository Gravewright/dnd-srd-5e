import test from 'node:test';
import assert from 'node:assert/strict';
import {ABILITIES} from '../rules.js';
import {STANDARD_ARRAY,ABILITY_METHODS,POINT_BUY_BUDGET,POINT_BUY_COSTS,validateAbilityScores,pointBuyRemaining,assignAbilityScores,createAbilityRoll} from '../character-abilities.js';

const allocation=values=>Object.fromEntries(ABILITIES.map((id,index)=>[id,values[index]]));
const standard=allocation(STANDARD_ARRAY);

test('standard scores allow reassignment, require the exact six values, and reject malformed input',()=>{
  assert.deepEqual(ABILITY_METHODS,['standard','rolled','manual','pointBuy']);
  assert.equal(validateAbilityScores(standard),standard);
  assert.doesNotThrow(()=>validateAbilityScores(allocation([...STANDARD_ARRAY].reverse())));
  for(const scores of [null,[],STANDARD_ARRAY,{str:15},{...standard,luck:1},{...standard,cha:'8'},{...standard,cha:10},{...standard,con:13.5},{...standard,dex:NaN}]){
    assert.throws(()=>validateAbilityScores(scores),{code:'builder_invalid_scores'});
  }
  assert.throws(()=>validateAbilityScores(standard,{method:'unknown'}),{code:'builder_invalid_ability_method'});
});

test('manual scores accept custom and repeated values within the builder bounds',()=>{
  assert.doesNotThrow(()=>validateAbilityScores(allocation([1,30,16,16,16,16]),{method:'manual'}));
  for(const scores of [{},allocation([0,10,10,10,10,10]),allocation([31,10,10,10,10,10]),allocation([10.5,10,10,10,10,10]),allocation(['10',10,10,10,10,10])]){
    assert.throws(()=>validateAbilityScores(scores,{method:'manual'}),{code:'builder_invalid_manual_scores'});
  }
});

test('rolled allocation preserves every rolled value, including repeated totals',()=>{
  const rolledScores=[18,3,12,12,9,9],scores=allocation([9,12,18,9,3,12]);
  assert.doesNotThrow(()=>validateAbilityScores(scores,{method:'rolled',rolledScores}));
  assert.throws(()=>validateAbilityScores({...scores,str:10},{method:'rolled',rolledScores}),{code:'builder_invalid_rolled_scores'});
  assert.throws(()=>validateAbilityScores(allocation([18,3,12,12,12,9]),{method:'rolled',rolledScores}),{code:'builder_invalid_rolled_scores'});
  for(const values of [undefined,[],[18,3,12,12,9],[18,2,12,12,9,9],[19,3,12,12,9,9],[18,3,12.5,12,9,9],[18,3,'12',12,9,9]]){
    assert.throws(()=>validateAbilityScores(scores,{method:'rolled',rolledScores:values}),{code:'builder_roll_required'});
  }
  for(const scores of [null,{},allocation([null,null,null,null,null,null])]){
    assert.throws(()=>validateAbilityScores(scores,{method:'rolled',rolledScores:[]}),{code:'builder_roll_required'});
    assert.throws(()=>validateAbilityScores(scores,{method:'rolled',rolledScores}),{code:'builder_invalid_rolled_scores'});
  }
  assert.throws(()=>validateAbilityScores(scores,{method:'rolled',rolledScores:Array(6)}),{code:'builder_roll_required'});
});

test('point buy accounts for expensive scores and accepts only exactly 27 spent points',()=>{
  assert.equal(POINT_BUY_BUDGET,27);assert.deepEqual(POINT_BUY_COSTS,{8:0,9:1,10:2,11:3,12:4,13:5,14:7,15:9});
  for(const values of [[15,15,15,8,8,8],[15,14,13,12,10,8],[13,13,13,12,12,12]]){
    const scores=allocation(values);assert.equal(pointBuyRemaining(scores),0);
    assert.doesNotThrow(()=>validateAbilityScores(scores,{method:'pointBuy'}));
  }
  assert.equal(pointBuyRemaining(allocation([8,8,8,8,8,8])),27);
  assert.equal(pointBuyRemaining(allocation([15,15,15,15,15,15])),-27);
  for(const values of [[8,8,8,8,8,8],[15,15,15,15,15,15],[15,14,13,12,9,8]]){
    assert.throws(()=>validateAbilityScores(allocation(values),{method:'pointBuy'}),{code:'builder_point_buy_remaining'});
  }
});

test('point buy rejects out of range, fractional, missing or string scores',()=>{
  for(const scores of [null,{},allocation([7,8,8,8,8,8]),allocation([16,8,8,8,8,8]),allocation([8.5,8,8,8,8,8]),allocation(['8',8,8,8,8,8])]){
    assert.equal(pointBuyRemaining(scores),null);
    assert.throws(()=>validateAbilityScores(scores,{method:'pointBuy'}),{code:'builder_invalid_point_buy_scores'});
  }
});

test('assignment clones existing data and preserves unrelated ability metadata',()=>{
  const draft={name:'Synthetic character',abilities:{str:{score:10,note:'Keep this'},con:{score:10}},notes:'Original'},before=structuredClone(draft);
  const assigned=assignAbilityScores(draft,allocation([20,20,20,20,20,20]),{method:'manual'});
  assert.equal(assigned.abilities.str.score,20);assert.equal(assigned.abilities.str.note,'Keep this');
  assert.deepEqual(draft,before);assert.equal(assigned.notes,'Original');
  assert.throws(()=>assignAbilityScores(draft,allocation([8,8,8,8,8,8]),{method:'pointBuy'}),{code:'builder_point_buy_remaining'});
  assert.deepEqual(draft,before);
});

test('native ability rolls use six sequential 4d6kh3 requests and coalesce concurrent clicks',async()=>{
  const values=[3,12,18,9,9,12],requests=[];let sequence=0,active=0;
  const roll=createAbilityRoll({newRequestId:()=>`request-${++sequence}`,roll:async request=>{
    requests.push(request);assert.equal(active++,0);await Promise.resolve();active--;return values[requests.length-1];
  }});
  const first=roll();assert.equal(roll(),first);assert.deepEqual(await first,values);
  assert.equal(requests.length,6);assert.equal(new Set(requests.map(request=>request.requestId)).size,6);
  assert.ok(requests.every(request=>request.expression==='4d6kh3'));
});

test('a failed roll resumes partial results and retries the same logical request',async()=>{
  let sequence=0,failed=false;const requests=[];
  const roll=createAbilityRoll({newRequestId:()=>`request-${++sequence}`,roll:async request=>{
    requests.push(request);if(request.requestId==='request-3'&&!failed){failed=true;throw new Error('Disconnected');}
    return 9+Number(request.requestId.split('-')[1]);
  }});
  await assert.rejects(roll(),/Disconnected/);assert.equal(requests.length,3);
  assert.deepEqual(await roll(),[10,11,12,13,14,15]);
  assert.deepEqual(requests.map(request=>request.requestId),['request-1','request-2','request-3','request-3','request-4','request-5','request-6']);
});

test('a successful full set permits a fresh set and exposes no mutable internal results',async()=>{
  let sequence=0;const requests=[];
  const roll=createAbilityRoll({newRequestId:()=>`request-${++sequence}`,roll:async request=>{requests.push(request);return 12;}});
  const first=await roll();first[0]=30;
  assert.deepEqual(await roll(),[12,12,12,12,12,12]);
  assert.equal(requests.length,12);assert.equal(new Set(requests.map(request=>request.requestId)).size,12);
});

test('invalid native values never produce an array and retry their receipt',async()=>{
  for(const invalid of [2,19,4.5,'12',NaN,null,undefined]){
    let sequence=0,failed=false;const requests=[];
    const roll=createAbilityRoll({newRequestId:()=>`request-${++sequence}`,roll:async request=>{
      requests.push(request);if(!failed){failed=true;return invalid;}return 12;
    }});
    await assert.rejects(roll(),{code:'builder_invalid_ability_roll'});
    assert.deepEqual(await roll(),[12,12,12,12,12,12]);assert.equal(requests[0].requestId,requests[1].requestId);
  }
  await assert.rejects(createAbilityRoll({})(),{code:'builder_ability_roll_unavailable'});
});

test('cancellation ignores late native results, stops further requests and never starts another set',async()=>{
  const controller=new AbortController();let finish,calls=0;
  const roll=createAbilityRoll({signal:controller.signal,roll:request=>{
    assert.equal(request.signal,controller.signal);calls++;return new Promise(resolve=>{finish=resolve;});
  }});
  const pending=roll();await Promise.resolve();controller.abort();finish(12);
  assert.equal(await pending,null);assert.equal(await roll(),null);assert.equal(calls,1);
});

test('cancellation during a failed native request also discards partial results',async()=>{
  const controller=new AbortController();let fail,calls=0;
  const roll=createAbilityRoll({signal:controller.signal,roll:()=>{
    if(++calls===1)return Promise.resolve(12);return new Promise((resolve,reject)=>{fail=reject;});
  }});
  const pending=roll();await Promise.resolve();await Promise.resolve();controller.abort();fail(new Error('Aborted'));
  assert.equal(await pending,null);assert.equal(calls,2);
});
