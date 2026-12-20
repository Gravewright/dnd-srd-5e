import {ABILITIES} from './rules.js';

export const STANDARD_ARRAY=Object.freeze([15,14,13,12,10,8]);
export const ABILITY_METHODS=Object.freeze(['standard','rolled','manual','pointBuy']);
export const POINT_BUY_BUDGET=27;
export const POINT_BUY_COSTS=Object.freeze({8:0,9:1,10:2,11:3,12:4,13:5,14:7,15:9});
const fail=code=>{throw Object.assign(new Error(code),{code});};
const validScores=scores=>scores&&typeof scores==='object'&&!Array.isArray(scores)&&Object.keys(scores).length===6&&ABILITIES.every(id=>Object.hasOwn(scores,id)&&Number.isInteger(scores[id]));
const sameValues=(left,right)=>JSON.stringify([...left].sort((a,b)=>a-b))===JSON.stringify([...right].sort((a,b)=>a-b));
const validRoll=value=>Number.isInteger(value)&&value>=3&&value<=18;

export function pointBuyRemaining(scores){
  if(!validScores(scores)||ABILITIES.some(id=>!Object.hasOwn(POINT_BUY_COSTS,scores[id])))return null;
  return POINT_BUY_BUDGET-ABILITIES.reduce((sum,id)=>sum+POINT_BUY_COSTS[scores[id]],0);
}

export function validateAbilityScores(scores,{method='standard',rolledScores=[]}={}){
  if(!ABILITY_METHODS.includes(method))fail('builder_invalid_ability_method');
  if(method==='rolled'&&(!Array.isArray(rolledScores)||rolledScores.length!==6||![...rolledScores].every(validRoll)))fail('builder_roll_required');
  if(!validScores(scores))fail({manual:'builder_invalid_manual_scores',pointBuy:'builder_invalid_point_buy_scores',rolled:'builder_invalid_rolled_scores'}[method]||'builder_invalid_scores');
  const values=ABILITIES.map(id=>scores[id]);
  if(method==='standard'&&!sameValues(values,STANDARD_ARRAY))fail('builder_invalid_scores');
  if(method==='manual'&&values.some(value=>value<1||value>30))fail('builder_invalid_manual_scores');
  if(method==='rolled'){
    if(!sameValues(values,rolledScores))fail('builder_invalid_rolled_scores');
  }
  if(method==='pointBuy'){
    const remaining=pointBuyRemaining(scores);
    if(remaining===null)fail('builder_invalid_point_buy_scores');
    if(remaining!==0)fail('builder_point_buy_remaining');
  }
  return scores;
}

export function assignAbilityScores(draft,scores,options){
  validateAbilityScores(scores,options);
  const data=structuredClone(draft);data.abilities??={};
  for(const id of ABILITIES)data.abilities[id]={...data.abilities[id],score:scores[id]};
  return data;
}

// A failed request retries its receipt and keeps already completed scores. Only
// a complete six-score set permits starting a fresh set of native dice rolls.
export function createAbilityRoll({roll,signal,newRequestId=()=>crypto.randomUUID()}){
  let scores=[],requestId,pending;
  return function rollAbilities(){
    if(signal?.aborted)return Promise.resolve(null);
    if(pending)return pending;
    pending=Promise.resolve().then(async()=>{
      if(signal?.aborted)return null;
      if(typeof roll!=='function')fail('builder_ability_roll_unavailable');
      while(scores.length<6){
        requestId??=newRequestId();
        let value;
        try{value=await roll({expression:'4d6kh3',requestId,signal});}
        catch(error){if(signal?.aborted)return null;throw error;}
        if(signal?.aborted)return null;
        if(!validRoll(value))fail('builder_invalid_ability_roll');
        scores.push(value);requestId=undefined;
      }
      const result=[...scores];scores=[];return result;
    }).finally(()=>{pending=undefined;});
    return pending;
  };
}
