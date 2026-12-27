import {matchesEdition} from './edition.js';
import {ABILITIES,SKILLS,get,numeric,signed,damage,heal,stabilize,endConcentration,hitDicePools,skillAbility,conditionSet,tracksUses} from './rules.js';
import {ITEM_LISTS,ACTION_KINDS,actionKind,entryTags,rowValues,quantityOf,armorSources,weaponSources,spellSources,skillSources,saveSources,initiativeSources,passiveSkill,carrying,spellRule,paragraphs,parseAmount,applyAmount,manualOrder,moveInOrder,favoriteKeys,toggleFavorite,preparedLimit} from './sheet-data.js';
import {createLists} from './sheet-list.js';
import {canRemoveCharacterItem} from './character-policy.js';
import {equippedItems,attunedItems} from './item-drop.js';
import {CONDITION_IDS} from './automation-ui.js';
import {canCreateCharacter} from './character-builder-ui.js';
import {icon} from './icons.js';

const LABEL={str:'dnd5e.ui.forca',dex:'dnd5e.ui.destreza',con:'dnd5e.ui.constituicao',int:'dnd5e.ui.inteligencia',wis:'dnd5e.ui.sabedoria',cha:'dnd5e.ui.carisma'};
const ABBR={str:'dnd5e.abbr.for',dex:'dnd5e.abbr.des',con:'dnd5e.abbr.con',int:'dnd5e.abbr.int',wis:'dnd5e.abbr.sab',cha:'dnd5e.abbr.car'};
const COINS=[['pp','dnd5e.ui.pl'],['gp','dnd5e.ui.po'],['ep','dnd5e.ui.pe'],['sp','dnd5e.ui.pp'],['cp','dnd5e.ui.pc']];
const TABS=[['main','sheet.main'],['spells','dnd5e.ui.magias'],['inventory','dnd5e.ui.inventario'],['features','features'],['effects','effects'],['bio','dnd5e.ui.biografia']];
const KIND_LABEL={action:'action',bonus:'bonusAction',reaction:'reaction',other:'sheet.other'};
const TAB_OF={'sheet.weapons':'inventory','sheet.inventory':'inventory','sheet.equipment':'inventory','sheet.spells':'spells','sheet.features':'features','sheet.effects':'effects'};
const title=id=>id[0].toUpperCase()+id.slice(1);

export const characterTab=path=>TAB_OF[path]||'main';

