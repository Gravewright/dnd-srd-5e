// Character construction is owned by compendium drops and advancement workflows.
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
