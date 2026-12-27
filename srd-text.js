/** Short values the SRD prints in English, shown in the reader's language. What is not recognized stays as written. */
const ALIGNMENTS=['lawfulGood','neutralGood','chaoticGood','lawfulNeutral','neutral','chaoticNeutral','lawfulEvil','neutralEvil','chaoticEvil','unaligned','any','anyNonGood','anyNonLawful','anyChaotic','anyEvil'];
export const CREATURE_TYPES=['aberration','beast','celestial','construct','dragon','elemental','fey','fiend','giant','humanoid','monstrosity','ooze','plant','undead'];
const UNITS={round:'rounds',minute:'minutes',hour:'hours',day:'days'};
const small=text=>text.charAt(0).toLocaleLowerCase()+text.slice(1);
const words=value=>String(value||'').trim().replace(/\s+/g,' ');

export function creatureText(t,value){
  const text=words(value),match=/^([a-z]+)(.*)$/i.exec(text),type=match?.[1].toLowerCase();
  return CREATURE_TYPES.includes(type)&&/^(?:$|[\s(,])/.test(match[2])?t(`creature.${type}`)+match[2]:text;
}
export function alignmentText(t,value){
  const text=words(value),key=text.toLowerCase().replace(/ alignment$/,'').replace(/[ -]+([a-z])/g,(_,letter)=>letter.toUpperCase());
  return ALIGNMENTS.includes(key)?t(`alignment.${key}`):text;
}
/** "10 minutes" and "one minute"; null for anything else. */
function span(t,value){
  const match=/^(\d+|one) (round|minute|hour|day)s?\.?$/i.exec(value);if(!match)return null;
  const count=match[1].toLowerCase()==='one'?1:Number(match[1]);return t(`time.${count===1?match[2].toLowerCase():UNITS[match[2].toLowerCase()]}`,{value:count});
}
export function durationText(t,value){
  const text=words(value),match=/^(concentration,? )?(up to )?(.+)$/i.exec(text);if(!match)return text;
  const rest=match[3].toLowerCase(),known={instantaneous:'time.instantaneous','until dispelled':'time.untilDispelled','until dispelled or triggered':'time.untilTriggered',special:'time.special'}[rest];
  const length=known?t(known):span(t,match[3]);if(!length)return text;
  const limit=match[2]?t('time.upTo',{value:length}):length;return match[1]?`${t('concentration')}, ${limit}`:limit.charAt(0).toLocaleUpperCase()+limit.slice(1);
}
/** The printed header keeps the whole trigger of a reaction; the stored field may end at a line break. */
export function castingText(t,data){
  const stored=words(data?.casting_time),header=/\bCasting\s+Time:([\s\S]{1,400}?)\n(?:Range|Components):/.exec(String(data?.description||'')),printed=words(header?.[1]);
  const text=stored&&printed.startsWith(stored)?printed:stored,match=/^(.*?)( or ritual)?$/i.exec(text),action=/^(?:1 )?(bonus action|action|reaction)(?:, which you take (.+))?$/i.exec(match[1]);
  const either=match[1].split(' or ').map(part=>{const [,time,note]=/^(.*?)( \([^)]*\))?$/.exec(part);return {label:/^(?:1 )?action$/i.test(time)?t('action'):span(t,time),note:note||''};});
  const label=action?t({action:'action','bonus action':'bonusAction',reaction:'reaction'}[action[1].toLowerCase()])+(action[2]?`, ${action[2]}`:''):either.every(part=>part.label)?either.map(part=>part.label+part.note).join(` ${t('time.or')} `):'';
  return label?label+(match[2]?` ${t('time.orRitual')}`:''):text;
}
export function rangeText(t,value){
  const text=words(value);if(/^ft\.?$/i.test(text))return '';
  const known={touch:'sheet.rangeTouch',self:'sheet.rangeSelf',sight:'sheet.rangeSight',unlimited:'sheet.rangeUnlimited',special:'time.special'}[text.toLowerCase()];if(known)return t(known);
  const mile=amount=>t(Number(amount)===1?'sheet.mile':'sheet.miles',{value:amount});
  const own=/^self \((\d+)-+(foot|mile)(?:-+| )(?:radius )?(cone|line|cube|radius|sphere|hemisphere|emanation)\)$/i.exec(text);
  if(own)return `${t('sheet.rangeSelf')} (${small(t(`sheet.area.${own[3].toLowerCase()}`,{feet:own[2].toLowerCase()==='mile'?mile(own[1]):t('sheet.feet',{value:own[1]})}))})`;
  const far=/^([\d,]+) miles?$/i.exec(text);if(far)return mile(far[1]);
  return text.replace(/([\d,.]+(?:\s*\/\s*[\d,.]+)?)\s*(?:ft\.?|feet)(?![a-z])/gi,(_,feet)=>t('sheet.feet',{value:feet.replace(/\s/g,'')}));
}
const CATEGORIES={potion:'dnd5e.ui.pocao',scroll:'dnd5e.ui.pergaminho',ammo:'dnd5e.ui.municao',poison:'dnd5e.ui.veneno'};
const OWN_CATEGORIES=['wondrous','trinket','clothing','gear','art','music','game','ring','wand','rod'];
export function categoryText(t,value){
  const id=words(value).toLowerCase();return OWN_CATEGORIES.includes(id)?t(`itemCategory.${id}`):CATEGORIES[id]?t(CATEGORIES[id]):words(value);
}
/** "str, dex" as the compendium stores it. */
export function abilitiesText(t,value){
  const text=words(value),ids=text.toLowerCase().split(/\s*,\s*/);return ids.every(id=>['str','dex','con','int','wis','cha'].includes(id))?ids.map(id=>t(`advancement.ability.${id}`)).join(', '):text;
}
const COUNT={one:1,two:2,three:3,four:4,five:5,six:6},LANGUAGES=['common','dwarvish','elvish','giant','gnomish','goblin','halfling','orc','abyssal','celestial','draconic','deep','infernal','primordial','sylvan','undercommon','aquan','auran','ignan','terran','cant','druidic'];
const LIFE=/^(?:all |any |the )?languages it knew in life$/,SILENT="(?:can't|cannot|doesn't) speak(?: it| them)?";
const capital=text=>text.charAt(0).toLocaleUpperCase()+text.slice(1);
/** One entry of a stat block's language line. */
export function languageText(t,value){
  const text=words(value).replace(/’/g,"'").replace(/^\((.*)\)$/,'$1').replace(/[;.]$/,''),low=text.toLowerCase(),number=word=>COUNT[word]||Number(word);
  const name=part=>{const id=part.trim().toLowerCase().replace(/ speech$/,'');return LANGUAGES.includes(id)?t(`advancement.language.${id}`):null;};
  const others=part=>{const count=number(/^(\w+) other languages?$/.exec(part)?.[1]);return count?t(count===1?'language.otherOne':'language.other',{count}):null;};
  const known=part=>{const inner=part.toLowerCase();if(inner==='the languages of its creator')return t('language.creator');if(inner==='commands given in any language')return t('language.commands');if(LIFE.test(inner))return t('language.life');
    const plus=/^(\w+) plus (.+)$/.exec(inner);if(plus)return name(plus[1])&&others(plus[2])?`${name(plus[1])}, ${others(plus[2])}`:null;
    const list=inner.split(/,? and |, /).map(name);return list.every(Boolean)?list.join(', '):null;};
  const fixed={all:'language.all',none:'dnd5e.ui.nenhum','one language known by its creator':'language.creatorOne'}[low];if(fixed)return t(fixed);
  if(LIFE.test(low))return capital(t('language.life'));if(others(low))return others(low);
  let match=new RegExp(`^${SILENT}$`).exec(low);if(match)return t('language.silent');
  match=new RegExp(`^${SILENT} in (bear|boar|rat|tiger|wolf) form$`).exec(low);if(match)return t('language.silentAs',{form:t(`language.form.${match[1]}`)});
  match=/^any one language(?: \(usually (\w+)\))?$/.exec(low);if(match)return match[1]&&name(match[1])?t('language.anyUsually',{language:name(match[1])}):t('language.any');
  match=/^any (\w+)(?: languages)?$/.exec(low);if(match&&number(match[1])>1)return t('language.anyCount',{count:number(match[1])});
  match=/^telepathy ([\d,]+) (?:ft\.?|feet)$/.exec(low);if(match)return t('language.telepathy',{feet:t('sheet.feet',{value:match[1]})});
  match=new RegExp(`^understands (.+?) but ${SILENT}$`,'i').exec(text);if(match&&known(match[1]))return t('language.understands',{languages:known(match[1])});
  match=new RegExp(`^(\\w+) understands but ${SILENT}$`,'i').exec(text);if(match&&name(match[1]))return t('language.understands',{languages:name(match[1])});
  if(known(text))return known(text);
  // "abyssal Telepathy 120 ft." and "common (can't speak in bear form)" are a language and a note.
  match=/^(\w+) (.+)$/.exec(text);if(match&&name(match[1])){const rest=languageText(t,match[2]);if(rest!==words(match[2]))return rest.startsWith(name(match[1]))?rest:`${name(match[1])}, ${rest}`;}
  return words(value);
}
/** The commas inside "understands A, B and C but can't speak" do not separate entries. */
export function languagesText(t,entries){
  const joined=[];for(const entry of entries){const last=joined.at(-1);if(last&&/\bunderstands\b/i.test(last)&&!/\bspeak\b/i.test(last))joined[joined.length-1]=`${last}, ${entry}`;else joined.push(entry);}
  return joined.map(entry=>languageText(t,entry)).join(', ');
}
