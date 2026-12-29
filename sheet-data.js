import {matchesEdition} from './edition.js';
import {tracksUses,ABILITIES,DAMAGE_TYPES,numeric,mod,get,armorState,effectiveAbilityScore,mechanicalTraits,modifiers,modifierValue,skillAbility,skillModifier,skillRank,skillProficiency,untrainedCheckBonus,spellFormula,spellRollKind,spellSaveDC,weaponBonuses,rollFormula,rollContext,conditionalArmorChanges} from './rules.js';

// Pure data behind the character sheet: where an entry belongs, what its row shows and where each number comes from.
export const ITEM_LISTS=['weapons','spells','features','inventory','equipment'];
export const ACTION_KINDS=['action','bonus','reaction','other'];
const flat=value=>String(value||'').replace(/\s+/g,' ');

// "When you take the Attack action, ..." only sets the scene. The action the entry itself asks for comes later.
const CONDITION=/\b(?:after|when|whenever|if|before|until|each time|once|with your permission|activate your [\w ]+ with)\b[^.,;:]{0,60}?\b(?:bonus action|reaction|action)\b|\bonly one of the following: move or take an action or a bonus action\b|\ba creature can take an action\b/gi;
const MENTIONS={
  bonus:/\b(?:as|use|uses|using|take|taking|with|spend) (?:a|your) bonus action\b|\bbonus action to\b/i,
  reaction:/\b(?:as|use|using|take|taking|with) (?:a|your) reaction\b/i,
  action:/\b(?:as|use|using|take|taking) (?:an|your) action\b|\b(?:as|take|taking) (?:a|the) (?:magic|utilize) action\b|\b\d charges? as an action\b/i,
};
export function textActionKind(text){
  const source=flat(text).replace(CONDITION,' ');let found=null,at=Infinity;
  for(const [kind,pattern] of Object.entries(MENTIONS)){const index=source.search(pattern);if(index>=0&&index<at){found=kind;at=index;}}
  return found;
}
const ORIGINS=new Set(['class','subclass','race','species','background']);
/** Section of the Actions tab, or null when the entry is not something a turn uses. */
export function actionKind(item,path,edition='2014'){
  const data=item?.data||{},stored=['action','bonus','reaction'].includes(data.actionType)?data.actionType:null;
  if(path==='weapons')return stored||'action';
  if(path==='spells')return data.actionType==='long'?null:stored||'action';
  if(ORIGINS.has(item?.type)||data.isSubclass)return null;
  if(path!=='features'&&item?.type!=='consumable'&&item?.equipped!==true)return null;
  if(stored)return stored;
  const read=textActionKind(data.description);if(read)return read;
  // SRD 5.1: "Drinking or administering a potion takes an action."
  if(item?.type==='consumable'&&(data.category||data.subtype)==='potion')return edition==='2024'?'bonus':'action';
  return tracksUses(item)||data.activities?.length?'other':null;
}
/** Tags the shared filter reads. */
export function entryTags(item,path,edition){
  const data=item?.data||{},tags=new Set(),kind=actionKind(item,path,edition);
  if(kind)tags.add(kind);
  const recovers=[data.recharge,...['short','long'].filter(rest=>['all','amount'].includes(data.recovery?.[rest]?.mode))];
  if(tracksUses(item)&&recovers.some(rest=>rest==='short'||rest==='long'))tags.add('rest');
  if(data.concentration)tags.add('concentration');
  if(data.ritual)tags.add('ritual');
  if(path!=='spells'&&(numeric(data.magicBonus)>0||data.requiresAttunement===true||(data.properties||[]).includes?.('mgc')||typeof data.rarity==='string'&&!['','none','mundane'].includes(data.rarity)))tags.add('magical');
  if(item?.prepared)tags.add('prepared');if(item?.equipped)tags.add('equipped');
  return tags;
}

