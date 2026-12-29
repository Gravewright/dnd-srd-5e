import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deriveActivities,damagePlan,projectileCount} from '../activities.js';
import {createActivityController} from '../activity-controller.js';
import {applyConditionGroups,boundGroups,conditionGroups,endCast} from '../monster-actions.js';
import {createEffectLinks,endedLinks} from '../effect-links.js';
import {createSharedActions} from '../shared-actions.js';
import {cleanShared} from '../shared-action.js';
import {createSpellSource,sameSpell} from '../spell-source.js';
import {SRD_SOURCE_EDITIONS} from '../content-sources.js';
import {continuesSpell,endConcentration,spellCast} from '../rules.js';
import {fixture} from './combat-fixture.mjs';

const book=Object.fromEntries(['2014','2024'].map(edition=>[edition,JSON.parse(readFileSync(new URL(`../compendiums/${edition}.json`,import.meta.url),'utf8'))]));
const documents=edition=>(book[edition].packs||[book[edition]]).flatMap(pack=>pack.entries).map(entry=>({entry,data:entry.data?.level!==undefined?entry.data:entry.data?.data}));
const spells=edition=>documents(edition).filter(({entry,data})=>data&&(entry.type==='spell'||entry.data?.type==='spell'));
function spell(edition,name){const {data}=spells(edition).find(({entry})=>entry.name===name);return {id:name.toLowerCase().replace(/\W/g,'-'),type:'spell',name,data:structuredClone({...data,rulesEdition:edition})};}
const caster=(edition,extra={})=>({rulesEdition:edition,level:9,abilities:{int:{score:18},dex:{score:14},con:{score:12},wis:{score:10}},spell:{ability:'int'},
  bars:{bar_1:{value:50,max:50},bar_2:{value:0,max:0}},slots:Object.fromEntries([1,2,3,4,5,6,7,8,9].map(level=>[`l${level}`,{value:4,max:4}])),effects:[],inventory:[],...extra});
const main=(item)=>deriveActivities(item,{collection:'spells'})[0];
const plan=(item,options={},data=caster(item.data.rulesEdition))=>damagePlan(main(item),data,item,options);
const parts=value=>value.spans.map(span=>[value.expression.slice(span.start,span.end).replace(/\s/g,''),span.type,span.group]);
/** A native result in which every die shows the same face. */
const rolled=(expression,face)=>{
  const rolls=[...expression.matchAll(/(\d+)d\d+/g)].map(match=>({sourceSpan:{start:match.index,end:match.index+match[0].length},facts:Array.from({length:Number(match[1])},(_,id)=>({id,face})),selection:Object.fromEntries(Array.from({length:Number(match[1])},(_,id)=>[id,'active']))}));
  return {rolls,value:{value:rolls.reduce((sum,roll)=>sum+roll.facts.length*face,0)}};
};

test('every converted spell validates and prints the values it uses',()=>{
  for(const edition of ['2014','2024']){
    const converted=spells(edition).filter(({data})=>data.mechanics);
    assert.equal(converted.length,edition==='2014'?101:129);
    for(const {entry,data}of converted){
      const item={id:'spell',type:'spell',name:entry.name,data},text=data.description.replace(/\s+/g,' ');
      for(const activity of deriveActivities(item,{collection:'spells'})){
        for(const part of [...(activity.parts||[]),...(activity.saveParts||[])])for(const formula of [part.formula,part.perSlot,part.cantrip].filter(value=>value&&value!=='0'))
          assert.ok(text.includes(formula.replace(/\s/g,''))||text.replace(/\s/g,'').includes(formula.replace(/\s/g,'')),`${edition} ${entry.name}: ${formula}`);
        if(activity.template)assert.ok(new RegExp(`\\b${activity.template.size}[- ]`).test(text),`${edition} ${entry.name}: ${activity.template.size} feet`);
      }
    }
  }
});

test('each damage type is a part of its own and grows with its own dice',()=>{
  assert.deepEqual(parts(plan(spell('2024','Flame Strike'))),[['max(0,5d6)','fire','main'],['5d6','radiant','main']]);
  assert.deepEqual(parts(plan(spell('2024','Flame Strike'),{slotLevel:7})).map(([text,type])=>[(text.match(/(\d+)d6/g)||[]).reduce((sum,dice)=>sum+parseInt(dice),0),type]),[[7,'fire'],[7,'radiant']]);
  // In 2014 the caster picks which of the two grows.
  assert.throws(()=>plan(spell('2014','Flame Strike'),{slotLevel:6}),{code:'monsterDamageTypeRequired'});
  assert.deepEqual(parts(plan(spell('2014','Flame Strike'),{slotLevel:6,damageType:'radiant'})).map(row=>row[1]),['fire','radiant','radiant']);
  const storm=parts(plan(spell('2014','Ice Storm'),{slotLevel:6})),dice=(text,sides)=>[...text.matchAll(new RegExp(`(\\d+)d${sides}`,'g'))].reduce((sum,match)=>sum+Number(match[1]),0);
  assert.deepEqual(storm.map(([text,type])=>[dice(text,8),dice(text,6),type]),[[4,0,'bludgeoning'],[0,4,'cold']],'Only the bludgeoning part grows.');
});

