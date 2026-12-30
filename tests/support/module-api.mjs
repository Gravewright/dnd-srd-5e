/** A small stand-in for the module API: what changes, and what the system adds to the table. */

/** `api` with onChange in each area, `emit(name, payload)` to call its listeners and the actor updates of the system. */
export function changing(api){
  const listeners=new Map(),of=name=>listeners.get(name)||listeners.set(name,new Set()).get(name);
  const watch=name=>handler=>{of(name).add(handler);return {remove(){of(name).delete(handler);}};};
  const next={...api};
  for(const area of ['combat','actors','tokens'])next[area]={...api[area],onChange:watch(`${area}.changed`)};
  const actorUpdates={subscribe:handler=>{const {remove}=next.actors.onChange(handler);return remove;}};
  return {api:next,actorUpdates,emit:(name,payload)=>{for(const handler of [...of(name)])handler(payload);},count:()=>[...listeners.values()].reduce((sum,set)=>sum+set.size,0)};
}

/** An api that records every contribution of `setup`; `parts` adds or replaces what a test needs. */
export function recording({signal,i18n,assets,...parts}={}){
  const added=[],styles=[],watched=[],stops=[];
  const handle={remove(){},style(...given){added.at(-1).styles=given.map(style=>style.path);return handle;}};
  const add=(name,render,options)=>{added.push({name,render,options});return handle;};
  const change=name=>()=>{watched.push(name);return {remove(){}};};
  const area=name=>({onChange:change(name),replace:render=>add(`${name}.replace`,render),
    addSection:(render,options)=>add(`${name}.addSection`,render,options),...parts[name]});
  const api={id:'gravewright.5e-srd',me:{id:'gm',role:'gm'},signal:signal||new AbortController().signal,i18n,assets,onStop:run=>stops.push(run),
    storage:parts.storage||{table:{get:async()=>null},user:{get:async()=>null}},
    styles:{load:path=>{styles.push(path);return {path,ready:Promise.resolve(),applyTo:element=>element};}},
    ...Object.fromEntries(['sheet','combat','tokens','settings','actors','compendiums','items','dice'].map(name=>[name,area(name)])),
    chat:{onMessage:change('chat.message')},
    map:{scene:null,onOpen:change('map.open'),onClose:change('map.close')}};
  return {api,added,styles,watched,stop:()=>{for(const run of stops)run();}};
}
