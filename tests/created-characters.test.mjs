import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readChoices,usableChoices,choicesText,readCost,writeCost,readRange,writeRange} from '../choices.js';
import {withCreatedAdvancement} from '../created-items.js';
import {planAdvancement,syncAdvancementLevel} from '../advancement.js';
import {createCharacterSources,mergeCharacterRules,characterSourceEntries,TABLE_ITEMS} from '../character-sources.js';
import {createCatalog} from '../catalog.js';
import {createCharacterBuildSession,planCharacterLevelUp} from '../character-builder.js';
import {isCharacterFieldEditable,isCharacterManualField,canEditCharacterItem} from '../character-policy.js';
import {creationSources} from '../creation-start.js';
import {ownedItem} from '../item-drop.js';
import {derive,get} from '../rules.js';

const messages=JSON.parse(readFileSync(new URL('../locales/pt-BR.json',import.meta.url),'utf8')),t=(key,args={})=>String(messages[key]??key).replace(/\{(\w+)\}/g,(_,name)=>args[name]);
const schema=JSON.parse(readFileSync(new URL('../schemas/character.schema.json',import.meta.url),'utf8'));
const race={id:'race',name:'Povo da Névoa',type:'race',version:1,canOpen:true,data:{size:'small',speed:25,movement:{fly:20},senses:{darkvision:60},languages:'common, Língua das Nuvens',language_count:1,ability_bonuses:{dex:2},ability_points:1,damage_resistances:'cold'}};
const background={id:'background',name:'Faroleiro',type:'background',version:1,canOpen:true,data:{skill_proficiencies:'perception, survival',tool_proficiencies:'navg',ability_options:'str, con, wis'}};
const job={id:'class',name:'Relógio',type:'class',version:1,canOpen:true,data:{hit_die:'d10',primary_ability:'str',saving_throws:'str, con',armor_proficiencies:'light, shield',weapon_proficiencies:'simple, longsword',skills:'athletics, perception, history',skill_count:2,spellcasting_ability:'wis',spellcasting:{progression:'half'}}};
const blank=()=>derive({},'character',schema,'2014');
const answer=plan=>Object.fromEntries(plan.choices.map(choice=>[choice.id,choice.type==='ability'?{[choice.abilities.find(row=>row.max>0).id]:1}:choice.type==='number'?choice.average:choice.options.slice(0,choice.count).map(option=>option.id)]));
function resolve(run){let answers={},plan=run(answers);for(let step=0;plan.choices.length&&step<12;step++){answers={...answers,...answer(plan)};plan=run(answers);}assert.deepEqual(plan.choices,[]);return plan;}

test('stored lists are read as ids, translated names or SRD text, and sentences are never cut apart',()=>{
  assert.deepEqual(readChoices('abilities','str, con',t),['str','con']);
  assert.deepEqual(readChoices('abilities','Força e Constituição',t),['str','con']);
  assert.deepEqual(readChoices('abilities','Wisdom and Charisma',t),['wis','cha']);
  assert.deepEqual(readChoices('armor','Light armor, medium armor, shields',t),['light','medium','shield']);
  assert.deepEqual(readChoices('armor','None',t),[]);
  assert.deepEqual(readChoices('languages','Common, Língua das Nuvens',t),['common','Língua das Nuvens']);
  const sentence='Choose two from Arcana, History and Religion';
  assert.deepEqual(readChoices('skills',sentence,t),[sentence]);assert.deepEqual(usableChoices('skills',sentence,t),{entries:[],complete:false});
  assert.equal(choicesText('skills','sleight_of_hand, stealth',t),'Prestidigitação, Furtividade');
});

test('costs and ranges keep the text the rules already read',()=>{
  assert.deepEqual(readCost('4,000 gp'),{amount:'4000',coin:'gp'});assert.equal(writeCost(readCost('15 gp')),'15 gp');assert.equal(readCost('half a kingdom'),null);
  for(const text of ['5 ft','20 / 60 ft','Self','Touch',''])assert.equal(writeRange(readRange(text)),text);
  assert.equal(readRange('Self (15-foot cone)'),null);
});

