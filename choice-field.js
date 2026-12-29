import {choiceLabel,choiceOptions,isOpenList,readChoices,readCost,writeCost,readRange,writeRange,NAMED_RANGES,COINS} from './choices.js';
import {ABILITIES} from './rules.js';
import {rangeText} from './srd-text.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const COIN_LABEL={cp:'dnd5e.ui.pc',sp:'dnd5e.ui.pp',ep:'dnd5e.ui.pe',gp:'dnd5e.ui.po',pp:'dnd5e.ui.pl'};

/** A select that takes several answers. `opened` remembers, by key, which lists stay open when the sheet is drawn again. */
export function choiceField({doc,t,locale='en',label,kind,value,disabled=false,onChange,key=label,opened}){
  const box=el(doc,'div','gw5-field gw5-choice'),details=el(doc,'details'),summary=el(doc,'summary','gw5-choice-value'),panel=el(doc,'div','gw5-choice-options');
  let entries=readChoices(kind,value,t);const options=choiceOptions(kind,t,locale);
  box.append(el(doc,'span','gw5-choice-label',label),details);details.append(summary,panel);box.dataset.gw5Choice=key;
  details.open=opened?.has(key)===true;details.addEventListener('toggle',()=>{if(details.open)opened?.add(key);else opened?.delete(key);});
  const describe=()=>{const names=options.filter(option=>entries.includes(option.id)).map(option=>option.label).concat(entries.filter(entry=>!options.some(option=>option.id===entry)));summary.textContent=names.join(', ')||t('chooseOption');summary.classList.toggle('gw5-choice-empty',!names.length);summary.setAttribute('aria-label',`${label}: ${summary.textContent}`);};
  const commit=next=>{entries=next;describe();onChange?.([...entries]);};
  const row=(id,text)=>{
    const wrap=el(doc,'label','gw5-choice-option'),input=el(doc,'input');input.type='checkbox';input.value=id;input.checked=entries.includes(id);input.disabled=disabled;
    if(opened)input.dataset.gw5Key=`${key}:${id}`;
    input.addEventListener('change',()=>commit(input.checked?[...entries.filter(entry=>entry!==id),id]:entries.filter(entry=>entry!==id)));
    wrap.append(input,el(doc,'span','',text));return wrap;
  };
  panel.append(...options.map(option=>row(option.id,option.label)),...entries.filter(entry=>!options.some(option=>option.id===entry)).map(entry=>row(entry,entry)));
  if(isOpenList(kind)&&!disabled){
    const line=el(doc,'div','gw5-choice-other'),input=el(doc,'input'),add=el(doc,'button','gw5-button',t('add'));input.type='text';input.maxLength=48;input.placeholder=t('sheet.other');input.setAttribute('aria-label',`${label} · ${t('sheet.other')}`);add.type='button';
    const accept=()=>{
      const [entry]=readChoices(kind,[input.value.replace(/[,;:]/g,' ')],t);input.value='';if(!entry)return;
      const known=[...panel.querySelectorAll('input[type=checkbox]')].find(node=>node.value===entry);
      if(known)known.checked=true;else{const added=row(entry,choiceLabel(kind,entry,t));added.querySelector('input').checked=true;line.before(added);}
      if(!entries.includes(entry))commit([...entries,entry]);
    };
    add.addEventListener('click',accept);input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();event.stopPropagation();accept();}});
    line.append(input,add);panel.append(line);
  }
  describe();return box;
}

function numberInput(doc,label,value,disabled,onChange){
  const input=el(doc,'input');input.type='number';input.min='0';input.max='1000000';input.step='any';input.value=String(value);input.disabled=disabled;input.setAttribute('aria-label',label);input.title=label;
  input.addEventListener('input',()=>{if(input.validity.valid)onChange(input.value);});return input;
}
function selectInput(doc,label,options,value,disabled,onChange){
  const input=el(doc,'select');input.setAttribute('aria-label',label);input.title=label;input.disabled=disabled;
  for(const [id,text] of options){const option=el(doc,'option','',text);option.value=id;input.append(option);}
  input.value=value;input.addEventListener('change',()=>onChange(input.value));return input;
}

/** An amount and its coin. */
export function costField({doc,t,label,value,disabled=false,onChange}){
  const cost=readCost(value),box=el(doc,'div','gw5-field gw5-pair',label),line=el(doc,'div','gw5-pair-line'),commit=()=>onChange?.(writeCost(cost));
  line.append(numberInput(doc,label,cost.amount,disabled,amount=>{cost.amount=amount;commit();}),selectInput(doc,`${label} · ${t('coin')}`,COINS.map(coin=>[coin,t(COIN_LABEL[coin])]),cost.coin,disabled,coin=>{cost.coin=coin;commit();}));
  box.append(line);return box;
}

/** A named range or a distance in feet; weapons have a second, longer distance instead of names. */
export function rangeField({doc,t,label,value,named=false,far=false,disabled=false,onChange}){
  const range=readRange(value),box=el(doc,'div','gw5-field gw5-pair',label),line=el(doc,'div','gw5-pair-line'),commit=()=>onChange?.(writeRange(range));
  const draw=()=>{
    line.replaceChildren();
    if(named)line.append(selectInput(doc,label,[['',t('chooseOption')],['feet',t('rangeFeet')],...NAMED_RANGES.map(id=>[id,rangeText(t,id)])],range.kind,disabled,kind=>{Object.assign(range,{kind,near:'',far:''});commit();draw();line.querySelector('input')?.focus();}));
    else range.kind='feet';
    if(range.kind==='feet')line.append(numberInput(doc,`${label} · ${t('rangeNormal')}`,range.near,disabled,near=>{range.near=near;commit();}));
    if(range.kind==='feet'&&far)line.append(numberInput(doc,`${label} · ${t('rangeLong')}`,range.far,disabled,value=>{range.far=value;commit();}));
  };
  draw();box.append(line);return box;
}

/** One small number for each ability. */
export function abilityField({doc,t,label,value,disabled=false,onChange}){
  const box=el(doc,'div','gw5-field gw5-pair',label),line=el(doc,'div','gw5-ability-line'),bonuses={...(value&&typeof value==='object'?value:{})};
  for(const ability of ABILITIES){
    const cell=el(doc,'label','gw5-field',t({str:'dnd5e.abbr.for',dex:'dnd5e.abbr.des',con:'dnd5e.abbr.con',int:'dnd5e.abbr.int',wis:'dnd5e.abbr.sab',cha:'dnd5e.abbr.car'}[ability]));
    const input=numberInput(doc,t(`advancement.ability.${ability}`),bonuses[ability]||0,disabled,amount=>{const next=Math.trunc(Number(amount)||0);if(next)bonuses[ability]=next;else delete bonuses[ability];onChange?.({...bonuses});});
    input.max='10';input.step='1';cell.append(input);line.append(cell);
  }
  box.append(line);return box;
}
export const abilityBonusText=(value,t)=>ABILITIES.filter(id=>Number(value?.[id])).map(id=>`${t(`advancement.ability.${id}`)} +${Number(value[id])}`).join(', ');