const compact=formula=>String(formula||'').replace(/\s*([+-])\s*/g,'$1').replace(/\+\(?(-\d+)\)?/g,'$1').replace(/\+\((\d+)\)/g,'+$1');
/** Merge the flat numbers of a formula so a row reads 1d8+3 instead of 1d8+2+1. */
export function shortFormula(formula){
  const text=compact(formula);if(!/^[\dd+-]+$/i.test(text))return text;
  const terms=text.match(/[+-]?[^+-]+/g)||[],dice=terms.filter(term=>/d/i.test(term)),pools=new Map();let constant=0;
  for(const term of terms)if(!/d/i.test(term))constant+=Number(term);
  for(const term of dice){const match=term.match(/^\+?(\d+)d(\d+)$/i);if(!match)return text;pools.set(match[2],(pools.get(match[2])||0)+Number(match[1]));}
  const joined=[...pools].map(([faces,number])=>`${number}d${faces}`).join('+');
  return joined?joined+(constant?(constant>0?'+':'')+constant:''):String(constant);
}
const attempt=run=>{try{return run();}catch{return null;}};
/** Structured values for one row; the view turns them into words. */
export function rowValues(d,item,path){
  const data=item?.data||{},result={hit:null,damage:null,uses:null};
  if(path==='weapons'){
    const bonus=weaponBonuses(d,item);result.hit={kind:'attack',value:bonus.attackBonus,action:'weapon.attack'};
    if(data.damage)result.damage={kind:'damage',formula:shortFormula(`${data.damage}${bonus.damageBonus?`+${bonus.damageBonus}`:''}`),type:data.damage_type||'',action:'weapon.damage',versatile:data.versatile?shortFormula(`${data.versatile}${bonus.damageBonus?`+${bonus.damageBonus}`:''}`):''};
  }else{
    const spell=path==='spells',save=String(data.resolution||'').match(/^save_(\w{3})/)?.[1];
    if(/^attack_(melee|ranged)$/.test(data.resolution||''))result.hit={kind:'attack',value:attackTotal(d,item),action:'spell.attack'};
    else if(ABILITIES.includes(save))result.hit={kind:'save',ability:save,dc:spellSaveDC(d,item)};
    const kind=spellRollKind(item),prefix=spell?'spell':'feature';
    if(['damage','healing','temporary'].includes(kind)&&(data.damage||data.healingFormula||data.formulaProfile?.kind||data.breathWeapon?.scale)){
      const formula=attempt(()=>spell?spellFormula(d,item,{}):rollFormula({id:`feature.${kind}`,formula:'0'},{...d,effects:[],features:[],inventory:[],weapons:[],equipment:[]},{item}));
      if(formula)result.damage={kind,formula:shortFormula(formula),type:kind==='damage'?data.damage_type||'':'',action:`${prefix}.${kind}`};
    }
    // A spell whose text names each part shows them all; only the total can be rolled from the row.
    const typed=spell?[...(data.mechanics?.parts||[]),...(data.mechanics?.saveParts||[])].filter(part=>part.formula!=='0'):[];
    if(typed.length>1)result.damage={kind:'damage',formula:'',type:'',action:result.damage?.action||null,parts:typed.map(part=>({formula:shortFormula(part.formula),type:part.type,choice:part.choice||null}))};
    else if(typed[0]?.choice)result.damage={...(result.damage||{kind:'damage',formula:shortFormula(typed[0].formula),action:null}),type:'',choice:typed[0].choice};
  }
  if(tracksUses(item))result.uses={kind:'uses',value:numeric(data.uses.value),max:numeric(data.uses.max)};
  else if(item?.type==='consumable')result.uses={kind:'quantity',value:quantityOf(item)};
  return result;
}
/** What a stat block action prints: attack bonus or save, and one entry per damage type. */
export function blockValues(d,item){
  const activities=Array.isArray(item?.data?.activities)?item.data.activities:[],attack=item?.type==='weapon'?rowValues(d,item,'weapons'):null;
  const kind=activity=>['healing','temporary'].includes(activity?.damageKind)?activity.damageKind:'damage';
  const shown=(part,activity)=>({kind:kind(activity),formula:shortFormula(part.formula),type:DAMAGE_TYPES.includes(part.type)?part.type:'',...(part.type==='chosen'?{chosen:true}:{})});
  if(attack){
    const own=attack.damage?{kind:'damage',formula:attack.damage.formula,type:attack.damage.type,...(activities[0]?.parts?.[0]?.type==='chosen'?{chosen:true}:{})}:null,main=activities.find(activity=>activity.attack)||activities[0];
    return {hit:attack.hit,damage:[...(own?[own]:[]),...(main?.parts||[]).slice(1).map(part=>shown(part,main))]};
  }
  const save=activities.find(activity=>Number.isInteger(activity.saveDC)),harm=activities.find(activity=>activity.parts?.length);
  return {hit:save?{kind:'save',abilities:[...new Set([save.saveAbility,...(save.saveOptions||[])])].filter(id=>ABILITIES.includes(id)),dc:save.saveDC}:null,damage:(harm?.parts||[]).map(part=>shown(part,harm))};
}
function attackTotal(d,item){
  const ability=ABILITIES.includes(item?.data?.spell_ability)?item.data.spell_ability:null;
  return ability?sum(spellSources(d,'spell.attack',ability)):numeric(d.spell?.attack);
}
export const quantityOf=item=>Math.max(0,Math.trunc(numeric(item?.quantity??item?.data?.quantity,1)));

