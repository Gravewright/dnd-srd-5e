import {ABILITIES,skillRank,jackOfAllTrades,get,numeric,signed,damage,heal,stabilize,endConcentration,conditionSet} from './rules.js';
import {rangeText as srdRange} from './srd-text.js';
import {saveSources,parseAmount,applyAmount} from './sheet-data.js';
import {createLists} from './sheet-list.js';
import {CONDITION_IDS} from './automation-ui.js';
import {icon} from './icons.js';

export const LABEL={str:'dnd5e.ui.forca',dex:'dnd5e.ui.destreza',con:'dnd5e.ui.constituicao',int:'dnd5e.ui.inteligencia',wis:'dnd5e.ui.sabedoria',cha:'dnd5e.ui.carisma'};
export const ABBR={str:'dnd5e.abbr.for',dex:'dnd5e.abbr.des',con:'dnd5e.abbr.con',int:'dnd5e.abbr.int',wis:'dnd5e.abbr.sab',cha:'dnd5e.abbr.car'};
export const title=id=>id[0].toUpperCase()+id.slice(1);

/** The pieces the player sheet and the stat block share: banner, numbers, abilities, lists and effects. */
export function createSheetParts(env){
  const {doc,t,api,context,root:shell,signal,storage,field,roll,changed}=env;
  const d=()=>env.draft(),can=()=>env.view().canEdit;
  const el=(tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  let saved={};
  const prefs={get:()=>saved,set(group,key,value){saved={...saved,[group]:{...saved[group],[key]:value}};void storage.local.set('sheet-view',saved).catch(()=>{});}};
  const lists=createLists({doc,t,signal,root:shell,locale:()=>api.i18n.locale,prefs,read:(name,nodes)=>{const modal=env.openModal(name),body=el('div','gw5-modal-body gw5-reading');body.append(...[nodes].flat().filter(Boolean));modal.append(body);}});
  const ready=storage.local.get('sheet-view').then(value=>{if(value&&typeof value==='object')saved=value;}).catch(()=>{});
  const damageType=type=>type?t('damageType'+title(type)):'';
  const conditionName=id=>t('condition'+title(id));
  const rangeText=value=>srdRange(t,value);
  const plain=(rows,first=true)=>rows.map((row,index)=>index===0&&first?{...row,first:true}:row);
  const column=(id,label,width,priority,always=false)=>({id,label:t(label),width,priority,always});
  const write=(path,value,options)=>{changed(path,value,options);env.render();};
  const act=(node,run)=>{node.type='button';node.onclick=async event=>{event.stopPropagation();await env.act(node,event,run);};return node;};
  /** `local` controls only change what this window shows, so they answer without asking the server first. */
  function control(cls,label,run,{text,glyph,disabled=false,key,pressed,local=false}={}){
    const node=act(el('button',cls,text),run);if(local)node.onclick=event=>{event.stopPropagation();run(event);};if(glyph)node.append(icon(doc,glyph));
    if(label){node.setAttribute('aria-label',label);if(glyph||!text)node.title=label;}
    node.disabled=disabled;if(key)node.dataset.gw5Key=key;if(pressed!==undefined)node.setAttribute('aria-pressed',String(pressed));return node;
  }
  const RANKS={none:'notProficient',half:'halfProficient',trained:'proficient',expert:'expert'};
  const rankName=rank=>t(RANKS[rank]);
  function rankMark(rank){const mark=el('span','gw5-rank');mark.dataset.rank=rank;mark.setAttribute('aria-hidden','true');return mark;}
  /** One mark per skill; each click moves to the next training. */
  function rankControl(skill,name,ranks=['none','trained','expert','half']){
    // With Jack of All Trades every untrained skill already is half: that step would change nothing.
    const rank=skillRank(d(),skill),path=`sheet.skills.${skill}`,jack=jackOfAllTrades(d()),steps=jack?ranks.filter(step=>step!=='half'):ranks,next=steps[(steps.indexOf(jack&&rank==='half'?'none':rank)+1)%steps.length];
    const node=control('gw5-rank-control',`${name} · ${rankName(rank)}`,()=>{changed(`${path}.expert`,next==='expert');changed(`${path}.prof`,['trained','expert'].includes(next));if(steps.includes('half'))changed(`${path}.half`,next==='half');env.render();},{disabled:!can(),key:`rank-${skill}`});
    node.title=rankName(rank);node.append(rankMark(rank));return node;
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
  async function toChat(name,lines){
    const text=[name,...lines].join('\n');
    await api.chat.send({text:text.length>1990?`${text.slice(0,1989)}…`:text});
  }
  const toggleCell=(label,value,run,disabled,key)=>control('gw5-dot',label,run,{pressed:value,disabled,key});
  function pips(value,max,label,set,key){
    const box=el('span','gw5-pips');box.setAttribute('role','group');box.setAttribute('aria-label',`${label} ${value} / ${max}`);
    for(let index=0;index<Math.min(max,12);index++){const target=index<value?index:index+1;box.append(control('gw5-pip',`${label}: ${target} / ${max}`,()=>set(target),{pressed:index<value,disabled:!can(),key:`${key}-${index}`}));}
    if(max>12)box.append(el('span','',`${value}/${max}`));return box;
  }
  const stat=(label,value,rows,run)=>{const box=el('span','gw5-fact',`${t(label)} `),node=run?control('gw5-roll',`${t(label)} ${value}`,run,{text:value,disabled:!can()}):el('b','',value);if(!run)node.tabIndex=rows?0:-1;box.append(rows?lists.sources(node,rows):node);return box;};

  // ---- banner: the image, the name and the sheet's own buttons
  function banner({title,name,parts,actions}){
    const box=el('header','gw5-header'),view=env.view(),line=el('p','gw5-identity-line'),row=el('div','gw5-character-actions');
    if(view.portraitUrl||view.tokenUrl){const image=el('img','gw5-portrait');image.src=view.portraitUrl||view.tokenUrl;image.alt='';image.style.objectPosition=env.portraitPosition();box.append(image);box.classList.add('gw5-header--portrait');}
    if(name){const input=field({type:'textField',path:'core.name',labelKey:'name'});input.classList.add('gw5-name');box.append(input);}else box.append(el('h2','',title));
    for(const part of parts)if(String(part||'').trim())line.append(el('span','',String(part)));
    row.append(...actions.filter(Boolean));box.append(line,row,env.saveStatus());return box;
  }
  /** A round-cornered button of the banner: a glyph, or words when it has no glyph. */
  function headButton(label,run,{glyph,data={},...options}={}){
    const node=control(`gw5-head-button${glyph?'':' gw5-head-text'}`,label,run,glyph?{glyph,...options}:{text:label,...options});Object.assign(node.dataset,data);return node;
  }
  const restButton=(kind,cls)=>{const node=control(cls,t(kind==='short'?'shortRest':'longRest'),()=>env.rest(kind),{glyph:kind==='short'?'sun':'moon',disabled:!can(),key:`rest-${kind}`});node.dataset.gw5Rest=kind;return node;};
  function fact(list,name,value){if(!value)return;const line=el('div');line.append(el('dt','',name),el('dd','',value));list.append(line);}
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
  function status(nameOf){
    const rows=[],line=(label,...nodes)=>{const box=el('div','gw5-side-line');box.append(el('span','',label),...nodes);rows.push(box);return box;},death=d().death||{};
    if(!numeric(d().bars?.bar_1?.value)&&d().deathSavesEnabled!==false){
      if(death.dead||death.stable)line(t(death.dead?'deathDead':'deathStable'));
      else for(const [key,label,cls] of [['success','sheet.successes',''],['fail','sheet.failures','gw5-bad']])line(t(label),pips(numeric(death[key]),3,t(label),value=>write(`sheet.death.${key}`,value),`death-${key}`)).classList.add(...(cls?[cls]:['gw5-good']));
      if(!death.dead){const box=el('div','gw5-side-actions');if(!death.stable)box.append(control('gw5-link',t('deathSave'),()=>roll('roll.death_save'),{text:t('sheet.deathSave'),disabled:!can(),key:'death-save'}),control('gw5-link',t('stabilize'),()=>env.mutate(data=>stabilize(data)),{text:t('stabilize'),disabled:!can(),key:'stabilize'}));if(box.childElementCount)rows.push(box);}
    }
    const focus=d().concentration;if(focus?.active){
      const name=nameOf(focus.sourceId)||t('concentration'),end=control('gw5-side-end',t('endConcentration'),()=>env.mutate(data=>endConcentration(data)),{text:'×',disabled:!can(),key:'end-concentration'});end.title=t('endConcentration');
      const box=line(t('concentration'),el('b','',name),end);box.classList.add('gw5-concentration');
      if(focus.pendingDC){const wrap=el('div','gw5-side-actions');wrap.append(control('gw5-link',`${t('concentrationCheck')} · ${focus.pendingDC}`,()=>roll('roll.save.con',null,'con',{concentration:true}),{text:t('sheet.concentrationSave',{dc:focus.pendingDC}),disabled:!can(),key:'concentration'}));rows.push(wrap);}
    }
    if(numeric(d().exhaustion)>0)line(t('exhaustion'),number(t('exhaustion'),'sheet.exhaustion',{max:6}));
    return rows;
  }
  /** One horizontal strip: check, score and saving throw. In edit mode the score and the proficiency are fields. */
  function abilities({favorite,editing=false,score:typed}={}){
    const box=el('section','gw5-abilities');box.setAttribute('aria-label',t('dnd5e.ui.atributos'));
    for(const ability of ABILITIES){
      const card=el('div','gw5-ability-card'),name=t(LABEL[ability]),check=signed(get(d(),`abilities.${ability}.checkBonus`,0)),save=signed(get(d(),`saves.${ability}.bonus`,0)),trained=!!get(d(),`saves.${ability}.prof`,false);card.dataset.gw5Ability=ability;
      const rollCheck=control('gw5-ability-check',`${name} ${check}`,()=>roll(`roll.check.${ability}`,null,ability),{text:check,disabled:!can(),key:`check-${ability}`}),rollSave=control('gw5-ability-save',`${t('dnd5e.ui.salvaguarda')} · ${name} ${save}`,()=>roll(`roll.save.${ability}`,null,ability),{disabled:!can(),key:`save-${ability}`});
      rollSave.append(icon(doc,'shield'),doc.createTextNode(save));rollSave.removeAttribute('title');rollSave.classList.toggle('gw5-proficient',trained);lists.sources(rollSave,()=>saveSources(d(),ability));
      if(favorite){const key=`save:${ability}`;rollSave.oncontextmenu=event=>{event.preventDefault();if(can())lists.menu([favorite(key)],rollSave);};if(can())lists.draggable(rollSave,{kind:'save',key});}
      const label=el('small');label.append(el('span','',name),el('abbr','',t(ABBR[ability])));card.append(label);
      if(editing){
        const score=typed?.(ability)||number(name,`sheet.abilities.${ability}.score`,{max:1000,key:`score-${ability}`});score.classList.add('gw5-ability-score');
        card.append(score,control('gw5-dot',t('saveProficiency',{ability:name}),()=>write(`sheet.saves.${ability}.prof`,!trained),{pressed:trained,disabled:!can(),key:`save-prof-${ability}`}),rollSave);
      }else card.append(rollCheck,el('i','',String(get(d(),`abilities.${ability}.effectiveScore`,10))),rollSave);
      box.append(card);
    }
    return box;
  }

  // ---- effects and conditions, the same on every sheet
  const effectColumns=()=>[column('save','sheet.repeatSave',84,3),column('duration','duration',104,1),column('enabled','enabled',46,4)];
  function conditionChips(all){
    const active=conditionSet(d()),own=new Set(d().conditions||[]),chips=el('span','gw5-chips');chips.setAttribute('role','group');chips.setAttribute('aria-label',t('sheet.conditions'));
    for(const id of CONDITION_IDS)if(all||active.has(id))chips.append(control('gw5-chip',conditionName(id),()=>{const next=new Set(own);if(next.has(id))next.delete(id);else next.add(id);write('sheet.conditions',[...next]);},{text:conditionName(id),pressed:active.has(id),disabled:!can()||active.has(id)&&!own.has(id),key:`condition-${id}`}));
    return chips.childElementCount?chips:null;
  }
  const presets=()=>control('gw5-link',t('effectPresets.title'),env.openPresets,{text:t('effectPresets.title'),disabled:!can(),key:'presets'});
  /** What an effect adds to its row: repeated save, time left and the switch. */
  function effectRow(view,entry,enable){
    const data=entry.data||{},on=entry.enabled!==false,duration=data.duration;
    view.tags.add(on?'active':'inactive');view.off=!on;view.on=on;view.sub=[t({condition:'condition',buff:'positiveEffect',debuff:'negativeEffect',stance:'stance'}[data.category]||'effect'),data.escapeDC?t('monsterEscapeDC',{dc:data.escapeDC}):''].filter(Boolean).join(' · ');
    view.cells={save:on&&data.repeatSave?control('gw5-roll',t('monsterRepeatSave',{dc:data.repeatSave.dc,ability:t('advancement.ability.'+data.repeatSave.ability)}),()=>env.repeatSave(entry),{text:`${t(ABBR[data.repeatSave.ability])} ${data.repeatSave.dc}`,disabled:!can()}):null,
      duration:duration&&typeof duration==='object'?duration.type==='permanent'?t('permanent'):`${numeric(duration.remaining??entry.duration?.remaining??duration.value)} ${t({rounds:'rounds',minutes:'minutes',session:'session'}[duration.type]||'rounds')}`:String(duration||t('permanent')),
      enabled:toggleCell(`${t('enabled')} · ${entry.name}`,on,()=>enable(entry,!on),!can()||context.role!=='gm',`enabled-${entry.id}`)};
    if(on&&data.repeatSave)view.cells.save.dataset.gw5Repeat=data.conditionGroup;view.plain={save:view.cells.save?.textContent};view.use=null;return view;
  }
  const effectSwitch=(row,value)=>{row.enabled=value;if(value){if(row.data?.duration&&typeof row.data.duration==='object')delete row.data.duration.remaining;delete row.duration;}};
  const placeEffect=(entry,data=entry.data||{})=>context.tokenId&&{id:'token',label:t('applyCondition'),disabled:!can()||context.role!=='gm',run:()=>env.act(null,null,async()=>{await env.flush();await api.tokens.addCondition({sceneId:context.sceneId,tokenIds:[context.tokenId],label:entry.name,description:data.description||'',kind:data.category==='buff'?'positive':'negative',visibility:'everyone'});})};

  // ---- drawing keeps the reader's place: scroll, focus and half-typed search
  const scroller=()=>['.gw5-content','.gw5-frame','.gw5-tabs'].map(selector=>shell.querySelector(selector));
  function redraw(build){
    lists.closeMenu(false);lists.hideTip();
    const prior=scroller().map(node=>node?[node.scrollTop,node.scrollLeft]:null),focused=shell.contains(doc.activeElement)?doc.activeElement:null,row=focused?.closest('[data-gw5-row]')?.dataset.gw5Row,key=focused?.dataset.gw5Key,label=focused?.getAttribute('aria-label'),selection=focused?.tagName==='INPUT'&&['search','text'].includes(focused.type)?[focused.selectionStart,focused.selectionEnd]:null;
    build();
    scroller().forEach((node,index)=>{if(node&&prior[index])[node.scrollTop,node.scrollLeft]=prior[index];});
    if(focused&&!focused.isConnected){
      const scope=row?[...shell.querySelectorAll('[data-gw5-row]')].find(node=>node.dataset.gw5Row===row):shell;
      const next=key?shell.querySelector(`[data-gw5-key="${CSS.escape(key)}"]`):label?[...scope?.querySelectorAll('button,input,select,textarea')||[]].find(node=>node.getAttribute('aria-label')===label):null;
      const target=next&&!next.disabled?next:scope?.querySelector?.('.gw5-line-name');target?.focus({preventScroll:true});if(selection&&target===next&&next?.setSelectionRange)try{next.setSelectionRange(...selection);}catch{/* Inputs without a text selection keep the focus only. */}
    }
  }
  return {el,d,can,stat,lists,ready,damageType,conditionName,rangeText,plain,column,write,control,amount,number,toChat,toggleCell,pips,banner,headButton,restButton,fact,vital,hitPoints,status,abilities,effectColumns,conditionChips,presets,effectRow,effectSwitch,placeEffect,redraw,rankName,rankMark,rankControl};
}
