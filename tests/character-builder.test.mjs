import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {derive} from '../rules.js';
import {planAdvancement} from '../advancement.js';
import {STANDARD_ARRAY,canCreateCharacter,assignStandardArray,createCharacterBuildSession,characterClasses,characterLevel,levelUpStatus,planCharacterLevelUp} from '../character-builder.js';

const schema=JSON.parse(readFileSync(new URL('../schemas/character.schema.json',import.meta.url)));
const blank=()=>derive({},'character',schema,'2014');
const scores={str:15,dex:14,con:13,int:12,wis:10,cha:8};
const item=(id,type,data={})=>({id,name:id,type,data:{rulesEdition:'2014',...data}});
const race=item('synthetic-race','race',{advancement:[{id:'dexterity',type:'AbilityScoreImprovement',configuration:{fixed:{dex:2}}}]}),
  background=item('synthetic-background','background',{advancement:[{id:'training',type:'Trait',configuration:{grants:['skills:history']}}]}),
  fighter=item('synthetic-fighter','class',{identifier:'fighter',hit_die:'d10',advancement:[{id:'hp',type:'HitPoints'},{id:'saves',type:'Trait',level:1,classRestriction:'primary',configuration:{grants:['saves:str']}}]}),
  wizard=item('synthetic-wizard','class',{identifier:'wizard',hit_die:'d6',advancement:[{id:'hp',type:'HitPoints'},{id:'saves',type:'Trait',level:1,classRestriction:'primary',configuration:{grants:['saves:int']}}]});
function fixture(){
  const catalog=new Map([race,background,fighter,wizard].map(value=>[value.id,structuredClone(value)])),reads=[];
  const sources={generation:1,async read(ref){reads.push(ref.id);return structuredClone(catalog.get(ref.id));},async catalog(){return catalog;},async assertCurrent(generation){assert.equal(generation,this.generation);}};
  return {sources,reads,catalog,selections:Object.fromEntries([race,background,fighter].map(value=>[value.type,{packId:'synthetic-pack',id:value.id}]))};
}
async function choose(input){
  const {draft,item,catalog,options,planner=planAdvancement}=input,answers={};
  assert.equal(options.promptLevel,false);
  for(let count=0;count<20;count++){
    const plan=planner(draft,item,catalog,answers,options);if(!plan.choices.length)return plan;
    for(const choice of plan.choices){
      if(choice.type==='number')answers[choice.id]=choice.average;
      else if(choice.type==='select')answers[choice.id]=choice.options[0].id;
      else if(choice.type==='ability'){let remaining=choice.points;answers[choice.id]={};for(const ability of choice.abilities){const value=Math.min(remaining,ability.max);answers[choice.id][ability.id]=value;remaining-=value;}}
      else answers[choice.id]=choice.options.slice(0,choice.count).map(option=>option.id);
    }
  }
  throw Error('Unresolved synthetic choices');
}
async function created(){const data=fixture();return {...data,plan:await createCharacterBuildSession({draft:blank(),scores,...data,choose}).run()};}

test('new-character guard accepts actual defaults and protects manual and compendium characters',()=>{
  const data=blank();assert.equal(canCreateCharacter(data),true);
  for(const changed of [{level:2},{class:'Manual class'},{race:'Manual ancestry'},{background:'Existing background'},{hpBaseMax:20},{abilities:{dex:{score:16}}},{features:[{name:'Known feature'}]},{skills:{history:{prof:true}}},{currency:{gp:5}},{speed:40}])assert.equal(canCreateCharacter({...data,...changed}),false,JSON.stringify(changed));
  assert.equal(canCreateCharacter({...data,notes:'Personal notes',personality:{ideal:'A safe home'},portraitFocus:{x:75,y:10}}),true);
});

test('standard array requires all six unique numeric scores and preserves caller data',()=>{
  const draft=blank(),before=structuredClone(draft),changed=assignStandardArray(draft,scores);
  assert.deepEqual(Object.values(scores),STANDARD_ARRAY);assert.equal(changed.abilities.str.score,15);assert.deepEqual(draft,before);
  for(const invalid of [{...scores,cha:10},{...scores,cha:'8'},{str:15},{...scores,luck:0}])assert.throws(()=>assignStandardArray(draft,invalid),{code:'builder_invalid_scores'});
});

