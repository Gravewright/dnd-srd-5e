import {matchesEdition} from './edition.js';
import {SKILLS,ABILITIES,DAMAGE_TYPES,CONDITIONS,get,numeric,signed,legendaryUses,setInLair,skillAbility} from './rules.js';
import {actionKind,rowValues,armorSources,weaponSources,skillSources,initiativeSources,passiveSkill,blockValues,paragraphs} from './sheet-data.js';
import {actionBlocked,castingLevels,castingUses,choosesDamage,setRecharged} from './monster-actions.js';
import {printedRows,printedArea,plainName,measures,spokenLanguages,SPEEDS,SENSES} from './monster-text.js';
import {creatureText,alignmentText,languagesText} from './srd-text.js';
import {createSheetParts,ABBR,LABEL,title} from './sheet-parts.js';

const SECTIONS=[['action','monsterActionButtons'],['bonus','bonusAction'],['reaction','reaction'],['legendary','dnd5e.ui.acoes.lendarias']];
const TEXTS=[['sheet.traits','monsterTraits'],['sheet.actions_text','monsterActions'],['sheet.legendary','dnd5e.ui.acoes.lendarias']];
const SIZES=['tiny','small','medium','large','huge','gargantuan'];
const DEFENSES={resistances:'defenseResistance',immunities:'defenseImmunity',vulnerabilities:'defenseVulnerability'};

