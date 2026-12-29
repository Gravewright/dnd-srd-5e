// Races, backgrounds and classes written at the table carry plain fields. The planner reads advancement rows,
// so the fields become rows when the item is chosen for a character. Nothing is written back to the item.
import {ABILITIES} from './rules.js';
import {usableChoices} from './choices.js';

const ORIGINS=['race','background','class'];
const IMPROVEMENT_LEVELS=[4,8,12,16,19];
const PROGRESSIONS=['full','half','third','pact'];
const whole=(value,fallback=0)=>Number.isFinite(Number(value))&&value!==''&&value!==null?Math.max(0,Math.trunc(Number(value))):fallback;
const hasRows=value=>!!value&&typeof value==='object'&&Object.keys(value).length>0;
const isSubclass=data=>data?.isSubclass===true||data?.classType==='subclass'||data?.subclass===true;
export const DEFAULT_SKILL_COUNT=2;

/** The item with the advancement its own fields describe, or the same item when it already has one. */
export function withCreatedAdvancement(item,edition='2014',t){
  if(!ORIGINS.includes(item?.type)||isSubclass(item.data)||hasRows(item.data?.advancement))return item;
  const data=structuredClone(item.data||{}),rows=[];let complete=true;
  const add=(id,type,configuration,extra={})=>rows.push({id,type,level:0,title:item.name,configuration,...extra});
  const chosen=(kind,value)=>{const read=usableChoices(kind,value,t);complete&&=read.complete;return read.entries;};
  const grants=(id,kind,prefix,value,extra)=>{const entries=chosen(kind,value).map(entry=>`${prefix}:${entry.replaceAll(':',' ')}`);if(entries.length)add(id,'Trait',{mode:'default',grants:entries,allowReplacements:['skills','tool'].includes(prefix)},extra);};
  const languages=()=>{
    grants('languages','languages','languages',data.languages);
    const count=whole(data.language_count);if(count)add('language-choice','Trait',{mode:'default',choices:[{count,pool:['languages:*']}]});
  };
  if(item.type==='race'){
    const movement={...(data.movement&&typeof data.movement==='object'?data.movement:{})};if(whole(data.speed))movement.walk=whole(data.speed);
    data.movement=Object.fromEntries(Object.entries(movement).filter(([,value])=>whole(value)>0));
    if(!Object.keys(data.movement).length)delete data.movement;delete data.speed;
    languages();grants('skills','skills','skills',data.skill_proficiencies);grants('resistances','damage','dr',data.damage_resistances);
    if(edition!=='2024'){
      const fixed=Object.fromEntries(ABILITIES.map(id=>[id,whole(data.ability_bonuses?.[id])]).filter(([,value])=>value)),free=ABILITIES.length-Object.keys(fixed).length,points=Math.min(free,whole(data.ability_points));
      if(points||Object.keys(fixed).length)add('abilities','AbilityScoreImprovement',{fixed,points,cap:1});
    }
  }else if(item.type==='background'){
    grants('skills','skills','skills',data.skill_proficiencies);grants('tools','tools','tool',data.tool_proficiencies);languages();
    if(edition==='2024'){const open=chosen('abilities',data.ability_options);if(open.length)add('abilities','AbilityScoreImprovement',{fixed:{},points:Math.min(3,open.length*2),cap:2,locked:ABILITIES.filter(id=>!open.includes(id))});}
  }else{
    data.hit_die||='d8';
    const first={level:1,classRestriction:'primary'};
    add('hit-points','HitPoints',{},{level:1});
    grants('saves','abilities','saves',data.saving_throws,first);
    grants('armor','armor','armor',data.armor_proficiencies,{level:1});grants('weapons','weapons','weapon',data.weapon_proficiencies,{level:1});
    grants('tools','tools','tool',data.tool_proficiencies,first);
    const pool=chosen('skills',data.skills),count=whole(data.skill_count,DEFAULT_SKILL_COUNT);
    if(pool.length&&pool.length<=count)grants('skills','skills','skills',data.skills,first);
    else if(pool.length&&count)add('skills','Trait',{mode:'default',choices:[{count,pool:pool.map(id=>'skills:'+id)}]},first);
    for(const level of IMPROVEMENT_LEVELS)add(`improvement-${level}`,'AbilityScoreImprovement',{points:2,cap:2,allowFeats:true},{level});
    if(!PROGRESSIONS.includes(data.spellcasting?.progression))delete data.spellcasting;
  }
  data.advancement=rows;
  if(!complete)data.advancementWarnings=[{code:'createdText',item:item.name}];
  return {...item,data};
}
