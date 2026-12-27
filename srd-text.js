/** Short values the SRD prints in English, shown in the reader's language. What is not recognized stays as written. */
const ALIGNMENTS=['lawfulGood','neutralGood','chaoticGood','lawfulNeutral','neutral','chaoticNeutral','lawfulEvil','neutralEvil','chaoticEvil','unaligned','any','anyNonGood','anyNonLawful','anyChaotic','anyEvil'];
export const CREATURE_TYPES=['aberration','beast','celestial','construct','dragon','elemental','fey','fiend','giant','humanoid','monstrosity','ooze','plant','undead'];
const UNITS={round:'rounds',minute:'minutes',hour:'hours',day:'days'};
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
  return {touch:t('sheet.rangeTouch'),self:t('sheet.rangeSelf')}[text.toLowerCase()]||text.replace(/([\d,.]+(?:\s*\/\s*[\d,.]+)?)\s*(?:ft\.?|feet)(?![a-z])/gi,(_,feet)=>t('sheet.feet',{value:feet.replace(/\s/g,'')}));
}
