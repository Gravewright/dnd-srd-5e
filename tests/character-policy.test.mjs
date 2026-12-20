import test from 'node:test';
import assert from 'node:assert/strict';
import {isCharacterFieldEditable,isCharacterItemFieldEditable,canRemoveCharacterItem} from '../character-policy.js';
import {createTabs} from '../tabs.js';
import {get,set} from '../rules.js';

test('character field policy permits session state and narrative, never construction or whole-object replacement',()=>{
  for(const path of ['core.name','sheet.hp.value','sheet.hp.temp','sheet.bars.bar_1.value','sheet.xp','sheet.currency.gp','sheet.inspiration','sheet.exhaustion','sheet.conditions','sheet.death.fail','sheet.hitDicePools.10.value','sheet.slots.l9.value','sheet.pactSlots.value','sheet.resources.focus.value','sheet.resources.focus.spent','sheet.notes','sheet.traits.ideals','sheet.portraitFocus.x'])assert.equal(isCharacterFieldEditable(path),true,path);
  for(const path of ['sheet.level','sheet.hp.max','sheet.bars.bar_1.max','sheet.hpBaseMax','sheet.hpConModifier','sheet.abilities.str.score','sheet.saves.str.prof','sheet.skills.arcana.expert','sheet.prof','sheet.ac','sheet.speed','sheet.class','sheet.race','sheet.background','sheet.proficiencies','sheet.languages','sheet.rulesEdition','sheet.slots.l9.max','sheet.slots.l0.value','sheet.pactSlots.level','sheet.hitDicePools.0.die','sheet.hitDicePools.0.max','sheet.resources.focus.max','sheet.resources','sheet.resources.__proto__.value','sheet.advancementLedger','sheet.spells','core','sheet',undefined])assert.equal(isCharacterFieldEditable(path),false,String(path));
  for(const path of ['prepared','equipped','quantity','attuned','data.uses.value'])assert.equal(isCharacterItemFieldEditable(path),true,path);
  for(const path of ['data','name','data.damage','data.uses.max','data.activities'])assert.equal(isCharacterItemFieldEditable(path),false,path);
});

test('removal keeps parents and shared grants intact while allowing ordinary possessions',()=>{
  const data={inventory:[{id:'rope',type:'equipment'},{id:'linked',type:'equipment',advancementParentIds:['origin']}],features:[{id:'class',type:'class'},{id:'child',type:'feature'},{id:'parent',type:'feature'},{id:'old-origin',type:'race'}],spells:[{id:'spell',type:'spell'}],advancementLedger:{parents:{origin:{owned:['parent']}},grants:{child:{owners:['origin','other']}}}};
  for(const [path,id] of [['sheet.inventory','rope'],['spells','spell']])assert.equal(canRemoveCharacterItem(data,path,id),true);
  for(const [path,id] of [['sheet.inventory','linked'],['sheet.features','class'],['sheet.features','child'],['sheet.features','parent'],['sheet.features','old-origin'],['sheet.inventory','missing'],['__proto__','x']])assert.equal(canRemoveCharacterItem(data,path,id),false);
});

class Element {
  constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.classList={add(){}};this.validity={valid:true};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(key,value){this.attributes[key]=value;}
  getAttribute(key){return this.attributes[key];}
  get childElementCount(){return this.children.length;}
  querySelectorAll(selector){return this.children.flatMap(child=>[...(selector===child.tagName?[child]:[]),...child.querySelectorAll(selector)]);}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
}
function fixture(compendiumOnly=true){
  const doc={createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag)},calls=[];
  const data={inventory:[{id:'potion',name:'Potion',type:'consumable',quantity:3,data:{requiresAttunement:true}},{id:'granted',name:'Granted',type:'equipment',data:{},advancementParentIds:['origin']}],spells:[{id:'spell',name:'Practice spell',type:'spell',data:{level:1}}],features:[{id:'class',name:'Class',type:'class',data:{}}],slots:{l1:{value:1,max:2}},advancementLedger:{parents:{origin:{type:'class',owned:['class'],classLevel:1}}}};
  const view={canEdit:true},context={role:'gm'};
  const button=(label,action,disabled=false)=>{const node=doc.createElement('button');node.textContent=label;node.onclick=action;node.disabled=disabled;return node;};
  const changed=(path,value,options)=>{calls.push({path,value,options});set(data,path,value);};
  const field=(config,owner=data,callback=changed)=>{const wrap=doc.createElement('label'),input=doc.createElement(config.type==='textArea'?'textarea':'input');input.disabled=compendiumOnly&&!isCharacterFieldEditable(config.path);input.dataset.path=config.path;input.oninput=()=>callback(config.path,Number(input.value));wrap.append(input);return wrap;};
  const env={doc,t:key=>key,compendiumOnly,field,node:()=>doc.createElement('section'),button,iconButton:(label,icon,action,disabled)=>button(label,action,disabled),api:{i18n:{locale:'en',number:String}},context,roll(){},editEmbedded(){calls.push('edit');},flush(){},changed,draft:()=>data,view:()=>view,itemLayouts:{},layout:{body:{tabs:[]}},edition:()=> '2024',advancementParent:id=>Object.values(data.advancementLedger.parents).find(parent=>parent.owned.includes(id)),advanceClass(){calls.push('advance');},removeEntry(path,id){calls.push({remove:id});},useActivity(){calls.push('use');},dropError(error){throw error;}};
  return {doc,data,calls,view,context,render:createTabs(env)};
}
const entries=(kind,path)=>[{variant:kind,children:[{type:'itemList',path}]}];
function tree(nodes){const root=new Element('root');root.append(...nodes);return root;}