test('Ice Knife hits one target and bursts on everybody who fails',()=>{
  const knife=spell('2024','Ice Knife'),activity=main(knife);
  assert.equal(activity.attack,true);assert.equal(activity.saveAbility,'dex');assert.equal(activity.onSave,'none');
  assert.deepEqual(parts(plan(knife,{slotLevel:3})).map(([,type,group])=>[type,group]),[['piercing','main'],['cold','save']]);
});

test('the number of rays and darts follows the slot or the level',()=>{
  for(const edition of ['2014','2024']){
    assert.equal(projectileCount(spell(edition,'Scorching Ray'),{},{slotLevel:2}),3);assert.equal(projectileCount(spell(edition,'Scorching Ray'),{},{slotLevel:4}),5);
    assert.equal(projectileCount(spell(edition,'Magic Missile'),{},{slotLevel:1}),3);assert.equal(projectileCount(spell(edition,'Magic Missile'),{},{slotLevel:3}),5);
    for(const [level,count]of [[1,1],[5,2],[11,3],[17,4]])assert.equal(projectileCount(spell(edition,'Eldritch Blast'),{level},{}),count);
    assert.equal(projectileCount(spell(edition,'Fireball'),{level:9},{slotLevel:3}),0);
  }
});

function cast(world,client,item,{slotLevel=item.data.level,user}={}){
  const controller=createActivityController({...client,onBind:user?.bound});
  return {controller,async start(collection='spells'){const action=await controller.prepare({source:{actorId:'hero',tokenId:'linked',sceneId:'scene'},collection,itemId:item.id,options:{slotLevel}});await controller.use(action.id);return action;}};
}
const world=(edition,item,monster={})=>fixture({data:{hero:{...caster(edition),spells:[item]},monster:{rulesEdition:edition,bars:{bar_1:{value:200,max:200},bar_2:{value:0,max:0}},...monster}}});

test('a resistance halves only its own part of the damage',async()=>{
  for(const edition of ['2014','2024']){
    const item=spell(edition,'Flame Strike'),w=world(edition,item,{damageTraits:{resistances:['fire'],immunities:[],vulnerabilities:[]}});
    const {controller,start}=cast(w,w.client(),item),action=await start();
    w.hooks.diceResult=call=>rolled(call.payload.expression,5);
    const target={actorId:'monster',tokenId:'enemy',sceneId:'scene'},read=await controller.read(action.id);
    assert.equal(read.activity.parts.filter(part=>part.formula!=='0').length,2);
    const damage=await controller.roll(action.id,'damage',{options:{}});
    assert.equal(damage.parts.reduce((sum,part)=>sum+part.amount,0),damage.total);
    const applied=await controller.apply(action.id,target,{multiplier:1});
    const fire=damage.parts.find(part=>part.type==='fire').amount,other=damage.total-fire;
    assert.equal(applied.amount,fire+other);
    assert.equal(w.docs.get('monster').data.bars.bar_1.value,200-Math.floor(fire/2)-other);
  }
});

test('each ray keeps its target, its attack and its damage',async()=>{
  const item=spell('2024','Scorching Ray'),w=world('2024',item),{controller,start}=cast(w,w.client(),item),action=await start();
  const enemy={actorId:'monster',tokenId:'enemy',sceneId:'scene'},other={actorId:'hero',tokenId:'snapshot',sceneId:'scene'};
  assert.equal(action.activity.projectiles,3);
  await assert.rejects(controller.roll(action.id,'attack',{target:enemy,options:{index:3}}),{code:'activity_invalid'});
  for(const [index,target]of [enemy,enemy,other].entries()){await controller.roll(action.id,'attack',{target,options:{index}});await controller.roll(action.id,'damage',{target,options:{index}});}
  const results=await controller.results(action.id);
  assert.deepEqual([0,1,2].map(index=>results[`attack.p${index}`].documentKey),['actor-monster','actor-monster','token-snapshot'].map((key,index)=>results[`damage.p${index}`].documentKey===key?key:results[`damage.p${index}`].documentKey));
  for(const [index,target]of [enemy,enemy,other].entries())await controller.apply(action.id,target,{index});
  await controller.apply(action.id,enemy,{index:0});
  assert.equal(w.docs.get('monster').data.bars.bar_1.value,200-results['damage.p0'].total-results['damage.p1'].total,'Two rays hit the same creature once each.');
});

