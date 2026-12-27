/** Reads the printed text of a stat block. Every named entry becomes one row, so nothing printed is lost
 * and nothing is shown twice. Only the text is read here: numbers come from the stored actions. */
const SECTIONS={Actions:'action','Bonus Actions':'bonus',Reactions:'reaction','Legendary Actions':'legendary'};
const TEXTS=[['traits','trait'],['actions_text','action'],['legendary','legendary']];
const NAME=/^([A-Z][\w'’/-]*(?:,? (?:of|the|and|with|in|to|from|for|a|[A-Z0-9][\w'’/-]*)){0,7}(?: ?\([^)]*\))?)\. ?(?=[A-Z“]|$)/;
const LIMIT=/\((?:Recharges?|Costs|\d+\/)/,NOT_NAME=/^(?:(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?: \(|$)|DC |The target$|Hit$|Success$|Failure$)/;
const CASTING=/^(?:Innate |Shared )?Spellcasting/;

/** One paragraph without the breaks of the printed column. */
export const flatText=text=>String(text||'').replace(/[‑−]/g,'-').replace(/\u00ad/g,'').replace(/-{2,}/g,'-').replace(/(\w-)\n(?=\w)/g,'$1').replace(/\s+/g,' ').trim();
export const plainName=name=>String(name||'').replace(/\s*\(.*\)$/,'').trim();

/** The named entries of one text and whatever comes before the first of them. */
export function printedEntries(text,group='trait'){
  const entries=[],intro=[],lines=String(text||'').replace(/\r/g,'').split('\n');let current=null;
  lines.forEach((raw,index)=>{
    const line=raw.trim();
    if(Object.hasOwn(SECTIONS,line)){group=SECTIONS[line];current=null;return;}
    let name=NAME.exec(line)?.[1];
    if(!name&&index+1<lines.length&&/^[A-Z][^.]*(?:\([^)]*)?$/.test(line)){const joined=NAME.exec(`${line} ${lines[index+1].trim()}`)?.[1];if(joined&&joined.length>line.length)name=joined;}
    if(name&&NOT_NAME.test(name))name=null;
    const previous=index?lines[index-1].trim():'';
    const opens=!current||!previous||Object.hasOwn(SECTIONS,previous)||/[.!:”]$/.test(previous)||name&&LIMIT.test(name)||CASTING.test(current.name)&&!/[Ll]evel$/.test(name||'');
    if(name&&opens){current={group,name:flatText(name),lines:[]};entries.push(current);}
    if(current)current.lines.push(raw);else if(line)intro.push(raw);
  });
  return {intro:intro.join('\n'),entries:entries.map(({group,name,lines})=>({group,name,text:flatText(lines.join('\n')).slice(name.length+1).trim()}))};
}
/** The numbers block and the paragraph on legendary uses repeat what the sheet already shows. */
const repeats=text=>/Armor Class|\bAC \d/.test(text)&&/Challenge|\bCR \d/.test(text)||/legendary actions?\b/i.test(text);

/** Rows for the printed entries no stored action covers, and the printed position of every name. */
export function printedRows(d){
  const attacks=new Set((d.attacks||[]).map(item=>plainName(item.name))),actions=new Set((d.monsterActions||[]).map(item=>`${item.data?.group}:${plainName(item.name)}`));
  const rows=[],order=new Map(),groups=new Map();
  for(const [key,group]of TEXTS){
    const {intro,entries}=printedEntries(d[key],group);
    if(intro.trim()&&!repeats(intro))rows.push({id:`text:${group}`,group,name:'',text:intro});
    for(const entry of entries){
      const name=plainName(entry.name);order.set(`${entry.group}:${name}`,order.size);if(!groups.has(name))groups.set(name,entry.group);
      if(!attacks.has(name)&&!actions.has(`${entry.group}:${name}`))rows.push({id:`text:${entry.group}:${entry.name}`,...entry});
    }
  }
  return {rows,order,groups};
}
/** The area or reach an entry prints, as {shape,feet}. Any other distance in the text stays in the text. */
export function printedArea(text){
  const flat=flatText(text),area=/\b(?:in an?|fills an?|A) (\d+)[- ]foot(?:[- ]long)?(?:, ?\d+-foot-? ?wide)?[- ](cone|line|emanation|sphere|radius)(?:[ ,-]+(sphere))?/i.exec(flat);
  if(area)return {shape:(area[3]||area[2]).toLowerCase(),feet:Number(area[1])};
  const long=/\bline (?:of \w+ )?that is (\d+) feet long/i.exec(flat);if(long)return {shape:'line',feet:Number(long[1])};
  const near=/\b(?:each|every|one|any)\b(?:(?!\b(?:while|space|until|unless)\b)[^.]){0,90}?\bwithin (\d+) feet of (?:it|her|him|the (?!space|point|flash)[\w’'\- ]+?)(?=[ ,.;])/i.exec(flat);
  return near?{shape:null,feet:Number(near[1])}:null;
}

const list=text=>String(text||'').split(/[,;](?![^(]*\))/).map(part=>part.trim()).filter(Boolean);
/** "walk 30 ft., fly 60 ft. (hover)" as {kind,feet,note}. A part written any other way keeps its text. */
export function measures(text,kinds,fallback=null){
  return list(text).map(part=>{
    const match=/^(?:([a-z]+) )?(\d+) ft\.?\s*(\(.*\))?$/i.exec(part),kind=match&&(match[1]?.toLowerCase()||fallback);
    return match&&kinds.includes(kind)?{kind,feet:Number(match[2]),note:match[3]||''}:{text:part};
  });
}
export const SPEEDS=['walk','burrow','climb','fly','swim'],SENSES=['blindsight','darkvision','tremorsense','truesight'];
export const spokenLanguages=text=>list(text).map(part=>part.replace(/^custom /,'')).map(part=>part===part.toUpperCase()?part[0]+part.slice(1).toLowerCase():part);
