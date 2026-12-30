/** Bring actions that players hand over into the GM's own journal.
 *
 * The chat line says that one exists; the player's sheet holds it. A sheet is
 * read only while such a line is still unmatched.
 */
import {findActivityItem} from './activities.js';

const WAIT=30000,PARTY=24;

export function createSharedActions({api,controller,mechanicsOf,attach,signal,now=Date.now}){
  const lines=new Map(),handled=new Set();let versions=new Map(),recent=new Map(),queue=Promise.resolve();
  const stopped=()=>signal?.aborted;
  const run=task=>{queue=queue.then(()=>stopped()?undefined:task()).catch(error=>{if(!stopped()&&!['stale_context','cancelled'].includes(error?.code))console.error(error);});return queue;};
  const waiting=()=>{for(const [id,at]of lines)if(now()-at>WAIT)lines.delete(id);return lines.size>0;};
  async function take(entry,actorId,data){
    const item=findActivityItem(data,entry),action=await controller.adopt(entry,actorId,{mechanics:entry.collection==='spells'?await mechanicsOf?.(item,data.rulesEdition||'2014'):undefined});
    if(!stopped())attach(action,entry.messageId);
  }
  async function read(actorIds){
    for(const actorId of actorIds){
      if(stopped()||!waiting())return;
      let view;try{view=await api.actors.sheet(actorId,{});}catch(error){if(['not_found','permission_denied','forbidden'].includes(error?.code))continue;throw error;}
      for(const entry of Array.isArray(view.data?.sharedActions)?view.data.sharedActions:[]){
        const id=String(entry?.messageId||'');if(!lines.has(id)||handled.has(id))continue;
        // A malformed or outdated entry is skipped; the player may send it again.
        try{await take(entry,actorId,view.data);}catch(error){if(!['activity_invalid','activity_item_missing'].includes(error?.code))throw error;}
        lines.delete(id);handled.add(id);
      }
    }
  }
  const moved=()=>{const ids=[...recent].filter(([,at])=>now()-at<=WAIT).map(([id])=>id);recent=new Map();return ids;};
  return {
    /** A chat line without a roll may announce an action. */
    message(payload){
      const row=payload?.message??payload;if(!row?.id||row.roll||row.deleted||handled.has(String(row.id)))return;
      lines.set(String(row.id),now());return recent.size?run(()=>read(moved())):undefined;
    },
    actors(payload){
      const rows=(payload?.actors||[]).filter(row=>row.actorType==='character'),next=new Map(rows.map(row=>[row.id,row.sheetVersion]));
      for(const [id,version]of next)if(versions.has(id)&&versions.get(id)!==version)recent.set(id,now());
      versions=next;return recent.size&&waiting()?run(()=>read(moved())):undefined;
    },
    /** Lines already in the chat when the GM arrives. */
    async restore(messageIds){
      if(!messageIds.length)return;
      const {actors=[]}=await api.actors.state();for(const id of messageIds)if(!handled.has(id))lines.set(id,now());
      return run(()=>read(actors.filter(row=>row.actorType==='character').slice(0,PARTY).map(row=>row.id)));
    },
    /** The first messages on the screen were there before this page; the others arrive one by one. */
    follow(chat){
      const seen=new Set();let first=[],timer;
      const begin=()=>{const waiting=first.filter(message=>!message.roll).slice(-20).map(message=>message.id);first=null;void this.restore(waiting).catch(error=>{if(!stopped())console.error(error);});};
      const release=chat.follow(message=>{
        if(seen.has(message.id))return;seen.add(message.id);
        if(!first)return void this.message(message);
        first.push(message);timer??=setTimeout(begin,100);
      });
      signal?.addEventListener('abort',()=>{release();clearTimeout(timer);},{once:true});
    },
    idle:()=>queue,
  };
}