test('a class, race and background typed at the table give their numbers to the sheet',()=>{
  let data=blank();
  for(const item of [race,background,job]){const ready=withCreatedAdvancement(item,'2014',t),catalog=new Map([[ready.id,ready]]);data=resolve(answers=>planAdvancement(data,ready,catalog,answers,{type:'character',edition:'2014',classLevel:1})).data;}
  data=derive(data,'character',schema,'2014');
  assert.equal(data.race,'Povo da Névoa');assert.equal(data.background,'Faroleiro');assert.equal(data.class,'Relógio 1');
  assert.equal(data.abilities.dex.score,12);assert.equal(Object.values(data.abilities).reduce((sum,row)=>sum+row.score,0),63);
  assert.equal(data.speed,25);assert.equal(data.effectiveMovement.fly,20);assert.equal(data.effectiveSenses.darkvision,60);assert.equal(data.size,'small');
  assert.ok(data.languageIds.includes('common')&&data.languageIds.includes('Língua das Nuvens')&&data.languageIds.length===3);
  assert.deepEqual(data.damageTraits.resistances,['cold']);assert.deepEqual(data.toolProficiencies,['navg']);
  assert.ok(data.saves.str.prof&&data.saves.con.prof&&!data.saves.dex.prof);
  // Perception already comes from the background, so the class offers what is left of its list.
  assert.deepEqual(Object.keys(data.skills).filter(id=>data.skills[id].prof).sort(),['athletics','history','perception','survival']);
  assert.deepEqual({...data.armorTraining},{light:true,medium:false,heavy:false,shield:true});assert.deepEqual(data.weaponProficiencies,['simple','longsword']);
  assert.equal(data.bars.bar_1.max,10+get(data,'abilities.con.mod',0));assert.equal(data.spell.ability,'wis');assert.equal(data.hitDicePools[0].die,'d10');
  const parent=Object.values(data.advancementLedger.parents).find(row=>row.type==='class'),catalog=new Map([[parent.source,parent.item]]);
  const second=resolve(answers=>syncAdvancementLevel(data,parent.id,2,catalog,answers)).data;assert.equal(second.level,2);assert.equal(second.slots.l1.max,2);
  const fourth=syncAdvancementLevel(second,parent.id,4,catalog);assert.ok(fourth.choices.some(choice=>choice.kind==='AbilityOrFeat'));
});

test('abilities follow the edition: the race raises them in 2014 and the background in 2024',()=>{
  const rows=(item,edition)=>withCreatedAdvancement(item,edition,t).data.advancement.filter(row=>row.type==='AbilityScoreImprovement');
  assert.equal(rows(race,'2014').length,1);assert.equal(rows(race,'2024').length,0);assert.equal(rows(background,'2014').length,0);
  assert.deepEqual(rows(background,'2024')[0].configuration,{fixed:{},points:3,cap:2,locked:['dex','int','cha']});
  const published={...race,data:{...race.data,advancement:[{type:'Size'}]}};assert.equal(withCreatedAdvancement(published,'2014',t),published);
  assert.ok(withCreatedAdvancement({...job,data:{skills:'Choose two from Arcana and History'}},'2014',t).data.advancementWarnings.length);
});

function table(items,rules=null){
  let list=items;const api={compendiums:{state:async()=>({packs:[]}),read:async()=>{throw Error('No compendium here');}},items:{list:async()=>list,get:async id=>{const found=list.find(item=>item.id===id);if(!found)throw Object.assign(Error(),{code:'not_found'});return found;}}};
  const sources=createCharacterSources({api,storage:{table:{get:async()=>rules}},i18n:{t}}),catalog=createCatalog(api,undefined,{sources});sources.catalog=options=>catalog.load(options);
  return {sources,set(next){list=next;}};
}
const choose=async input=>resolve(answers=>(input.planner||planAdvancement)(input.draft,input.item,input.catalog,answers,input.options));

