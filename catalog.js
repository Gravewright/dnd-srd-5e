import {dependencyIndex,selectDependencies} from './dependency-selection.js';
import {compendiumItem} from './item-drop.js';
import {TABLE_ITEMS} from './content-sources.js';

// Compendium documents are table-scoped reads, never public package assets.
export function catalogSignature({packs},systemId='gravewright.5e-srd'){
  return JSON.stringify(packs.filter(pack=>pack.systemId===systemId&&pack.id!==TABLE_ITEMS).map(pack=>[pack.id,pack.version,pack.variant,pack.entries.map(entry=>[entry.id,entry.version,entry.kind,entry.type,entry.variant]).sort((a,b)=>a[0].localeCompare(b[0]))]).sort((a,b)=>a[0].localeCompare(b[0])));
}

export async function loadCatalog(api, systemId='gravewright.5e-srd',state) {
  const {packs}=state||await api.compendiums.state(), jobs=[];
  for(const pack of packs) {
    if(pack.systemId!==systemId)continue;
    const ids=pack.entries.filter(entry=>entry.kind==='item').map(entry=>entry.id);
    for(let start=0;start<ids.length;start+=100)jobs.push({packId:pack.id,ids:ids.slice(start,start+100)});
  }
  const entries=[];
  // SDK reads renew a database lease. Serialize batches so local SQLite hosts
  // do not contend for that write lock while verifying installed archives.
  for(const job of jobs){const result=await api.compendiums.read(job);entries.push(...readItems(result,job.ids));}
  return new Map(entries.map(item=>[item.id,item]));
}

function readItems(result,ids){
  if(!Array.isArray(result?.entries))throw Error('Invalid compendium response');
  const items=result.entries.map(raw=>compendiumItem(raw)),seen=new Set();
  for(const item of items){
    if(!item||!ids.includes(item.id)||seen.has(item.id))throw Error('Invalid compendium response');
    seen.add(item.id);
  }
  if(ids.some(id=>!seen.has(id)))throw Error('Incomplete compendium response');
  return items;
}

const READS=4;
/** A table item travels with the character, so it keeps working after its source is closed, hidden or deleted. */
const carried=item=>item?.origin==='table';

/** Loaded documents by ID, with the book each one came from. */
class SourcedCatalog extends Map{
  constructor(documents,index){super(documents);this.source=id=>index.get(id)?.source;}
}

// Reuse authorized documents within this table/module lifetime. Index updates
// invalidate both cached documents and in-flight reads when visible grants change.
export function createCatalog(api,systemId='gravewright.5e-srd',{sources}={}){
  let state,index,signature,generation=0,pending,queue=Promise.resolve();
  const documents=new Map();
  function update(next){
    const nextSignature=catalogSignature(next,systemId);
    if(signature!==undefined&&signature!==nextSignature){generation++;documents.clear();}
    state=next;signature=nextSignature;index=dependencyIndex(next.packs,systemId);
  }
  async function ensureState(){
    if(state)return;
    pending??=api.compendiums.state().then(next=>{if(!state)update(next);}).finally(()=>{pending=undefined;});
    await pending;
  }
  async function prepare(options){
    if(sources){await sources.ensure();update(sources.state);}else await ensureState();
    const sourceGeneration=sources?.generation;
    if(sources&&options.operation!=='remove'&&(!options.item?.id||!index.has(options.item.id)&&!carried(options.item)))throw Object.assign(Error('source_unavailable'),{code:'source_unavailable'});
    const revision=generation,catalog=new SourcedCatalog(documents,index);
    for(;;){
      const selection=selectDependencies({...options,catalog,index});
      if(sources&&options.operation!=='remove'&&selection.roots.some(root=>!index.has(root.id)&&!carried(root)))throw Object.assign(Error('source_unavailable'),{code:'source_unavailable'});
      for(const root of selection.roots)catalog.set(root.id,root);
      if(selection.complete){sources?.assertUnchanged(sourceGeneration);return catalog;}
      const jobs=new Map();
      for(const id of selection.ids){
        const entry=index.get(id);if(!entry)continue;
        if(!jobs.has(entry.packId))jobs.set(entry.packId,[]);
        jobs.get(entry.packId).push(id);
      }
      // Explicit references outside the visible index stay missing; the planner
      // reports them without ever reading a package through a public asset URL.
      if(!jobs.size){sources?.assertUnchanged(sourceGeneration);return catalog;}
      const batches=[...jobs].flatMap(([packId,ids])=>Array.from({length:Math.ceil(ids.length/100)},(_,page)=>({packId,ids:ids.slice(page*100,page*100+100)})));
      const read=async batch=>{
        if(batch.packId===TABLE_ITEMS){for(const item of sources.tableItems(batch.ids))catalog.set(item.id,item);return;}
        const result=await api.compendiums.read(batch);
        sources?.assertUnchanged(sourceGeneration);
        if(revision!==generation)throw Object.assign(Error('Compendium access changed'),{code:'stale_context'});
        for(const item of readItems(result,batch.ids)){
          documents.set(item.id,item);catalog.set(item.id,item);
        }
      };
      for(let start=0;start<batches.length;start+=READS)await Promise.all(batches.slice(start,start+READS).map(read));
    }
  }
  return {update,load(options){
    // One shared read queue prevents duplicate dependencies and SQLite lease
    // contention when several actor windows accept drops at the same time.
    const result=queue.then(()=>prepare(options));queue=result.catch(()=>{});return result;
  }};
}
