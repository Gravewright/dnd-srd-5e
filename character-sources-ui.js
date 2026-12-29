import {TABLE_ITEMS,packSource,sourceName} from './content-sources.js';

/** The system's own packs are named in the reader's language; a module names its own. */
const PACKS={Weapons:'weapons','Armor and Shields':'characterSources.pack.armor','Equipment and Tools':'characterSources.pack.equipment',Consumables:'consumables',Spells:'dnd5e.ui.magias',Feats:'feats','Features and Subclasses':'characterSources.pack.feature','Species and Races':'characterSources.pack.race',Backgrounds:'dnd5e.ui.antecedentes',Classes:'dnd5e.ui.classes'};
const byText=(a,b)=>a.localeCompare(b);

/**
 * One source per book: the SRD of each edition, every active content module and the table's
 * own compendiums. A module that spreads its packs over several collections shares one root
 * folder, so it stays one source.
 */
export function characterSourceGroups(packs,srdEditions){
  const groups=[...new Set(Object.values(srdEditions))].sort(byText).map(edition=>({kind:'srd',edition,name:'',packs:[],ids:Object.keys(srdEditions).filter(id=>srdEditions[id]===edition)}));
  const modules=new Map(),table={kind:'table',edition:'',name:'',packs:[],ids:[]};
  for(const pack of packs){
    if(pack.id===TABLE_ITEMS)continue;
    const parts=String(pack.name).split(' / '),label=pack.label||parts.slice(1).join(' / ')||pack.name;let group;
    if(Object.hasOwn(srdEditions,pack.id)){groups.find(row=>row.edition===srdEditions[pack.id]).packs.push({id:pack.id,label});continue;}
    if(pack.locked){const {name}=packSource(pack);if(!modules.has(name))modules.set(name,{kind:'module',edition:pack.variant||'',name,packs:[],ids:[]});group=modules.get(name);if(group.edition!==(pack.variant||''))group.edition='';}
    else group=table;
    group.packs.push({id:pack.id,label:pack.locked?label:pack.name});group.ids.push(pack.id);
  }
  return [...groups,...[...modules.values()].sort((a,b)=>byText(a.name,b.name)),...(table.ids.length?[table]:[]),...packs.some(pack=>pack.id===TABLE_ITEMS)?[{kind:'items',edition:'',name:'',packs:[{id:TABLE_ITEMS,label:''}],ids:[TABLE_ITEMS]}]:[]];
}

export function renderCharacterSources({doc,t,snapshot,srdEditions={},edition='',canEdit,onChange}){
  const make=(tag,cls,text)=>{const node=doc.createElement(tag);node.className=cls||'';if(text!==undefined)node.textContent=text;return node;};
  const section=make('section','gw5-character-sources'),title=make('h3','',t('characterSources.title'));section.append(title);
  const selected=new Set(snapshot.selectedIds),list=make('div','gw5-character-sources-list'),notice=make('p','gw5-notice');notice.setAttribute('role','status');
  const groups=characterSourceGroups(snapshot.packs,srdEditions);
  const update=()=>{notice.textContent=groups.some(group=>(!group.edition||!edition||group.edition===edition)&&group.ids.some(id=>selected.has(id)))?'':t('characterSources.none');};
  const check=(text,change)=>{const label=make('label','gw5-checkbox'),input=make('input');input.type='checkbox';input.disabled=!canEdit;input.onchange=()=>{if(!canEdit)return;change(input.checked);update();onChange([...selected]);};label.append(input,make('span','',text));return {label,input};};
  const pick=(id,value)=>{if(value)selected.add(id);else selected.delete(id);};
  for(const group of groups){
    const name=sourceName(group,t);
    const box=make('div','gw5-character-source'),head=make('div','gw5-character-source-head'),rows=[];box.dataset.characterSourceGroup=group.kind;if(group.edition)box.dataset.edition=group.edition;
    const all=check(name,value=>{for(const id of group.ids)pick(id,value);for(const row of rows)row.input.checked=value;all.input.indeterminate=false;});
    const sync=()=>{const count=group.ids.filter(id=>selected.has(id)).length;all.input.checked=count===group.ids.length;all.input.indeterminate=count>0&&count<group.ids.length;};
    head.append(all.label);if(group.edition&&edition&&group.edition!==edition)head.append(make('small','',t('characterSources.otherEdition',{edition:group.edition})));
    box.append(head);
    if(group.packs.length>1){
      const packs=make('div','gw5-character-source-packs'),open=make('button','gw5-character-source-open');open.type='button';open.setAttribute('aria-label',t('characterSources.packs',{name}));open.setAttribute('aria-expanded','false');packs.hidden=true;
      open.onclick=()=>{packs.hidden=!packs.hidden;open.setAttribute('aria-expanded',String(!packs.hidden));};
      for(const pack of group.packs){const own=group.kind==='srd'&&PACKS[pack.label],row=check(own?t(own):pack.label,value=>{pick(pack.id,value);sync();});row.input.checked=selected.has(pack.id);row.input.dataset.characterSource=pack.id;rows.push(row);packs.append(row.label);}
      head.append(open);box.append(packs);
    }else if(group.packs.length)all.input.dataset.characterSource=group.packs[0].id;
    sync();list.append(box);
  }
  const available=new Set(groups.flatMap(group=>group.ids)),missing=[...selected].filter(id=>!available.has(id));
  if(missing.length){
    const warning=make('p','gw5-notice',t('characterSources.unavailable',{count:missing.length}));warning.setAttribute('role','status');list.append(warning);
    const remove=make('button','gw5-button',t('characterSources.removeUnavailable'));remove.type='button';remove.disabled=!canEdit;
    remove.onclick=()=>{if(!canEdit)return;for(const id of missing)selected.delete(id);warning.remove();remove.remove();update();onChange([...selected]);};list.append(remove);
  }
  if(!groups.length)list.append(make('p','gw5-notice',t('characterSources.noVisible')));
  update();section.append(list,notice);return section;
}