test('creation applies array before origins, grants a first class at level one and never touches original',async()=>{
  const data=fixture(),draft={...blank(),notes:'Keep authored notes'},before=structuredClone(draft),calls=[];
  const session=createCharacterBuildSession({draft,scores,...data,choose:async input=>{calls.push(input);return choose(input);}});
  const result=await session.run();assert.deepEqual(draft,before);assert.equal(result.data.notes,draft.notes);
  assert.equal(result.data.abilities.dex.score,16);assert.equal(result.data.skills.history.prof,true);
  assert.equal(result.data.hpBaseMax,11);assert.equal(result.data.level,1);assert.equal(characterLevel(result.data),1);
  assert.equal(result.data.bars.bar_1.value,11);assert.equal(result.data.hp.value,11);
  assert.deepEqual(calls.map(call=>call.stage),[1,2,3]);assert.deepEqual(calls.map(call=>call.options.classLevel),[1,1,1]);
  assert.deepEqual(result.sourceRefs,Object.values(data.selections));assert.equal(result.sourceGeneration,1);
});

test('creation validates each ability method before reading sources and applies origin bonuses afterward',async()=>{
  const methods=[
    {abilityMethod:'manual',scores:{str:16,dex:16,con:16,int:16,wis:16,cha:16}},
    {abilityMethod:'rolled',scores:{str:18,dex:12,con:12,int:9,wis:9,cha:3},rolledScores:[3,9,9,12,12,18]},
    {abilityMethod:'pointBuy',scores:{str:15,dex:15,con:15,int:8,wis:8,cha:8}},
  ];
  for(const options of methods){
    const data=fixture(),draft=blank(),before=structuredClone(draft);
    const plan=await createCharacterBuildSession({draft,...data,choose,...options}).run();
    assert.equal(plan.data.abilities.dex.score,options.scores.dex+2);assert.equal(plan.data.abilities.str.score,options.scores.str);
    assert.equal(plan.data.level,1);assert.deepEqual(draft,before);
  }
  const data=fixture();
  assert.throws(()=>createCharacterBuildSession({draft:blank(),scores:{str:8,dex:8,con:8,int:8,wis:8,cha:8},abilityMethod:'pointBuy',...data,choose}),{code:'builder_point_buy_remaining'});
  assert.throws(()=>createCharacterBuildSession({draft:blank(),scores,abilityMethod:'rolled',...data,choose}),{code:'builder_roll_required'});
  assert.deepEqual(data.reads,[]);
});

test('review normalization includes origin HP bonuses, heals only a newly created character and keeps level-up damage',async()=>{
  const data=fixture(),normalize=value=>derive(value,'character',schema,'2014');
  data.catalog.get(race.id).data.mechanicalTraits={hpFlat:4};
  const first=await createCharacterBuildSession({draft:blank(),scores,...data,choose,normalize}).run();
  assert.equal(first.data.hpBaseMax,11);assert.equal(first.data.bars.bar_1.max,15);assert.equal(first.data.bars.bar_1.value,15);assert.equal(first.data.hp.value,15);
  const wounded=structuredClone(first.data);wounded.bars.bar_1.value=4;wounded.hp.value=4;
  const parent=characterClasses(wounded)[0],next=await planCharacterLevelUp({draft:wounded,sources:data.sources,selection:{parentId:parent.id,reference:{packId:'synthetic-pack',id:fighter.id}},choose,normalize});
  assert.equal(next.data.bars.bar_1.max,22);assert.equal(next.data.bars.bar_1.value,4);assert.equal(next.data.hp.value,4);assert.equal(wounded.bars.bar_1.value,4);
});

test('late choice cancellation discards every origin and coalesces duplicate submit',async()=>{
  const data=fixture(),draft=blank(),before=structuredClone(draft);let calls=0;
  const session=createCharacterBuildSession({draft,scores,...data,choose:input=>++calls===3?null:choose(input)});
  const pending=session.run();assert.equal(session.run(),pending);assert.equal(await pending,null);
  assert.equal(calls,3);assert.deepEqual(draft,before);
});

