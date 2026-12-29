// The closed lists an item or a character sheet offers instead of free text, and how a stored value is read back.
import {ABILITIES,SKILLS,DAMAGE_TYPES} from './rules.js';

export const STANDARD_LANGUAGES=['common','dwarvish','elvish','giant','gnomish','goblin','halfling','orc'];
export const EXOTIC_LANGUAGES=['abyssal','celestial','draconic','deep','infernal','primordial','sylvan','undercommon'];
export const TOOLS=['alchemist','brewer','calligrapher','carpenter','cartographer','cobbler','cook','glassblower','jeweler','leatherworker','mason','painter','potter','smith','tinker','weaver','woodcarver','disg','forg','herb','navg','pois','thief'];
export const INSTRUMENTS=['bagpipes','drum','dulcimer','flute','horn','lute','lyre','panflute','shawm','viol'];
export const GAMES=['dice','dragonchess','card','threeDragonAnte'];
export const WEAPONS=['battleaxe','blowgun','club','dagger','dart','flail','glaive','greataxe','greatclub','greatsword','halberd','handaxe','handcrossbow','heavycrossbow','javelin','lance','lightcrossbow','lighthammer','longbow','longsword','mace','maul','morningstar','musket','net','pike','pistol','quarterstaff','rapier','scimitar','shortbow','shortsword','sickle','sling','spear','trident','warhammer','warpick','whip'];
export const ARMOR_KINDS=['light','medium','heavy','shield'];
export const CASTERS=['bard','cleric','druid','paladin','ranger','sorcerer','warlock','wizard'];
const CONDITIONS=['blinded','charmed','deafened','exhaustion','frightened','grappled','incapacitated','invisible','paralyzed','petrified','poisoned','prone','restrained','stunned','unconscious'];
const capital=value=>value[0].toUpperCase()+value.slice(1);

/** `open` lists also take a name typed by the author, such as the language of one world. `sorted` lists follow the reader's alphabet. */
const LISTS={
  abilities:{ids:ABILITIES,key:id=>`advancement.ability.${id}`,names:{str:'strength',dex:'dexterity',con:'constitution',int:'intelligence',wis:'wisdom',cha:'charisma'}},
  skills:{ids:Object.keys(SKILLS),key:id=>`advancement.skill.${id}`,sorted:true},
  armor:{ids:ARMOR_KINDS,key:id=>`advancement.armor.${id}`,names:{shield:'shields'}},
  weapons:{ids:['simple','martial',...WEAPONS],key:id=>`advancement.weapon.${id}`,names:{simple:'simple weapons',martial:'martial weapons'},open:true},
  tools:{ids:[...TOOLS,...INSTRUMENTS,...GAMES],key:id=>`advancement.tool.${id}`,sorted:true,open:true},
  languages:{ids:[...STANDARD_LANGUAGES,...EXOTIC_LANGUAGES,'commonSign','aquan','auran','ignan','terran','cant','druidic'],key:id=>`advancement.language.${id}`,sorted:true,open:true},
  damage:{ids:DAMAGE_TYPES,key:id=>'damageType'+capital(id),sorted:true},
  conditions:{ids:CONDITIONS,key:id=>id==='exhaustion'?id:'condition'+capital(id),sorted:true},
  casters:{ids:CASTERS,key:id=>`advancement.class.${id}`,sorted:true,open:true},
};
export const isOpenList=kind=>LISTS[kind]?.open===true;
export const choiceLabel=(kind,id,t)=>LISTS[kind]?.ids.includes(id)?t(LISTS[kind].key(id)):String(id);
export function choiceOptions(kind,t,locale='en'){
  const {ids,sorted}=LISTS[kind],options=ids.map(id=>({id,label:choiceLabel(kind,id,t)}));
  if(!sorted)return options;
  const collator=new Intl.Collator(locale,{sensitivity:'base'});return options.sort((a,b)=>collator.compare(a.label,b.label));
}