// ---- where a number comes from. Every list adds up to the number shown.
const sum=rows=>rows.reduce((total,row)=>total+row.value,0);
const line=(value,key,name)=>({value:numeric(value),...(key?{key}:{}),...(name?{name}:{})});
const active=(d,targets)=>modifiers(d,targets).filter(change=>['add','subtract'].includes(change.operation));
function ownerOf(d,change){return ['effects','features',...ITEM_LISTS].flatMap(key=>Array.isArray(d[key])?d[key]:[]).find(item=>item.data?.modifiers?.includes(change))?.name;}
const changed=(d,targets)=>active(d,targets).map(change=>line((change.operation==='subtract'?-1:1)*modifierValue(change,d),null,ownerOf(d,change)||'')).filter(row=>row.value);
/** Anything the rows do not explain stays visible instead of being hidden or guessed. */
function balance(rows,total){const missing=numeric(total)-sum(rows);return missing?[...rows,line(missing,'sheet.otherSources')]:rows;}
const kept=rows=>rows.filter(row=>row.value);

export function armorSources(d){
  const edition=d.rulesEdition||'2014',total=numeric(d.effective_ac),rows=[];
  if(d.acMode!=='equipment')rows.push(line(d.ac,'acManual'));
  else{
    const state=armorState(d,edition),dex=mod(effectiveAbilityScore(d,'dex')),armor=state.armor?.data;
    const shield=state.shield?line(numeric(state.shield.data?.base_ac,2)-(state.shield.data?.requiresAttunement===true&&state.shield.attuned!==true?numeric(state.shield.data?.magicBonus):0),null,state.shield.name):null;
    if(armor){
      rows.push(line(numeric(armor.base_ac,10)-(armor.requiresAttunement===true&&state.armor.attuned!==true?numeric(armor.magicBonus):0),null,state.armor.name));
      if(armor.add_dex!==false)rows.push(line(armor.armor_type==='medium'?Math.min(dex,numeric(armor.max_dex,2)):dex,'dnd5e.ui.destreza'));
    }else{
      const traits=mechanicalTraits(d),own=state.ac-(shield&&armorCounts(d,state,edition)?shield.value:0);
      const extra=own-10-dex;rows.push(line(10,'sheet.baseValue'),line(dex,'dnd5e.ui.destreza'));
      if(extra)rows.push(line(extra,traits.unarmoredDefense.length?'sheet.unarmoredDefense':'sheet.baseArmor'));
    }
    if(shield&&armorCounts(d,state,edition))rows.push(shield);
  }
  rows.push(...changed(d,['ac','stat.ac','stat.armor_class']),...conditionalArmorChanges(d).map(row=>line(row.value,null,row.name)));
  return balance(kept(rows),total);
}
const armorCounts=(d,state,edition)=>edition==='2014'||!(typeof state.shield?.data?.trained==='boolean'?state.shield.data.trained===false:d.armorTraining?.shield===false);
const abilityKey=ability=>`dnd5e.ui.${{str:'forca',dex:'destreza',con:'constituicao',int:'inteligencia',wis:'sabedoria',cha:'carisma'}[ability]}`;
export function weaponSources(d,item){
  const bonus=weaponBonuses(d,item),data=item.data||{},rows=[];
  if(bonus.ability!=='none')rows.push(line(bonus.abilityModifier,abilityKey(bonus.ability)));
  rows.push(line(bonus.proficiencyBonus,'proficiency'),line(data.attack_bonus,null,item.name));
  if(data.attack_type==='ranged')rows.push(...changed(d,'weapon.attack.ranged'));
  return balance(kept(rows),bonus.attackBonus);
}
export function spellSources(d,target='spell.attack',ability=d.spell?.ability||'int'){
  return kept([...(target==='spell.dc'?[line(8,'sheet.baseValue')]:[]),line(get(d,`abilities.${ability}.mod`,0),abilityKey(ability)),line(d.prof,'proficiency'),...changed(d,target)]);
}
export function skillSources(d,skill){
  const ability=skillAbility(d,skill),rank=skillRank(d,skill);
  return balance(kept([line(get(d,`abilities.${ability}.mod`,0),abilityKey(ability)),line(skillProficiency(d,skill),rank==='expert'?'expert':rank==='half'?'halfProficient':'proficiency'),line(get(d,`skills.${skill}.adjustment`,0),'sheet.otherSources'),...changed(d,['roll.check',`roll.skill.${skill}`])]),get(d,`skills.${skill}.bonus`,skillModifier(d,skill)));
}
export function saveSources(d,ability){
  return balance(kept([line(get(d,`abilities.${ability}.mod`,0),abilityKey(ability)),line(get(d,`saves.${ability}.prof`,false)?d.prof:0,'proficiency'),...changed(d,['roll.save',`roll.save.${ability}`])]),get(d,`saves.${ability}.bonus`,0));
}
export function initiativeSources(d){
  return balance(kept([line(get(d,'abilities.dex.mod',0),abilityKey('dex')),line(untrainedCheckBonus(d),'halfProficient'),line(d.init_misc,'sheet.otherSources'),line(d.rulesEdition==='2024'?-numeric(d.exhaustion)*2:0,'exhaustion'),...changed(d,['roll.check','roll.initiative'])]),d.initBonus);
}

