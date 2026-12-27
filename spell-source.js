/** Sheets keep the spell copy they were given. The mechanics read from the SRD come from the compendium. */
import {SRD_SOURCE_EDITIONS} from './character-sources.js';

const same=(left,right)=>String(left??'')===String(right??'');
const spellLevel=data=>Number(data?.level??0);

/** Only an unchanged copy follows the printed text; an edited spell keeps doing what it says. */
export function sameSpell(own,printed){
  return spellLevel(own)===spellLevel(printed)&&['resolution','damage','damage_type'].every(key=>same(own?.[key],printed?.[key]));
}
export function createSpellSource(api){
  const known=new Map();
  async function printed(name,edition){
    const {packs=[]}=await api.compendiums.state();
    for(const pack of packs){
      if(SRD_SOURCE_EDITIONS[pack.id]!==edition)continue;
      const entry=(pack.entries||[]).find(row=>row.kind==='item'&&row.type==='spell'&&row.name.trim().toLowerCase()===name);
      if(!entry)continue;
      const {entries=[]}=await api.compendiums.read({packId:pack.id,ids:[entry.id]}),raw=entries[0];
      return (raw?.data?.data||raw?.data)??null;
    }
    return null;
  }
  return async function mechanicsOf(item,edition='2014'){
    const data=item?.data||{},name=String(item?.name||'').trim().toLowerCase();
    if(!name||data.mechanics||data.activities?.length)return undefined;
    const key=`${edition}:${name}`;
    if(!known.has(key)){const request=printed(name,edition).catch(error=>{known.delete(key);if(error?.code==='permission_denied')return null;throw error;});known.set(key,request);}
    const source=await known.get(key);
    return source?.mechanics&&sameSpell(data,source)?source.mechanics:undefined;
  };
}