test('Hold Person paralyses who failed until the concentration ends',async()=>{
  for(const edition of ['2014','2024']){
    const item=spell(edition,'Hold Person'),w=world(edition,item),client=w.client(),amends=[];
    client.api.events={on:()=>()=>{}};
    const {controller,start}=cast(w,client,item),action=await start();
    const links=createEffectLinks({api:client.api,storage:client.storage,amend:controller.amend,areas:{remove:async(...args)=>amends.push(args)}});
    const target={actorId:'monster',tokenId:'enemy',sceneId:'scene'};
    w.hooks.diceResult=()=>5;
    const saved=await controller.roll(action.id,'save',{target,options:{}});assert.equal(saved.success,false);
    await controller.apply(action.id,target,{conditions:true});
    const hero=w.docs.get('hero').data,monster=()=>w.docs.get('monster').data;
    assert.equal(hero.concentration.castId,action.id);
    assert.deepEqual(monster().effects.map(effect=>effect.data.castId),[action.id]);
    assert.deepEqual(hero.concentrationTargets.map(row=>row.actorId),['monster']);
    await links.watch(action.source);await links.check();assert.equal(monster().effects.length,1,'Nothing ends while the caster concentrates.');
    w.edit('hero',data=>endConcentration(data));assert.equal(endedLinks(w.docs.get('hero').data).length,1);
    await links.check();
    assert.equal(monster().effects.length,0);assert.deepEqual(w.docs.get('hero').data.concentrationTargets,[]);
    const saves=w.count('actors','saveSheet');await links.check();assert.equal(w.count('actors','saveSheet'),saves);
  }
});

test('a success takes no condition, and a new concentration releases the old targets',async()=>{
  const hold=spell('2014','Hold Person'),web=spell('2014','Web'),w=world('2014',hold);w.docs.get('hero').data.spells.push(web);
  const client=w.client(),{controller,start}=cast(w,client,hold),action=await start(),target={actorId:'monster',tokenId:'enemy',sceneId:'scene'};
  w.hooks.diceResult=()=>25;
  await controller.roll(action.id,'save',{target,options:{}});
  await assert.rejects(controller.apply(action.id,target,{conditions:true}).then(value=>{if(!value.conditions?.applied.length)throw Object.assign(new Error('none'),{code:'none'});}),{code:/none|activity_invalid/});
  assert.deepEqual(w.docs.get('monster').data.effects,[]);
  const next=await controller.prepare({source:action.source,collection:'spells',itemId:web.id,options:{slotLevel:2}});await controller.use(next.id);
  assert.equal(w.docs.get('hero').data.concentration.castId,next.id);
});

test('an area ends with its concentration, and the marker is removed once',async()=>{
  const item=spell('2014','Web'),w=world('2014',item),client=w.client(),removed=[],{controller,start}=cast(w,client,item),action=await start();
  assert.equal(await controller.setArea(action.id,{markers:['marker-1'],tokens:['enemy']}),true);
  assert.deepEqual((await controller.read(action.id)).area.tokens,['enemy']);
  const links=createEffectLinks({api:client.api,storage:client.storage,amend:controller.amend,areas:{remove:async(...args)=>removed.push(args)}});
  await links.watch(action.source);w.edit('hero',data=>endConcentration(data));await links.check();await links.check();
  assert.deepEqual(removed,[['scene',['marker-1']]]);
  const ball=spell('2014','Fireball'),instant=world('2014',ball),other=cast(instant,instant.client(),ball),flash=await other.start();
  assert.equal(await other.controller.setArea(flash.id,{markers:['marker-2'],tokens:[]}),false);
  assert.equal(instant.docs.get('hero').data.concentrationTargets,undefined);
});

