import {icon} from './icons.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
export const searchText=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase();
export const ROW_TYPE='application/x-gw5-row';
// A name up to NAME_WIDTH stays on one line; a longer one wraps and is never cut.
const NAME_WIDTH=150,NARROW_NAME=100,CELL_WIDTH=150,GAP=4;

/** Columns that fit beside a readable name. The least important ones leave first. */
export function fittingColumns(columns,width,fixed=0,name=NAME_WIDTH){
  const kept=[...columns];
  const needed=()=>fixed+Math.min(name,width<400?NARROW_NAME:NAME_WIDTH)+kept.reduce((sum,column)=>sum+column.width+GAP,0);
  while(kept.length&&needed()>width){const last=kept.reduce((worst,column)=>column.priority<worst.priority?column:worst);kept.splice(kept.indexOf(last),1);}
  return kept.map(column=>column.id);
}

/** One list for every tab: 30px rows that use, open, move and carry the same menu. */
export function createLists({doc,t,signal,root,locale,prefs}) {
  const open=new Set(),state=new Map();let floating=null,tooltip=null,drag=null;
  const of=tab=>{if(!state.has(tab))state.set(tab,{query:'',filter:'all'});return state.get(tab);};
  const collator=()=>new Intl.Collator(locale(),{sensitivity:'base',numeric:true});

  // ---- floating menu and value sources
  function place(node,anchor){
    root.append(node);const box=root.getBoundingClientRect(),size=node.getBoundingClientRect(),margin=8;
    const left=Math.min(anchor.left,box.right-size.width-margin),below=anchor.bottom+4+size.height<=box.bottom-margin;
    node.style.left=`${Math.max(margin,left-box.left)}px`;
    node.style.top=`${Math.max(margin,below?anchor.bottom+4-box.top:anchor.top-4-size.height-box.top)}px`;
  }
  function closeMenu(focus=true){if(!floating)return;const {node,opener,abort}=floating;floating=null;abort.abort();node.remove();if(focus&&opener?.isConnected)opener.focus({preventScroll:true});}
  function menu(items,opener,point){
    closeMenu(false);hideTip();const node=el(doc,'div','gw5-menu');node.setAttribute('role','menu');node.setAttribute('aria-label',t('actions'));
    for(const item of items.filter(Boolean)){
      const button=el(doc,'button','',item.label);button.type='button';button.setAttribute('role','menuitem');button.disabled=!!item.disabled;button.tabIndex=-1;if(item.id)button.dataset.gw5Menu=item.id;
      button.onclick=event=>{closeMenu();void item.run(event);};node.append(button);
    }
    if(!node.childElementCount)return;
    const abort=new AbortController(),buttons=()=>[...node.querySelectorAll('button:not(:disabled)')];floating={node,opener,abort};
    place(node,point?{left:point.x,right:point.x,top:point.y,bottom:point.y}:opener.getBoundingClientRect());
    node.addEventListener('keydown',event=>{
      const list=buttons(),index=list.indexOf(doc.activeElement),target={ArrowDown:list[(index+1)%list.length],ArrowUp:list[(index-1+list.length)%list.length],Home:list[0],End:list.at(-1)}[event.key];
      if(target){event.preventDefault();event.stopPropagation();target.focus();}
      else if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();event.stopPropagation();closeMenu();}
    });
    doc.addEventListener('pointerdown',event=>{if(!node.contains(event.target))closeMenu(false);},{capture:true,signal:abort.signal});
    // The scroll that brought the row into view may still be reported after the click that opened the menu.
    doc.defaultView.requestAnimationFrame(()=>doc.defaultView.requestAnimationFrame(()=>{if(!abort.signal.aborted)root.addEventListener('scroll',()=>closeMenu(false),{capture:true,signal:abort.signal});}));
    buttons()[0]?.focus({preventScroll:true});
  }
  function hideTip(){tooltip?.node.remove();tooltip?.owner.removeAttribute('aria-describedby');tooltip=null;}
  /** Show where a number comes from on hover and on keyboard focus. */
  function sources(node,rows){
    const show=()=>{
      hideTip();const list=rows();if(!list.length)return;
      const tip=el(doc,'dl','gw5-tip');tip.setAttribute('role','tooltip');tip.id=`gw5-tip-${crypto.randomUUID()}`;
      for(const row of list){const line=el(doc,'div');line.append(el(doc,'dt','',row.name||(row.key?t(row.key):t('effect'))),el(doc,'dd','',row.text??(row.first?String(row.value):`${row.value<0?'−':'+'}${Math.abs(row.value)}`)));tip.append(line);}
      tooltip={node:tip,owner:node};node.setAttribute('aria-describedby',tip.id);place(tip,node.getBoundingClientRect());
    };
    node.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch')show();});node.addEventListener('pointerleave',hideTip);
    node.addEventListener('focus',()=>{if(node.matches(':focus-visible'))show();});node.addEventListener('blur',hideTip);
    node.addEventListener('keydown',event=>{if(event.key==='Escape'&&tooltip?.owner===node){event.stopPropagation();hideTip();}});
    return node;
  }

  // ---- dragging, shared with the favorites
  function draggable(node,source){
    node.draggable=true;
    node.addEventListener('dragstart',event=>{if(event.target!==node)return;event.stopPropagation();drag={...source,node};event.dataTransfer.effectAllowed='copyMove';event.dataTransfer.setData(ROW_TYPE,source.key||source.id);node.classList.add('gw5-dragging');hideTip();closeMenu(false);});
    node.addEventListener('dragend',()=>{drag=null;root.querySelectorAll('.gw5-dragging,.gw5-drop-before').forEach(item=>item.classList.remove('gw5-dragging','gw5-drop-before'));});
  }
  function droppable(node,accepts,drop){
    const over=event=>drag&&event.dataTransfer?.types.includes(ROW_TYPE)&&accepts(drag);
    node.addEventListener('dragover',event=>{if(!over(event))return;event.preventDefault();event.stopPropagation();node.classList.add('gw5-drop-before');});
    node.addEventListener('dragleave',event=>{if(!node.contains(event.relatedTarget))node.classList.remove('gw5-drop-before');});
    node.addEventListener('drop',event=>{node.classList.remove('gw5-drop-before');if(!over(event))return;event.preventDefault();event.stopPropagation();const source=drag;drag=null;drop(source);});
  }

  // ---- list
  const fixed=edit=>edit?18+GAP+20+GAP+66:20+GAP+22;
  /** The widest name and the widest value of each column, read once per drawn list. */
  function measure(view){
    if(view.gw5Sizes)return view.gw5Sizes;
    const wide=nodes=>Math.ceil(Math.max(0,...[...nodes].map(node=>node.getBoundingClientRect().width)));
    view.dataset.hidden='';view.classList.add('gw5-measuring');
    const sizes={name:wide(view.querySelectorAll('.gw5-line-name,.gw5-group h3')),columns:(view.gw5Columns||[]).map(column=>({...column,width:Math.min(CELL_WIDTH,Math.max(column.width,wide(view.querySelectorAll(`.gw5-cell-${column.id}`))))}))};
    view.classList.remove('gw5-measuring');if(sizes.name)view.gw5Sizes=sizes;return sizes;
  }
  function fit(){
    for(const view of root.querySelectorAll('[data-gw5-list]')){
      const {name,columns}=measure(view),edit=view.dataset.edit==='true',shown=fittingColumns(columns,view.clientWidth,fixed(edit)+GAP,name);
      const tracks=[...(edit?['18px']:[]),'20px','minmax(0,1fr)',...columns.filter(column=>shown.includes(column.id)).map(column=>`${column.width}px`),edit?'66px':'22px'];
      view.style.setProperty('--gw5-columns',tracks.join(' '));
      view.dataset.hidden=columns.filter(column=>!shown.includes(column.id)).map(column=>column.id).join(' ');
    }
  }
  function toolbar(tab,{filters,placeholder,redraw}){
    const bar=el(doc,'div','gw5-list-tools'),current=of(tab),search=el(doc,'input');
    search.type='search';search.placeholder=placeholder;search.setAttribute('aria-label',placeholder);search.value=current.query;search.dataset.gw5Key=`search-${tab}`;
    search.oninput=()=>{current.query=search.value;redraw();};
    search.onkeydown=event=>{if(event.key==='Escape'&&search.value){event.preventDefault();event.stopPropagation();search.value='';current.query='';redraw();}else if(event.key==='Enter')event.preventDefault();};
    const choose=(key,label,options,value,change)=>{
      const select=el(doc,'select');select.setAttribute('aria-label',label);select.dataset.gw5Key=`${key}-${tab}`;
      for(const [id,text] of options){const option=el(doc,'option','',text);option.value=id;select.append(option);}
      select.value=value;select.onchange=()=>{change(select.value);redraw();};bar.append(select);
    };
    bar.append(search);
    if(filters.length)choose('filter',t('filter'),[['all',t('sheet.filterAll')],...filters],filters.some(([id])=>id===current.filter)?current.filter:current.filter='all',value=>{current.filter=value;});
    choose('sort',t('sheet.sort'),[['manual',t('sheet.sortManual')],['name',t('sheet.sortName')]],prefs.get().sort?.[tab]||'manual',value=>prefs.set('sort',tab,value));
    return bar;
  }
  const manual=tab=>(prefs.get().sort?.[tab]||'manual')==='manual';
  function visible(tab,rows){
    const current=of(tab),query=searchText(current.query.trim());
    const kept=rows.filter(row=>(current.filter==='all'||row.tags?.has(current.filter))&&(!query||searchText([row.name,row.sub,row.search].join(' ')).includes(query)));
    return manual(tab)?kept:kept.sort((a,b)=>collator().compare(a.name,b.name));
  }
  function cell(column,value){
    const box=el(doc,'span',`gw5-cell gw5-cell-${column.id}`);if(value===null||value===undefined||value==='')return box;
    if(value.nodeType)box.append(value);else box.textContent=String(value);
    return box;
  }
  function line(tab,row,columns,{edit,move,redraw,section}){
    const article=el(doc,'article','gw5-line'),grid=el(doc,'div','gw5-grid'),key=`${tab}:${row.id}`,reorder=section.move||move,sortable=!!move&&manual(tab);
    if(row.entryId)article.dataset.entryId=row.entryId;article.dataset.gw5Row=row.id;if(row.off)article.classList.add('gw5-off');
    if(edit)grid.append(el(doc,'span','gw5-grip',sortable?'⠿':''));
    const toggle=el(doc,'button','gw5-chevron');toggle.type='button';toggle.tabIndex=-1;toggle.append(icon(doc,'chevron'));toggle.setAttribute('aria-label',t('sheet.details',{name:row.name}));
    const name=el(doc,'button','gw5-line-name');name.type='button';name.dataset.gw5Key=`row-${key}`;
    name.append(el(doc,'span','',row.name));for(const mark of row.marks||[]){const tag=el(doc,'abbr','gw5-mark',mark.text);tag.title=mark.title;name.append(tag);}
    if(row.sub)name.append(' ',el(doc,'small','',row.sub));
    const dots=el(doc,'button','gw5-dots');dots.type='button';dots.tabIndex=-1;dots.append(icon(doc,'dots'));dots.setAttribute('aria-haspopup','menu');dots.setAttribute('aria-label',t('sheet.menu',{name:row.name}));
    let detail=null;
    const show=value=>{
      toggle.setAttribute('aria-expanded',String(value));article.classList.toggle('gw5-open',value);
      if(value)open.add(key);else open.delete(key);
      if(value&&!detail){detail=el(doc,'div','gw5-detail');
        const hidden=el(doc,'dl','gw5-detail-hidden');for(const column of columns){const content=row.cells?.[column.id];if(content===null||content===undefined||content==='')continue;const item=el(doc,'div',`gw5-hidden-${column.id}`),copy=content.nodeType?row.plain?.[column.id]:content;if(!copy)continue;item.append(el(doc,'dt','',column.label),el(doc,'dd','',copy));hidden.append(item);}
        if(hidden.childElementCount)detail.append(hidden);const body=row.detail?.();if(body)detail.append(...[body].flat());article.append(detail);}
      else if(!value){detail?.remove();detail=null;}
    };
    toggle.onclick=()=>show(!open.has(key));
    name.onclick=event=>{if(row.use)void row.use(event);else show(!open.has(key));};if(!row.use)name.setAttribute('aria-expanded',String(open.has(key)));
    const items=()=>[...(row.menu?.()||[]),sortable&&{id:'up',label:t('sheet.moveUp'),run:()=>shift(-1),disabled:section.rows.indexOf(row)<=0},sortable&&{id:'down',label:t('sheet.moveDown'),run:()=>shift(1),disabled:section.rows.indexOf(row)>=section.rows.length-1}];
    const shift=step=>{const index=section.rows.indexOf(row),target=index+step;if(target<0||target>=section.rows.length)return;reorder(row.id,step<0?section.rows[target].id:section.rows[target+1]?.id??null,section.rows.map(item=>item.id));};
    dots.onclick=()=>menu(items(),dots);
    grid.oncontextmenu=event=>{event.preventDefault();event.stopPropagation();menu(items(),name,event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:undefined);};
    grid.append(toggle,name,...columns.map(column=>cell(column,row.cells?.[column.id])));
    if(edit){const tools=el(doc,'span','gw5-line-tools');tools.append(...(row.tools?.()||[]),dots);grid.append(tools);}else grid.append(dots);
    article.append(grid);show(open.has(key));
    article.addEventListener('keydown',event=>{
      if(event.target.matches('input,select,textarea'))return;
      const move=step=>{const names=[...root.querySelectorAll('.gw5-line-name')],next=names[names.indexOf(name)+step];next?.focus();next?.scrollIntoView({block:'nearest'});};
      const along=step=>{const list=[...grid.querySelectorAll('button:not(:disabled)')],next=list[list.indexOf(doc.activeElement)+step];next?.focus();};
      if(event.altKey&&['ArrowUp','ArrowDown'].includes(event.key)&&sortable){event.preventDefault();shift(event.key==='ArrowUp'?-1:1);}
      else if(event.key==='ArrowDown'){event.preventDefault();move(1);}else if(event.key==='ArrowUp'){event.preventDefault();move(-1);}
      else if(event.key==='ArrowRight'){event.preventDefault();along(1);}else if(event.key==='ArrowLeft'){event.preventDefault();along(-1);}
    });
    if(sortable||row.favorite)draggable(article,{kind:'row',id:row.id,key:row.favorite||'',section:section.id,tab});
    // A row dragged down lands after its target, one dragged up lands before it.
    if(sortable)droppable(article,source=>source.kind==='row'&&source.tab===tab&&source.section===section.id&&source.id!==row.id,source=>{
      const ids=section.rows.map(item=>item.id),target=ids.indexOf(row.id);reorder(source.id,ids.indexOf(source.id)<target?ids[target+1]??null:row.id,ids);
    });
    return article;
  }
  /** Sections with their rows. Outside edit mode an empty section is absent. */
  function list(tab,{sections,columns,edit=false,move}){
    const view=el(doc,'div','gw5-list-view'),used=columns.filter(column=>column.always&&edit||sections.some(section=>section.rows.some(row=>{const value=row.cells?.[column.id];return value!==undefined&&value!==null&&value!=='';})));
    view.dataset.gw5List=tab;view.dataset.edit=String(edit);view.gw5Columns=used;let shown=0;
    for(const source of sections){
      const section={...source,rows:visible(tab,source.rows)};if(!section.rows.length&&!(source.keep&&!of(tab).query&&of(tab).filter==='all'))continue;
      shown++;const box=el(doc,'section','gw5-group');box.dataset.gw5Group=section.id;const head=el(doc,'header','gw5-grid'),key=`${tab}:${section.id}`;
      const fold=el(doc,'button','gw5-chevron');fold.type='button';fold.append(icon(doc,'chevron'));fold.setAttribute('aria-label',t('sheet.section',{name:section.title}));fold.dataset.gw5Key=`fold-${key}`;
      const title=el(doc,'h3','',section.title);if(section.extra)title.append(section.extra);
      const body=el(doc,'div','gw5-lines');
      const toggle=folded=>{fold.setAttribute('aria-expanded',String(!folded));box.classList.toggle('gw5-folded',folded);body.replaceChildren(...(folded?[]:section.rows.map(row=>line(tab,row,used,{edit,move,section}))));};
      fold.onclick=()=>{const folded=!prefs.get().folded?.[key];prefs.set('folded',key,folded);toggle(folded);};
      if(edit)head.append(el(doc,'span'));
      head.append(fold,title,...used.map(column=>{const label=cell(column,section.rows.some(row=>row.cells?.[column.id]!==undefined&&row.cells[column.id]!==null&&row.cells[column.id]!=='')?column.label:'');return label;}),el(doc,'span'));
      if(source.drop&&move)droppable(box,item=>!!item.key&&item.section!==section.id,source.drop);
      box.append(head,body);toggle(!!prefs.get().folded?.[key]&&!of(tab).query);view.append(box);
    }
    if(!shown)view.append(el(doc,'p','gw5-empty',t(sections.some(section=>section.rows.length)?'noResults':'empty')));
    return view;
  }
  // Text measured before the sheet's font arrives has other widths.
  void doc.fonts?.ready?.then(()=>{if(signal.aborted)return;for(const view of root.querySelectorAll('[data-gw5-list]'))delete view.gw5Sizes;fit();});
  let observer;const watch=node=>{observer?.disconnect();const Observer=doc.defaultView?.ResizeObserver;if(Observer){observer=new Observer(()=>fit());observer.observe(node);}};
  signal.addEventListener('abort',()=>{observer?.disconnect();closeMenu(false);hideTip();},{once:true});
  return {toolbar,list,menu,closeMenu,sources,hideTip,draggable,droppable,fit,watch,
    reveal(tab){const current=of(tab);current.query='';current.filter='all';}};
}
