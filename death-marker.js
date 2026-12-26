/** The VTT shows a death marker; this package decides when somebody is dead.
 * Only the GM's browser may write it. A saved record of each death keeps the
 * marker away after the GM removes it by hand, until that creature dies again.
 */
const SYSTEM_ID='gravewright.5e-srd';
const RECORD_LIMIT=2000;

export function isDead(data,type) {
  const hp=data?.bars?.bar_1?.value??data?.hp?.value;
  if(!(Number(hp)<=0))return false;
  const savesEnabled=data.deathSavesEnabled??type!=='monster';
  return data.death?.dead===true||Number(data.death?.fail)>=3||savesEnabled===false;
}

export function createDeathMarkers({api,storage,sceneId,signal}) {
  const key=`death.scene.${encodeURIComponent(sceneId)}`,seen=new Map();
  let actorVersions=new Map(),queue=Promise.resolve();
  const stopped=()=>signal?.aborted;
  async function status(token) {
    const bar=token.bars?.bar_1;
    if(!bar)return null;
    if(bar.value>0)return 'alive';
    // A stat block without hit points yet is not a corpse.
    if(!(bar.max>0)&&token.actorType==='monster')return null;
    const version=JSON.stringify([token.version,actorVersions.get(token.actorId)]),known=seen.get(token.id);
    if(known?.version===version)return known.status;
    const view=await api.actors.sheet(token.actorId,{tokenId:token.id});
    const next=isDead(view.data,view.type||view.actorType||token.actorType)?'dead':'down';
    seen.set(token.id,{version,status:next});return next;
  }
  async function reconcile(tokens) {
    const current=new Map();
    for(const token of tokens)if(token.actorId&&token.systemId===SYSTEM_ID){
      if(stopped())return;
      const value=await status(token);if(value)current.set(token.id,{token,value});
    }
    for(let attempt=0;attempt<4;attempt++) {
      if(stopped())return;
      const saved=await storage.table.get(key),before=saved?.value||{},next={},mark=[],clear=[];
      for(const [id,{token,value}]of current) {
        if(value==='alive'){if(before[id]&&token.deathMarker)clear.push(id);}
        else {
          next[id]=value;
          if(value==='dead'&&before[id]!=='dead'&&!token.deathMarker)mark.push(id);
          if(value==='down'&&before[id]==='dead'&&token.deathMarker)clear.push(id);
        }
      }
      if(JSON.stringify(Object.entries(before).sort())===JSON.stringify(Object.entries(next).sort()))return;
      if(Object.keys(next).length>RECORD_LIMIT)return;
      for(let index=0;index<mark.length;index+=100)await api.tokens.deathMarker.set(mark.slice(index,index+100));
      for(let index=0;index<clear.length;index+=100)await api.tokens.deathMarker.clear(clear.slice(index,index+100));
      try{await storage.table.set(key,next,{expectedRevision:saved?.revision??null});return;}
      catch(error){if(error.code!=='conflict'||attempt===3)throw error;}
    }
  }
  const run=tokens=>{
    queue=queue.then(()=>stopped()?undefined:reconcile(tokens)).catch(error=>{
      if(!stopped()&&!['stale_context','cancelled','not_found'].includes(error?.code))console.error(error);
    });
    return queue;
  };
  return {
    tokens:run,
    // A third failed save changes the sheet but not its hit points.
    async actors(payload) {
      const next=new Map((payload?.actors||[]).map(actor=>[actor.id,actor.sheetVersion]));
      const changed=[...next].some(([id,version])=>actorVersions.has(id)&&actorVersions.get(id)!==version);
      actorVersions=next;
      if(changed&&!stopped())return run((await api.tokens.state({mapId:sceneId})).tokens||[]);
    },
  };
}

export function mountDeathMarkers(block,system) {
  const {api,storage,context,signal}=block;
  if(context.role!=='gm'||!context.sceneId||!api.tokens?.deathMarker)return;
  const markers=createDeathMarkers({api,storage,sceneId:context.sceneId,signal});
  const releases=[
    system.actorUpdates.subscribe(payload=>void markers.actors(payload).catch(()=>{})),
    api.events.on('tokens.changed',payload=>{if(Array.isArray(payload?.tokens))void markers.tokens(payload.tokens);}),
  ];
  const dispose=()=>{for(const release of releases.splice(0))release?.();};
  signal.addEventListener('abort',dispose,{once:true});
  return dispose;
}
