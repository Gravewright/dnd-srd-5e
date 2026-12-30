/** Keep sheet-owned actions with the chat messages they belong to, also when the chat draws them again. */
export function createChatRolls({api,styles=[]}) {
  const entries=new Map(),messages=new Map(),followers=new Set();
  let stopped=false;

  function disable(entry) {
    const controls=entry.node.querySelectorAll('button,input,select,textarea,fieldset');
    if(entry.node.matches('button,input,select,textarea,fieldset')&&!entry.node.disabled)entry.node.disabled=true;
    for(const control of controls)if(!control.disabled)control.disabled=true;
    entry.node.setAttribute('aria-disabled','true');
  }

  /** Takes the section away; the node keeps its callbacks for when the message is drawn again. */
  function hide(entry) {
    entry.node.remove();entry.section?.remove();
    entry.section=entry.message=undefined;
  }

  function retire(entry) {
    entry.signal?.removeEventListener('abort',entry.abort);
    entry.disabledObserver?.disconnect();
    hide(entry);
  }

  function show(id) {
    const entry=entries.get(id),message=messages.get(id);
    if(!entry||!message||entry.message===message)return;
    hide(entry);entry.message=message;
    entry.section=message.addSection(root=>{root.append(entry.node);},{for:'everyone'}).style(...styles);
  }

  const watch=api.chat.onMessage(message=>{
    if(stopped)return;
    messages.set(message.id,message);show(message.id);
    for(const follower of followers)follower(message);
    return ()=>{
      if(messages.get(message.id)!==message)return;
      messages.delete(message.id);const entry=entries.get(message.id);if(entry)hide(entry);
    };
  });

  function add(messageId,node,signal) {
    if(stopped){node?.remove();return;}
    if(messageId==null||!node||node.nodeType!==1)return;
    const id=String(messageId);
    if(!id)return;
    const old=entries.get(id);
    if(old?.node===node&&old.signal===signal){show(id);return;}
    if(old)retire(old);
    const entry={node,signal};
    node.setAttribute('translate','no');
    node.dataset.gw5ChatRoll=id;
    entry.abort=()=>{
      disable(entry);
      // Late callback cleanup must not reactivate actions on a closed sheet.
      if(!entry.disabledObserver) {
        const Observer=node.ownerDocument.defaultView.MutationObserver;
        entry.disabledObserver=new Observer(()=>disable(entry));
        entry.disabledObserver.observe(node,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
      }
    };
    entries.set(id,entry);
    if(signal?.aborted)entry.abort();
    else signal?.addEventListener('abort',entry.abort,{once:true});
    show(id);
  }

  /** Hears each message on the screen, those already there included. */
  function follow(listener) {
    followers.add(listener);
    for(const message of [...messages.values()])listener(message);
    return ()=>followers.delete(listener);
  }

  function stop() {
    if(stopped)return;
    stopped=true;
    watch.remove();
    for(const entry of entries.values())retire(entry);
    entries.clear();messages.clear();followers.clear();
  }

  return {add,follow,stop,shown:()=>[...messages.keys()]};
}
