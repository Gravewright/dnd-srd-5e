import {CONDITIONS,conditionSet,derive} from './rules.js';

const SYSTEM_ID='gravewright.5e-srd';
const sourceId=id=>`${SYSTEM_ID}:preset:${id}`;
const fail=code=>Object.assign(new Error(code),{code});
export const EFFECT_PRESETS=Object.freeze([
  Object.freeze({id:'bless',nameKey:'effectPresets.bless',helpKey:'effectPresets.blessHelp',modifiers:Object.freeze([
    Object.freeze({target:'roll.attack',operation:'add_dice',value:'1d4'}),
    Object.freeze({target:'roll.save',operation:'add_dice',value:'1d4'}),
  ])}),
  Object.freeze({id:'shield',nameKey:'effectPresets.shield',helpKey:'effectPresets.shieldHelp',modifiers:Object.freeze([
    Object.freeze({target:'stat.ac',operation:'add',value:5}),
  ])}),
]);
export const PRESET_CONDITIONS=Object.freeze([...CONDITIONS]);
const owns=(effect,id)=>effect?.source===sourceId(id)&&effect?.data?.presetId===id;
export function presetActive(data,id){return (data.effects||[]).some(effect=>owns(effect,id)&&effect.enabled!==false&&effect.data?.enabled!==false);}
export function presetConditionState(data,id){
  const selected=(data.conditions||[]).includes(id),effective=conditionSet(data).has(id);
  return {selected,effective,inherited:effective&&!selected,suppressed:selected&&!effective};
}

// These are ordinary system-owned effects. No token marker or caster state is
// written: the recipient need not be the concentrating caster.
export function updatePreset(data,id,enabled,{t,newId=()=>crypto.randomUUID()}={}){
  const definition=EFFECT_PRESETS.find(preset=>preset.id===id);
  if(!definition||typeof enabled!=='boolean')throw fail('effectPresets.invalid');
  const result=structuredClone(data),effects=result.effects??[];
  if(!Array.isArray(effects))throw fail('effectPresets.invalid');
  const matches=effects.filter(effect=>owns(effect,id));
  if(!enabled){for(const effect of matches)effect.enabled=false;}
  else if(matches.length){matches[0].enabled=true;matches[0].data.enabled=true;}
  else{
    if(effects.length>=128)throw fail('effectPresets.limit');
    effects.push({id:newId(),source:sourceId(id),name:t(definition.nameKey),type:'effect',enabled:true,data:{
      presetId:id,category:'buff',description:t(definition.helpKey),concentration:false,
      duration:{type:'permanent',value:0,expires:'manual'},modifiers:structuredClone(definition.modifiers),
    }});
  }
  if(matches.length||enabled)result.effects=effects;
  return result;
}

export function createEffectPresetsController({api,source,system,signal,newRequestId=()=>crypto.randomUUID()}){
  const target={actorId:source.actorId,tokenId:source.tokenId||null};
  let snapshot,pending,busy=false;
  const alive=()=>{if(signal?.aborted)throw fail('cancelled');};
  const t=(key,args)=>api.i18n.t(key,args);
  async function read(){
    alive();
    const [view,state]=await Promise.all([
      api.actors.sheet(target.actorId,target.tokenId?{tokenId:target.tokenId}:{},{signal}),
      api.actors.state({}, {signal}),
    ]);
    alive();
    if(view.systemId!==SYSTEM_ID||!['character','monster'].includes(view.actorType||view.type))throw fail('unsupported');
    snapshot={view,isGM:state.is_gm===true};return snapshot;
  }
  function allowed(current,kind){
    if(!current.view.canEdit)throw fail('readOnly');
    if(kind==='preset'&&!current.isGM)throw fail('effectPresets.gmOnly');
  }
  async function send(){
    alive();
    try{
      const result=await api.actors.saveSheet(structuredClone(pending.payload),{requestId:pending.requestId,signal});
      // A replayed receipt can precede a later edit observed by the retry read.
      if(Number(snapshot.view.sheetVersion)<=Number(result.sheetVersion))snapshot={...snapshot,view:{...snapshot.view,...result,data:structuredClone(pending.payload.data)}};
      pending=undefined;return snapshot;
    }catch(error){
      if(['conflict','forbidden','readOnly','not_found','invalid_data'].includes(error?.code)){
        pending=undefined;snapshot=undefined;
        try{await read();}catch(refreshError){error.refreshError=refreshError;}
      }
      throw error;
    }
  }
  async function exclusive(action){
    if(busy)throw fail('effectPresets.busy');busy=true;
    try{return await action();}finally{busy=false;}
  }
  async function change(kind,id,enabled){
    return exclusive(async()=>{
      if(pending)throw fail('effectPresets.pending');
      if(typeof enabled!=='boolean'||kind==='condition'&&!CONDITIONS.includes(id)||kind==='preset'&&!EFFECT_PRESETS.some(preset=>preset.id===id))throw fail('effectPresets.invalid');
      const current=await read();allowed(current,kind);
      const original=current.view.data;
      if(kind==='condition'&&(original.conditions||[]).includes(id)===enabled||kind==='preset'&&presetActive(original,id)===enabled)return current;
      let data;
      if(kind==='condition'){
        data=structuredClone(original);const conditions=new Set(data.conditions||[]);
        if(enabled)conditions.add(id);else conditions.delete(id);data.conditions=[...conditions];
      }else data=updatePreset(original,id,enabled,{t,newId:newRequestId});
      const type=current.view.actorType||current.view.type,schema=system?.schemas?.[type];
      if(schema)data=derive(data,type,schema,data.rulesEdition||'2014');
      // A player may mark a condition, but the host reserves effect edits for
      // the GM. Derived concentration cleanup must not bypass that boundary.
      if(!current.isGM&&JSON.stringify(data.effects)!==JSON.stringify(original.effects))throw fail('effectPresets.gmOnly');
      alive();
      pending={kind,requestId:newRequestId(),payload:{...target,name:current.view.name,
        version:current.view.version,sheetVersion:current.view.sheetVersion,data}};
      return send();
    });
  }
  return {
    get snapshot(){return snapshot;},get pending(){return !!pending;},get busy(){return busy;},
    refresh:()=>exclusive(read),
    setCondition:(id,enabled)=>change('condition',id,enabled),
    setPreset:(id,enabled)=>change('preset',id,enabled),
    retry:()=>exclusive(async()=>{if(!pending)return read();const current=await read();allowed(current,pending.kind);return send();}),
  };
}
