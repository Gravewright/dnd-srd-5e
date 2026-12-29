import {selectedEdition,requireEdition} from './edition.js';
import {compendiumItem} from './item-drop.js';
import {SRD_SOURCE_EDITIONS,TABLE_ITEMS,packSource} from './content-sources.js';
import {withCreatedAdvancement} from './created-items.js';

export {SRD_SOURCE_EDITIONS,TABLE_ITEMS};
const fail=code=>{throw Object.assign(new Error(code),{code});};
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
const rows=value=>Array.isArray(value)?value:[];

/** Items created at the table, in the shape of a compendium pack. */
function tablePack(items,systemId){
  return {id:TABLE_ITEMS,name:'',systemId,entries:rows(items).filter(item=>item?.canOpen!==false&&(!item.systemId||item.systemId===systemId)).map(item=>({id:item.id,name:item.name,type:item.type,kind:'item',version:item.version,...item.data?.rulesEdition?{variant:item.data.rulesEdition}:{}}))};
}

export function characterSourceState(state,rules,systemId='gravewright.5e-srd',items=[]){
  const edition=selectedEdition(rules);
  const packs=[...rows(state?.packs),tablePack(items,systemId)].filter(pack=>pack.systemId===systemId&&(!SRD_SOURCE_EDITIONS[pack.id]||SRD_SOURCE_EDITIONS[pack.id]===edition)&&(!pack.variant||pack.variant===edition)).map(pack=>({...pack,entries:rows(pack.entries).filter(entry=>!entry.variant||entry.variant===edition)})).filter(pack=>pack.entries.some(entry=>entry.kind==='item'));
  const configured=Object.hasOwn(object(rules),'characterSources'),selection=rules?.characterSources;
  // A malformed or explicitly empty selection is closed, never all sources.
  const selectedIds=[...new Set(configured?(selection?.version===1?rows(selection.packIds).filter(id=>typeof id==='string'):[]):packs.filter(pack=>Object.hasOwn(SRD_SOURCE_EDITIONS,pack.id)).map(pack=>pack.id))];
  // The table's own items are on until the GM turns them off, also for settings saved before they were a source.
  if(rules?.characterSources?.tableItems!==false)selectedIds.push(TABLE_ITEMS);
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

export function mergeCharacterRules(current,{edition,packIds,tableItems=true}){
  return {...structuredClone(object(current?.value)),edition,characterSources:{version:1,packIds:[...new Set(rows(packIds).filter(id=>typeof id==='string'&&id!==TABLE_ITEMS))],...tableItems?{}:{tableItems:false}}};
}

export function createCharacterSources({api,storage,signal,i18n,systemId='gravewright.5e-srd'}){
  let current=null,items=[],state={packs:[]},snapshot=characterSourceState(state,{}),generation=0,signature,pending,loaded=false,disposed=false,stateVersion=0,rulesVersion=0;
  const t=(...args)=>i18n?i18n.t(...args):args[0];
  const check=()=>{if(disposed||signal?.aborted)fail('cancelled');};
  function rebuild(){
    snapshot=characterSourceState(state,current?.value,systemId,items);
    // Editing one table item must not cancel a character being built from the others: these items are read when used.
    const next=JSON.stringify([current?.revision??null,snapshot.selectedIds.filter(id=>id!==TABLE_ITEMS).sort(),snapshot.state.packs.filter(pack=>pack.id!==TABLE_ITEMS).map(pack=>[pack.id,pack.version,pack.variant,pack.entries.map(entry=>[entry.id,entry.version,entry.kind,entry.type,entry.variant]).sort((a,b)=>a[0].localeCompare(b[0]))]).sort((a,b)=>a[0].localeCompare(b[0]))]);
    if(next!==signature){generation++;signature=next;}
  }
  function updateState(next){check();state=next;stateVersion++;rebuild();}
  function updateRules(next){check();current=next;rulesVersion++;rebuild();}
  async function refresh(){
    check();
    if(!pending){
      const sv=stateVersion,rv=rulesVersion;
      pending=Promise.all([api.compendiums.state(),storage.table.get('rules'),api.items?.list?.()??[]]).then(([next,rules,created])=>{
        check();items=rows(created);if(sv===stateVersion)state=next;if(rv===rulesVersion)current=rules;loaded=true;rebuild();return snapshot;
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
  /** A table item as a character reads it. `origin` tells the sheet that its author can still edit it. */
  function created(item){
    if(!item?.id||item.canOpen===false)fail('source_unavailable');
    requireEdition(item.data,snapshot.edition);
    const {id,name,type,data}=item;return structuredClone({...withCreatedAdvancement({id,name,type,data},snapshot.edition,t),origin:'table',canOpen:true,canEdit:false});
  }
  /** An item dragged from the Items panel: the choice is explicit, so the source list does not filter it. */
  async function tableItem(id){await ensure();if(!api.items?.get)fail('source_unavailable');const item=await api.items.get(id);check();return created(item);}
  return {
    tableItem,tableItems:ids=>ids.map(id=>created(items.find(item=>item.id===id))),
    refresh,ensure,updateState,updateRules,assertCurrent,assertUnchanged,
    get generation(){return generation;},get snapshot(){return structuredClone(snapshot);},get current(){return structuredClone(current);},get state(){return snapshot.state;},
    async list(options){await refresh();return characterSourceEntries(snapshot,options);},
    async read({packId,id}={}, {edition}={}){
      await ensure();if(edition&&edition!==snapshot.edition)fail('source_edition_mismatch');
      const entry=characterSourceEntries(snapshot,{edition:snapshot.edition}).find(row=>row.packId===packId&&row.id===id);
      if(!entry)fail('source_unavailable');
      if(packId===TABLE_ITEMS)return tableItem(id);
      const revision=generation,raw=await api.compendiums.read({packId,id});
      assertUnchanged(revision);
      const item=compendiumItem(raw,id);if(!item||item.id!==id)fail('source_unavailable');
      requireEdition(item.data,snapshot.edition);
      return {...(entry.source.kind==='table'?withCreatedAdvancement(item,snapshot.edition,t):item),canOpen:true,canEdit:false};
    },
    dispose(){disposed=true;generation++;state={packs:[]};items=[];snapshot=characterSourceState(state,{characterSources:{version:1,packIds:[]}});},
  };
}
