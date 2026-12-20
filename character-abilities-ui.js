import {ABILITIES} from './rules.js';
import {ABILITY_METHODS,STANDARD_ARRAY,POINT_BUY_BUDGET,POINT_BUY_COSTS,validateAbilityScores,pointBuyRemaining,createAbilityRoll} from './character-abilities.js';

const node=(doc,tag,cls,text)=>{const element=doc.createElement(tag);if(cls)element.className=cls;if(text!==undefined)element.textContent=text;return element;};
const methodKeys={standard:'builderMethodStandard',rolled:'builderMethodRolled',manual:'builderMethodManual',pointBuy:'builderMethodPointBuy'};
export const ABILITY_ERRORS={builder_invalid_scores:'builderInvalidScores',builder_invalid_manual_scores:'builderInvalidManualScores',builder_invalid_ability_method:'builderAbilityMethodInvalid',builder_roll_required:'builderRollRequired',builder_invalid_rolled_scores:'builderInvalidRolledScores',builder_invalid_point_buy_scores:'builderInvalidPointBuy',builder_point_buy_remaining:'builderInvalidPointBuy',builder_invalid_ability_roll:'builderAbilityRollError',builder_ability_roll_unavailable:'builderAbilityRollError'};

/** Keeps generation choices local until the character builder is confirmed. */
export function createAbilityEditor({doc,t,roll,signal,onChange=()=>{}}){
  const initial=values=>Object.fromEntries(ABILITIES.map((id,index)=>[id,values[index]]));
  const values={standard:initial(STANDARD_ARRAY),manual:initial(Array(6).fill(10)),pointBuy:initial(Array(6).fill(8)),rolled:initial(Array(6).fill(null))};
  let method='standard',rolledScores=[],busy=false,rolling=false,failedRoll=false;
  const edited=new Set();
  const rollScores=createAbilityRoll({roll,signal});
  const element=node(doc,'fieldset','gw5-builder-abilities');element.append(node(doc,'legend','',t('builderAbilities')));
  const methodLabel=node(doc,'label','gw5-field gw5-builder-method',t('builderAbilityMethod')),methodSelect=node(doc,'select');methodSelect.name='abilityMethod';
  for(const value of ABILITY_METHODS){const option=node(doc,'option','',t(methodKeys[value]));option.value=value;methodSelect.append(option);}methodSelect.value=method;
  methodLabel.append(methodSelect);
  const actions=node(doc,'div','gw5-builder-ability-actions'),rollButton=node(doc,'button','gw5-button');rollButton.type='button';
  const rolled=node(doc,'p','gw5-builder-roll-results');rolled.role='status';rolled.setAttribute('aria-live','polite');
  actions.append(rollButton,rolled);
  const counter=node(doc,'p','gw5-builder-points');counter.role='status';counter.setAttribute('aria-live','polite');
  const fields=node(doc,'div','gw5-ability-fields'),notice=node(doc,'p','gw5-notice');notice.role='alert';
  element.append(methodLabel,actions,counter,fields,notice);
  const selection=()=>({abilityMethod:method,scores:structuredClone(values[method]),rolledScores:[...rolledScores]});
  function validation(){try{validateAbilityScores(values[method],{method,rolledScores});return null;}catch(error){return error;}}
  function isComplete(){return !rolling&&!failedRoll&&!validation();}
  function lock(){
    methodSelect.disabled=busy||rolling;
    rollButton.disabled=busy||rolling||typeof roll!=='function';
    for(const control of fields.querySelectorAll('select,input'))control.disabled=busy||rolling||method==='rolled'&&!rolledScores.length;
  }
  function update(){
    const invalid=validation();
    counter.hidden=method!=='pointBuy';
    if(method==='pointBuy'){
      const remaining=pointBuyRemaining(values.pointBuy);
      counter.textContent=remaining===null?t('builderInvalidPointBuy'):t('builderPointsRemaining',{remaining,total:POINT_BUY_BUDGET});
      counter.setAttribute('data-complete',String(remaining===0));
      for(const label of fields.querySelectorAll('label')){
        const control=label.querySelector('input'),cost=label.querySelector('small');
        if(control&&cost)cost.textContent=t('builderPointCost',{cost:POINT_BUY_COSTS[values.pointBuy[control.name]]??'—'});
      }
    }
    const showInvalid=edited.has(method)&&invalid&&invalid.code!=='builder_roll_required'&&invalid.code!=='builder_point_buy_remaining';
    notice.textContent=failedRoll?t('builderAbilityRollError'):showInvalid?t(ABILITY_ERRORS[invalid.code]||'builderInvalidScores'):'';
    notice.hidden=!notice.textContent;
    rollButton.textContent=t(rolling?'builderRollingAbilities':failedRoll?'builderRetry':rolledScores.length?'builderRerollAbilities':'builderRollAbilities');
    rolled.textContent=rolledScores.length?t('builderRolledResults',{values:rolledScores.join(', ')}):'';
    rolled.hidden=!rolledScores.length;
    lock();onChange();
  }
  function draw(){
    actions.hidden=method!=='rolled';fields.replaceChildren();
    for(const ability of ABILITIES){
      const label=node(doc,'label','gw5-field',t('advancement.ability.'+ability));
      const usesArray=method==='standard'||method==='rolled',control=node(doc,usesArray?'select':'input');control.name=ability;control.setAttribute('data-ability-score','');control.required=true;
      if(usesArray){
        const scores=method==='standard'?STANDARD_ARRAY:[...new Set(rolledScores)].sort((a,b)=>b-a);
        if(!scores.length){const option=node(doc,'option','',t('chooseOption'));option.value='';control.append(option);}
        for(const score of scores){const option=node(doc,'option','',String(score));option.value=String(score);control.append(option);}
      }else{control.type='number';control.min=method==='pointBuy'?'8':'1';control.max=method==='pointBuy'?'15':'30';control.step='1';}
      control.value=values[method][ability]===null?'':String(values[method][ability]);
      const changed=()=>{if(busy||rolling||signal?.aborted)return;values[method][ability]=control.value===''?null:Number(control.value);edited.add(method);update();};
      if(usesArray)control.onchange=changed;else control.oninput=changed;
      label.append(control);if(method==='pointBuy')label.append(node(doc,'small','gw5-builder-point-cost'));fields.append(label);
    }
    update();
  }
  methodSelect.onchange=()=>{if(busy||rolling||signal?.aborted)return;method=methodSelect.value;failedRoll=false;draw();};
  rollButton.onclick=async()=>{
    if(busy||rolling||signal?.aborted)return;
    rolling=true;failedRoll=false;update();
    try{
      const result=await rollScores();if(signal?.aborted||!result)return;
      rolledScores=result;values.rolled=initial(result);draw();
    }catch{if(!signal?.aborted)failedRoll=true;}
    finally{rolling=false;if(!signal?.aborted)update();}
  };
  draw();
  return {element,selection,isComplete,setBusy(value){busy=value;lock();}};
}