test('character inventory retains equip, attunement, quantity and consumption while guarding stale controls',()=>{
  const f=fixture(),root=tree(f.render('inventory',entries('inventory-list','sheet.inventory')));
  assert.equal(root.querySelectorAll('button').filter(button=>button.textContent==='edit').length,0);
  assert.equal(root.querySelectorAll('button').filter(button=>button.textContent==='remove').length,1,'Granted item cannot be removed');
  const potion=root.querySelectorAll('article').find(row=>row.dataset.entryId==='potion');
  const quantity=potion.querySelectorAll('input').find(input=>input.dataset.gw5EntryField==='quantity');quantity.value='5';quantity.oninput();assert.equal(f.data.inventory[0].quantity,5);
  const equipped=potion.querySelectorAll('input').find(input=>input.dataset.gw5EntryField==='equipped');equipped.checked=true;equipped.onchange();assert.equal(f.data.inventory[0].equipped,true);
  const attuned=potion.querySelectorAll('input').find(input=>input.dataset.gw5EntryField==='attuned');attuned.checked=true;attuned.onchange();assert.equal(f.data.inventory[0].attuned,true);
  potion.querySelectorAll('button').find(button=>button.textContent==='consumeItem').onclick();assert.equal(f.data.inventory[0].quantity,4);
  assert.ok(f.calls.every(call=>call.options?.internal===true));
  const before=structuredClone(f.data);f.view.canEdit=false;quantity.value='99';quantity.oninput();equipped.checked=false;equipped.onchange();attuned.checked=false;attuned.onchange();potion.querySelectorAll('button').find(button=>button.textContent==='remove').onclick();assert.deepEqual(f.data,before);assert.equal(f.calls.some(call=>call.remove),false);
});

test('spell slots and preparation stay operational but maxima and construction controls do not',()=>{
  const f=fixture(),root=tree(f.render('spells',entries('spellbook','sheet.spells')));
  assert.equal(root.querySelectorAll('button').some(button=>button.textContent==='configureSlots'),false);
  const prepared=root.querySelectorAll('input').find(input=>input.dataset.gw5EntryField==='prepared');prepared.checked=true;prepared.onchange();assert.equal(f.data.spells[0].prepared,true);
  const max=root.querySelectorAll('input').find(input=>input.dataset.path==='sheet.slots.l1.max');assert.equal(max.disabled,true);max.value='9';max.oninput();assert.equal(f.data.slots.l1.max,2);
  const available=root.querySelectorAll('input').find(input=>input.dataset.path==='sheet.slots.l1.value');available.value='0';available.oninput();assert.equal(f.data.slots.l1.value,0);
  const bio=tree(f.render('bio',entries('feature-list','sheet.features')));assert.equal(bio.querySelectorAll('button').some(button=>['edit','remove','classLevelShort'].includes(button.textContent)),false);
});

test('unrestricted sheets retain embedded editing and class configuration',()=>{
  const f=fixture(false),inventory=tree(f.render('inventory',entries('inventory-list','sheet.inventory')));
  inventory.querySelectorAll('button').find(button=>button.textContent==='edit').onclick();assert.ok(f.calls.includes('edit'));
  const spells=tree(f.render('spells',entries('spellbook','sheet.spells')));assert.ok(spells.querySelectorAll('button').some(button=>button.textContent==='configureSlots'));
  const bio=tree(f.render('bio',entries('feature-list','sheet.features')));bio.querySelectorAll('button').find(button=>button.textContent==='classLevelShort').onclick();assert.ok(f.calls.includes('advance'));
});

test('granted feature charges remain usable and active effects retain GM-only changes',()=>{
  const f=fixture();f.data.features.push({id:'power',name:'Practice power',type:'feature',advancementParentIds:['origin'],data:{uses:{value:2,max:3}}});
  const bio=tree(f.render('bio',entries('feature-list','sheet.features')));
  bio.querySelectorAll('button').find(button=>button.textContent==='useResource').onclick();
  assert.deepEqual(f.data.features[1].data,{uses:{value:1,max:3},usesSpent:2});
  f.data.effects=[{id:'effect',name:'Practice effect',type:'effect',enabled:true,data:{}}];f.context.role='player';
  const effects=tree(f.render('effects',entries('effects','sheet.effects'))),enabled=effects.querySelectorAll('input').find(input=>input.dataset.gw5EntryField==='enabled');
  assert.equal(enabled.disabled,true);enabled.checked=false;enabled.onchange();assert.equal(f.data.effects[0].enabled,true);
  assert.equal(effects.querySelectorAll('button').find(button=>button.textContent==='remove').disabled,true);
  f.context.role='gm';enabled.onchange();assert.equal(f.data.effects[0].enabled,false);
});