/** The stat block: the player sheet's banner, numbers and lists on a single page. */
export function createMonsterSheet(env){
  const {doc,t,api,context,root:shell,field,button,roll,changed}=env,parts=createSheetParts(env);
  const {el,d,can,lists,column,write,control,amount,number,pips,vital,fact,damageType,conditionName,plain}=parts;
  const edition=()=>env.edition(),owned=path=>(Array.isArray(d()[path])?d()[path]:[]).filter(item=>matchesEdition(item?.data,edition()));
  const latest=(path,id)=>(d()[path]||[]).find(item=>item.id===id),skillName=skill=>t(`advancement.skill.${skill}`);
  let edit=false,view='actions';

  function update(path,id,change){
    if(!can()||path==='effects'&&context.role!=='gm')return;const list=structuredClone(d()[path]||[]),item=list.find(row=>row.id===id);if(!item)return;
    change(item);write(`sheet.${path}`,list);
  }
  function recharge(id,ready){
    const next=setRecharged(structuredClone({attacks:d().attacks||[],monsterActions:d().monsterActions||[]}),id,ready);
    changed('sheet.attacks',next.attacks);write('sheet.monsterActions',next.monsterActions);
  }

  // ---- cells
  const typed=part=>[part.formula,part.kind==='healing'?t('sheet.healing'):part.kind==='temporary'?t('sheet.temporaryShort'):part.chosen?damageType(d().chosenDamageType).toLocaleLowerCase(api.i18n.locale):damageType(part.type).toLocaleLowerCase(api.i18n.locale)].filter(Boolean).join(' ');
  function hitCell(item,path,values){
    const {hit}=values;if(!hit)return null;
    if(hit.kind==='attack')return lists.sources(control('gw5-roll',`${t('sheet.attack')} · ${item.name}`,()=>roll(hit.action,latest(path,item.id)),{text:signed(hit.value),disabled:!can()}),()=>weaponSources(d(),item));
    const node=el('span','gw5-roll',`${hit.abilities.map(id=>t(ABBR[id])).join('/')} ${hit.dc}`);node.setAttribute('aria-label',`${hit.abilities.map(id=>t(LABEL[id])).join(' / ')} · ${t('targetDC')} ${hit.dc}`);return node;
  }
  function damageCell(item,path,values){
    if(!values.damage.length)return null;const text=values.damage.map(typed).join(' + ');
    if(path==='monsterActions'||values.damage.length>1)return text;
    return control('gw5-roll',`${t('damage')} · ${item.name}`,()=>roll(path==='attacks'?'weapon.damage':`feature.${values.damage[0].kind}`,latest(path,item.id)),{text,disabled:!can()});
  }
  function rangeText(item,values){
    if(item.data?.range)return parts.rangeText(item.data.range);
    const area=values.hit||values.damage.length?printedArea(item.data?.description):null;if(!area)return null;
    const feet=t('sheet.feet',{value:area.feet});return area.shape?t(`sheet.area.${area.shape}`,{feet}):feet;
  }
  function usesCell(item,path){
    const data=item.data||{},box=el('span','gw5-uses'),copy=[];
    if(data.rechargeRoll){
      const {min,ready}=data.rechargeRoll,label=t('monsterRecharge',{range:min>=6?'6':`${min}–6`}),node=control('gw5-recharge',`${label} · ${item.name} · ${t(ready!==false?'monsterRecharged':'monsterNotRecharged')}`,()=>recharge(item.id,ready===false),{text:label,pressed:ready!==false,disabled:!can(),key:`recharge-${item.id}`});
      node.dataset.gw5Recharge='';box.append(node);copy.push(label);
    }
    if(data.uses&&numeric(data.uses.max)>0){
      const value=numeric(data.uses.value),max=numeric(data.uses.max),text=data.recharge==='long'?t('sheet.usesPerDay',{value,max}):`${value}/${max}`;
      box.append(amount({label:`${t('remainingUses')} · ${item.name}`,text,current:value,key:`uses-${item.id}`,apply:next=>update(path,item.id,row=>{row.data.uses.value=Math.max(0,Math.min(max,next.mode==='set'?next.value:value+(next.mode==='add'?next.value:-next.value)));})}));copy.push(text);
    }
    return copy.length?{node:box,copy:copy.join(' · ')}:null;
  }

  // ---- rows
  const describe=text=>{const lines=paragraphs(text);return lines.length?lines.map(line=>el('p','',line)):[el('p','gw5-empty',t('noDescription'))];};
  const bodyText=item=>{const text=String(item.data?.description||''),name=item.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return text.replace(new RegExp(`^${name}\\.\\s*`),'').replace(new RegExp(`^${plainName(item.name).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?: \\([^)]*\\))?\\.\\s*`),'');};
  function rowFor(item,path){
    const data=item.data||{},values=path==='features'?featureValues(item):blockValues(d(),item),uses=usesCell(item,path),blocked=actionBlocked(d(),item),manual=can()&&(path!=='effects'||context.role==='gm');
    const kind=data.sequence?'sequence':data.casting?'casting':'activity',row={id:item.id,entryId:item.id,name:uses||data.legendaryCost?plainName(item.name):item.name,tags:new Set(),marks:[],search:data.description,
      data:{gw5MonsterAction:item.name},off:!!blocked,blocked:blocked?t(blocked):'',sub:blocked==='monsterUsedThisRound'?t(blocked):'',
      cells:{hit:hitCell(item,path,values),damage:damageCell(item,path,values),range:rangeText(item,values),uses:uses?.node,cost:data.legendaryCost?String(data.legendaryCost):null},
      plain:{hit:values.hit?values.hit.kind==='attack'?signed(values.hit.value):`${values.hit.abilities.map(id=>t(ABBR[id])).join('/')} ${values.hit.dc}`:'',damage:values.damage.map(typed).join(' + '),uses:uses?.copy},
      detail:()=>describe(bodyText(item))};
    if(can()&&!blocked)row.use=event=>env.act(null,event,()=>path==='monsterActions'?env.runAction(kind,item):env.useActivity(`sheet.${path}`,latest(path,item.id)));
    row.useData=path==='monsterActions'?{[{sequence:'gw5Sequence',casting:'gw5Casting',activity:'gw5UseAction'}[kind]]:''}:{gw5UseAction:''};
    const change=path!=='monsterActions'&&manual,remove=()=>env.act(null,null,()=>env.removeEntry(`sheet.${path}`,item.id));
    row.tools=()=>[change?control('gw5-tool',`${t('edit')} · ${item.name}`,()=>env.editOwned(`sheet.${path}`,item.id),{glyph:'pencil'}):el('span'),manual?control('gw5-tool',`${t('sheet.delete')} · ${item.name}`,()=>env.removeEntry(`sheet.${path}`,item.id),{glyph:'trash'}):el('span')];
    row.menu=()=>[
      path!=='monsterActions'&&{id:'edit',label:t('edit'),disabled:!change,run:()=>env.act(null,null,()=>env.editOwned(`sheet.${path}`,item.id))},
      ['attacks','features'].includes(path)&&{id:'duplicate',label:t('sheet.duplicate'),disabled:!manual,run:()=>write(`sheet.${path}`,[...(d()[path]||[]),{...structuredClone(item),id:crypto.randomUUID()}])},
      {id:'chat',label:t('sheet.toChat'),run:()=>env.act(null,null,()=>parts.toChat(item.name,paragraphs(path==='effects'?data.description:bodyText(item))))},
      path==='effects'&&parts.placeEffect(item),
      {id:'delete',label:t('sheet.delete'),disabled:!manual,run:remove}];
    return row;
  }
  function featureValues(item){
    const {hit,damage}=rowValues(d(),item,'features');
    return {hit:hit?.kind==='save'?{kind:'save',abilities:[hit.ability],dc:hit.dc}:hit?{...hit,action:'weapon.attack'}:null,damage:damage?[damage]:[]};
  }
  const textRow=entry=>({id:entry.id,name:entry.name||t({trait:'monsterTraits',legendary:'dnd5e.ui.acoes.lendarias'}[entry.group]||'monsterActionButtons'),tags:new Set(),cells:{},detail:()=>describe(entry.text),
    menu:()=>[{id:'chat',label:t('sheet.toChat'),run:()=>env.act(null,null,()=>parts.toChat(entry.name,paragraphs(entry.text)))}]});

  /** Every action in its printed section and order. What no button covers opens as text. */
  function buckets(){
    const {rows,order,groups}=printedRows(d()),found=Object.fromEntries([...SECTIONS.map(([id])=>id),'trait'].map(id=>[id,[]]));
    const add=(group,name,row)=>{(found[group]||found.trait).push({row,rank:order.get(`${group}:${plainName(name)}`)??1e6});};
    for(const item of owned('attacks'))add(groups.get(plainName(item.name))||'action',item.name,rowFor(item,'attacks'));
    for(const item of owned('monsterActions'))add(item.data?.group,item.name,rowFor(item,'monsterActions'));
    for(const entry of rows)add(entry.group,entry.name,textRow(entry));
    for(const item of owned('features')){const kind=actionKind(item,'features',edition());add(['action','bonus','reaction'].includes(kind)?kind:'trait',item.name,rowFor(item,'features'));}
    for(const key of Object.keys(found))found[key]=found[key].map((entry,index)=>({...entry,index})).sort((a,b)=>a.rank-b.rank||a.index-b.index).map(entry=>entry.row);
    return found;
  }

  // ---- spells: one line per level, every name casts
  // The author names the action, so what it lists tells a spell list from an action that casts one spell.
  const castings=()=>owned('monsterActions').filter(item=>item.data.casting?.groups?.some(group=>group.spells?.length&&(group.kind!=='free'||/^(?:Innate |Shared )?Spellcasting/.test(item.name))));
  function groupName(group){
    if(group.kind==='slots')return `${t('sheet.circle')} ${group.level}`;
    if(group.kind==='day')return t('monsterPerDay');
    return t(group.kind==='atWill'?group.spells.every(spell=>spell.level===0)?'cantrips':'monsterAtWill':'monsterSpells');
  }
  function spellLines(item){
    const box=el('div','gw5-casting'),setUses=(change)=>update('monsterActions',item.id,row=>change(row.data.casting.groups));
    item.data.casting.groups.forEach((group,index)=>{
      const line=el('div','gw5-casting-line'),label=groupName(group),names=el('div','gw5-casting-names'),slots=el('span');line.dataset.gw5SpellGroup=String(index);
      if(group.kind==='slots')slots.append(pips(numeric(group.uses.value),numeric(group.uses.max),label,value=>setUses(groups=>{groups[index].uses.value=value;}),`slots-${item.id}-${index}`));
      group.spells.forEach((entry,spell)=>{
        const levels=castingLevels(item,{group:index,spell}).filter(level=>!level.uses||numeric(level.uses.value)>0),uses=castingUses({group,entry}),spent=!!uses&&!levels.length,wrap=el('span','gw5-casting-spell');
        const cast=level=>env.runAction('spell',item,{group:index,spell,slot:level?.group??index,level:level?.level||undefined});
        const node=control('gw5-spell',`${t('castSpell')} · ${entry.name}`,()=>cast(levels[0]),{text:entry.name,disabled:!can()||spent,key:`spell-${item.id}-${index}-${spell}`});node.dataset.gw5MonsterSpell=entry.name;node.classList.toggle('gw5-off',spent);
        if(levels.length>1&&entry.level>0)node.oncontextmenu=event=>{event.preventDefault();event.stopPropagation();lists.menu(levels.map(level=>({id:`circle-${level.level}`,label:`${t('sheet.circle')} ${level.level}`,run:()=>env.act(null,null,()=>cast(level))})),node,event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:undefined);};
        wrap.append(node);const note=[entry.castLevel?`${t('sheet.circle')} ${entry.castLevel}`:'',entry.note==='included in AC'?t('monsterIncludedInAC'):entry.note||''].filter(Boolean).join(' · ');if(note)wrap.append(el('small','',note));
        if(group.kind==='day'&&entry.uses)wrap.append(pips(numeric(entry.uses.value),numeric(entry.uses.max),entry.name,value=>setUses(groups=>{groups[index].spells[spell].uses.value=value;}),`day-${item.id}-${index}-${spell}`));
        names.append(wrap);
      });
      line.append(el('span','gw5-casting-label',label),slots,names);box.append(line);
    });
    return box;
  }
  function spellFacts({casting}){
    const box=el('span','gw5-casting-facts'),one=(label,value)=>{const node=el('span','gw5-fact',`${label} `);node.append(el('b','',value));box.append(node);};
    if(casting.casterLevel)one(t('level'),String(casting.casterLevel));if(casting.dc)one(t('sheet.saveDC'),String(casting.dc));if(Number.isInteger(casting.attack))one(t('sheet.attack'),signed(casting.attack));return box;
  }

  // ---- page
  const COLUMNS=()=>[column('hit','sheet.hitOrDC',66,4),column('damage','damage',112,3),column('range','range',70,1),column('uses','dnd5e.ui.usos',44,5),column('cost','sheet.cost',40,6),...parts.effectColumns()];
  function content(){
    const found=buckets(),actions=legendaryUses(d(),'actions'),resistance=legendaryUses(d(),'resistance'),spells=castings(),effects=owned('effects').map(item=>parts.effectRow(rowFor(item,'effects'),item,(entry,value)=>update('effects',entry.id,row=>parts.effectSwitch(row,value))));
    // The spell list and the resistance counter already show these two; edit mode keeps their text.
    if(!edit)for(const key of Object.keys(found))found[key]=found[key].filter(row=>!spells.some(item=>item.id===row.id)&&!(resistance.max>0&&row.id.startsWith('text:')&&/^Legendary Resistance\b/.test(row.name)));
    const sections=SECTIONS.map(([id,label])=>({id,title:t(label),rows:found[id]})),effectFacts=el('div','gw5-tab-facts'),chips=parts.conditionChips(edit);
    const legendary=sections.at(-1);if(actions.max>0){legendary.keep=true;legendary.extra=pips(actions.value,actions.max,t('dnd5e.ui.acoes.lendarias'),value=>write(`sheet.${actions.current}`,value),'legendary');}
    for(const item of spells)sections.push({id:`spells-${item.id}`,title:spells.length>1?item.name:t('dnd5e.ui.magias'),rows:[],body:spellLines(item),aside:spellFacts(item.data)});
    effectFacts.append(...(chips?[chips]:[]),parts.presets());
    sections.push({id:'trait',title:t('monsterTraits'),rows:found.trait},...(edit||chips||effects.length?[{id:'effects',title:t('effects'),rows:effects,keep:true,facts:effectFacts}]:[]));
    const main=el('div','gw5-core-list'),now=parts.status(id=>owned('monsterActions').find(item=>item.id===id)?.name);
    if(now.length){const strip=el('div','gw5-status');strip.append(...now);main.append(strip);}
    main.append(lists.list('monster',{sections,columns:COLUMNS(),edit}));if(!sections.some(section=>section.id==='effects'))main.append(effectFacts);return main;
  }
  function choose(label,options,value,run,key){
    const input=el('select');input.setAttribute('aria-label',label);input.disabled=!can();input.dataset.gw5Key=key;for(const [id,text]of options){const option=el('option','',text);option.value=id;input.append(option);}
    input.value=value;input.onchange=()=>run(input.value);return input;
  }
  /** Counters that belong to the whole creature. */
  function resources(){
    const box=el('section','gw5-block-resources'),line=(label,...nodes)=>{const row=el('div','gw5-side-line');row.append(el('span','',label),...nodes);box.append(row);return row;};
    const resist=legendaryUses(d(),'resistance'),actions=legendaryUses(d(),'actions');
    if(resist.max>0)line(t('monsterLegendaryResistance'),pips(resist.value,resist.max,t('monsterLegendaryResistance'),value=>write(`sheet.${resist.current}`,value),'resistance'));
    else if(edit||resist.value>0)line(t('monsterLegendaryResistance'),number(t('monsterLegendaryResistance'),'sheet.legendary_resistance',{max:20}));
    if(!actions.max&&(edit||actions.value>0))line(t('dnd5e.ui.acoes.lendarias'),number(t('dnd5e.ui.acoes.lendarias'),'sheet.legendary_actions_enabled',{max:20}));
    if(actions.lair||resist.lair){
      const inside=d().in_lair===true,node=control('gw5-dot',t('monsterInLair'),()=>{const next=setInLair(structuredClone(d()),!inside);for(const key of ['in_lair','legendary_actions_enabled','legendary_resistance'])changed(`sheet.${key}`,next[key]);env.render();},{pressed:inside,disabled:!can(),key:'lair'});
      node.dataset.gw5InLair='';line(t('monsterInLair'),node);
    }
    if(owned('monsterActions').some(item=>JSON.stringify(item.data.sequence||'').includes('"heads"')))line(t('monsterHeads'),number(t('monsterHeads'),'sheet.heads',{max:100})).dataset.gw5Heads='';
    if(choosesDamage(d()))line(t('damageType'),choose(t('monsterDamageChoice'),[['',t('damageUntyped')],...DAMAGE_TYPES.map(id=>[id,damageType(id)])],d().chosenDamageType||'',value=>write('sheet.chosenDamageType',value),'chosen-damage'));
    return box.childElementCount?box:null;
  }
  /** Trained skills to roll; edit mode lists them all with their proficiency and ability. */
  function skills(){
    const collator=new Intl.Collator(api.i18n.locale,{sensitivity:'base'}),trained=skill=>get(d(),`skills.${skill}.prof`,false)||get(d(),`skills.${skill}.expert`,false)||numeric(get(d(),`skills.${skill}.bonus`,0))!==numeric(get(d(),`abilities.${skillAbility(d(),skill)}.checkBonus`,0));
    const shown=Object.keys(SKILLS).filter(skill=>edit||trained(skill)).sort((a,b)=>collator.compare(skillName(a),skillName(b)));if(!shown.length)return null;
    const box=el('section','gw5-skill-list');box.append(el('h3','',t('dnd5e.ui.pericias')));
    for(const skill of shown){
      const path=`sheet.skills.${skill}`,bonus=signed(get(d(),`skills.${skill}.bonus`,0)),prof=!!get(d(),`skills.${skill}.prof`,false),expert=!!get(d(),`skills.${skill}.expert`,false);
      const node=control(`gw5-skill-row gw5-trained${trained(skill)?'':' gw5-off'}`,`${skillName(skill)} ${bonus}`,()=>roll(`roll.skill.${skill}`),{disabled:!can(),key:`skill-${skill}`});node.removeAttribute('title');node.dataset.gw5Skill=skill;
      node.append(el('span','',skillName(skill)),el('b','',bonus));lists.sources(node,()=>skillSources(d(),skill));
      if(!edit){box.append(node);continue;}
      const line=el('div','gw5-skill-edit'),toggle=(key,label,value)=>control('gw5-dot',`${t(label)} · ${skillName(skill)}`,()=>write(`${path}.${key}`,!value),{pressed:value,disabled:!can(),key:`${key}-${skill}`});
      const ability=choose(t('skillAbility',{skill:skillName(skill)}),ABILITIES.map(id=>[id,t(ABBR[id])]),skillAbility(d(),skill),value=>write(`${path}.ability`,value),`ability-${skill}`);ability.dataset.gw5Path=`${path}.ability`;
      line.append(toggle('prof','proficient',prof),toggle('expert','expert',expert),node,ability);box.append(line);
    }
    return box;
  }
  function group(label,rows){
    const box=el('section','gw5-traits'),list=el('dl');for(const [name,value]of rows)fact(list,name,value);
    if(!list.childElementCount)return null;box.append(el('h3','',t(label)),list);return box;
  }
  const speeds=()=>measures(d().speed,SPEEDS,'walk'),withNote=entry=>[t('sheet.feet',{value:entry.feet}),entry.note].filter(Boolean).join(' ');
  function defenses(){
    const traits=env.damageTraits(d()),conditional=d().conditionalDamageTraits||[],names=kind=>[traits[kind].map(damageType).join(', ').toLocaleLowerCase(api.i18n.locale),...conditional.filter(trait=>trait.kind===kind).map(trait=>trait.text)].filter(Boolean).join('; ');
    const conditions=[(d().conditionImmunities||[]).map(id=>id==='exhaustion'?t('exhaustion'):conditionName(id)).join(', ').toLocaleLowerCase(api.i18n.locale),...(d().conditionalConditionImmunities||[]).map(trait=>trait.text)].filter(Boolean).join('; ');
    const rows=[...Object.keys(DEFENSES).map(kind=>[t(kind),names(kind)]),[t('sheet.conditions'),conditions]];
    // A sheet saved before the defenses were data still has their printed line.
    return group('sheet.defenses',rows.some(([,value])=>value)?rows:[[t('sheet.defenses'),String(d().resistances||'').trim()]]);
  }
  function senses(){
    const known=measures(d().senses,SENSES),seen=known.filter(entry=>entry.text&&!/^passive perception/i.test(entry.text)).map(entry=>entry.text);
    return group('sheet.sensesAndLanguages',[...speeds().filter(entry=>entry.text||entry.kind!=='walk').map(entry=>entry.text?[t('sheet.speed'),entry.text]:[t('movement'+title(entry.kind)),withNote(entry)]),
      ...known.filter(entry=>entry.kind).map(entry=>[t('sense'+title(entry.kind)),withNote(entry)]),[t('dnd5e.ui.sentidos'),seen.join(', ')],[t('sheet.passivePerception'),String(passiveSkill(d(),'perception'))],[t('advancement.languages'),languagesText(t,spokenLanguages(d().languages))]]);
  }
  /** The printed text stays stored; edit mode is where it is read and changed whole. */
  function printed(){
    const box=el('section','gw5-block-texts');box.append(el('h3','',t('monsterActionText')));
    for(const [path,label]of TEXTS){const node=control('gw5-link',`${t('edit')} · ${t(label)}`,()=>openEditor(t(label),[{type:'textArea',path,labelKey:label}]),{text:t(label),disabled:!can(),key:`text-${path}`});node.dataset.gw5MonsterEdit=path;box.append(node);}
    return box;
  }
  function vitals(){
    const box=el('section','gw5-vitals'),walk=speeds().find(entry=>entry.kind==='walk'),hp=parts.hitPoints();box.setAttribute('aria-label',t('sheet.summary'));
    const armor=vital('sheet.armor',String(numeric(d().effective_ac)),{rows:()=>plain(armorSources(d())),data:'ac'});
    if(edit&&d().acMode!=='equipment')armor.lastChild.replaceWith(number(t('sheet.armor'),'sheet.ac',{max:1000}));
    if(d().hp?.formula)hp.title=String(d().hp.formula);
    box.append(armor,hp,vital('sheet.initiative',signed(d().initBonus),{rows:()=>initiativeSources(d()),run:()=>roll('roll.initiative'),data:'initiative'}),vital('sheet.speed',walk?withNote(walk):t('sheet.feet',{value:0}),{data:'speed'}),vital('sheet.proficiency',signed(d().prof),{data:'proficiency'}));
    return box;
  }
  function header(){
    const data=d(),size=data.size?t('size'+title(String(data.size))):'';
    const gmAdds=context.role==='gm'&&(edit||!data.monsterActions?.length);
    return parts.banner({title:env.name(),name:edit,parts:[size,creatureText(t,data.type),alignmentText(t,data.alignment),data.cr?`${t('sheet.challengeShort')} ${{'0.125':'1/8','0.25':'1/4','0.5':'1/2'}[data.cr]||data.cr}`:''],actions:[
      parts.restButton('short','gw5-head-button'),parts.restButton('long','gw5-head-button'),
      parts.headButton(t('sheet.editMode'),()=>{edit=!edit;env.render();},{glyph:'pencil',disabled:!can(),pressed:edit,key:'mode',local:true,data:{gw5EditMode:''}}),
      edit&&parts.headButton(t('sheet.profile'),()=>openEditor(t('monsterProfile'),PROFILE),{key:'profile',data:{gw5MonsterSettings:''}}),
      edit&&parts.headButton(t('sheet.defenses'),openDefenses,{key:'defenses',data:{gw5MonsterDefenses:''}}),
      edit&&parts.headButton(t('tokenOptions'),env.openToken,{key:'config-token',data:{gw5Options:'token'}}),edit&&parts.headButton(t('sheet.adjustments'),env.openRules,{key:'config-rules',data:{gw5Options:'rules'}}),
      gmAdds&&parts.headButton(t('monsterAddActions'),env.addFromCompendium,{disabled:!can(),key:'add-actions',data:{gw5AddActions:''}})]});
  }

  // ---- editors
  const PROFILE=[{type:'selectField',path:'sheet.size',labelKey:'size',options:SIZES.map(value=>({value,labelKey:'size'+title(value)}))},{type:'textField',path:'sheet.type',labelKey:'creatureType'},{type:'textField',path:'sheet.alignment',labelKey:'alignment'},{type:'textField',path:'sheet.cr',labelKey:'cr'},
    {type:'numberField',path:'sheet.prof',labelKey:'proficiency'},{type:'numberField',path:'sheet.hp.max',labelKey:'sheet.maximumHP'},{type:'textField',path:'sheet.hp.formula',labelKey:'monsterHPFormula'},{type:'textField',path:'sheet.speed',labelKey:'monsterSpeed'},
    {type:'textField',path:'sheet.senses',labelKey:'dnd5e.ui.sentidos'},{type:'textField',path:'sheet.languages',labelKey:'dnd5e.ui.idiomas'},{type:'textArea',path:'sheet.resistances',labelKey:'dnd5e.ui.resistencias.imunidades.and.vulnerabilidades'}];
  function editor(name){
    const modal=env.openModal(name),body=el('div','gw5-modal-body gw5-monster-settings'),footer=el('footer','gw5-monster-settings-footer');modal.append(body);
    footer.append(env.saveIndicator(),button(t('done'),async()=>{await env.flush();modal.close();}));modal.addEventListener('close',()=>env.render(),{once:true});return {body,footer};
  }
  function openEditor(name,definitions){
    const {body,footer}=editor(name),fields=el('div','gw5-monster-settings-grid');
    for(const definition of definitions){const input=field(definition);if(definition.type==='textArea')input.classList.add('gw5-monster-setting-wide');fields.append(input);}
    body.append(fields,footer);
  }
  function openDefenses(){
    const {body,footer}=editor(t('monsterDefenseData')),grid=el('div','gw5-monster-settings-grid');
    for(const type of DAMAGE_TYPES){
      const wrap=el('label','gw5-field',damageType(type)),current=Object.keys(DEFENSES).find(kind=>d().damageTraits?.[kind]?.includes(type))||'';
      wrap.append(choose(damageType(type),[['',t('defenseNone')],...Object.entries(DEFENSES).map(([kind,key])=>[kind,t(key)])],current,value=>{
        const traits=structuredClone(d().damageTraits||{});for(const kind of Object.keys(DEFENSES))traits[kind]=[...(traits[kind]||[]).filter(entry=>entry!==type),...(value===kind?[type]:[])];changed('sheet.damageTraits',traits);
      },`defense-${type}`));grid.append(wrap);
    }
    body.append(grid);
    for(const trait of [...(d().conditionalDamageTraits||[]),...(d().conditionalConditionImmunities||[]).map(trait=>({...trait,kind:'monsterConditionImmunities'}))])body.append(el('span','gw5-item-detail',t('conditionalDefense',{kind:t(trait.kind),text:trait.text})));
    const immune=el('fieldset','gw5-condition-grid');immune.append(el('legend','',t('monsterConditionImmunities')));
    for(const id of [...CONDITIONS.filter(id=>id!=='surprised'),'exhaustion']){
      const label=el('label','gw5-checkbox',id==='exhaustion'?t('exhaustion'):conditionName(id)),input=el('input');input.type='checkbox';input.checked=(d().conditionImmunities||[]).includes(id);input.disabled=!can();
      input.onchange=()=>changed('sheet.conditionImmunities',[...(d().conditionImmunities||[]).filter(entry=>entry!==id),...(input.checked?[id]:[])]);label.append(input);immune.append(label);
    }
    body.append(immune,footer);
  }

  /** A narrow window shows one part at a time instead of a page several screens long. */
  function tabs(panel){
    const nav=el('nav','gw5-tabs gw5-monster-tabs'),shown=[['actions','monsterActionButtons'],...(castings().length?[['spells','dnd5e.ui.magias']]:[]),['traits','monsterTraits'],['profile','dnd5e.ui.pericias']];
    if(!shown.some(([id])=>id===view))view='actions';panel.dataset.view=view;nav.setAttribute('aria-label',t('sheetTabs'));
    for(const [id,label]of shown){
      const node=control('gw5-tab',null,()=>{view=id;panel.dataset.view=id;for(const tab of nav.children)tab.setAttribute('aria-current',String(tab===node));lists.fit();},{text:t(label),key:`view-${id}`,local:true});
      node.dataset.gw5View=id;node.setAttribute('aria-current',String(id===view));nav.append(node);
    }
    return nav;
  }
  function render(notice){
    parts.redraw(()=>{
      shell.classList.add('gw5-board','gw5-monster');shell.classList.toggle('gw5-editing',edit);
      const frame=el('main','gw5-frame'),panel=el('div','gw5-content'),core=el('div','gw5-core'),aside=el('div','gw5-core-side');panel.dataset.gw5Panel='main';panel.tabIndex=-1;
      const counters=resources();aside.append(...[counters,skills(),defenses(),senses(),edit&&printed()].filter(Boolean));core.append(aside,content());panel.append(core);
      frame.append(vitals(),parts.abilities({editing:edit}),tabs(panel),panel);shell.replaceChildren(header(),notice,frame);lists.fit();lists.watch(panel);
    });
  }
  return {render,ready:parts.ready,tab:'main',reveal:()=>{}};
}
