import {areaMarker,areaPath,insideArea,mapScale,originDistance,placementMode,tokenBox} from './area-template.js';

const SVG='http://www.w3.org/2000/svg',COLOR='#c9a44c',LIMIT=20;
const fail=code=>Object.assign(new Error(code),{code});

/** Aim an area on the open scene and keep it there as a native map marker. */
export function createAreaPlacement({api,t}){
  const overlays=new Map();let cancelCurrent;
  function mount(block){
    const scene=block.context.sceneId;overlays.set(scene,block);
    const release=()=>{if(overlays.get(scene)===block)overlays.delete(scene);};
    block.signal?.addEventListener('abort',release,{once:true});return release;
  }
  const available=sceneId=>overlays.has(sceneId);
  async function scene(sceneId){
    const [maps,tokens]=await Promise.all([api.maps.state(),api.tokens.state({mapId:sceneId})]),map=(maps.maps||[]).find(row=>row.id===sceneId);
    if(!map)throw fail('not_found');
    const scale=mapScale(map);
    return {scale,tokens:(tokens.tokens||[]).filter(token=>token.actorId).map(token=>({id:token.id,token,box:tokenBox(token,scale)}))};
  }
  const inside=(markers,tokens,casterId)=>tokens.filter(({id,box})=>id!==casterId&&markers.some(marker=>insideArea(marker,box))).map(({id})=>id);

  /** Resolves with the chosen areas, or null when the person gives up. */
  async function place({sceneId,casterId,template,steps=0,range=null}){
    const block=overlays.get(sceneId);if(!block)throw fail('areaSceneRequired');
    cancelCurrent?.();
    const {scale,tokens}=await scene(sceneId),caster=tokens.find(row=>row.id===casterId)?.box||null,mode=placementMode(template,caster);
    if(template.self&&!caster)throw fail('areaCasterRequired');
    const done=markers=>({markers,tokens:inside(markers,tokens,casterId)});
    if(mode==='fixed')return done([areaMarker(template,{caster,scale,steps})]);
    const boxes=tokens.map(row=>row.box),total=Math.min(LIMIT,template.count||1),chosen=[];
    const {root,viewport,signal}=block,doc=root.ownerDocument,view=doc.defaultView;
    const layer=doc.createElement('div'),svg=doc.createElementNS(SVG,'svg'),group=doc.createElementNS(SVG,'g'),bar=doc.createElement('div'),status=doc.createElement('span');
    layer.className='gw5-area';layer.tabIndex=0;layer.setAttribute('role','application');layer.setAttribute('aria-label',t('areaPlace'));layer.setAttribute('translate','no');
    bar.className='gw5-area-bar';status.setAttribute('role','status');svg.append(group);layer.append(svg,bar);root.append(layer);
    const rect=layer.getBoundingClientRect(),middle=viewport.viewportToScene({x:rect.width/2,y:rect.height/2});
    let aim=mode==='direction'?{x:caster.x+caster.half*4,y:caster.y}:caster&&range!==null?{x:caster.x+Math.min(range,30)*scale.foot,y:caster.y}:middle,marker,frame,finish,shown='';
    const button=(label,run)=>{const node=doc.createElement('button');node.type='button';node.className='gw5-button';node.textContent=t(label);node.onclick=run;return node;};
    const confirm=button('areaConfirm',()=>accept()),cancel=button('cancel',()=>finish(null)),close=button('areaFinish',()=>finish(done(chosen)));
    close.hidden=true;bar.append(status,confirm,close,cancel);
    const outline=(value,cls)=>{const path=doc.createElementNS(SVG,'path');path.setAttribute('class',cls);path.setAttribute('d',areaPath(value));path.setAttribute('transform',`translate(${value.origin.x} ${value.origin.y}) rotate(${value.direction})`);return path;};
    function draw(){
      marker=areaMarker(template,{caster,aim,scale,boxes,steps});
      const all=[...chosen,marker],held=new Set(inside(all,tokens,casterId));
      group.replaceChildren(...chosen.map(value=>outline(value,'gw5-area-kept')),outline(marker,'gw5-area-shape'),...tokens.filter(row=>held.has(row.id)).map(({box})=>{
        const ring=doc.createElementNS(SVG,'circle');ring.setAttribute('class','gw5-area-hit');ring.setAttribute('cx',box.x);ring.setAttribute('cy',box.y);ring.setAttribute('r',box.half);return ring;}));
      const far=range!==null&&caster&&mode==='point'?originDistance(marker,caster,scale):0;
      status.textContent=[...(total>1?[`${chosen.length+1} / ${total}`]:[]),t('areaTargets',{count:held.size}),...(far>range&&range!==null?[t('areaOutOfRange')]:[])].join(' · ');
      status.dataset.far=String(range!==null&&far>range);
    }
    // The map may move or zoom underneath; the drawing follows it frame by frame.
    function follow(){
      const origin=viewport.sceneToViewport({x:0,y:0}),unit=viewport.sceneToViewport({x:1,y:0}),next=`translate(${origin.x} ${origin.y}) scale(${unit.x-origin.x})`;
      if(next!==shown){shown=next;group.setAttribute('transform',next);}
      frame=view.requestAnimationFrame(follow);
    }
    const locate=event=>{const box=layer.getBoundingClientRect();aim=viewport.viewportToScene({x:event.clientX-box.left,y:event.clientY-box.top});draw();};
    function accept(){
      if(chosen.length>=total)return;
      chosen.push(marker);if(chosen.length===total)return finish(done(chosen));
      close.hidden=false;draw();
    }
    // The board reads the pointer before anything inside it does, so the first button is taken
    // at the window. The other buttons, the wheel and a second finger still move the map.
    let pressed=null;const hold=new AbortController(),mine=event=>layer.contains(event.target)&&!bar.contains(event.target)&&event.isPrimary!==false;
    const take=(type,run)=>view.addEventListener(type,event=>{if(bar.contains(event.target)?/^(pointer|mouse)/.test(type):mine(event)&&run(event)!==false)event.stopImmediatePropagation();},{capture:true,signal:hold.signal});
    bar.addEventListener('click',event=>event.stopPropagation());
    take('pointermove',event=>{locate(event);return (event.buttons&6)===0;});
    take('pointerdown',event=>{if(event.button!==0)return false;event.preventDefault();layer.focus();locate(event);pressed=event.pointerType;});
    take('pointerup',event=>{
      if(event.button!==0)return false;const kind=pressed;pressed=null;
      // A finger covers what it touches, so touch aims first and the button confirms.
      if(kind==='mouse')accept();
    });
    for(const type of ['mousedown','mouseup','click','dblclick'])take(type,event=>event.button===0);
    layer.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();return finish(null);}
      if(event.target!==layer)return;
      const move={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
      if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();return accept();}
      if(!move)return;event.preventDefault();event.stopPropagation();
      if(mode==='direction'){
        const turn=Math.atan2(aim.y-caster.y,aim.x-caster.x)+(move[0]+move[1])*Math.PI/(template.shape==='cube'?2:12),reach=caster.half*4;
        aim={x:caster.x+Math.cos(turn)*reach,y:caster.y+Math.sin(turn)*reach};
      }else aim={x:aim.x+move[0]*scale.cell,y:aim.y+move[1]*scale.cell};
      draw();
    });
    return new Promise(resolve=>{
      let ended=false;
      finish=value=>{
        if(ended)return;ended=true;cancelCurrent=undefined;
        hold.abort();view.cancelAnimationFrame(frame);signal?.removeEventListener('abort',abort);layer.remove();resolve(value);
      };
      const abort=()=>finish(null);
      signal?.addEventListener('abort',abort,{once:true});cancelCurrent=abort;
      draw();follow();layer.focus();
    });
  }
  const patch=(mapId,data)=>api.maps.updateObjects({mapId,area:'markers',action:'patch',data},{requestId:crypto.randomUUID()});
  async function show(sceneId,markers,{title,secret=false}){
    const upserts=markers.map(marker=>({...marker,id:crypto.randomUUID(),color:COLOR,audience:secret?'gm':'campaign',title:String(title).replace(/[\r\n\t]/g,' ').slice(0,120),titleEnabled:true}));
    await patch(sceneId,{upserts,removed:[]});return upserts.map(row=>row.id);
  }
  /** Remove markers that are still there. One moved meanwhile is read again and removed too. */
  async function remove(sceneId,ids){
    for(let attempt=0;ids?.length;attempt++){
      const layers=await api.maps.layers({mapId:sceneId}),removed=(layers.markers||[]).filter(row=>ids.includes(row.id)&&row.canEdit!==false).map(row=>({id:row.id,expected_version:row.version}));
      if(!removed.length)return;
      try{await patch(sceneId,{upserts:[],removed});return;}
      catch(error){if(error.code!=='conflict'||attempt===3)throw error;}
    }
  }
  return {mount,available,place,show,remove,cancel:()=>cancelCurrent?.()};
}
