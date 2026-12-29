import {packSource,sourceName} from './content-sources.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};

/** The books and table items a new character would be built from, one name each, and whether a class is among them. */
export function creationSources(snapshot,t){
  const names=new Map();let ready=false;
  for(const pack of snapshot?.state?.packs||[]){
    const source=packSource(pack);if(!names.has(source.key))names.set(source.key,sourceName(source,t));
    ready||=pack.entries.some(entry=>entry.kind==='item'&&entry.type==='class');
  }
  return {names:[...names.values()],ready};
}

/** "Guided" or "manual"; null when the window is closed. */
export function openCreationStart({doc,t,modal,snapshot,signal}){
  if(signal?.aborted)return Promise.resolve(null);
  const window=modal(t('character.new')),body=el(doc,'div','gw5-modal-body gw5-creation-start'),{names,ready}=creationSources(snapshot,t);
  window.append(body);
  return new Promise(resolve=>{
    let chosen=null;
    const option=(id,...lines)=>{
      const button=el(doc,'button','gw5-creation-option');button.type='button';button.dataset.gw5Creation=id;button.append(el(doc,'strong','',t(`creation.${id}`)),...lines);
      button.onclick=()=>{chosen=id;window.close();};body.append(button);return button;
    };
    const list=el(doc,'span','gw5-creation-sources');
    for(const name of names)list.append(el(doc,'span','gw5-creation-source',name));
    const guided=option('guided',el(doc,'small','',t(names.length?'creation.sources':'characterSources.none')),...(names.length?[list]:[]),...(names.length&&!ready?[el(doc,'small','',t('builderEmptyCategory',{category:t('builderClass')}))]:[]));
    guided.disabled=!ready;const manual=option('manual',el(doc,'small','',t('creation.manualText')));
    const abort=()=>{chosen=null;window.close();};signal?.addEventListener('abort',abort,{once:true});
    window.addEventListener('close',()=>{signal?.removeEventListener('abort',abort);resolve(chosen);},{once:true});
    (ready?guided:manual).focus();
  });
}
