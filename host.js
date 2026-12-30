/** The few places where this package meets the module API: styles, windows, scenes and mounted parts. */

/** Style files, once all are in the page. Between them, the later one wins. */
export async function loadStyles(api,paths){
  const loaded=paths.map(path=>api.styles.load(path));
  await Promise.all(loaded.map(style=>style.ready));
  return loaded;
}

/**
 * One window of the system. The answer is its content element, with `close(force)`,
 * `rename(title)` and a `close` event once it is gone. While its `canClose()` answers false it
 * stays open.
 */
export function openModal({api,styles=[]},title,{signal=api.signal,width=610,opener=globalThis.document?.activeElement}={}){
  let body;
  const window=api.screen.modal({title,width,
    render(root){body=root;root.classList.add('gw5-modal');root.setAttribute('translate','no');},
    canClose:()=>body.canClose?.()??true,
    onClose(){
      signal?.removeEventListener('abort',abort);body.dispatchEvent(new Event('close'));
      queueMicrotask(()=>{if(!signal?.aborted&&opener?.isConnected&&!opener.disabled&&!opener.closest('[inert]'))opener.focus();});
    }}).style(...styles);
  const abort=()=>window.close(true);
  signal?.addEventListener('abort',abort,{once:true});
  body.close=force=>window.close(force===true);
  body.rename=title=>window.update({title});
  body.focus=()=>window.open();
  return body;
}

/** The scene this member has open, or the one that opens next when there is no map on the page. */
export async function openScene(api){
  if(api.map?.scene)return api.map.scene.id;
  const scenes=await api.scenes.state();
  return scenes.navigatingMapId||scenes.activeMapId||null;
}

/** A signal for one drawn part, which also ends with the module, and how to end it. */
export function lifetime(api){
  const own=new AbortController();
  return {signal:AbortSignal.any([api.signal,own.signal]),end:()=>own.abort()};
}