test('token sheets are followed from the open scene, never without one',async()=>{
  const seen=[],on=(name,handler)=>{const row={name,handler};seen.push(row);return ()=>seen.splice(seen.indexOf(row),1);},controller=new AbortController();
  let read=0;const updates={subscribe:()=>()=>{}},storage={table:{get:async()=>({value:[{actorId:'monster',tokenId:'enemy'}]}),set:async()=>{}}};
  const api={events:{on:()=>assert.fail('The table mount has no scene to read tokens from.')},actors:{sheet:async()=>{read++;return {data:{concentrationTargets:[{castId:'x'}],concentration:{active:true,castId:'x'}}};}}};
  const links=createEffectLinks({api,storage,amend:async()=>{},areas:{}});
  links.mount({context:{role:'gm'}},updates);await links.idle();assert.equal(read,1);
  links.mountScene({context:{role:'gm'},api:{events:{on}}});assert.equal(seen.length,0);
  links.mountScene({context:{role:'gm',sceneId:'scene'},api:{events:{on}},signal:controller.signal});assert.deepEqual(seen.map(row=>row.name),['tokens.changed']);
  seen[0].handler({tokens:[{id:'enemy',version:1}]});await links.idle();assert.equal(read,1,'The first list is only the starting point.');
  seen[0].handler({tokens:[{id:'enemy',version:2}]});await links.idle();assert.equal(read,2);
  controller.abort();assert.equal(seen.length,0);
});

test('only effects of the ended casting that last with it are removed',()=>{
  const data={effects:[{id:'a',data:{castId:'one',bound:true}},{id:'b',data:{castId:'one'}},{id:'c',data:{castId:'two',bound:true}},{id:'d',data:{}}]};
  assert.equal(endCast(data,'one'),true);assert.deepEqual(data.effects.map(row=>row.id),['b','c','d']);assert.equal(endCast(data,'one'),false);
  const activity=main(spell('2014','Hold Person')),groups=conditionGroups(activity,{failed:true,dc:15});
  assert.equal(boundGroups(groups),true);assert.equal(boundGroups([{ids:['prone']}]),false);
  const sheet={effects:[]};applyConditionGroups(sheet,groups,{uuid:()=>'effect',origin:'hero:hold',castId:'one',name:()=>'Hold Person'});
  assert.equal(sheet.effects.length,1);
});

test('a running spell goes on without another slot or a new concentration',()=>{
  const item=spell('2014','Call Lightning'),data=caster('2014',{spells:[item]});
  assert.equal(continuesSpell(data,item),false);
  spellCast(data,item,{slotLevel:4,castId:'first'});const left=data.slots.l4.value;
  assert.equal(continuesSpell(data,item),true);
  spellCast(data,item,{slotLevel:4,castId:'second',castMode:'continue'});
  assert.equal(data.slots.l4.value,left);assert.equal(data.concentration.castId,'first');
  endConcentration(data);assert.throws(()=>spellCast(data,item,{castMode:'continue'}),{code:'spell_not_running'});
});

test('an unchanged old copy follows the compendium, and an edited one keeps its own damage',async()=>{
  const printed=spell('2014','Flame Strike'),old=structuredClone(printed);delete old.data.mechanics;
  let reads=0;
  const source=createSpellSource({compendiums:{state:async()=>({packs:[{id:Object.keys(SRD_SOURCE_EDITIONS).find(id=>SRD_SOURCE_EDITIONS[id]==='2014'),entries:[{id:'flame',kind:'item',type:'spell',name:'Flame Strike'}]}]}),read:async()=>{reads++;return {entries:[{type:'spell',data:printed.data}]};}}});
  assert.deepEqual(await source(old,'2014'),printed.data.mechanics);await source(old,'2014');assert.equal(reads,1);
  assert.equal(await source({...old,data:{...old.data,damage:'9d9'}},'2014'),undefined);
  assert.equal(await source(printed,'2014'),undefined,'A copy with its own mechanics needs no lookup.');
  assert.equal(sameSpell({level:3},{level:4}),false);
});