test('a table with no compendium builds and advances a character from its own items',async()=>{
  const {sources,set}=table([race,background,job]);
  assert.deepEqual((await sources.list({types:['race','background','class']})).map(entry=>[entry.id,entry.packId]),[['race',TABLE_ITEMS],['background',TABLE_ITEMS],['class',TABLE_ITEMS]]);
  assert.deepEqual(creationSources(sources.snapshot,t),{names:['Itens da mesa'],ready:true});
  const selections=Object.fromEntries(['race','background','class'].map(type=>[type,{packId:TABLE_ITEMS,id:type}])),scores={str:15,dex:14,con:13,int:12,wis:10,cha:8};
  const built=await createCharacterBuildSession({draft:{level:1},scores,selections,sources,choose}).run();assert.equal(built.data.level,1);
  const other=await createCharacterBuildSession({draft:{level:1},scores,selections:{...selections,background:null},sources,choose}).run();assert.equal(other.data.background,undefined);
  await assert.rejects(async()=>createCharacterBuildSession({draft:{level:1},scores,selections:{...selections,class:null},sources,choose}),error=>error.code==='builder_invalid_source');
  // The player may never see the items the GM wrote; the character carries them.
  set([]);const parent=Object.values(built.data.advancementLedger.parents).find(row=>row.type==='class');
  const next=await planCharacterLevelUp({draft:built.data,selection:{parentId:parent.id,reference:{packId:TABLE_ITEMS,id:'class'}},sources,choose});assert.equal(next.data.level,2);
});

test('table items are a source the GM can turn off, and editing one does not cancel another character',async()=>{
  const {sources,set}=table([race,job]);await sources.refresh();const before=sources.generation;
  set([{...race,version:2},job]);await sources.assertCurrent(before);
  const off={revision:2,value:mergeCharacterRules(null,{edition:'2014',packIds:[],tableItems:false})};sources.updateRules(off);
  assert.deepEqual(characterSourceEntries(sources.snapshot),[]);assert.equal((await sources.tableItem('race')).origin,'table');
  assert.deepEqual(mergeCharacterRules(off,{edition:'2014',packIds:[TABLE_ITEMS]}).characterSources,{version:1,packIds:[]});
  set([{...race,canOpen:false}]);await assert.rejects(sources.tableItem('race'),error=>error.code==='source_unavailable');
});

test('the pencil opens the numbers of the character, except what its class or race keeps up to date',()=>{
  const paths=['sheet.abilities.str.score','sheet.saves.wis.prof','sheet.skills.arcana.expert','sheet.ac','sheet.hp.max','sheet.speed','sheet.movement.fly','sheet.languageIds','sheet.level','sheet.race','sheet.class','sheet.slots.l3.max','sheet.hitDice.max'];
  for(const path of paths){assert.equal(isCharacterManualField(path,{}),true,path);assert.equal(isCharacterFieldEditable(path),false,path);}
  const owned={advancementLedger:{parents:{a:{type:'class'},b:{type:'race'}},fields:{'slots.l3.max':{}}}};
  for(const path of ['sheet.level','sheet.class','sheet.race','sheet.slots.l3.max','sheet.hitDice.max'])assert.equal(isCharacterManualField(path,owned),false,path);
  assert.equal(isCharacterManualField('sheet.abilities.str.score',owned),true);
  for(const path of ['sheet.advancementLedger','sheet.features','sheet.abilities','sheet.skills.fake.prof','sheet.__proto__.ac','core.owner',null])assert.equal(isCharacterManualField(path,{}),false,String(path));
});

test('only a copy of an item created at the table opens for editing',()=>{
  const own=ownedItem({id:'rope',name:'Rope',type:'equipment',origin:'table',data:{}}),book=ownedItem({id:'book',name:'Book',type:'equipment',data:{}}),data={inventory:[own,book]};
  assert.equal(canEditCharacterItem(data,'inventory',own.id),true);assert.equal(canEditCharacterItem(data,'sheet.inventory',book.id),false);
  assert.equal(canEditCharacterItem({...data,advancementLedger:{grants:{[own.id]:{}}}},'inventory',own.id),false);
});
