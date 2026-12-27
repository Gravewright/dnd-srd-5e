import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCatalog} from '../catalog.js';
import {planAdvancement} from '../advancement.js';
import {SRD_SOURCE_EDITIONS,packSource} from '../content-sources.js';

const systemId='gravewright.5e-srd',srdPack=edition=>Object.keys(SRD_SOURCE_EDITIONS).find(id=>SRD_SOURCE_EDITIONS[id]===edition);
const book=(id,type,data={})=>({id,name:id,type,data:{rulesEdition:'2014',...data}});
const actor=()=>({rulesEdition:'2014',level:1,abilities:{},skills:{},saves:{},armorTraining:{},features:[],spells:[],weapons:[],inventory:[],bars:{}});

/** The real SRD beside invented books, read through the same catalogue the sheet uses. */
function table(edition,books){
  const srd=JSON.parse(readFileSync(new URL(`../compendiums/${edition}.json`,import.meta.url))).packs.flatMap(pack=>pack.entries),documents=new Map();
  const pack=(id,items,extra)=>{for(const item of items)documents.set(item.id,item);return {id,systemId,version:1,...extra,entries:items.map(item=>({id:item.id,name:item.name,type:item.type,kind:'item',version:1}))};};
  const state={packs:[pack(srdPack(edition),srd,{name:'SRD',locked:true}),...Object.entries(books).map(([name,items])=>pack('pack-'+name,items,{name:'Contents',folder:[name],locked:true}))]};
  const catalog=createCatalog({compendiums:{state:async()=>state,read:async({ids})=>({entries:ids.map(id=>documents.get(id))})}});
  return {find:(name,type)=>srd.find(item=>item.name===name&&item.type===type),
    async choices(item,classLevel=1,answers={}){
      const loaded=await catalog.load({item,draft:actor(),operation:'drop'});
      const plan=planAdvancement(actor(),item,loaded,answers,{type:'character',role:'gm',edition,classLevel});
      return plan.choices.map(choice=>({title:choice.title,options:choice.options.map(option=>[option.id,option.source?.name])}));
    }};
}
const added=choices=>choices.flatMap(choice=>choice.options).filter(([,source])=>source);

test('a pack belongs to the SRD, to its module or to the table',()=>{
  assert.equal(packSource({id:srdPack('2024'),name:'x',locked:true}).key,'srd:2024');
  assert.equal(packSource({id:'m',name:'Spells / Cantrips',folder:['My Book','Spells'],locked:true}).name,'My Book');
  assert.equal(packSource({id:'t',name:'Mine'}).key,'table');
});

test('every selected book extends the subclasses, styles and feats of an SRD class',async()=>{
  const host=table('2014',{
    A:[book('style-a','feature',{sourceSubtype:'fightingStyle'}),book('style-paladin','feature',{sourceSubtype:'fightingStyle',prerequisiteClass:'paladin'}),book('other-group','feature',{sourceSubtype:'metamagic'})],
    B:[book('style-b','feature',{optionGroup:'fightingStyle',rulesEdition:undefined}),book('subclass-b','feature',{subclass:true,classIdentifier:'fighter'}),book('subclass-wizard','feature',{subclass:true,classIdentifier:'wizard'})],
    C:[book('feat-c','feat',{rulesEdition:undefined}),book('feat-2024','feat',{rulesEdition:'2024'}),book('style-2024','feature',{sourceSubtype:'fightingStyle',rulesEdition:'2024'})]});
  const choices=await host.choices(host.find('Fighter','class'),4),all=added(choices);
  assert.deepEqual(all.sort(),[['feat-c','C'],['style-a','A'],['style-b','B'],['subclass-b','B']]);
  assert(choices.some(({options})=>options.length===8&&options.filter(([,source])=>!source).length===6),'The SRD styles stay, without a label');
});

test('the 2024 edition extends its origin feats, styles and subclasses the same way',async()=>{
  const now={rulesEdition:'2024'},host=table('2024',{A:[book('origin-a','feat',{...now,featCategory:'origin'}),book('style-a','feat',{...now,featCategory:'fightingStyle'}),book('subclass-a','feature',{...now,isSubclass:true,classIdentifier:'fighter'}),book('old','feat',{featCategory:'origin'})]});
  assert.deepEqual(added(await host.choices(host.find('Human','race'))),[['origin-a','A']]);
  const fighter=added(await host.choices(host.find('Fighter','class'),3));
  assert.deepEqual(fighter.sort(),[['style-a','A'],['subclass-a','A']]);
});

test('spells of other books follow the list and the level of each choice',async()=>{
  const host=table('2014',{A:[book('cantrip','spell',{level:0,spellLists:['wizard']}),book('cleric-cantrip','spell',{level:0,spellLists:['cleric']}),book('unlisted','spell',{level:0}),book('third','spell',{level:3,spellLists:['wizard']}),book('third-bard','spell',{level:3,spellLists:['bard']})]});
  assert.deepEqual(added(await host.choices(host.find('High Elf','race'))),[['cantrip','A']]);
  const signature=(await host.choices(host.find('Wizard','class'),20)).filter(choice=>choice.title==='Signature Spells');
  assert(signature[0].options.length<42,'Only wizard spells');
  assert.deepEqual(added(signature),[['third','A']]);
});

test('a choice without a named group keeps the list of its author',async()=>{
  const host=table('2014',{A:[book('breath','feature',{sourceSubtype:''})]});
  assert.deepEqual(added(await host.choices(host.find('Dragonborn','race'))),[]);
});

test('without other books the SRD choices are the ones it prints',async()=>{
  for(const edition of ['2014','2024']){
    const host=table(edition,{}),choices=await host.choices(host.find('Fighter','class'),4);
    assert.deepEqual(added(choices),[]);
  }
});