/** The player sheet: banner, a line of numbers, tabs and one scrolling panel. Documents are written through the sheet's own save queue. */
export function createCharacterSheet(env){
  const {doc,t,api,context,root:shell,signal,storage,field,button,roll,changed}=env;
  const d=()=>env.draft(),can=()=>env.view().canEdit,edition=()=>env.edition();
  const el=(tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  let tab='main',edit=false,saved={};
  const prefs={get:()=>saved,set(group,key,value){saved={...saved,[group]:{...saved[group],[key]:value}};void storage.local.set('sheet-view',saved).catch(()=>{});}};
  const lists=createLists({doc,t,signal,root:shell,locale:()=>api.i18n.locale,prefs});
  const ready=storage.local.get('sheet-view').then(value=>{if(value&&typeof value==='object')saved=value;}).catch(()=>{});
  const available=(path)=>get(d(),`sheet.${path}`,[]).filter?.(item=>matchesEdition(item?.data,edition()))||[];
  const everything=()=>[...ITEM_LISTS,'effects'].flatMap(path=>available(path).map(entry=>({entry,path})));
  const find=id=>everything().find(row=>row.entry.id===id);
  const latest=(path,id)=>get(d(),`sheet.${path}`,[]).find(item=>item.id===id);
  const damageType=type=>type?t('damageType'+title(type)):'';
  const conditionName=id=>t('condition'+title(id));

  // ---- writes
  function update(path,id,change){
    if(!can()||path==='effects'&&context.role!=='gm')return;
    const list=structuredClone(get(d(),`sheet.${path}`,[])),item=list.find(row=>row.id===id);if(!item)return;
    change(item);changed(`sheet.${path}`,list,{internal:true});env.render();
  }
  const write=(path,value,options)=>{changed(path,value,options);env.render();};
  function equip(path,entry,value){for(const [key,list] of Object.entries(equippedItems(d(),`sheet.${path}`,entry.id,value)))changed(key,list,{internal:true});env.render();}
  function attune(path,entry,value){try{for(const [key,list] of Object.entries(attunedItems(d(),`sheet.${path}`,entry.id,value)))changed(key,list,{internal:true});env.render();}catch(cause){env.dropError(cause);}}
  const act=(node,run)=>{node.type='button';node.onclick=async event=>{event.stopPropagation();await env.act(node,event,run);};return node;};
  /** `local` controls only change what this window shows, so they answer without asking the server first. */
  function control(cls,label,run,{text,glyph,disabled=false,key,pressed,local=false}={}){
    const node=act(el('button',cls,text),run);if(local)node.onclick=event=>{event.stopPropagation();run(event);};if(glyph)node.append(icon(doc,glyph));
    if(label){node.setAttribute('aria-label',label);if(glyph||!text)node.title=label;}
    node.disabled=disabled;if(key)node.dataset.gw5Key=key;if(pressed!==undefined)node.setAttribute('aria-pressed',String(pressed));return node;
  }
  /** Click a number and type -7, +5 or 20. Enter applies, Escape leaves it as it was. */
  function amount({label,text,current,apply,key,options,disabled=!can(),cls=''}){
    const host=el('span',`gw5-amount ${cls}`),show=control('gw5-amount-value',`${label} · ${text}`,()=>open(),{text,disabled,key,local:true});host.append(show);
    function open(){
      if(host.dataset.open)return;host.dataset.open='true';const release=env.hold();let done=false,extra=null;
      const input=el('input');input.type='text';input.inputMode='text';input.maxLength=8;input.value=String(current);input.setAttribute('aria-label',label);input.dataset.gw5Key=key;input.autocomplete='off';
      const finish=accept=>{
        if(done)return;const typed=accept?parseAmount(input.value):null;
        if(accept&&!typed){input.setAttribute('aria-invalid','true');return;}
        done=true;release();delete host.dataset.open;
        if(typed&&!(typed.mode==='set'&&typed.value===numeric(current)))apply(typed,extra?.options?.());else{panel?.remove();host.replaceChildren(show);show.focus();}
      };
      let panel=null;
      const refresh=()=>{
        input.removeAttribute('aria-invalid');if(!options)return;const typed=parseAmount(input.value);
        if(typed?.mode==='subtract'&&!panel){panel=el('div','gw5-amount-options');extra=options(panel);const confirm=el('button','gw5-button',t('apply'));confirm.type='button';confirm.onclick=()=>finish(true);panel.append(confirm);(host.closest('.gw5-hp')||host).append(panel);panel.addEventListener('keydown',keys);panel.addEventListener('focusout',leave);}
        else if(typed?.mode!=='subtract'&&panel){panel.remove();panel=null;extra=null;}
      };
      const keys=event=>{if(event.key==='Enter'&&event.target.tagName!=='BUTTON'){event.preventDefault();event.stopPropagation();finish(true);}else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish(false);}};
      const leave=event=>{const next=event.relatedTarget;if(done||next&&(host.contains(next)||panel?.contains(next)))return;queueMicrotask(()=>{if(!done&&!host.contains(doc.activeElement)&&!panel?.contains(doc.activeElement))finish(!!parseAmount(input.value));});};
      input.oninput=refresh;input.addEventListener('keydown',keys);input.addEventListener('focusout',leave);
      host.replaceChildren(input);input.focus();input.select();
    }
    return host;
  }
  const number=(label,path,{text,max,key=path,cls,limit=1000000}={})=>{const value=numeric(get(d(),path,0));return amount({label,text:text??String(value),current:value,key,cls,apply:typed=>write(path,Math.trunc(applyAmount(value,typed,max??limit)))});};

  // ---- use, favorites, chat
  const usable=(path,item)=>path!=='effects'&&(path==='weapons'||path==='spells'||tracksUses(item)||item.type==='consumable'||!!item.data?.activities?.length||!!rowValues(d(),item,path).damage||(path==='features'||item.equipped===true)&&['action','bonus','reaction'].includes(actionKind(item,path,edition())));
  const use=(path,item)=>env.useActivity(`sheet.${path}`,latest(path,item.id));
  const setFavorite=key=>{write('sheet.favorites',toggleFavorite(d(),key),{internal:true});};
  const isFavorite=key=>favoriteKeys(d()).includes(key);
  function moveEntry(id,before,ids){
    const order=manualOrder(everything().map(row=>row.entry),d().listOrder).map(entry=>entry.id),shown=moveInOrder(ids,id,before),slots=order.map((value,index)=>shown.includes(value)?index:-1).filter(index=>index>=0);
    slots.forEach((slot,index)=>{order[slot]=shown[index];});write('sheet.listOrder',order,{internal:true});
  }
  async function toChat(entry,path){
    const text=[entry.name,...paragraphs(path==='spells'?spellRule(entry.data?.description):entry.data?.description||entry.data?.benefits)].join('\n');
    await api.chat.send({text:text.length>1990?`${text.slice(0,1989)}…`:text});
  }
  function duplicate(path,entry){
    const copy=structuredClone(entry);copy.id=crypto.randomUUID();copy.equipped=false;copy.attuned=false;delete copy.advancementParentIds;
    changed(`sheet.${path}`,[...get(d(),`sheet.${path}`,[]),copy],{internal:true});env.render();
  }
  function editEntry(path,entry){
    const modal=env.openModal(entry.name),body=el('div','gw5-modal-body');modal.append(body);const allowed=can()&&(path!=='effects'||context.role==='gm');
    const item=()=>latest(path,entry.id);
    const check=(label,value,change)=>{const wrap=el('label','gw5-checkbox',t(label)),input=el('input');input.type='checkbox';input.checked=value;input.disabled=!allowed;input.onchange=()=>{change(input.checked);input.checked=!!read();};const read=()=>label==='enabled'?item()?.enabled!==false:label==='attuned'?item()?.attuned:label==='equipped'?item()?.equipped:item()?.prepared;wrap.append(input);body.append(wrap);};
    const count=(label,value,max,change)=>{const wrap=el('label','gw5-field',t(label)),input=el('input');input.type='number';input.min='0';input.max=String(max);input.step='1';input.value=String(value);input.disabled=!allowed;input.onchange=()=>{if(input.validity.valid)change(Math.trunc(numeric(input.value)));};wrap.append(input);body.append(wrap);};
    if(path==='spells'&&numeric(entry.data?.level)>0)check('prepared',!!entry.prepared,value=>update(path,entry.id,row=>{row.prepared=value;}));
    if(['weapons','inventory','equipment'].includes(path)){
      count('quantity',quantityOf(entry),1000000,value=>update(path,entry.id,row=>{row.quantity=value;}));
      if(entry.type!=='consumable')check('equipped',!!entry.equipped,value=>equip(path,entry,value));
      if(entry.data?.requiresAttunement)check('attuned',!!entry.attuned,value=>attune(path,entry,value));
    }
    if(tracksUses(entry))count('remainingUses',numeric(entry.data.uses.value),numeric(entry.data.uses.max),value=>update(path,entry.id,row=>setUses(row,value)));
    if(path==='effects')check('enabled',entry.enabled!==false,value=>enable(entry,value));
    const text=el('div','gw5-detail');text.append(...describe(entry,path));body.append(text,button(t('done'),async()=>{await env.flush();modal.close();}));
  }
  const setUses=(row,value)=>{row.data.uses.value=Math.max(0,Math.min(numeric(row.data.uses.max),value));row.data.usesSpent=Math.max(0,numeric(row.data.uses.max)-row.data.uses.value);};
  const enable=(entry,value)=>update('effects',entry.id,row=>{row.enabled=value;if(value){if(row.data?.duration&&typeof row.data.duration==='object')delete row.data.duration.remaining;delete row.duration;}});
  const enumLabel=(type,path,value)=>{const visit=node=>node?.path===path?node:(node?.children||[]).map(visit).find(Boolean),choice=visit(env.itemLayouts[`items/${type}`]?.body)?.options?.find(option=>option.value===value);return choice?t(choice.labelKey||choice.label):String(value||'');};
  const rangeText=value=>{
    const text=String(value||'').trim();if(/^ft\.?$/i.test(text))return '';
    return {touch:t('sheet.rangeTouch'),self:t('sheet.rangeSelf')}[text.toLowerCase()]||text.replace(/([\d,.]+(?:\s*\/\s*[\d,.]+)?)\s*(?:ft\.?|feet)(?![a-z])/gi,(_,feet)=>t('sheet.feet',{value:feet.replace(/\s/g,'')}));
  };

  function describe(entry,path){
    const data=entry.data||{},facts=el('dl','gw5-facts'),fact=(label,value)=>{if(!value)return;const line=el('div');line.append(el('dt','',t(label)),el('dd','',value));facts.append(line);};
    if(path==='spells'){
      fact('sheet.school',enumLabel('spell','sheet.school',data.school));fact('castingTime',data.casting_time);fact('range',rangeText(data.range));fact('duration',data.duration);
      const c=data.components||{};fact('dnd5e.ui.componentes',[c.v&&'V',c.s&&'S',c.m&&'M'].filter(Boolean).join(', ')+(data.materials?` (${data.materials})`:''));
    }else if(path==='weapons'||entry.type==='armor'){
      if(data.versatile)fact('sheet.twoHands',rowValues(d(),entry,'weapons').damage?.versatile);
      if(entry.type==='armor')fact('armorClass',String(data.base_ac??''));
      const props=Object.entries(data.props||{}).filter(([,value])=>value===true).map(([key])=>t(`sheet.property.${key}`));fact('sheet.properties',props.join(', '));
      if(data.mastery)fact('sheet.mastery',enumLabel('weapon','sheet.mastery',data.mastery));
    }
    const written=paragraphs(path==='spells'?spellRule(data.description):data.description||data.benefits).map(text=>el('p','',text));
    return [...(facts.childElementCount?[facts]:[]),...(written.length?written:facts.childElementCount?[]:[el('p','gw5-empty',t('noDescription'))])];
  }

  // ---- rows
  function hitCell(entry,path,values){
    if(!values.hit)return null;
    const {hit}=values,text=hit.kind==='attack'?signed(hit.value):`${t(ABBR[hit.ability])} ${hit.dc}`;
    const node=hit.kind==='attack'?control('gw5-roll',`${t('sheet.attack')} · ${entry.name}`,()=>roll(hit.action,latest(path,entry.id)),{text,disabled:!can()}):el('span','gw5-roll',text);
    if(hit.kind!=='attack')node.setAttribute('aria-label',`${t(LABEL[hit.ability])} · ${t('targetDC')} ${hit.dc}`);
    const ability=ABILITIES.includes(entry.data?.spell_ability)?entry.data.spell_ability:d().spell?.ability||'int';
    return lists.sources(node,()=>path==='weapons'?weaponSources(d(),entry):plain(spellSources(d(),hit.kind==='attack'?'spell.attack':'spell.dc',ability),hit.kind!=='attack'));
  }
  const plain=(rows,first=true)=>rows.map((row,index)=>index===0&&first?{...row,first:true}:row);
  function damageCell(entry,path,values){
    if(!values.damage)return null;const {damage:hit}=values,word=hit.kind==='damage'?damageType(hit.type).toLocaleLowerCase(api.i18n.locale):t(hit.kind==='healing'?'sheet.healing':'sheet.temporaryShort');
    const node=control('gw5-roll',`${t(hit.kind==='damage'?'damage':hit.kind==='healing'?'rollHealing':'temporary')} · ${entry.name}`,()=>roll(hit.action,latest(path,entry.id)),{disabled:!can()});
    node.append(el('b','',hit.formula),doc.createTextNode(` ${word}`));node.title=`${hit.formula} ${word}`;return node;
  }
  const words=values=>values.damage?`${values.damage.formula} ${values.damage.kind==='damage'?damageType(values.damage.type):t(values.damage.kind==='healing'?'sheet.healing':'sheet.temporaryShort')}`:'';
  function usesCell(entry,path,values){
    if(!values.uses)return null;const {uses}=values,quantity=uses.kind==='quantity';
    return amount({label:`${t(quantity?'quantity':'remainingUses')} · ${entry.name}`,text:quantity?`×${uses.value}`:`${uses.value}/${uses.max}`,current:uses.value,key:`uses-${entry.id}`,apply:typed=>update(path,entry.id,row=>{const value=Math.trunc(applyAmount(uses.value,typed,quantity?1000000:uses.max));if(quantity)row.quantity=value;else setUses(row,value);})});
  }
  const toggleCell=(label,value,run,disabled,key)=>control('gw5-dot',label,run,{pressed:value,disabled,key});
  function slotOf(level){return get(d(),`slots.l${level}`,null);}
  function rowFor({entry,path},where){
    const data=entry.data||{},values=rowValues(d(),entry,path),key=`item:${entry.id}`,level=Math.trunc(numeric(data.level));
    const marks=[data.concentration&&path==='spells'&&{text:t('sheet.concentrationShort'),title:t('concentration')},data.ritual&&{text:t('sheet.ritualShort'),title:t('ritual')},where!=='inventory'&&entry.attuned!==true&&data.requiresAttunement&&{text:t('sheet.unattunedShort'),title:t('sheet.unattuned')}].filter(Boolean);
    const removable=canRemoveCharacterItem(d(),`sheet.${path}`,entry.id)&&can()&&(path!=='effects'||context.role==='gm');
    const cells={hit:hitCell(entry,path,values),damage:damageCell(entry,path,values),range:rangeText(data.range),uses:usesCell(entry,path,values)},slot=level>0&&path==='spells'?slotOf(level):null;
    if(where==='main'&&slot&&numeric(slot.max)>0&&!cells.uses)cells.uses=`${numeric(slot.value)}/${numeric(slot.max)}`;
    const sameSlot=where==='main'&&path==='spells'&&level>0;
    return {id:entry.id,entryId:entry.id,name:entry.name,tags:entryTags(entry,path,edition()),marks,search:[data.description,enumLabel('spell','sheet.school',data.school)].join(' '),favorite:key,
      sub:sameSlot?`${t('sheet.circle')} ${level}`:'',cells,plain:{hit:values.hit?(values.hit.kind==='attack'?signed(values.hit.value):`${t(ABBR[values.hit.ability])} ${values.hit.dc}`):'',damage:words(values),uses:values.uses?(values.uses.kind==='quantity'?`×${values.uses.value}`:`${values.uses.value}/${values.uses.max}`):''},
      use:usable(path,entry)&&can()?event=>env.act(null,event,()=>use(path,entry)):null,detail:()=>describe(latest(path,entry.id)||entry,path),
      tools:()=>[control('gw5-tool',`${t('edit')} · ${entry.name}`,()=>editEntry(path,latest(path,entry.id)),{glyph:'pencil'}),removable?control('gw5-tool',`${t('sheet.delete')} · ${entry.name}`,()=>env.removeEntry(`sheet.${path}`,entry.id),{glyph:'trash'}):el('span')],
      menu:()=>[
        can()&&{id:'favorite',label:t(isFavorite(key)?'sheet.unfavorite':'sheet.favorite'),run:()=>setFavorite(key)},
        {id:'edit',label:t('edit'),disabled:!can(),run:()=>editEntry(path,latest(path,entry.id))},
        path!=='effects'&&{id:'duplicate',label:t('sheet.duplicate'),disabled:!removable,run:()=>duplicate(path,latest(path,entry.id))},
        {id:'chat',label:t('sheet.toChat'),run:()=>env.act(null,null,()=>toChat(entry,path))},
        path==='effects'&&context.tokenId&&{id:'token',label:t('applyCondition'),disabled:!can()||context.role!=='gm',run:()=>env.act(null,null,async()=>{await env.flush();await api.tokens.addCondition({sceneId:context.sceneId,tokenIds:[context.tokenId],label:entry.name,description:data.description||'',kind:data.category==='buff'?'positive':'negative',visibility:'everyone'});})},
        {id:'delete',label:t('sheet.delete'),disabled:!removable,run:()=>env.act(null,null,()=>env.removeEntry(`sheet.${path}`,entry.id))}]};
  }
  const ordered=paths=>manualOrder(paths.flatMap(path=>available(path).map(entry=>({...{entry,path},id:entry.id}))),d().listOrder);

  // ---- tabs
  const column=(id,label,width,priority,always=false)=>({id,label:t(label),width,priority,always});
  const COLUMNS={
    main:()=>[column('hit','sheet.hitOrDC',66,4),column('damage','damage',112,3),column('range','range',70,1),column('uses','dnd5e.ui.usos',44,2)],
    spells:()=>[column('hit','sheet.hitOrDC',66,3),column('damage','damage',112,2),column('range','range',70,1),column('time','sheet.time',54,0),column('uses','dnd5e.ui.usos',44,4),column('prepared','sheet.preparedShort',40,5)],
    inventory:()=>[column('equipped','sheet.equippedShort',50,3),column('attuned','sheet.attunedShort',44,2),column('uses','dnd5e.ui.usos',44,1),column('quantity','quantityShort',44,4),column('weight','weight',60,0)],
    features:()=>[column('kind','action',92,1),column('uses','dnd5e.ui.usos',44,3),column('recovery','sheet.recovery',104,2)],
    effects:()=>[column('save','sheet.repeatSave',84,3),column('duration','duration',104,1),column('enabled','enabled',46,4)],
  };
  const FILTERS={
    main:()=>[['action',t('action')],['bonus',t('bonusAction')],['reaction',t('reaction')],['rest',t('sheet.filterRest')],['concentration',t('concentration')],['magical',t('sheet.filterMagical')]],
    spells:()=>[['prepared',t('prepared')],['action',t('action')],['bonus',t('bonusAction')],['reaction',t('reaction')],['concentration',t('concentration')],['ritual',t('ritual')]],
    inventory:()=>[['equipped',t('equipped')],['action',t('action')],['bonus',t('bonusAction')],['reaction',t('reaction')],['magical',t('sheet.filterMagical')]],
    features:()=>[['action',t('action')],['bonus',t('bonusAction')],['reaction',t('reaction')],['rest',t('sheet.filterRest')]],
    effects:()=>[['active',t('activeEffects')],['inactive',t('inactiveEffects')],['concentration',t('concentration')]],
  };
  function listTab(id,sections,{facts,move=moveEntry,tools=true}={}){
    const box=el('div','gw5-tab-content'),groups=el('div');if(facts)box.append(facts);
    const draw=()=>{groups.replaceChildren(lists.list(id,{sections:sections(),columns:COLUMNS[id](),edit,move:can()?move:null}));lists.fit();};
    if(tools&&(edit||sections().some(section=>section.rows.length)))box.append(lists.toolbar(id,{filters:FILTERS[id](),placeholder:t('search'),redraw:draw}));
    box.append(groups);draw();return box;
  }
  function actions(){
    return listTab('main',()=>{
      const pinned=favoriteRows(),shown=new Set(pinned.map(row=>row.favorite)),spells=available('spells'),anyPrepared=spells.some(item=>numeric(item.data?.level)>0&&item.prepared),buckets=Object.fromEntries(ACTION_KINDS.map(kind=>[kind,[]]));
      for(const row of ordered(ITEM_LISTS)){
        const {entry,path}=row;if(path==='spells'&&numeric(entry.data?.level)>0&&anyPrepared&&!entry.prepared)continue;
        if(entry.type==='consumable'&&quantityOf(entry)<1)continue;
        const kind=actionKind(entry,path,edition());if(!kind||shown.has(`item:${entry.id}`))continue;
        const view=rowFor(row,'main');view.off=spent(row);buckets[kind].push(view);
      }
      return [{id:'favorites',title:t('sheet.favorites'),rows:pinned,keep:edit,move:moveFavorite,drop:source=>moveFavorite(source.key,null)},...ACTION_KINDS.map(kind=>({id:kind,title:t(KIND_LABEL[kind]),rows:buckets[kind]}))];
    });
  }
  const spent=({entry,path})=>path==='weapons'&&entry.equipped!==true||entry.enabled===false||tracksUses(entry)&&numeric(entry.data.uses.value)<1;
  const moveFavorite=(key,before)=>{const keys=favoriteKeys(d());write('sheet.favorites',moveInOrder(keys.includes(key)?keys:[...keys,key],key,before),{internal:true});};
  /** The player's own shortcuts, first on the opening tab. A favorite is not listed again below. */
  function favoriteRows(){
    return favoriteKeys(d()).map(key=>{
      const [kind,id]=key.split(':'),plainRow=(name,cells,run,{plain:copy={},sources,off=false}={})=>({id:key,favorite:key,name,cells,plain:copy,off,tags:new Set(),use:can()?event=>env.act(null,event,run):null,
        detail:()=>{const facts=el('dl','gw5-facts');for(const row of sources?.()||[]){const line=el('div');line.append(el('dt','',row.name||(row.key?t(row.key):t('effect'))),el('dd','',signed(row.value)));facts.append(line);}return facts;},
        menu:()=>[can()&&{id:'favorite',label:t('sheet.unfavorite'),run:()=>setFavorite(key)}]});
      const bonus=(name,path,run,sources)=>{const value=signed(get(d(),path,0));return plainRow(name,{hit:lists.sources(control('gw5-roll',`${name} ${value}`,run,{text:value,disabled:!can()}),sources)},run,{plain:{hit:value},sources});};
      if(kind==='skill')return SKILLS[id]?bonus(skillName(id),`skills.${id}.bonus`,()=>roll(`roll.skill.${id}`),()=>skillSources(d(),id)):null;
      if(kind==='save')return bonus(`${t('dnd5e.ui.salvaguarda')} · ${t(LABEL[id])}`,`saves.${id}.bonus`,()=>roll(`roll.save.${id}`,null,id),()=>saveSources(d(),id));
      if(kind==='slot'){
        const pact=id==='pact',slot=pact?d().pactSlots:slotOf(id),value=numeric(slot?.value);if(!numeric(slot?.max))return null;
        return plainRow(pact?t('pactMagic'):`${t('sheet.circle')} ${id}`,{uses:`${value}/${numeric(slot.max)}`},()=>{if(value)write(pact?'sheet.pactSlots.value':`sheet.slots.l${id}.value`,value-1);},{off:!value});
      }
      const row=find(id);if(!row)return null;const view=rowFor(row,'main'),action=row.path==='effects'?null:actionKind(row.entry,row.path,edition());
      view.id=key;view.off=spent(row);view.sub=[['bonus','reaction'].includes(action)?t(KIND_LABEL[action]):'',view.sub].filter(Boolean).join(' · ');
      if(row.path==='effects')view.cells.uses=t(view.off?'sheet.inactive':'enabled');return view;
    }).filter(Boolean);
  }
  function pips(value,max,label,set,key){
    const box=el('span','gw5-pips');box.setAttribute('role','group');box.setAttribute('aria-label',`${label} ${value} / ${max}`);
    for(let index=0;index<Math.min(max,12);index++){const target=index<value?index:index+1;box.append(control('gw5-pip',`${label}: ${target} / ${max}`,()=>set(target),{pressed:index<value,disabled:!can(),key:`${key}-${index}`}));}
    if(max>12)box.append(el('span','',`${value}/${max}`));return box;
  }
  const stat=(label,value,rows,run)=>{const box=el('span','gw5-fact',`${t(label)} `),node=run?control('gw5-roll',`${t(label)} ${value}`,run,{text:value,disabled:!can()}):el('b','',value);if(!run)node.tabIndex=rows?0:-1;box.append(rows?lists.sources(node,rows):node);return box;};
  function spells(){
    const facts=el('div','gw5-tab-facts'),known=available('spells'),levelled=known.filter(item=>numeric(item.data?.level)>0),prepared=levelled.filter(item=>item.prepared).length,limit=preparedLimit(d());
    facts.append(stat('sheet.saveDC',String(numeric(d().spell?.dc)),()=>plain(spellSources(d(),'spell.dc'))),stat('sheet.attack',signed(d().spell?.attack),()=>spellSources(d()),()=>roll('roll.spell_attack')),stat('sheet.prepared',limit===null?String(prepared):`${prepared}/${limit}`));
    const pact=d().pactSlots;if(numeric(pact?.max)>0){const box=el('span','gw5-fact',`${t('pactMagic')} · ${t('sheet.circle')} ${numeric(pact.level)} `);box.append(pips(numeric(pact.value),numeric(pact.max),t('pactMagic'),value=>write('sheet.pactSlots.value',value),'pact'));facts.append(box);}
    return listTab('spells',()=>{
      const rows=ordered(['spells']);
      return Array.from({length:10},(_,level)=>{
        const slot=level?slotOf(level):null,max=Math.trunc(numeric(slot?.max)),list=rows.filter(({entry})=>Math.max(0,Math.min(9,Math.trunc(numeric(entry.data?.level))))===level).map(row=>{
          const view=rowFor(row,'spells'),{entry,path}=row;view.off=level>0&&!entry.prepared;
          view.cells.time={action:t('action'),bonus:t('sheet.bonusShort'),reaction:t('reaction')}[entry.data?.actionType]||String(entry.data?.casting_time||'').replace(/\bminutes?\b/,'min').replace(/\bhours?\b/,'h');
          view.cells.prepared=level?toggleCell(`${t('prepared')} · ${entry.name}`,!!entry.prepared,()=>update(path,entry.id,item=>{item.prepared=!item.prepared;}),!can(),`prepared-${entry.id}`):null;return view;
        });
        return {id:`l${level}`,title:level?`${t('sheet.circle')} ${level}`:t('cantrips'),rows:list,keep:max>0,extra:max>0?pips(numeric(slot.value),max,`${t('sheet.circle')} ${level}`,value=>write(`sheet.slots.l${level}.value`,value),`slot${level}`):null};
      });
    },{facts});
  }
  function inventory(){
    const facts=el('div','gw5-tab-facts gw5-coins'),load=carrying(d(),edition()),number_=value=>api.i18n.number(value);
    for(const [coin,label] of COINS)if(edit||coin==='gp'||numeric(get(d(),`currency.${coin}`,0))){const box=el('span','gw5-fact',`${t(label)} `);box.append(number(t(label),`sheet.currency.${coin}`));facts.append(box);}
    const weight=el('span','gw5-load',`${t('sheet.load')} `),bar=el('progress');bar.max=Math.max(1,load.capacity);bar.value=Math.min(load.capacity,load.weight);bar.setAttribute('aria-label',t('sheet.load'));weight.append(el('b','',`${number_(load.weight)} / ${number_(load.capacity)} ${t('weightUnit')}`),bar);if(load.weight>load.capacity)weight.classList.add('gw5-over');facts.append(weight);
    return listTab('inventory',()=>{
      const rows=ordered(['weapons','inventory','equipment']),groups=[['weapon','weapons'],['armor','armor'],['equipment','equipment'],['consumable','consumables'],['other','sheet.otherItems']];
      return groups.map(([type,label])=>({id:type,title:t(label),rows:rows.filter(({entry})=>(groups.some(([known])=>known===entry.type)?entry.type:'other')===type).map(row=>{
        const {entry,path}=row,view=rowFor(row,'inventory'),quantity=quantityOf(entry);
        view.cells={equipped:type==='consumable'?null:toggleCell(`${t('equipped')} · ${entry.name}`,!!entry.equipped,()=>equip(path,entry,!entry.equipped),!can(),`equipped-${entry.id}`),
          attuned:entry.data?.requiresAttunement?toggleCell(`${t('attuned')} · ${entry.name}`,!!entry.attuned,()=>attune(path,entry,!entry.attuned),!can(),`attuned-${entry.id}`):null,
          uses:tracksUses(entry)?view.cells.uses:null,quantity:amount({label:`${t('quantity')} · ${entry.name}`,text:String(quantity),current:quantity,key:`quantity-${entry.id}`,apply:typed=>update(path,entry.id,item=>{item.quantity=Math.trunc(applyAmount(quantity,typed));})}),
          weight:numeric(entry.data?.weight)?`${number_(Math.round(quantity*numeric(entry.data.weight)*100)/100)} ${t('weightUnit')}`:null};
        view.plain={...view.plain,attuned:entry.attuned?'✓':'—',equipped:entry.equipped?'✓':'—'};return view;
      })}));
    },{facts});
  }
  function originOf(entry){
    const ledger=d().advancementLedger||{},owner=ledger.grants?.[entry.id]?.owners?.[0]||entry.advancementParentIds?.[0],parent=ledger.parents?.[owner]||Object.values(ledger.parents||{}).find(row=>row.owned?.[0]===entry.id);
    const type=parent?.type||(['class','race','background'].includes(entry.type)?entry.type:entry.type==='feat'?'feat':entry.data?.category);
    const own=entry.type==='feat'&&(entry.data?.category||'feat')==='feat';
    if(own)return {id:'feat',title:t('feats')};
    if(type==='class'){const main=parent?.item?.data?.isSubclass?Object.values(ledger.parents||{}).find(row=>row.type==='class'&&!row.item?.data?.isSubclass&&row.item?.data?.identifier===parent.item.data.classIdentifier)||parent:parent;return {id:`class-${main?.id||'none'}`,title:main?.item?.name?`${main.item.name}${numeric(main.classLevel)?` ${main.classLevel}`:''}`:t('class')};}
    if(type==='race'||type==='species')return {id:'race',title:t(edition()==='2024'?'species':'race')};
    if(type==='background')return {id:'background',title:t('background')};
    return {id:'other',title:t('sheet.other')};
  }
  function features(){
    return listTab('features',()=>{
      const groups=new Map();for(const row of ordered(['features'])){
        const {entry}=row,origin=originOf(entry),view=rowFor(row,'features'),kind=actionKind(entry,'features',edition());
        const rest=['short','long'].find(key=>['all','amount'].includes(entry.data?.recovery?.[key]?.mode))||(['short','long'].includes(entry.data?.recharge)?entry.data.recharge:null);
        view.cells={kind:kind&&kind!=='other'?t(KIND_LABEL[kind]):null,uses:view.cells.uses,recovery:tracksUses(entry)&&rest?t(rest==='short'?'shortRest':'longRest'):null};
        if(!groups.has(origin.id))groups.set(origin.id,{...origin,rows:[]});groups.get(origin.id).rows.push(view);
      }
      const rank=id=>id.startsWith('class')?0:{race:1,background:2,feat:3,other:4}[id]??4;return [...groups.values()].sort((a,b)=>rank(a.id)-rank(b.id));
    });
  }
  const skillName=skill=>t(`advancement.skill.${skill}`);
  /** Every skill beside the character's numbers: a click rolls it, the second number is its passive value. */
  function skills(){
    const box=el('section','gw5-skill-list'),head=el('h3','',t('dnd5e.ui.pericias')),collator=new Intl.Collator(api.i18n.locale,{sensitivity:'base'});head.append(el('small','',t('sheet.passive')));box.append(head);
    for(const skill of Object.keys(SKILLS).sort((a,b)=>collator.compare(skillName(a),skillName(b)))){
      const expert=get(d(),`skills.${skill}.expert`,false),trained=expert||get(d(),`skills.${skill}.prof`,false),key=`skill:${skill}`,bonus=signed(get(d(),`skills.${skill}.bonus`,0)),passive=String(passiveSkill(d(),skill));
      const node=control(`gw5-skill-row${trained?'':' gw5-off'}`,`${skillName(skill)} ${bonus} · ${t('sheet.passive')} ${passive}`,()=>roll(`roll.skill.${skill}`),{disabled:!can(),key:`skill-${skill}`}),name=el('span','',skillName(skill));node.dataset.gw5Skill=skill;node.classList.toggle('gw5-trained',!!trained);node.removeAttribute('title');
      if(expert){const mark=el('abbr','gw5-mark',t('sheet.expertShort'));mark.title=t('expert');name.append(mark);}
      node.append(name,el('small','',t(ABBR[skillAbility(d(),skill)])),el('b','',bonus),el('i','',passive));lists.sources(node,()=>skillSources(d(),skill));
      node.oncontextmenu=event=>{event.preventDefault();if(can())lists.menu([{id:'favorite',label:t(isFavorite(key)?'sheet.unfavorite':'sheet.favorite'),run:()=>setFavorite(key)}],node,event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:undefined);};
      if(can())lists.draggable(node,{kind:'skill',key});box.append(node);
    }
    return box;
  }
  function traits(){
    const box=el('section','gw5-traits'),list=el('dl'),data=d(),known=(prefix,id)=>api.i18n.has(`${prefix}.${id}`)?t(`${prefix}.${id}`):title(String(id).replace(/[_-]/g,' '));
    const row=(name,value)=>{if(!value)return;const line=el('div');line.append(el('dt','',name),el('dd','',value));list.append(line);};
    const feet=value=>t('sheet.feet',{value}),expert=new Set(data.toolExpertise||[]);
    row(t('size'),data.size?t('size'+title(String(data.size))):'');
    for(const [sense,value] of Object.entries(data.effectiveSenses||{}))if(typeof value==='number'&&value>0)row(t('sense'+title(sense)),feet(value));
    for(const [kind,value] of Object.entries(data.effectiveMovement||{}))if(kind!=='walk'&&typeof value==='number'&&value>0)row(t('movement'+title(kind)),feet(value));
    const damageTraits=env.damageTraits(data);for(const kind of ['resistances','immunities','vulnerabilities'])row(t(kind),damageTraits[kind].map(damageType).join(', '));
    row(t('sheet.conditionImmunities'),(data.conditionImmunities||[]).map(id=>id==='exhaustion'?t('exhaustion'):conditionName(id)).join(', '));
    row(t('advancement.languages'),(data.languageIds||[]).length?data.languageIds.map(id=>known('advancement.language',id)).join(', '):String(data.languages||''));
    row(t('sheet.tools'),(data.toolProficiencies||[]).map(id=>known('advancement.tool',id)+(expert.has(id)?` (${t('expert')})`:'')).join(', '));
    const training=data.armorTraining||{},weapons=data.weaponProficiencies||[];
    if(weapons.length>0||data.weaponProficiencyMode==='class'){row(t('armor'),['light','medium','heavy','shield'].filter(kind=>training[kind]).map(kind=>t('training'+title(kind))).join(', '));row(t('weapons'),weapons.map(id=>known('advancement.weapon',id)).join(', '));}
    else row(t('sheet.proficiencies'),typeof data.proficiencies==='string'?data.proficiencies:'');
    if(!list.childElementCount)return null;box.append(el('h3','',t('sheet.traits')),list);return box;
  }
  function effects(){
    const facts=el('div','gw5-tab-facts'),active=conditionSet(d()),own=new Set(d().conditions||[]);
    const chips=el('span','gw5-chips');chips.setAttribute('role','group');chips.setAttribute('aria-label',t('sheet.conditions'));
    for(const id of CONDITION_IDS)if(edit||active.has(id))chips.append(control('gw5-chip',conditionName(id),()=>{const next=new Set(own);if(next.has(id))next.delete(id);else next.add(id);write('sheet.conditions',[...next]);},{text:conditionName(id),pressed:active.has(id),disabled:!can()||active.has(id)&&!own.has(id),key:`condition-${id}`}));
    if(chips.childElementCount)facts.append(chips);
    facts.append(control('gw5-link',t('effectPresets.title'),env.openPresets,{text:t('effectPresets.title'),disabled:!can(),key:'presets'}));
    return listTab('effects',()=>{
      const rows=ordered(['effects']).map(row=>{
        const {entry}=row,data=entry.data||{},on=entry.enabled!==false,view=rowFor(row,'effects'),duration=data.duration;
        view.tags.add(on?'active':'inactive');view.off=!on;view.on=on;view.sub=[t({condition:'condition',buff:'positiveEffect',debuff:'negativeEffect',stance:'stance'}[data.category]||'effect'),data.escapeDC?t('monsterEscapeDC',{dc:data.escapeDC}):''].filter(Boolean).join(' · ');
        view.cells={save:on&&data.repeatSave?control('gw5-roll',t('monsterRepeatSave',{dc:data.repeatSave.dc,ability:t('advancement.ability.'+data.repeatSave.ability)}),()=>env.repeatSave(entry),{text:`${t(ABBR[data.repeatSave.ability])} ${data.repeatSave.dc}`,disabled:!can()}):null,
          duration:duration&&typeof duration==='object'?duration.type==='permanent'?t('permanent'):`${numeric(duration.remaining??entry.duration?.remaining??duration.value)} ${t({rounds:'rounds',minutes:'minutes',session:'session'}[duration.type]||'rounds')}`:String(duration||t('permanent')),
          enabled:toggleCell(`${t('enabled')} · ${entry.name}`,on,()=>enable(entry,!on),!can()||context.role!=='gm',`enabled-${entry.id}`)};
        if(on&&data.repeatSave)view.cells.save.dataset.gw5Repeat=data.conditionGroup;view.plain={save:view.cells.save?.textContent};view.use=null;return view;
      });
      return [{id:'active',title:t('activeEffects'),rows:rows.filter(row=>row.on)},{id:'inactive',title:t('inactiveEffects'),rows:rows.filter(row=>!row.on)}];
    },{facts});
  }
  function biography(){
    const box=el('div','gw5-biography'),group=(label,...nodes)=>{const list=nodes.flat().filter(Boolean);if(!list.length)return;const section=el('section','gw5-group');section.append(el('h3','',t(label)),...list);box.append(section);};
    const text=(path,labelKey,type='textArea')=>{const value=String(get(d(),path,'')||'');if(edit){const input=field({type,path,labelKey});input.classList.add('gw5-bio-field');return input;}if(!value.trim())return null;const wrap=el('div','gw5-bio-text');wrap.append(el('h4','',t(labelKey)),...paragraphs(value).map(line=>el('p','',line)));return wrap;};
    group('identity',edit&&text('sheet.background','background','readonlyField'),edit&&text('sheet.alignment','alignment','textField'),edit||numeric(d().xp)?(()=>{const wrap=el('div','gw5-bio-text');wrap.append(el('h4','',t('sheet.experience')),number(t('sheet.experience'),'sheet.xp'));return wrap;})():null);
    group('dnd5e.ui.personalidade',['personality','ideals','bonds','flaws'].map((key,index)=>text(`sheet.traits.${key}`,['dnd5e.ui.tracos.de.personalidade','dnd5e.ui.ideais','dnd5e.ui.vinculos','dnd5e.ui.fraquezas'][index])));
    group('storyNotes',text('sheet.notes','storyNotes'));
    if(!box.childElementCount)box.append(el('p','gw5-empty',t('empty')));return box;
  }
  const PANELS={main:core,spells,inventory,features,effects,bio:biography};
  const shownTabs=()=>TABS.filter(([id])=>id!=='spells'||edit||available('spells').length||numeric(d().pactSlots?.max)||Object.values(d().slots||{}).some(slot=>numeric(slot?.max)>0));

  // ---- banner, sidebar and abilities
  function header(){
    const box=el('header','gw5-header'),view=env.view();
    if(view.portraitUrl||view.tokenUrl){const image=el('img','gw5-portrait');image.src=view.portraitUrl||view.tokenUrl;image.alt='';image.style.objectPosition=env.portraitPosition();box.append(image);box.classList.add('gw5-header--portrait');}
    if(edit){const name=field({type:'textField',path:'core.name',labelKey:'name'});name.classList.add('gw5-name');box.append(name);}else box.append(el('h2','',env.name()));
    const line=el('p','gw5-identity-line');for(const part of [d().race,edit?'':d().background,edit?'':d().alignment,/\d/.test(String(d().class||''))?d().class:[d().class,`${t('level')} ${d().level}`].filter(Boolean).join(' · ')].filter(part=>String(part||'').trim()))line.append(el('span','',String(part)));
    const actions=el('div','gw5-character-actions'),fresh=canCreateCharacter(d());
    const inspiration=control('gw5-head-button',t(edition()==='2024'?'heroicInspiration':'inspiration'),()=>write('sheet.inspiration',!d().inspiration),{glyph:'star',disabled:!can(),pressed:!!d().inspiration,key:'inspiration'});inspiration.dataset.gw5Inspiration='';actions.append(inspiration);
    if(fresh){const create=control('gw5-head-button gw5-head-text',t('character.new'),()=>env.build('create'),{text:t('character.new'),disabled:!can(),key:'create'});create.dataset.gw5CharacterAction='create';actions.append(create);}
    else{const level=control('gw5-head-button',t('character.levelUp'),()=>env.build('level'),{glyph:'up',disabled:!can()||numeric(d().level)>=20,key:'level'});level.dataset.gw5CharacterAction='level';actions.append(level);}
    const mode=control('gw5-head-button',t('sheet.editMode'),()=>{edit=!edit;if(!shownTabs().some(([id])=>id===tab))tab='main';env.render();},{glyph:'pencil',disabled:!can(),pressed:edit,key:'mode',local:true});mode.dataset.gw5EditMode='';actions.append(mode);
    if(edit)for(const [key,label,run] of [['token','tokenOptions',env.openToken],['rules','sheet.adjustments',env.openRules]]){const node=control('gw5-head-button gw5-head-text',t(label),run,{text:t(label),key:`config-${key}`});node.dataset.gw5Options=key;actions.append(node);}
    box.append(line,actions,env.saveStatus());return box;
  }
  function vital(label,value,{rows,run,data}={}){
    const box=el('span','gw5-vital'),node=run?control('gw5-roll',`${t(label)} ${value}`,run,{text:value,disabled:!can()}):el('b','',value);if(rows){if(!run)node.tabIndex=0;lists.sources(node,rows);}if(data)node.dataset.gw5Vital=box.dataset.cell=data;
    box.append(el('small','',t(label==='sheet.armor'?'sheet.armorShort':label)),node);box.title='';box.setAttribute('aria-label',`${t(label)} ${value}`);return box;
  }
  function hitPoints(){
    const bar=d().bars?.bar_1||{},value=numeric(bar.value),max=numeric(bar.max),box=el('span','gw5-vital gw5-hp'),row=el('span','gw5-vital-line'),meter=el('span','gw5-hp-bar');meter.style.setProperty('--gw5-hp',`${max?Math.min(100,value/max*100):0}%`);if(max&&value<=max/4)meter.classList.add('gw5-low');
    const shown=amount({label:t('dnd5e.ui.pontos.de.vida'),text:`${value} / ${max}`,current:value,key:'hp',options:env.damageControls,apply:(typed,options)=>{
      if(typed.mode==='set')write('sheet.hp.value',Math.min(max,typed.value));else env.mutate(data=>typed.mode==='add'?heal(data,typed.value):damage(data,typed.value,options||{edition:edition()}));}});
    shown.dataset.gw5Hp='';meter.append(shown);const temp=numeric(d().bars?.bar_2?.value);
    const temporary=amount({label:t('dnd5e.ui.pv.temporarios'),text:`+${temp}`,current:temp,key:'temp',cls:'gw5-temp',apply:typed=>write('sheet.hp.temp',Math.trunc(applyAmount(temp,typed)))});temporary.title=t('dnd5e.ui.pv.temporarios');
    row.append(meter,temporary);box.append(el('small','',t('dnd5e.ui.pontos.de.vida')),row);return box;
  }
  function status(){
    const rows=[],line=(label,...nodes)=>{const box=el('div','gw5-side-line');box.append(el('span','',label),...nodes);rows.push(box);return box;},death=d().death||{};
    if(!numeric(d().bars?.bar_1?.value)&&d().deathSavesEnabled!==false){
      if(death.dead||death.stable)line(t(death.dead?'deathDead':'deathStable'));
      else for(const [key,label,cls] of [['success','sheet.successes',''],['fail','sheet.failures','gw5-bad']])line(t(label),pips(numeric(death[key]),3,t(label),value=>write(`sheet.death.${key}`,value),`death-${key}`)).classList.add(...(cls?[cls]:['gw5-good']));
      if(!death.dead){const box=el('div','gw5-side-actions');if(!death.stable)box.append(control('gw5-link',t('deathSave'),()=>roll('roll.death_save'),{text:t('sheet.deathSave'),disabled:!can(),key:'death-save'}),control('gw5-link',t('stabilize'),()=>env.mutate(data=>stabilize(data)),{text:t('stabilize'),disabled:!can(),key:'stabilize'}));if(box.childElementCount)rows.push(box);}
    }
    const focus=d().concentration;if(focus?.active){
      const name=everything().find(row=>row.entry.id===focus.sourceId)?.entry.name||t('concentration'),end=control('gw5-side-end',t('endConcentration'),()=>env.mutate(data=>endConcentration(data)),{text:'×',disabled:!can(),key:'end-concentration'});end.title=t('endConcentration');
      const box=line(t('concentration'),el('b','',name),end);box.classList.add('gw5-concentration');
      if(focus.pendingDC){const wrap=el('div','gw5-side-actions');wrap.append(control('gw5-link',`${t('concentrationCheck')} · ${focus.pendingDC}`,()=>roll('roll.save.con',null,'con',{concentration:true}),{text:t('sheet.concentrationSave',{dc:focus.pendingDC}),disabled:!can(),key:'concentration'}));rows.push(wrap);}
    }
    if(numeric(d().exhaustion)>0)line(t('exhaustion'),number(t('exhaustion'),'sheet.exhaustion',{max:6}));
    return rows;
  }
  function vitals(){
    const box=el('section','gw5-vitals'),walk=numeric(d().effectiveMovement?.walk),pools=hitDicePools(d());box.setAttribute('aria-label',t('sheet.summary'));
    const dice=el('span','gw5-vital gw5-hit-dice'),line=el('span','gw5-vital-line');dice.append(el('small','',t('hitDice')),line);
    if(pools.length)line.append(control('gw5-amount-value',t('configureHitDice'),env.hitDice,{text:pools.map(pool=>`${pool.value}/${pool.max} ${pool.die}`).join(' · '),disabled:!can(),key:'hit-dice'}));
    for(const kind of ['short','long']){const rest=control('gw5-rest-button',t(kind==='short'?'shortRest':'longRest'),()=>env.rest(kind),{glyph:kind==='short'?'sun':'moon',disabled:!can(),key:`rest-${kind}`});rest.dataset.gw5Rest=kind;line.append(rest);}
    box.append(vital('sheet.armor',String(numeric(d().effective_ac)),{rows:()=>plain(armorSources(d())),data:'ac'}),hitPoints(),vital('sheet.initiative',signed(d().initBonus),{rows:()=>initiativeSources(d()),run:()=>roll('roll.initiative'),data:'initiative'}),
      vital('sheet.speed',t('sheet.feet',{value:walk}),{data:'speed'}),dice,vital('sheet.proficiency',signed(d().prof),{data:'proficiency'}));
    return box;
  }
  function abilities(){
    const box=el('section','gw5-abilities');box.setAttribute('aria-label',t('dnd5e.ui.atributos'));
    for(const ability of ABILITIES){
      const card=el('div','gw5-ability-card'),name=t(LABEL[ability]),check=signed(get(d(),`abilities.${ability}.checkBonus`,0)),save=signed(get(d(),`saves.${ability}.bonus`,0));
      const rollCheck=control('gw5-ability-check',`${name} ${check}`,()=>roll(`roll.check.${ability}`,null,ability),{text:check,disabled:!can(),key:`check-${ability}`}),rollSave=control('gw5-ability-save',`${t('dnd5e.ui.salvaguarda')} · ${name} ${save}`,()=>roll(`roll.save.${ability}`,null,ability),{disabled:!can(),key:`save-${ability}`});
      rollSave.append(icon(doc,'shield'),doc.createTextNode(save));rollSave.removeAttribute('title');if(get(d(),`saves.${ability}.prof`,false))rollSave.classList.add('gw5-proficient');lists.sources(rollSave,()=>saveSources(d(),ability));
      const key=`save:${ability}`;rollSave.oncontextmenu=event=>{event.preventDefault();if(can())lists.menu([{id:'favorite',label:t(isFavorite(key)?'sheet.unfavorite':'sheet.favorite'),run:()=>setFavorite(key)}],rollSave);};
      if(can())lists.draggable(rollSave,{kind:'save',key});
      const label=el('small');label.append(el('span','',name),el('abbr','',t(ABBR[ability])));card.append(label,rollCheck,el('i','',String(get(d(),`abilities.${ability}.effectiveScore`,10))),rollSave);box.append(card);
    }
    return box;
  }
  /** The opening tab: skills and traits beside the favorites and everything a turn uses. */
  function core(){
    const box=el('div','gw5-core'),aside=el('div','gw5-core-side'),own=traits(),list=actions(),now=status();aside.append(skills(),...(own?[own]:[]));
    if(now.length){const strip=el('div','gw5-status');strip.append(...now);list.prepend(strip);}list.classList.add('gw5-core-list');
    box.append(aside,list);return box;
  }
  function navigation(){
    const nav=el('nav','gw5-tabs');nav.setAttribute('aria-label',t('sheetTabs'));
    for(const [id,label] of shownTabs()){const node=control('gw5-tab',null,()=>{if(tab===id)return;tab=id;env.render();shell.querySelector('.gw5-content')?.scrollTo(0,0);},{text:t(label),key:`tab-${id}`,local:true});node.dataset.gw5Tab=id;node.setAttribute('aria-current',String(tab===id));nav.append(node);}
    nav.addEventListener('keydown',event=>{const step={ArrowRight:1,ArrowLeft:-1}[event.key];if(!step)return;event.preventDefault();const list=[...nav.children],next=list[(list.indexOf(doc.activeElement)+step+list.length)%list.length];next.focus();next.scrollIntoView({inline:'nearest',block:'nearest'});});
    return nav;
  }

  // ---- drawing keeps the reader's place: scroll, focus and half-typed search
  const scroller=()=>['.gw5-content','.gw5-frame','.gw5-tabs'].map(selector=>shell.querySelector(selector));
  function render(notice){
    lists.closeMenu(false);lists.hideTip();if(!shownTabs().some(([id])=>id===tab))tab='main';
    const prior=scroller().map(node=>node?[node.scrollTop,node.scrollLeft]:null),focused=shell.contains(doc.activeElement)?doc.activeElement:null,row=focused?.closest('[data-gw5-row]')?.dataset.gw5Row,key=focused?.dataset.gw5Key,label=focused?.getAttribute('aria-label'),selection=focused?.tagName==='INPUT'&&['search','text'].includes(focused.type)?[focused.selectionStart,focused.selectionEnd]:null;
    shell.classList.add('gw5-character');shell.classList.toggle('gw5-editing',edit);
    const frame=el('main','gw5-frame'),panel=el('div','gw5-content');panel.dataset.gw5Panel=tab;panel.tabIndex=-1;
    frame.append(vitals(),abilities(),navigation(),panel);shell.replaceChildren(header(),notice,frame);panel.append(PANELS[tab]());lists.fit();lists.watch(panel);
    scroller().forEach((node,index)=>{if(node&&prior[index])[node.scrollTop,node.scrollLeft]=prior[index];});
    if(focused&&!focused.isConnected){
      const scope=row?[...shell.querySelectorAll('[data-gw5-row]')].find(node=>node.dataset.gw5Row===row):shell;
      const next=key?shell.querySelector(`[data-gw5-key="${CSS.escape(key)}"]`):label?[...scope?.querySelectorAll('button,input,select,textarea')||[]].find(node=>node.getAttribute('aria-label')===label):null;
      const target=next&&!next.disabled?next:scope?.querySelector?.('.gw5-line-name');target?.focus({preventScroll:true});if(selection&&target===next&&next?.setSelectionRange)try{next.setSelectionRange(...selection);}catch{/* Inputs without a text selection keep the focus only. */}
    }
  }
  return {render,ready,get tab(){return tab;},set tab(value){tab=value;},reveal:path=>lists.reveal(characterTab(path))};
}
