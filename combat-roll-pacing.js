/** Respect the released host's shared chat/dice allowance without changing rolls.
 * Authorized history seeds this controller's short-lived observations. Other
 * scenes, deleted history and concurrent clients can still consume the quota.
 */
const WINDOW=10000, LIMIT=20, INTERVAL=2000;
const fail=code=>Object.assign(new Error(code),{code});
const limited=error=>error?.code==='too_many_messages'
  || error?.code==='invalid_data'&&error.message==='too_many_messages';

function wait(milliseconds,signal) {
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(fail('cancelled'));return;}
    const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);};
    const cancel=()=>{cleanup();reject(fail('cancelled'));};
    const timer=setTimeout(()=>{cleanup();resolve();},milliseconds);
    signal?.addEventListener('abort',cancel,{once:true});
  });
}

export function createCombatRollPacing({api,signal}={}) {
  let needsHistory=true;
  const enabled=typeof api?.chat?.history==='function';
  const messages=new Map(),receipts=new Map();
  const check=()=>{if(signal?.aborted)throw fail('cancelled');};
  const prune=()=>{
    const now=Date.now();
    for(const [id,entry]of messages)if(entry.expires<=now)messages.delete(id);
    for(const [id,entry]of receipts)if(entry.expires<=now)receipts.delete(id);
  };
  async function loadHistory() {
    if(!needsHistory||!enabled)return;
    const history=await api.chat.history({}, {signal});check();
    if(!Array.isArray(history))throw fail('unavailable');
    const now=Date.now();
    for(const message of history) {
      const author=message?.from?.id;
      if(typeof author!=='string'||author!==api.me.id||typeof message.id!=='string'||!Number.isFinite(message.at))continue;
      // A future/skewed timestamp can delay at most one host window.
      const remaining=Math.min(WINDOW,Math.max(0,WINDOW-(now-message.at)));
      if(remaining)messages.set(message.id,{expires:Math.max(messages.get(message.id)?.expires||0,now+remaining)});
    }
    needsHistory=false;prune();
  }
  async function capacity(requestId,authorize) {
    if(!enabled)return;
    prune();
    if(receipts.has(requestId))return;
    while(messages.size>=LIMIT) {
      const expires=[...messages.values()].map(entry=>entry.expires).sort((left,right)=>left-right)[messages.size-LIMIT];
      await wait(Math.min(INTERVAL,Math.max(1,expires-Date.now())),signal);
      await authorize(true);prune();
    }
  }
  function accepted(requestId,message) {
    if(!enabled)return;
    if(receipts.has(requestId))return;
    const id=typeof message?.id==='string'?message.id:`request:${requestId}`;
    const expires=messages.get(id)?.expires||Date.now()+WINDOW;
    messages.set(id,{expires});receipts.set(requestId,{expires});prune();
  }
  return {
    start(){needsHistory=true;},
    async run(requestId,perform,authorize) {
      check();await loadHistory();await capacity(requestId,authorize);
      let revalidate=false;
      for(let attempt=0;;attempt++) {
        check();await authorize(revalidate);revalidate=false;
        try {const result=await perform();accepted(requestId,result);return result;}
        catch(error) {
          // Never guess that a generic validation failure is a rate-limit response.
          if(!limited(error)||attempt===5)throw error;
          await wait(INTERVAL,signal);
          revalidate=true;
        }
      }
    },
  };
}
