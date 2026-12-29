import {SKILLS} from './rules.js';

// In play a character changes only its session state. The numbers behind it come from dropped items and
// advancement, or are typed while the pencil is on.
// This UI policy is separate from the host's ownership and revision checks.
const CHARACTER_FIELDS=new Set([
  'core.name','sheet.alignment','sheet.notes','sheet.personality',
  'sheet.traits.personality','sheet.traits.ideals','sheet.traits.bonds','sheet.traits.flaws',
  'sheet.portraitFocus.x','sheet.portraitFocus.y',
  'sheet.xp','sheet.inspiration','sheet.exhaustion','sheet.conditions',
  'sheet.hp.value','sheet.hp.temp','sheet.bars.bar_1.value','sheet.bars.bar_2.value',
  'sheet.death.success','sheet.death.fail','sheet.death.stable','sheet.death.dead',
  'sheet.death.unconscious','sheet.death.knockedOut',
  'sheet.hitDice.value','sheet.pactSlots.value',
  ...['cp','sp','ep','gp','pp'].map(coin=>`sheet.currency.${coin}`),
]);
const ITEM_FIELDS=new Set(['prepared','equipped','attuned','quantity','enabled','data.uses.value','data.usesSpent']);
const COLLECTIONS=new Set(['weapons','inventory','equipment','spells','features','effects']);
const CONSTRUCTION_TYPES=new Set(['class','subclass','race','species','background']);

export function isCharacterFieldEditable(path) {
  if(typeof path!=='string'||path.split('.').some(key=>['__proto__','prototype','constructor'].includes(key)))return false;
  return CHARACTER_FIELDS.has(path)
    || /^sheet\.slots\.l[1-9]\.value$/.test(path)
    || /^sheet\.hitDicePools\.(?:0|[1-9]\d{0,2})\.value$/.test(path)
    || /^sheet\.resources\.[\w-]{1,128}\.(?:value|spent)$/.test(path);
}

const ABILITY='(?:str|dex|con|int|wis|cha)',SKILL='(?:'+Object.keys(SKILLS).join('|')+')';
const MANUAL_FIELDS=new RegExp('^sheet\\.(?:'+[
  `abilities\\.${ABILITY}\\.score`,`saves\\.${ABILITY}\\.prof`,`skills\\.${SKILL}\\.(?:prof|expert|half|ability)`,
  'ac','acMode','init_misc','hp\\.max','speed','size','movement\\.(?:fly|swim|climb|burrow)','senses\\.(?:darkvision|blindsight|tremorsense|truesight)',
  'languageIds','toolProficiencies','toolExpertise','weaponProficiencies','weaponProficiencyMode','armorTraining\\.(?:light|medium|heavy|shield)',
  'damageTraits\\.(?:resistances|immunities|vulnerabilities)','conditionImmunities','spell\\.ability',
].join('|')+')$');
const parentsOf=(data,type)=>Object.values(data?.advancementLedger?.parents||{}).filter(parent=>parent?.type===type);

/** What the pencil opens for typing. A number the character's own class or race keeps up to date stays with it. */
export function isCharacterManualField(path,data) {
  if(typeof path!=='string')return false;
  if(MANUAL_FIELDS.test(path))return true;
  const levelled=parentsOf(data,'class').length>0;
  if(['sheet.level','sheet.class'].includes(path)||/^sheet\.hitDice\.(?:max|die)$/.test(path))return !levelled;
  if(path==='sheet.race'||path==='sheet.background')return !parentsOf(data,path.slice(6)).length;
  if(/^sheet\.(?:slots\.l[1-9]|pactSlots)\.max$|^sheet\.pactSlots\.level$/.test(path))return !Object.hasOwn(data?.advancementLedger?.fields||{},path.slice(6));
  return false;
}

/** A copy of an item created at the table belongs to its author; a compendium copy and a granted item do not change. */
export function canEditCharacterItem(data,path,id) {
  const entry=(Array.isArray(data?.[String(path).replace(/^sheet\./,'')])?data[String(path).replace(/^sheet\./,'')]:[]).find(item=>item?.id===id);
  return entry?.origin==='table'&&canRemoveCharacterItem(data,path,id);
}

export function isCharacterItemFieldEditable(path) {return ITEM_FIELDS.has(path);}

// A granted child cannot be removed independently of its source. Removing a
// construction parent would also bypass the dedicated character/level workflow.
export function canRemoveCharacterItem(data,path,id) {
  const collection=typeof path==='string'?path.replace(/^sheet\./,''):'';
  if(!COLLECTIONS.has(collection)||typeof id!=='string')return false;
  const entries=data?.[collection];
  const entry=Array.isArray(entries)?entries.find(item=>item?.id===id):null;
  if(!entry||CONSTRUCTION_TYPES.has(entry.type))return false;
  if(entry.advancementParentIds?.length)return false;
  const ledger=data.advancementLedger;
  if(Object.hasOwn(ledger?.grants||{},id))return false;
  if(Object.values(ledger?.parents||{}).some(parent=>Array.isArray(parent?.owned)&&parent.owned.includes(id)))return false;
  return true;
}