test('aborting during catalog reads never opens choices or returns a draft',async()=>{
  const data=fixture(),controller=new AbortController();let finish,choices=0;
  data.sources.read=()=>new Promise(resolve=>{finish=resolve;});
  const pending=createCharacterBuildSession({draft:blank(),scores,...data,signal:controller.signal,choose:()=>{choices++;}}).run();
  controller.abort();finish(race);assert.equal(await pending,null);assert.equal(choices,0);
});

test('a dependency read retry preserves completed choices without applying an origin twice',async()=>{
  const data=fixture(),calls=[];let failed=false;
  data.sources.catalog=async({item})=>{if(item.type==='background'&&!failed){failed=true;throw Error('Disconnected');}return data.catalog;};
  const session=createCharacterBuildSession({draft:blank(),scores,...data,choose:async input=>{calls.push(input.item.type);return choose(input);}});
  await assert.rejects(session.run(),/Disconnected/);const result=await session.run();
  assert.deepEqual(calls,['race','background','class']);assert.equal(result.data.abilities.dex.score,16);
});

test('source edition and changed permissions cannot produce a completed character',async()=>{
  const data=fixture();data.catalog.get(race.id).data.rulesEdition='2024';
  await assert.rejects(createCharacterBuildSession({draft:blank(),scores,...data,choose}).run(),{code:'source_edition_mismatch'});
  const next=fixture();
  await assert.rejects(createCharacterBuildSession({draft:blank(),scores,...next,choose:async input=>{const plan=await choose(input);next.sources.generation++;return plan;}}).run(),{code:'source_changed'});
});

test('existing class advances exactly once and HP uses the existing advancement choice engine',async()=>{
  const {sources,plan}=await created(),draft=plan.data,before=structuredClone(draft),parent=characterClasses(draft)[0];let chosen;
  const next=await planCharacterLevelUp({draft,sources,selection:{parentId:parent.id,reference:{packId:'synthetic-pack',id:fighter.id}},choose:input=>{chosen=input;return choose(input);}});
  assert.equal(chosen.options.classLevel,2);assert.equal(chosen.options.update,true);
  assert.equal(next.data.level,2);assert.equal(next.data.hpBaseMax,18);assert.equal(characterClasses(next.data).length,1);assert.deepEqual(draft,before);
});

test('multiclass begins at level one, adds exactly one level and excludes primary save grants',async()=>{
  const {sources,plan}=await created(),next=await planCharacterLevelUp({draft:plan.data,sources,selection:{reference:{packId:'synthetic-pack',id:wizard.id}},choose});
  assert.equal(next.data.level,2);assert.deepEqual(characterClasses(next.data).map(parent=>parent.level),[1,1]);
  assert.equal(next.data.saves.str.prof,true);assert.equal(next.data.saves.int.prof,false);assert.equal(next.data.hpBaseMax,16);
  await assert.rejects(planCharacterLevelUp({draft:plan.data,sources,selection:{reference:{packId:'synthetic-pack',id:fighter.id}},choose}),{code:'builder_class_exists'});
});

test('level-up blocks legacy manual classes, cap20, read-only callers and canceled choices',async()=>{
  const {sources,plan}=await created(),parent=characterClasses(plan.data)[0],selection={parentId:parent.id,reference:{packId:'synthetic-pack',id:fighter.id}};
  assert.equal(levelUpStatus({...blank(),class:'Manual class'}).code,'builder_legacy_class');
  await assert.rejects(planCharacterLevelUp({draft:{...blank(),class:'Manual class'},sources,selection,choose}),{code:'builder_legacy_class'});
  const capped=structuredClone(plan.data);capped.level=20;capped.advancementLedger.parents[parent.id].classLevel=20;
  await assert.rejects(planCharacterLevelUp({draft:capped,sources,selection,choose}),{code:'builder_level_cap'});
  await assert.rejects(planCharacterLevelUp({draft:plan.data,sources,selection,choose,canEdit:false}),{code:'builder_readonly'});
  assert.equal(await planCharacterLevelUp({draft:plan.data,sources,selection,choose:async()=>null}),null);
});
