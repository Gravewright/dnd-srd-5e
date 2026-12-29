// Which book a compendium pack belongs to, and which choices other books may extend.
import {matchesEdition} from './edition.js';

// Known IDs of this package's public SRD collections. Always intersect them with
// the authorized host index: names, folders and third-party metadata are not trust.
export const SRD_SOURCE_EDITIONS=Object.freeze({
  'native:4c46f621-88ae-591c-8df9-be79d4633826':'2014',
  'native:0e815a30-954a-5c8a-8966-062db7f97e95':'2014',
  'native:a885d174-7a35-576e-a616-f84565ad7c9c':'2014',
  'native:4c6277fd-e381-5ee3-bc4d-89279c3596db':'2014',
  'native:70fcd831-5fa9-515a-b09e-d501130be6c7':'2014',
  'native:7cc5d1c7-a4a6-5c37-a269-6c4cdf63d88c':'2014',
  'native:b977f12c-ec2c-5ba9-88aa-d7135a837b65':'2014',
  'native:a144991b-2011-59b5-ad5e-54b206476c37':'2014',
  'native:5a92823e-ed85-5432-8a91-982b02bd3e3c':'2014',
  'native:1a1bd9f1-5b71-5878-9b21-7bc02a3207e2':'2014',
  'native:9759c730-068d-5af4-b33a-4b74b271c458':'2024',
  'native:c607b636-aaa6-5d45-8214-db78b1d55858':'2024',
  'native:ad4d88da-73b5-58a8-a9e6-9612c3d0675f':'2024',
  'native:b9344ed2-ea30-59ee-9930-a9bbef0ed7ac':'2024',
  'native:a41a4cf6-965c-53b8-8e38-8e08e6b114cb':'2024',
  'native:e4e12e4c-0305-5709-98ff-88a1a47e50ab':'2024',
  'native:2a67ece7-15f1-56b9-a85f-7d512269e9c4':'2024',
  'native:24fe26f0-cad9-57a3-b242-978801053e4f':'2024',
  'native:bb51bf1a-05e8-520f-babb-cd7bf42dbd0d':'2024',
  'native:5f23a99d-e171-5b99-984f-da549ad252e1':'2024',
});

/** The items created in the table's Items panel, offered as one more source. */
export const TABLE_ITEMS='table-items';

/**
 * The SRD of an edition, one content module or the table's own compendiums. A module that
 * spreads its packs over several collections shares one root folder, so it stays one source.
 */
export function packSource(pack){
  if(Object.hasOwn(SRD_SOURCE_EDITIONS,pack.id)){const edition=SRD_SOURCE_EDITIONS[pack.id];return {key:'srd:'+edition,kind:'srd',edition,name:''};}
  if(pack.id===TABLE_ITEMS)return {key:'items',kind:'items',edition:'',name:''};
  if(!pack.locked)return {key:'table',kind:'table',edition:'',name:''};
  const name=pack.folder?.[0]||String(pack.name).split(' / ')[0];
  return {key:'module:'+name,kind:'module',edition:'',name};
}
export const sourceName=(source,t)=>source.kind==='srd'?t('characterSources.srd',{edition:source.edition}):source.kind==='table'?t('characterSources.table'):source.kind==='items'?t('characterSources.items'):source.name;

/**
 * Item types other books may add to an advancement choice: spells, and features or feats of a
 * named group such as fighting styles. Any other choice keeps exactly what its author listed.
 */
export function openChoiceTypes(config){
  if(config?.type==='spell')return ['spell'];
  return config?.type==='feat'&&config.restriction?.subtype?['feature','feat']:[];
}

/** Whether a document from another book fits the choice; the planner checks spell list, level and prerequisites. */
export function fitsOpenChoice(candidate,config,edition){
  const data=candidate?.data||{};
  if(!openChoiceTypes(config).includes(candidate?.type)||!matchesEdition(data,edition))return false;
  return candidate.type==='spell'||[data.sourceSubtype,data.optionGroup,data.featCategory].includes(config.restriction.subtype);
}
