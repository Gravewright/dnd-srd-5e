import {selectedEdition,requireEdition} from './edition.js';
import {compendiumItem} from './item-drop.js';
import {SRD_SOURCE_EDITIONS,packSource} from './content-sources.js';

export {SRD_SOURCE_EDITIONS};
const fail=code=>{throw Object.assign(new Error(code),{code});};
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
const rows=value=>Array.isArray(value)?value:[];

export function characterSourceState(state,rules,systemId='gravewright.5e-srd'){
  const edition=selectedEdition(rules);
  const packs=rows(state?.packs).filter(pack=>pack.systemId===systemId&&(!SRD_SOURCE_EDITIONS[pack.id]||SRD_SOURCE_EDITIONS[pack.id]===edition)&&(!pack.variant||pack.variant===edition)).map(pack=>({...pack,entries:rows(pack.entries).filter(entry=>!entry.variant||entry.variant===edition)})).filter(pack=>pack.entries.some(entry=>entry.kind==='item'));
  const configured=Object.hasOwn(object(rules),'characterSources'),selection=rules?.characterSources;
  // A malformed or explicitly empty selection is closed, never all sources.
  const selectedIds=[...new Set(configured?(selection?.version===1?rows(selection.packIds).filter(id=>typeof id==='string'):[]):packs.filter(pack=>Object.hasOwn(SRD_SOURCE_EDITIONS,pack.id)).map(pack=>pack.id))];
  const selected=new Set(selectedIds);
  return {edition,packs,selectedIds:selectedIds.filter(id=>packs.some(pack=>pack.id===id)),configured,state:{packs:packs.filter(pack=>selected.has(pack.id))}};
}

export function characterSourceEntries(snapshot,{types,kind='item',edition}={}){
  const accepted=types?new Set(types):null,entries=[];
  for(const pack of snapshot.state.packs){
    const knownEdition=pack.variant||SRD_SOURCE_EDITIONS[pack.id];
    if(edition&&knownEdition&&edition!==knownEdition)continue;
    for(const entry of pack.entries)if(entry.kind===kind&&(!accepted||accepted.has(entry.type)))entries.push({id:entry.id,packId:pack.id,name:entry.name,type:entry.type,kind:entry.kind,packName:pack.name,source:packSource(pack),...knownEdition?{edition:knownEdition}:{}});
  }
  return entries;
}

export function mergeCharacterRules(current,{edition,packIds}){
  return {...structuredClone(object(current?.value)),edition,characterSources:{version:1,packIds:[...new Set(rows(packIds).filter(id=>typeof id==='string'))]}};
}

export function createCharacterSources({api,storage,signal,systemId='gravewright.5e-srd'}){
  let current=null,state={packs:[]},snapshot=characterSourceState(state,{}),generation=0,signature,pending,loaded=false,disposed=false,stateVersion=0,rulesVersion=0;
  const check=()=>{if(disposed||signal?.aborted)fail('cancelled');};
  function rebuild(){
    snapshot=characterSourceState(state,current?.value,systemId);
    const next=JSON.stringify([current?.revision??null,[...snapshot.selectedIds].sort(),snapshot.state.packs.map(pack=>[pack.id,pack.version,pack.variant,pack.entries.map(entry=>[entry.id,entry.version,entry.kind,entry.type,entry.variant]).sort((a,b)=>a[0].localeCompare(b[0]))]).sort((a,b)=>a[0].localeCompare(b[0]))]);
    if(next!==signature){generation++;signature=next;}
  }
  function updateState(next){check();state=next;stateVersion++;rebuild();}
  function updateRules(next){check();current=next;rulesVersion++;rebuild();}
  async function refresh(){
    check();
    if(!pending){
      const sv=stateVersion,rv=rulesVersion;
      pending=Promise.all([api.compendiums.state(),storage.table.get('rules')]).then(([next,rules])=>{
        check();if(sv===stateVersion)state=next;if(rv===rulesVersion)current=rules;loaded=true;rebuild();return snapshot;
      }).finally(()=>{pending=undefined;});
    }
    await pending;check();return snapshot;
  }
  // Changes arrive as events. Asking again before every read costs more than the reads;
  // assertCurrent asks once, before the result is used.
  async function ensure(){check();if(!loaded)await refresh();return snapshot;}
  function assertUnchanged(expected){check();if(expected!==generation)fail('source_changed');}
  async function assertCurrent(expected){
    await refresh();
    if(expected!==generation)fail('source_changed');
  }
  return {
    refresh,ensure,updateState,updateRules,assertCurrent,assertUnchanged,
    get generation(){return generation;},get snapshot(){return structuredClone(snapshot);},get current(){return structuredClone(current);},get state(){return snapshot.state;},
    async list(options){await refresh();return characterSourceEntries(snapshot,options);},
    async read({packId,id}={}, {edition}={}){
      await ensure();if(edition&&edition!==snapshot.edition)fail('source_edition_mismatch');
      const entry=characterSourceEntries(snapshot,{edition:snapshot.edition}).find(row=>row.packId===packId&&row.id===id);
      if(!entry)fail('source_unavailable');
      const revision=generation,raw=await api.compendiums.read({packId,id});
      assertUnchanged(revision);
      const item=compendiumItem(raw,id);if(!item||item.id!==id)fail('source_unavailable');
      requireEdition(item.data,snapshot.edition);
      return {...item,canOpen:true,canEdit:false};
    },
    dispose(){disposed=true;generation++;state={packs:[]};snapshot=characterSourceState(state,{characterSources:{version:1,packIds:[]}});},
  };
}
