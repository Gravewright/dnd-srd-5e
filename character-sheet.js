import {matchesEdition} from './edition.js';
import {castingText,durationText} from './srd-text.js';
import {ABILITIES,SKILLS,skillRank,get,numeric,signed,hitDicePools,skillAbility,tracksUses} from './rules.js';
import {ITEM_LISTS,ACTION_KINDS,actionKind,entryTags,rowValues,quantityOf,armorSources,weaponSources,spellSources,skillSources,saveSources,initiativeSources,passiveSkill,carrying,spellRule,paragraphs,applyAmount,manualOrder,moveInOrder,favoriteKeys,toggleFavorite,preparedLimit} from './sheet-data.js';
import {createSheetParts,LABEL,ABBR,title} from './sheet-parts.js';
import {canRemoveCharacterItem,canEditCharacterItem,isCharacterManualField} from './character-policy.js';
import {choiceField} from './choice-field.js';
import {ARMOR_KINDS} from './choices.js';
import {equippedItems,attunedItems} from './item-drop.js';
import {canCreateCharacter} from './character-builder-ui.js';

const COINS=[['pp','dnd5e.ui.pl'],['gp','dnd5e.ui.po'],['ep','dnd5e.ui.pe'],['sp','dnd5e.ui.pp'],['cp','dnd5e.ui.pc']];
const TABS=[['main','sheet.main'],['spells','dnd5e.ui.magias'],['inventory','dnd5e.ui.inventario'],['features','features'],['effects','effects'],['bio','dnd5e.ui.biografia']];
const KIND_LABEL={action:'action',bonus:'bonusAction',reaction:'reaction',other:'sheet.other'};
const TAB_OF={'sheet.weapons':'inventory','sheet.inventory':'inventory','sheet.equipment':'inventory','sheet.spells':'spells','sheet.features':'features','sheet.effects':'effects'};

export const characterTab=path=>TAB_OF[path]||'main';

