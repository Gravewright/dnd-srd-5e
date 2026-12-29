/** Conditions and areas that end with the concentration that keeps them.
 *
 * The caster's sheet lists them. Each browser watches only the casters it wrote
 * down: the GM's list belongs to the table, a player's list to that player.
 * Every step may run twice, or in two browsers, with the same result.
 */
import {endCast} from './monster-actions.js';

const KEY='concentration.casters',LIMIT=200;
const gone=error=>['not_found','not_a_member'].includes(error?.code),denied=error=>['permission_denied','forbidden'].includes(error?.code);
const sameCaster=(left,right)=>left.actorId===right.actorId&&(left.tokenId||null)===(right.tokenId||null);

/** Entries whose casting no longer holds the caster's concentration. */
export function endedLinks(data){
  const focus=data?.concentration;
  return (data?.concentrationTargets||[]).filter(row=>!(focus?.active&&focus.castId===row.castId));
}
export function createEffectLinks({api,storage,amend,areas,signal}){
  let role='player',queue=Promise.resolve(),versions=new Map(),tokens=new Map();
  const store=()=>role==='gm'?storage.table:storage.user,stopped=()=>signal?.aborted;
  const run=task=>{queue=queue.then(()=>stopped()?undefined:task()).catch(error=>{if(!stopped()&&!['stale_context','cancelled'].includes(error?.code))console.error(error);});return queue;};
  async function listed(change){
    for(let attempt=0;;attempt++){
      const saved=await store().get(KEY),rows=Array.isArray(saved?.value)?saved.value:[];
      if(!change)return rows;
      const next=change(rows);if(next===rows)return rows;
      try{await store().set(KEY,next.slice(-LIMIT),{expectedRevision:saved?.revision??null});return next;}
      catch(error){if(error.code!=='conflict'||attempt===3)throw error;}
    }
  }
  /** `ended` says the concentration was already over when the entry was written. */
  const watch=(source,ended=false)=>run(async()=>{
    await listed(rows=>rows.some(row=>sameCaster(row,source))?rows:[...rows,{actorId:source.actorId,tokenId:source.tokenId||null}]);
    if(ended)await settle(source);
  });
  const forget=source=>listed(rows=>rows.some(row=>sameCaster(row,source))?rows.filter(row=>!sameCaster(row,source)):rows);
  /** True when nothing of this entry is left. */
  async function release(entry){
    try{
      if(entry.markers){if(entry.markers.length)await areas.remove(entry.sceneId,entry.markers);}
      else await amend({actorId:entry.actorId,tokenId:entry.tokenId||null},data=>{endCast(data,entry.castId);});
      return true;
    }catch(error){if(gone(error))return true;if(denied(error))return false;throw error;}
  }
  async function settle(caster){
    let view;
    try{view=await api.actors.sheet(caster.actorId,caster.tokenId?{tokenId:caster.tokenId}:{});}
    catch(error){if(gone(error)||denied(error))return forget(caster);throw error;}
    const ended=endedLinks(view.data),done=[];
    for(const entry of ended)if(await release(entry))done.push(JSON.stringify(entry));
    if(done.length)await amend(caster,data=>{data.concentrationTargets=(data.concentrationTargets||[]).filter(entry=>!done.includes(JSON.stringify(entry)));});
    if((view.data.concentrationTargets||[]).length===done.length)await forget(caster);
  }
  const check=(moved=()=>true)=>run(async()=>{for(const caster of await listed()){if(stopped())return;if(moved(caster))await settle(caster);}});
  /** The first index only sets the starting point: opening the table already checked every caster. */
  function changed(before,rows,version){
    const next=new Map(rows.map(row=>[row.id,version(row)]));
    return {next,moved:id=>before.has(id)&&next.has(id)&&before.get(id)!==next.get(id),any:[...next].some(([id,value])=>before.has(id)&&before.get(id)!==value)};
  }
  function actors(payload){
    const {next,moved,any}=changed(versions,payload?.actors||[],row=>row.sheetVersion);versions=next;
    return any?check(caster=>moved(caster.actorId)):undefined;
  }
  function moved(payload){
    const {next,moved,any}=changed(tokens,payload?.tokens||[],row=>row.version);tokens=next;
    return any?check(caster=>caster.tokenId&&moved(caster.tokenId)):undefined;
  }
  function mount(block,updates){
    role=block.context.role==='gm'?'gm':'player';
    const releases=[updates.subscribe(payload=>void actors(payload))];
    const dispose=()=>{for(const off of releases.splice(0))off?.();};
    block.signal?.addEventListener('abort',dispose,{once:true});void check();return dispose;
  }
  /** Token sheets are followed from the open scene: the host reads tokens by scene. */
  function mountScene(block){
    if(!block.context.sceneId)return;
    tokens=new Map();
    const dispose=block.api.events.on('tokens.changed',payload=>void moved(payload));
    block.signal?.addEventListener('abort',dispose,{once:true});return dispose;
  }
  return {mount,mountScene,watch,actors,tokens:moved,check,idle:()=>queue};
}