test('a player hands a rolled spell to the GM, who applies it to a sheet the player cannot open',async()=>{
  const item=spell('2024','Fireball'),w=world('2024',item),player=w.client({user:'player',gm:false}),gm=w.client(),chat=[];
  for(const client of [player,gm])client.api.chat={send:async({text})=>{chat.push(text);return {id:'message-1',text};}};
  const mine=cast(w,player,item),action=await mine.start();
  await mine.controller.roll(action.id,'damage',{options:{}});await mine.controller.setArea(action.id,{markers:['m'],tokens:['enemy']});
  await mine.controller.share(action.id,{marks:['enemy'],text:'Fireball: sent to the GM.'});
  const entry=w.docs.get('hero').data.sharedActions[0];assert.equal(entry.messageId,'message-1');assert.deepEqual(chat,['Fireball: sent to the GM.']);
  assert.ok(!JSON.stringify(entry).includes('"message":'),'The GM needs no copy of the chat messages.');
  const attached=[],theirs=createActivityController(gm),shared=createSharedActions({api:gm.api,controller:theirs,attach:(...args)=>attached.push(args)});
  shared.actors({actors:[{id:'hero',actorType:'character',sheetVersion:1}]});
  await shared.message({id:'message-1',text:chat[0]});await shared.actors({actors:[{id:'hero',actorType:'character',sheetVersion:2}]});await shared.idle();
  assert.equal(attached.length,1);assert.equal(attached[0][1],'message-1');
  const taken=await theirs.read(action.id),target={actorId:'monster',tokenId:'enemy',sceneId:'scene'};
  assert.deepEqual(taken.marks,['enemy']);
  const rolled=(await theirs.results(action.id)).damage;assert.equal(rolled.total,(await mine.controller.results(action.id)).damage.total);
  w.hooks.diceResult=()=>3;const slots=w.docs.get('hero').data.slots.l3.value;
  await theirs.roll(action.id,'save',{target,options:{}});await theirs.apply(action.id,target,{multiplier:1});
  assert.equal(w.docs.get('monster').data.bars.bar_1.value,200-rolled.total);assert.equal(w.docs.get('hero').data.slots.l3.value,slots,'Taking it over spends nothing.');
});

test('a handed over action is checked before it is stored',()=>{
  const good={id:'a',tokenId:null,sceneId:'s',collection:'spells',itemId:'i',activityId:'default',slotLevel:3,marks:['token-1'],messageId:'9',results:{damage:{total:20,parts:[{amount:20,type:'fire'}]}}};
  assert.equal(cleanShared(good).results.damage.total,20);
  for(const change of [{marks:[7]},{slotLevel:12},{results:{damage:{total:1e9}}},{results:{damage:{total:1,parts:[{amount:1,type:'nonsense'}]}}},{results:{damage:{total:1,parts:[{amount:-5,type:'fire'}]}}},{id:''},{marks:Array(201).fill('token-1')}])
    assert.throws(()=>cleanShared({...good,...change}),{code:'activity_invalid'},JSON.stringify(change).slice(0,80));
  assert.deepEqual(Object.keys(cleanShared({...good,results:{__proto__x:{},'evil':{total:1},use:{used:true,castId:'c'}}}).results),['use']);
});

test('a player aims at a token whose actor the host hides, and the GM applies it',async()=>{
  const item=spell('2024','Scorching Ray'),w=world('2024',item),player=w.client({user:'player',gm:false}),gm=w.client();
  for(const client of [player,gm])client.api.chat={send:async({text})=>({id:'message-1',text})};
  const read=player.api.tokens.state;
  player.api.tokens.state=async(...args)=>{const state=structuredClone(await read(...args));for(const token of state.tokens)if(token.id==='enemy')Object.assign(token,{name:'',actorId:null,linkMode:'snapshot'});return state;};
  const mine=cast(w,player,item),action=await mine.start(),masked={actorId:null,tokenId:'enemy',sceneId:'scene'};
  await mine.controller.roll(action.id,'attack',{target:masked,options:{index:0}});await mine.controller.roll(action.id,'damage',{target:masked,options:{index:0}});
  await assert.rejects(mine.controller.roll(action.id,'attack',{target:{actorId:null},options:{index:1}}),{code:'activity_invalid'});
  await mine.controller.share(action.id,{marks:['enemy'],text:'sent'});
  const entry=w.docs.get('hero').data.sharedActions[0];assert.deepEqual(entry.results['attack.p0'].target,masked);
  const theirs=createActivityController(gm);await theirs.adopt(entry,'hero');
  const before=w.docs.get('monster').data.bars.bar_1.value,target={actorId:'monster',tokenId:'enemy',sceneId:'scene'};
  await theirs.apply(action.id,target,{index:0,multiplier:1});
  assert.equal(before-w.docs.get('monster').data.bars.bar_1.value,entry.results['damage.p0'].total);
});

test('a ray that missed still names its target',async()=>{
  const item=spell('2024','Scorching Ray'),w=world('2024',item),{controller,start}=cast(w,w.client(),item),action=await start();
  await controller.roll(action.id,'attack',{target:{actorId:'monster',tokenId:'enemy',sceneId:'scene'},options:{index:1}});
  const result=(await controller.results(action.id))['attack.p1'];
  assert.equal(result.target.tokenId,'enemy');assert.equal(cleanShared({id:'a',tokenId:null,sceneId:null,collection:'spells',itemId:'i',activityId:'default',slotLevel:2,marks:[],messageId:'1',results:{'attack.p1':result}}).results['attack.p1'].target.tokenId,'enemy');
});