export function passiveSkill(d,skill){
  const stored=d[`passive_${skill}`];if(typeof stored==='number')return stored;
  const context=rollContext(d,{id:`roll.skill.${skill}`},{edition:d.rulesEdition});
  return 10+get(d,`skills.${skill}.bonus`,0)+(context.advantage!==context.disadvantage?(context.advantage?5:-5):0);
}
const CAPACITY={tiny:.5,small:1,medium:1,large:2,huge:4,gargantuan:8};
/** Carried weight and the SRD capacity: Strength score times 15, by size. */
export function carrying(d,edition=d.rulesEdition){
  const lists=['weapons','inventory','equipment'].flatMap(key=>Array.isArray(d[key])?d[key]:[]).filter(item=>matchesEdition(item.data,edition));
  const weight=lists.reduce((total,item)=>total+Math.max(0,numeric(item.data?.weight))*quantityOf(item),0);
  return {weight:Math.round(weight*100)/100,capacity:effectiveAbilityScore(d,'str')*15*(CAPACITY[String(d.size||'medium').toLowerCase()]??1)};
}
/** The stat header each spell text starts with repeats the row. The rule starts after its Duration line. */
export function spellRule(text){const match=/^[\s\S]*?\bDuration:[^\n]*\n/.exec(String(text||''));return match&&match[0].length<900?text.slice(match[0].length).trim():String(text||'');}
const COLUMN=70,ENDED=/[.:!?)]$/,OPENS=/^(?:[•\-–]|(?:At Will|\d+\/Day|Cantrips|\d(?:st|nd|rd|th)[ -]level)[^:]{0,40}:)/i;
const bullets=rows=>rows.reduce((result,row)=>{if(result.at(-1)==='•')result[result.length-1]=`• ${row}`;else result.push(row);return result;},[]);
function rejoin(rows){
  const result=[];
  for(const row of rows){const last=result.at(-1);if(last!==undefined&&!ENDED.test(last)&&!OPENS.test(row)&&last!=='•')result[result.length-1]=/[a-z]-$/.test(last)?last.slice(0,-1)+row:`${last} ${row}`;else if(last==='•')result[result.length-1]=`• ${row}`;else result.push(row);}
  return result;
}
/** Rejoin lines broken by the PDF column and keep real paragraphs. Next to a line longer than a column, a run of short lines was broken only when most of them continue a sentence. */
export function paragraphs(text){
  const clean=String(text||'').replace(/\r/g,'').replace(/\u00ad/g,''),column=clean.split('\n').every(row=>row.trim().length<=COLUMN);
  return clean.split(/\n\s*\n/).flatMap(block=>{
    const rows=block.split('\n').map(row=>row.trim()).filter(Boolean);if(column)return rejoin(rows);
    const runs=[];for(const row of rows){const short=row.length<=COLUMN,last=runs.at(-1);if(short&&last?.short)last.rows.push(row);else runs.push({short,rows:[row]});}
    return runs.flatMap(({short,rows})=>{const open=rows.slice(1).filter((_,index)=>!ENDED.test(rows[index]));return short&&open.length&&open.filter(row=>/^[a-z\d]/.test(row)).length*2>open.length?rejoin(rows):bullets(rows);});
  });
}
/** Paragraphs, titles and tables: rows written as "a | b | c" that follow each other are one table. */
export function readingBlocks(text){
  const blocks=[],lines=paragraphs(text);
  lines.forEach((line,index)=>{
    const cells=line.split(/\s*\|\s*/),last=blocks.at(-1);
    if(cells.length<2)blocks.push({text:line,...(index<lines.length-1&&/^[A-Z][A-Za-z'’ ]{2,38}$/.test(line)&&lines.length>2?{heading:true}:{})});else if(last?.rows&&last.rows[0].length===cells.length)last.rows.push(cells);else blocks.push({rows:[cells]});
  });
  return blocks.map(block=>block.rows?.length===1?{text:block.rows[0].join(' | ')}:block);
}

// ---- typed amounts: -7 hurts, +5 heals, 20 sets.
export function parseAmount(text){
  const match=/^\s*([+\-−–]?)\s*(\d{1,6})\s*$/.exec(String(text||''));if(!match)return null;
  const value=Number(match[2]);return match[1]==='+'?{mode:'add',value}:match[1]?{mode:'subtract',value}:{mode:'set',value};
}
export function applyAmount(current,amount,max=1000000){
  const value=amount.mode==='add'?numeric(current)+amount.value:amount.mode==='subtract'?numeric(current)-amount.value:amount.value;
  return Math.max(0,Math.min(max,value));
}

// ---- manual order and favorites
/** One order for the whole sheet: ids never moved keep the order they were added in. */
export function manualOrder(entries,order=[]){
  const rank=new Map((Array.isArray(order)?order:[]).map((id,index)=>[id,index]));
  return entries.map((entry,index)=>({entry,index})).sort((a,b)=>(rank.get(a.entry.id)??1e6+a.index)-(rank.get(b.entry.id)??1e6+b.index)).map(row=>row.entry);
}
export function moveInOrder(ids,id,before){
  if(id===before||!ids.includes(id))return [...ids];
  const next=ids.filter(value=>value!==id),index=before===null||before===undefined?next.length:next.indexOf(before);
  next.splice(index<0?next.length:index,0,id);return next;
}
const FAVORITE=/^(?:item:[\w-]{1,128}|skill:[a-z_]{1,32}|save:(?:str|dex|con|int|wis|cha)|slot:(?:[1-9]|pact))$/;
export const favoriteKeys=d=>[...new Set((Array.isArray(d.favorites)?d.favorites:[]).filter(key=>typeof key==='string'&&FAVORITE.test(key)))].slice(0,60);
export function toggleFavorite(d,key){const keys=favoriteKeys(d);return keys.includes(key)?keys.filter(value=>value!==key):FAVORITE.test(key)?[...keys,key]:keys;}
/** 2014 prepares ability modifier + level (half for paladins). Other classes and 2024 have no computed limit here. */
export function preparedLimit(d){
  if((d.rulesEdition||'2014')!=='2014')return null;
  const classes=Object.values(d.advancementLedger?.parents||{}).filter(parent=>parent?.type==='class'&&!parent.item?.data?.isSubclass);if(classes.length!==1)return null;
  const rule={cleric:['wis',1],druid:['wis',1],wizard:['int',1],paladin:['cha',.5]}[classes[0].item?.data?.identifier||classes[0].item?.data?.classIdentifier];
  return rule?Math.max(1,get(d,`abilities.${rule[0]}.mod`,0)+Math.floor(numeric(classes[0].classLevel)*rule[1])):null;
}
