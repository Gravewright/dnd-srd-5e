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

test('the six scores are one native request, and concurrent clicks share it',async()=>{
  const values=[3,12,18,9,9,12],requests=[];let sequence=0;
  const roll=createAbilityRoll({newRequestId:()=>`request-${++sequence}`,roll:async request=>{requests.push(request);await Promise.resolve();return values;}});
  const first=roll();assert.equal(roll(),first);assert.deepEqual(await first,values);
  assert.deepEqual(requests.map(({expression,repeat,requestId})=>({expression,repeat,requestId})),[{expression:'4d6kh3',repeat:6,requestId:'request-1'}]);
});

test('a failed roll retries the same logical request',async()=>{
  let sequence=0;const requests=[];
  const roll=createAbilityRoll({newRequestId:()=>`request-${++sequence}`,roll:async request=>{requests.push(request.requestId);if(requests.length===1)throw new Error('Disconnected');return [10,11,12,13,14,15];}});
  await assert.rejects(roll(),/Disconnected/);assert.deepEqual(await roll(),[10,11,12,13,14,15]);
  assert.deepEqual(requests,['request-1','request-1']);
});

test('a successful set permits a fresh one and exposes no mutable internal results',async()=>{
  let sequence=0;const requests=[],values=Array(6).fill(12);
  const roll=createAbilityRoll({newRequestId:()=>`request-${++sequence}`,roll:async request=>{requests.push(request.requestId);return values;}});
  const first=await roll();first[0]=30;
  assert.deepEqual(await roll(),[12,12,12,12,12,12]);assert.deepEqual(requests,['request-1','request-2']);
});

test('invalid native values never produce an array and retry their receipt',async()=>{
  const good=Array(6).fill(12);
  for(const invalid of [12,null,undefined,[],good.slice(1),[...good,12],...[2,19,4.5,'12',NaN,null].map(value=>[...good.slice(1),value])]){
    let sequence=0;const requests=[];
    const roll=createAbilityRoll({newRequestId:()=>`request-${++sequence}`,roll:async request=>{requests.push(request.requestId);return requests.length===1?invalid:good;}});
    await assert.rejects(roll(),{code:'builder_invalid_ability_roll'});
    assert.deepEqual(await roll(),good);assert.deepEqual(requests,['request-1','request-1']);
  }
  await assert.rejects(createAbilityRoll({})(),{code:'builder_ability_roll_unavailable'});
});

test('cancellation ignores a late native result and never starts another set',async()=>{
  const controller=new AbortController();let finish,calls=0;
  const roll=createAbilityRoll({signal:controller.signal,roll:request=>{
    assert.equal(request.signal,controller.signal);calls++;return new Promise(resolve=>{finish=resolve;});
  }});
  const pending=roll();await Promise.resolve();controller.abort();finish(Array(6).fill(12));
  assert.equal(await pending,null);assert.equal(await roll(),null);assert.equal(calls,1);
});

test('cancellation during a failed native request ends quietly',async()=>{
  const controller=new AbortController();let fail;
  const roll=createAbilityRoll({signal:controller.signal,roll:()=>new Promise((resolve,reject)=>{fail=reject;})});
  const pending=roll();await Promise.resolve();controller.abort();fail(new Error('Aborted'));assert.equal(await pending,null);
});