const plain=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[’']/g,"'").replace(/[_-]/g,' ').replace(/\s+/g,' ').replace(/\.$/,'').trim();
/** A sentence, such as "Choose two from Arcana and History", is kept whole. */
const prose=value=>value.length>48||/\b(?:choose|choice|escolh\w*|elig\w*|elij\w*)\b|[.:]\s/i.test(value);
/**
 * The entries of a stored list: known names become ids, anything else stays as written.
 * Reads lists saved as ids, as names in the reader's language and as the names the SRD prints.
 */
export function readChoices(kind,value,t=key=>key){
  const list=LISTS[kind],known=new Map();
  for(const id of list.ids)for(const name of [id,list.names?.[id],choiceLabel(kind,id,t),kind==='armor'&&id!=='shield'?`${id} armor`:null])if(name)known.set(plain(name),id);
  const find=text=>known.get(plain(text));
  if(Array.isArray(value))return [...new Set(value.filter(entry=>typeof entry==='string'&&entry.trim()).map(entry=>find(entry)||entry.trim()))];
  const text=String(value||'').trim();if(!text||/^(?:none|—|-)$/i.test(text))return [];
  if(find(text))return [find(text)];
  const words=text.split(/\s*(?:[,;\n]|\s(?:and|or|e|ou|y|o)\s)\s*/i).map(part=>part.replace(/^(?:and|or|e|ou|y|o)\s/i,'')).filter(Boolean);
  if(words.length&&words.every(find))return [...new Set(words.map(find))];
  if(prose(text))return [text];
  return [...new Set(text.split(/\s*[,;\n]\s*/).filter(Boolean).map(part=>find(part)||part))];
}
/** Entries a rule can use: ids, and the author's own names where the list allows them. Sentences are for the reader. */
export function usableChoices(kind,value,t){
  const entries=readChoices(kind,value,t),usable=entries.filter(entry=>LISTS[kind].ids.includes(entry)||isOpenList(kind)&&!prose(entry));
  return {entries:usable,complete:usable.length===entries.length};
}
export const writeChoices=entries=>entries.join(', ');
export const choicesText=(kind,value,t)=>readChoices(kind,value,t).map(entry=>choiceLabel(kind,entry,t)).join(', ');

// ---- one value out of a printed list. The stored text is the one the SRD uses, so every rule that reads it keeps working.
export const CASTING_TIMES=[['Action','action'],['Bonus Action','bonus'],['Reaction','reaction'],['1 minute','long'],['10 minutes','long'],['1 hour','long'],['8 hours','long'],['12 hours','long'],['24 hours','long']];
export const DURATIONS=['Instantaneous','1 round','1 minute','10 minutes','1 hour','8 hours','24 hours','7 days','10 days','30 days',
  'Concentration, up to 1 round','Concentration, up to 1 minute','Concentration, up to 10 minutes','Concentration, up to 1 hour','Concentration, up to 2 hours','Concentration, up to 8 hours','Concentration, up to 24 hours',
  'Until dispelled','Until dispelled or triggered','Special'];
export const FEATURE_SOURCES=['class','race','background','feat','other'];
export const GEAR_CATEGORIES=['gear','clothing','art','music','game','ring','wand','rod','wondrous','trinket'];
export const COINS=['cp','sp','ep','gp','pp'];

/** "15 gp" as an amount and a coin; null when the text says something else. */
export function readCost(value){
  const text=String(value??'').trim();if(!text)return {amount:'',coin:'gp'};
  const match=/^(\d+(?:[.,]\d+)?)\s*(cp|sp|ep|gp|pp)$/i.exec(text.replace(/(\d)[.,](?=\d{3}\b)/g,'$1'));
  return match?{amount:match[1].replace(',','.'),coin:match[2].toLowerCase()}:null;
}
export const writeCost=({amount,coin})=>amount===''?'':`${amount} ${coin}`;

const NAMED_RANGES=['Self','Touch','Sight','Unlimited','Special'];
/** A range as a kind and its distances in feet; null when the text says something else. */
export function readRange(value){
  const text=String(value??'').trim();if(!text||/^ft\.?$/i.test(text))return {kind:'',near:'',far:''};
  const named=NAMED_RANGES.find(name=>name.toLowerCase()===text.toLowerCase());if(named)return {kind:named,near:'',far:''};
  const match=/^(\d+)(?:\s*\/\s*(\d+))?\s*(?:ft\.?|feet|foot)$/i.exec(text);return match?{kind:'feet',near:match[1],far:match[2]||''}:null;
}
export const writeRange=({kind,near,far})=>kind!=='feet'?kind:near===''?'':far===''?`${near} ft`:`${near} / ${far} ft`;
export {NAMED_RANGES};
