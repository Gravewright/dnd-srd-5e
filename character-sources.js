import {selectedEdition,requireEdition} from './edition.js';
import {compendiumItem} from './item-drop.js';

// Known IDs of this package's public SRD collections. Always intersect them with
// the authorized host index: names, folders and third-party metadata are not trust.
export const SRD_SOURCE_EDITIONS=Object.freeze({
  'native:4c46f621-88ae-591c-8df9-be79d4633826':'2014',
  'native:0e815a30-954a-5c8a-8966-062db7f97e95':'2014',
  'native:a885d174-7a35-576e-a616-f84565ad7c9c':'2014',
  'native:4c6277fd-e381-5ee3-bc4d-89279c3596db':'2014',
  'native:70fcd831-5fa9-515a-b09e-d501130be6c7':'2014',
  'native:7cc5d1c7-a4a6-5c37-a269-6c4cdf63d88c':'2014',
  'native:b977f12c-ec2c-5ba9-88aa-d7135a837b65':'2014',
  'native:a144991b-2011-59b5-ad5e-54b206476c37':'2014',
  'native:5a92823e-ed85-5432-8a91-982b02bd3e3c':'2014',
  'native:1a1bd9f1-5b71-5878-9b21-7bc02a3207e2':'2014',
  'native:9759c730-068d-5af4-b33a-4b74b271c458':'2024',
  'native:c607b636-aaa6-5d45-8214-db78b1d55858':'2024',
  'native:ad4d88da-73b5-58a8-a9e6-9612c3d0675f':'2024',
  'native:b9344ed2-ea30-59ee-9930-a9bbef0ed7ac':'2024',
  'native:a41a4cf6-965c-53b8-8e38-8e08e6b114cb':'2024',
  'native:e4e12e4c-0305-5709-98ff-88a1a47e50ab':'2024',
  'native:2a67ece7-15f1-56b9-a85f-7d512269e9c4':'2024',
  'native:24fe26f0-cad9-57a3-b242-978801053e4f':'2024',
  'native:bb51bf1a-05e8-520f-babb-cd7bf42dbd0d':'2024',
  'native:5f23a99d-e171-5b99-984f-da549ad252e1':'2024',
});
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
    for(const entry of pack.entries)if(entry.kind===kind&&(!accepted||accepted.has(entry.type)))entries.push({id:entry.id,packId:pack.id,name:entry.name,type:entry.type,kind:entry.kind,packName:pack.name,...knownEdition?{edition:knownEdition}:{}});
  }
  return entries;
}

export function mergeCharacterRules(current,{edition,packIds}){
  return {...structuredClone(object(current?.value)),edition,characterSources:{version:1,packIds:[...new Set(rows(packIds).filter(id=>typeof id==='string'))]}};
}

export function createCharacterSources({api,storage,signal,systemId='gravewright.5e-srd'}){
  let current=null,state={packs:[]},snapshot=characterSourceState(state,{}),generation=0,signature,pending,disposed=false,stateVersion=0,rulesVersion=0;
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
        check();if(sv===stateVersion)state=next;if(rv===rulesVersion)current=rules;rebuild();return snapshot;
      }).finally(()=>{pending=undefined;});
    }
    await pending;check();return snapshot;
  }
  async function assertCurrent(expected){
    await refresh();
    if(expected!==generation)fail('source_changed');
  }
  return {
    refresh,updateState,updateRules,assertCurrent,
    get generation(){return generation;},get snapshot(){return structuredClone(snapshot);},get current(){return structuredClone(current);},get state(){return snapshot.state;},
    async list(options){await refresh();return characterSourceEntries(snapshot,options);},
    async read({packId,id}={}, {edition}={}){
      await refresh();if(edition&&edition!==snapshot.edition)fail('source_edition_mismatch');
      const entry=characterSourceEntries(snapshot,{edition:snapshot.edition}).find(row=>row.packId===packId&&row.id===id);
      if(!entry)fail('source_unavailable');
      const revision=generation,raw=await api.compendiums.read({packId,id});
      await assertCurrent(revision);
      const item=compendiumItem(raw,id);if(!item||item.id!==id)fail('source_unavailable');
      requireEdition(item.data,snapshot.edition);
      return {...item,canOpen:true,canEdit:false};
    },
    dispose(){disposed=true;generation++;state={packs:[]};snapshot=characterSourceState(state,{characterSources:{version:1,packIds:[]}});},
  };
}