/** The player sheet: banner, a line of numbers, tabs and one scrolling panel. Documents are written through the sheet's own save queue. */
export function createCharacterSheet(env){
  const {doc,t,api,context,root:shell,field,button,roll,changed}=env,parts=createSheetParts(env);
  const d=()=>env.draft(),can=()=>env.view().canEdit,edition=()=>env.edition();
  const {el,lists,ready,damageType,conditionName,rangeText,plain,column,write,control,amount,number,toChat,toggleCell,pips,vital,hitPoints,stat}=parts;
  let tab='main',edit=false,redrawing;
  const openLists=new Set(),classed=()=>Object.values(d().advancementLedger?.parents||{}).some(parent=>parent?.type==='class');
  const available=(path)=>get(d(),`sheet.${path}`,[]).filter?.(item=>matchesEdition(item?.data,edition()))||[];
  const everything=()=>[...ITEM_LISTS,'effects'].flatMap(path=>available(path).map(entry=>({entry,path})));
  const find=id=>everything().find(row=>row.entry.id===id);
  const latest=(path,id)=>get(d(),`sheet.${path}`,[]).find(item=>item.id===id);


  // ---- writes
  function update(path,id,change){
    if(!can()||path==='effects'&&context.role!=='gm')return;
    const list=structuredClone(get(d(),`sheet.${path}`,[])),item=list.find(row=>row.id===id);if(!item)return;
    change(item);changed(`sheet.${path}`,list,{internal:true});env.render();
  }
  function equip(path,entry,value){for(const [key,list] of Object.entries(equippedItems(d(),`sheet.${path}`,entry.id,value)))changed(key,list,{internal:true});env.render();}
  function attune(path,entry,value){try{for(const [key,list] of Object.entries(attunedItems(d(),`sheet.${path}`,entry.id,value)))changed(key,list,{internal:true});env.render();}catch(cause){env.dropError(cause);}}

  // ---- the pencil: every number of a character can be typed
  /** Typing saves at once; the numbers that follow from it are drawn after the field is left, never under a pressed button. */
  function redrawSoon(){
    if(redrawing)return;redrawing=true;
    const run=()=>{redrawing=false;env.render();},pressed=shell.querySelector('button:active,summary:active,label:active');
    if(pressed)doc.addEventListener('click',()=>setTimeout(run),{once:true,capture:true});else setTimeout(run);
  }
  function entry(label,path,{type='number',min=0,max=1000000,value=get(d(),path,type==='number'?0:''),apply=next=>changed(path,next),cls=''}={}){
    const input=el('input',`gw5-entry ${cls}`);input.type=type;input.value=String(value);input.setAttribute('aria-label',label);input.title=label;input.dataset.gw5Key=`entry-${path}`;input.dataset.gw5Path=path;input.disabled=!can()||!isCharacterManualField(path,d());
    if(type==='number'){input.min=String(min);input.max=String(max);input.step='1';}else input.maxLength=200;
    input.addEventListener('input',()=>{if(type!=='number')apply(input.value);else if(input.value!==''&&input.validity.valid)apply(Math.trunc(numeric(input.value)));});
    input.addEventListener('change',()=>{if(type==='number'&&(input.value===''||!input.validity.valid))input.value=String(value);redrawSoon();});return input;
  }
  function pick(label,path,options,value=String(get(d(),path,'')),apply=next=>changed(path,next)){
    const input=el('select','gw5-entry');input.setAttribute('aria-label',label);input.title=label;input.dataset.gw5Key=`entry-${path}`;input.dataset.gw5Path=path;input.disabled=!can()||!isCharacterManualField(path,d());
    for(const [id,text] of options){const option=el('option','',text);option.value=id;input.append(option);}
    if(value&&!options.some(([id])=>id===value)){const option=el('option','',value);option.value=value;input.append(option);}
    input.value=value;input.onchange=()=>{apply(input.value);redrawSoon();};return input;
  }
  const several=(label,path,kind,{value=get(d(),path,[]),apply=next=>changed(path,next)}={})=>choiceField({doc,t,locale:api.i18n.locale,label,kind,value,key:path,opened:openLists,disabled:!can()||!isCharacterManualField(path.replace(/^(sheet\.armorTraining)$/,'$1.light'),d()),onChange:apply});
  /** A maximum typed on a full counter fills it, so a new character does not start wounded or without slots. */
  function maximum(path,current){return next=>{const full=numeric(get(d(),current,0))>=numeric(get(d(),path,0));changed(path,next);if(full)changed(current,next);};}
  function identity(){
    const box=el('section','gw5-identity-edit');box.setAttribute('aria-label',t('identity'));
    const add=(label,node)=>{const wrap=el('label','gw5-field',t(label));wrap.append(node);box.append(wrap);};
    add(edition()==='2024'?'species':'race',entry(t(edition()==='2024'?'species':'race'),'sheet.race',{type:'text'}));
    add('class',entry(t('class'),'sheet.class',{type:'text'}));add('background',entry(t('background'),'sheet.background',{type:'text'}));
    add('level',entry(t('level'),'sheet.level',{min:1,max:20,apply:next=>{
      const dice=d().hitDice||{},before=numeric(d().level,1),follows=!d().hitDicePools?.length&&[0,before].includes(numeric(dice.max));changed('sheet.level',next);
      if(follows){changed('sheet.hitDice.max',next);changed('sheet.hitDice.value',Math.max(0,numeric(dice.value)+next-numeric(dice.max)));}
    }}));
    return box;
  }

  // ---- use, favorites, chat
  const usable=(path,item)=>path!=='effects'&&(path==='weapons'||path==='spells'||tracksUses(item)||item.type==='consumable'||!!item.data?.activities?.length||!!rowValues(d(),item,path).damage||(path==='features'||item.equipped===true)&&['action','bonus','reaction'].includes(actionKind(item,path,edition())));
  const use=(path,item)=>env.useActivity(`sheet.${path}`,latest(path,item.id));
  const setFavorite=key=>{write('sheet.favorites',toggleFavorite(d(),key),{internal:true});};
  const isFavorite=key=>favoriteKeys(d()).includes(key);
  function moveEntry(id,before,ids){
    const order=manualOrder(everything().map(row=>row.entry),d().listOrder).map(entry=>entry.id),shown=moveInOrder(ids,id,before),slots=order.map((value,index)=>shown.includes(value)?index:-1).filter(index=>index>=0);
    slots.forEach((slot,index)=>{order[slot]=shown[index];});write('sheet.listOrder',order,{internal:true});
  }
  function duplicate(path,entry){
    const copy=structuredClone(entry);copy.id=crypto.randomUUID();copy.equipped=false;copy.attuned=false;delete copy.advancementParentIds;
    changed(`sheet.${path}`,[...get(d(),`sheet.${path}`,[]),copy],{internal:true});env.render();
  }
  function editEntry(path,entry){
    if(can()&&canEditCharacterItem(d(),path,entry.id))return env.editOwned(`sheet.${path}`,entry.id);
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
  const enable=(entry,value)=>update('effects',entry.id,row=>parts.effectSwitch(row,value));
  const enumLabel=(type,path,value)=>{const visit=node=>node?.path===path?node:(node?.children||[]).map(visit).find(Boolean),choice=visit(env.itemLayouts[`items/${type}`]?.body)?.options?.find(option=>option.value===value);return choice?t(choice.labelKey||choice.label):String(value||'');};

  function describe(entry,path){
    const data=entry.data||{},facts=el('dl','gw5-facts'),fact=(label,value)=>{if(!value)return;const line=el('div');line.append(el('dt','',t(label)),el('dd','',value));facts.append(line);};
    if(path==='spells'){
      fact('sheet.school',enumLabel('spell','sheet.school',data.school));fact('castingTime',castingText(t,data));fact('range',rangeText(data.range));fact('duration',durationText(t,data.duration));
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
  /** Formula and type of every part of the damage, two words each. */
  function damageWords(hit){
    const word=part=>hit.kind!=='damage'?t(hit.kind==='healing'?'sheet.healing':'sheet.temporaryShort'):part.choice?.length>2?t('sheet.chosenType'):(part.choice||[part.type]).map(id=>damageType(id).toLocaleLowerCase(api.i18n.locale)).join('/');
    return (hit.parts||[hit]).map(part=>[part.formula,word(part)]);
  }
  function damageCell(entry,path,values){
    if(!values.damage)return null;const {damage:hit}=values,shown=damageWords(hit);
    if(!hit.action)return shown.map(([formula,word])=>`${formula} ${word}`).join(' + ');
    const node=control('gw5-roll',`${t(hit.kind==='damage'?'damage':hit.kind==='healing'?'rollHealing':'temporary')} · ${entry.name}`,()=>roll(hit.action,latest(path,entry.id)),{disabled:!can()});
    shown.forEach(([formula,word],index)=>node.append(...(index?[doc.createTextNode(' + ')]:[]),el('b','',formula),doc.createTextNode(` ${word}`)));node.title=shown.map(row=>row.join(' ')).join(' + ');return node;
  }
  const words=values=>values.damage?damageWords(values.damage).map(row=>row.join(' ')).join(' + '):'';
  function usesCell(entry,path,values){
    if(!values.uses)return null;const {uses}=values,quantity=uses.kind==='quantity';
    return amount({label:`${t(quantity?'quantity':'remainingUses')} · ${entry.name}`,text:quantity?`×${uses.value}`:`${uses.value}/${uses.max}`,current:uses.value,key:`uses-${entry.id}`,apply:typed=>update(path,entry.id,row=>{const value=Math.trunc(applyAmount(uses.value,typed,quantity?1000000:uses.max));if(quantity)row.quantity=value;else setUses(row,value);})});
  }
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
        {id:'chat',label:t('sheet.toChat'),run:()=>env.act(null,null,()=>toChat(entry.name,paragraphs(path==='spells'?spellRule(entry.data?.description):entry.data?.description||entry.data?.benefits)))},
        path==='effects'&&parts.placeEffect(entry,data),
        {id:'delete',label:t('sheet.delete'),disabled:!removable,run:()=>env.act(null,null,()=>env.removeEntry(`sheet.${path}`,entry.id))}]};
  }
  const ordered=paths=>manualOrder(paths.flatMap(path=>available(path).map(entry=>({...{entry,path},id:entry.id}))),d().listOrder);

  // ---- tabs
  const COLUMNS={
    main:()=>[column('hit','sheet.hitOrDC',66,4),column('damage','damage',112,3),column('range','range',70,1),column('uses','dnd5e.ui.usos',44,2)],
    spells:()=>[column('hit','sheet.hitOrDC',66,3),column('damage','damage',112,2),column('range','range',70,1),column('time','sheet.time',54,0),column('uses','dnd5e.ui.usos',44,4),column('prepared','sheet.preparedShort',40,5)],
    inventory:()=>[column('equipped','sheet.equippedShort',50,3),column('attuned','sheet.attunedShort',44,2),column('uses','dnd5e.ui.usos',44,1),column('quantity','quantityShort',44,4),column('weight','weight',60,0)],
    features:()=>[column('kind','action',92,1),column('uses','dnd5e.ui.usos',44,3),column('recovery','sheet.recovery',104,2)],
    effects:parts.effectColumns,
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
  function slotTools(level,slot,max){
    const circle=`${t('sheet.circle')} ${level}`,dots=max>0?pips(numeric(slot.value),max,circle,value=>write(`sheet.slots.l${level}.value`,value),`slot${level}`):null;if(!edit||!level)return dots;
    const box=el('span','gw5-slot-edit'),path=`sheet.slots.l${level}`;box.append(...(dots?[dots]:[]),entry(`${t('sheet.slots')} · ${circle}`,`${path}.max`,{max:20,apply:maximum(`${path}.max`,`${path}.value`)}));return box;
  }
  function spells(){
    const facts=el('div','gw5-tab-facts'),known=available('spells'),levelled=known.filter(item=>numeric(item.data?.level)>0),prepared=levelled.filter(item=>item.prepared).length,limit=preparedLimit(d());
    facts.append(stat('sheet.saveDC',String(numeric(d().spell?.dc)),()=>plain(spellSources(d(),'spell.dc'))),stat('sheet.attack',signed(d().spell?.attack),()=>spellSources(d()),()=>roll('roll.spell_attack')),stat('sheet.prepared',limit===null?String(prepared):`${prepared}/${limit}`));
    if(edit){
      const wrap=el('label','gw5-fact',`${t('spellAbility')} `);wrap.append(pick(t('spellAbility'),'sheet.spell.ability',ABILITIES.map(id=>[id,t(LABEL[id])]),d().spell?.ability||'int'));facts.append(wrap);
      const magic=el('span','gw5-fact',`${t('pactMagic')} `);magic.append(entry(`${t('pactMagic')} · ${t('maximum')}`,'sheet.pactSlots.max',{max:20,apply:maximum('sheet.pactSlots.max','sheet.pactSlots.value')}),doc.createTextNode(` ${t('sheet.circle')} `),entry(`${t('pactMagic')} · ${t('sheet.circle')}`,'sheet.pactSlots.level',{min:1,max:5,value:numeric(d().pactSlots?.level,1)||1}));facts.append(magic);
    }
    const pact=d().pactSlots;if(numeric(pact?.max)>0){const box=el('span','gw5-fact',`${t('pactMagic')} · ${t('sheet.circle')} ${numeric(pact.level)} `);box.append(pips(numeric(pact.value),numeric(pact.max),t('pactMagic'),value=>write('sheet.pactSlots.value',value),'pact'));facts.append(box);}
    return listTab('spells',()=>{
      const rows=ordered(['spells']);
      return Array.from({length:10},(_,level)=>{
        const slot=level?slotOf(level):null,max=Math.trunc(numeric(slot?.max)),list=rows.filter(({entry})=>Math.max(0,Math.min(9,Math.trunc(numeric(entry.data?.level))))===level).map(row=>{
          const view=rowFor(row,'spells'),{entry,path}=row;view.off=level>0&&!entry.prepared;
          view.cells.time={action:t('action'),bonus:t('sheet.bonusShort'),reaction:t('reaction')}[entry.data?.actionType]||String(entry.data?.casting_time||'').replace(/\bminutes?\b/,'min').replace(/\bhours?\b/,'h');
          view.cells.prepared=level?toggleCell(`${t('prepared')} · ${entry.name}`,!!entry.prepared,()=>update(path,entry.id,item=>{item.prepared=!item.prepared;}),!can(),`prepared-${entry.id}`):null;return view;
        });
        return {id:`l${level}`,title:level?`${t('sheet.circle')} ${level}`:t('cantrips'),rows:list,keep:max>0||edit&&level>0,extra:slotTools(level,slot,max)};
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
    const box=el('section','gw5-skill-list'),head=el('h3','',t('dnd5e.ui.pericias')),collator=new Intl.Collator(api.i18n.locale,{sensitivity:'base'});if(!edit)head.append(el('small','',t('sheet.passive')));box.append(head);
    for(const skill of Object.keys(SKILLS).sort((a,b)=>collator.compare(skillName(a),skillName(b)))){
      const rank=skillRank(d(),skill),trained=['trained','expert'].includes(rank),key=`skill:${skill}`,bonus=signed(get(d(),`skills.${skill}.bonus`,0)),passive=String(passiveSkill(d(),skill));
      const node=control(`gw5-skill-row${trained?'':' gw5-off'}`,`${skillName(skill)} ${bonus} · ${parts.rankName(rank)} · ${t('sheet.passive')} ${passive}`,()=>roll(`roll.skill.${skill}`),{disabled:!can(),key:`skill-${skill}`}),name=el('span','',skillName(skill));node.dataset.gw5Skill=skill;node.classList.toggle('gw5-trained',!!trained);node.removeAttribute('title');
      if(!edit)node.append(parts.rankMark(rank));
      node.append(name,el('small','',t(ABBR[skillAbility(d(),skill)])),el('b','',bonus),el('i','',passive));lists.sources(node,()=>skillSources(d(),skill));
      node.oncontextmenu=event=>{event.preventDefault();if(can())lists.menu([{id:'favorite',label:t(isFavorite(key)?'sheet.unfavorite':'sheet.favorite'),run:()=>setFavorite(key)}],node,event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:undefined);};
      if(can())lists.draggable(node,{kind:'skill',key});
      if(!edit){box.append(node);continue;}
      const line=el('div','gw5-skill-edit'),path=`sheet.skills.${skill}`;
      node.querySelector('small')?.remove();node.querySelector('i')?.remove();
      line.append(parts.rankControl(skill,skillName(skill)),node,pick(t('skillAbility',{skill:skillName(skill)}),`${path}.ability`,ABILITIES.map(id=>[id,t(ABBR[id])]),skillAbility(d(),skill)));box.append(line);
    }
    return box;
  }
  function traitEditor(){
    const box=el('section','gw5-traits gw5-trait-edit'),data=d(),line=(label,node)=>{const wrap=el('label','gw5-trait-line',label);wrap.append(node);box.append(wrap);};box.append(el('h3','',t('sheet.traits')));
    line(t('size'),pick(t('size'),'sheet.size',[['',t('chooseOption')],...['tiny','small','medium','large','huge','gargantuan'].map(id=>[id,t('size'+title(id))])]));
    for(const kind of ['fly','swim','climb','burrow'])line(t('movement'+title(kind)),entry(t('movement'+title(kind)),`sheet.movement.${kind}`,{max:1000}));
    for(const kind of ['darkvision','blindsight','tremorsense','truesight'])line(t('sense'+title(kind)),entry(t('sense'+title(kind)),`sheet.senses.${kind}`,{max:10000}));
    box.append(several(t('advancement.languages'),'sheet.languageIds','languages'),several(t('sheet.tools'),'sheet.toolProficiencies','tools'),several(t('toolExpertise'),'sheet.toolExpertise','tools'),
      several(t('armor'),'sheet.armorTraining','armor',{value:ARMOR_KINDS.filter(kind=>data.armorTraining?.[kind]),apply:next=>{for(const kind of ARMOR_KINDS)if((data.armorTraining?.[kind]===true)!==next.includes(kind))changed(`sheet.armorTraining.${kind}`,next.includes(kind));}}),
      // Without a class or a list the character is proficient with whatever it carries.
      several(t('weapons'),'sheet.weaponProficiencies','weapons',{apply:next=>{changed('sheet.weaponProficiencies',next);if(!classed())changed('sheet.weaponProficiencyMode',next.length?'class':'manual');}}),
      ...['resistances','immunities','vulnerabilities'].map(kind=>several(t(kind),`sheet.damageTraits.${kind}`,'damage')),several(t('sheet.conditionImmunities'),'sheet.conditionImmunities','conditions'));
    return box;
  }
  function traits(){
    if(edit)return traitEditor();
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
    const facts=el('div','gw5-tab-facts'),chips=parts.conditionChips(edit);facts.append(...(chips?[chips]:[]),parts.presets());
    return listTab('effects',()=>{
      const rows=ordered(['effects']).map(row=>parts.effectRow(rowFor(row,'effects'),row.entry,enable));
      return [{id:'active',title:t('activeEffects'),rows:rows.filter(row=>row.on)},{id:'inactive',title:t('inactiveEffects'),rows:rows.filter(row=>!row.on)}];
    },{facts});
  }
  function biography(){
    const box=el('div','gw5-biography'),group=(label,...nodes)=>{const list=nodes.flat().filter(Boolean);if(!list.length)return;const section=el('section','gw5-group');section.append(el('h3','',t(label)),...list);box.append(section);};
    const text=(path,labelKey,type='textArea')=>{const value=String(get(d(),path,'')||'');if(edit){const input=field({type,path,labelKey});input.classList.add('gw5-bio-field');return input;}if(!value.trim())return null;const wrap=el('div','gw5-bio-text');wrap.append(el('h4','',t(labelKey)),...paragraphs(value).map(line=>el('p','',line)));return wrap;};
    group('identity',edit&&text('sheet.alignment','alignment','textField'),edit||numeric(d().xp)?(()=>{const wrap=el('div','gw5-bio-text');wrap.append(el('h4','',t('sheet.experience')),number(t('sheet.experience'),'sheet.xp'));return wrap;})():null);
    group('dnd5e.ui.personalidade',['personality','ideals','bonds','flaws'].map((key,index)=>text(`sheet.traits.${key}`,['dnd5e.ui.tracos.de.personalidade','dnd5e.ui.ideais','dnd5e.ui.vinculos','dnd5e.ui.fraquezas'][index])));
    group('storyNotes',text('sheet.notes','storyNotes'));
    if(!box.childElementCount)box.append(el('p','gw5-empty',t('empty')));return box;
  }
  const PANELS={main:core,spells,inventory,features,effects,bio:biography};
  const shownTabs=()=>TABS.filter(([id])=>id!=='spells'||edit||available('spells').length||numeric(d().pactSlots?.max)||Object.values(d().slots||{}).some(slot=>numeric(slot?.max)>0));

  // ---- banner, sidebar and abilities
  function header(){
    const level=/\d/.test(String(d().class||''))?d().class:[d().class,`${t('level')} ${d().level}`].filter(Boolean).join(' · '),fresh=canCreateCharacter(d());
    return parts.banner({title:env.name(),name:edit,parts:[d().race,edit?'':d().background,edit?'':d().alignment,level],actions:[
      parts.headButton(t(edition()==='2024'?'heroicInspiration':'inspiration'),()=>write('sheet.inspiration',!d().inspiration),{glyph:'star',disabled:!can(),pressed:!!d().inspiration,key:'inspiration',data:{gw5Inspiration:''}}),
      edit&&fresh?null:fresh?parts.headButton(t('character.new'),()=>env.build('create'),{disabled:!can(),key:'create',data:{gw5CharacterAction:'create'}})
        :!classed()?null:parts.headButton(t('character.levelUp'),()=>env.build('level'),{glyph:'up',disabled:!can()||numeric(d().level)>=20,key:'level',data:{gw5CharacterAction:'level'}}),
      parts.headButton(t('sheet.editMode'),()=>{edit=!edit;if(!shownTabs().some(([id])=>id===tab))tab='main';env.render();},{glyph:'pencil',disabled:!can(),pressed:edit,key:'mode',local:true,data:{gw5EditMode:''}}),
      edit&&parts.headButton(t('tokenOptions'),env.openToken,{key:'config-token',data:{gw5Options:'token'}}),edit&&parts.headButton(t('sheet.adjustments'),env.openRules,{key:'config-rules',data:{gw5Options:'rules'}})]});
  }
  function vitals(){
    const box=el('section','gw5-vitals'),walk=numeric(d().effectiveMovement?.walk),pools=hitDicePools(d());box.setAttribute('aria-label',t('sheet.summary'));
    const dice=el('span','gw5-vital gw5-hit-dice'),line=el('span','gw5-vital-line');dice.append(el('small','',t('hitDice')),line);
    if(pools.length||edit)line.append(control('gw5-amount-value',t('configureHitDice'),env.hitDice,{text:pools.map(pool=>`${pool.value}/${pool.max} ${pool.die}`).join(' · ')||'0/0',disabled:!can(),key:'hit-dice'}));
    line.append(...['short','long'].map(kind=>parts.restButton(kind,'gw5-rest-button')));
    if(edit){
      const cell=(label,...nodes)=>{const part=el('span','gw5-vital');part.append(el('small','',t(label)),...nodes);return part;},health=hitPoints();
      const manual=d().acMode==='manual',armor=cell('sheet.armorShort',entry(t('sheet.armor'),'sheet.ac',{max:1000,value:numeric(manual?d().ac:d().effective_ac),apply:next=>{if(d().acMode!=='manual')changed('sheet.acMode','manual');changed('sheet.ac',next);}}));
      if(manual)armor.append(control('gw5-link',t('sheet.acEquipment'),()=>write('sheet.acMode','equipment'),{text:t('sheet.acEquipment'),disabled:!can(),key:'ac-equipment'}));
      const most=el('label','gw5-hp-max',t('maximum'));most.append(entry(`${t('dnd5e.ui.pontos.de.vida')} · ${t('maximum')}`,'sheet.hp.max',{apply:maximum('sheet.hp.max','sheet.hp.value')}));health.append(most);
      box.append(armor,health,cell('sheet.initiativeBonus',entry(t('sheet.initiativeBonus'),'sheet.init_misc',{min:-100,max:100}),el('span','gw5-vital-note',signed(d().initBonus))),cell('sheet.speed',entry(t('sheet.speed'),'sheet.speed',{max:1000})),dice,vital('sheet.proficiency',signed(d().prof),{data:'proficiency'}));
      return box;
    }
    box.append(vital('sheet.armor',String(numeric(d().effective_ac)),{rows:()=>plain(armorSources(d())),data:'ac'}),hitPoints(),vital('sheet.initiative',signed(d().initBonus),{rows:()=>initiativeSources(d()),run:()=>roll('roll.initiative'),data:'initiative'}),
      vital('sheet.speed',t('sheet.feet',{value:walk}),{data:'speed'}),dice,vital('sheet.proficiency',signed(d().prof),{data:'proficiency'}));
    return box;
  }
  /** The opening tab: skills and traits beside the favorites and everything a turn uses. */
  function core(){
    const box=el('div','gw5-core'),aside=el('div','gw5-core-side'),own=traits(),list=actions(),now=parts.status(id=>find(id)?.entry.name);aside.append(skills(),...(own?[own]:[]));
    if(now.length){const strip=el('div','gw5-status');strip.append(...now);list.prepend(strip);}list.classList.add('gw5-core-list');
    box.append(aside,list);return box;
  }
  function navigation(){
    const nav=el('nav','gw5-tabs');nav.setAttribute('aria-label',t('sheetTabs'));
    for(const [id,label] of shownTabs()){const node=control('gw5-tab',null,()=>{if(tab===id)return;tab=id;env.render();shell.querySelector('.gw5-content')?.scrollTo(0,0);},{text:t(label),key:`tab-${id}`,local:true});node.dataset.gw5Tab=id;node.setAttribute('aria-current',String(tab===id));nav.append(node);}
    nav.addEventListener('keydown',event=>{const step={ArrowRight:1,ArrowLeft:-1}[event.key];if(!step)return;event.preventDefault();const list=[...nav.children],next=list[(list.indexOf(doc.activeElement)+step+list.length)%list.length];next.focus();next.scrollIntoView({inline:'nearest',block:'nearest'});});
    return nav;
  }

  const favorite=key=>({id:'favorite',label:t(isFavorite(key)?'sheet.unfavorite':'sheet.favorite'),run:()=>setFavorite(key)});
  function render(notice){
    if(!shownTabs().some(([id])=>id===tab))tab='main';
    parts.redraw(()=>{
      shell.classList.add('gw5-board','gw5-character');shell.classList.toggle('gw5-editing',edit);
      const frame=el('main','gw5-frame'),panel=el('div','gw5-content');panel.dataset.gw5Panel=tab;panel.tabIndex=-1;
      frame.append(...(edit?[identity()]:[]),vitals(),parts.abilities({favorite,editing:edit,score:ability=>entry(t(LABEL[ability]),`sheet.abilities.${ability}.score`,{max:30})}),navigation(),panel);shell.replaceChildren(header(),notice,frame);panel.append(PANELS[tab]());lists.fit();lists.watch(panel);
    });
  }
  return {render,ready,get editing(){return edit;},set editing(value){edit=value;},get tab(){return tab;},set tab(value){tab=value;},reveal:path=>lists.reveal(characterTab(path))};
}
