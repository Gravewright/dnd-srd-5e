import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {derive} from '../rules.js';
import {fittingColumns} from '../sheet-list.js';
import {actionKind,entryTags,textActionKind,rowValues,shortFormula,armorSources,weaponSources,skillSources,saveSources,initiativeSources,passiveSkill,carrying,spellRule,paragraphs,parseAmount,applyAmount,manualOrder,moveInOrder,favoriteKeys,toggleFavorite} from '../sheet-data.js';

const schema=JSON.parse(readFileSync(new URL('../schemas/character.schema.json',import.meta.url)));
const books=Object.fromEntries(['2014','2024'].map(edition=>[edition,JSON.parse(readFileSync(new URL(`../compendiums/${edition}.json`,import.meta.url))).packs.flatMap(pack=>pack.entries)]));
const book=(edition,name,type)=>{const found=books[edition].find(item=>item.name===name&&(!type||item.type===type));assert.ok(found,`${edition} ${name}`);return {...structuredClone(found),id:name.toLowerCase().replace(/\W+/g,'-')};};
const LIST={weapon:'weapons',spell:'spells',feature:'features',feat:'features'};
const make=(raw,edition='2014')=>derive({rulesEdition:edition,...raw},'character',schema,edition);
const total=rows=>rows.reduce((sum,row)=>sum+row.value,0);

test('every number on the sheet equals the sum of the sources it shows',()=>{
  for(const edition of ['2014','2024']){
    const d=make({level:5,acMode:'equipment',abilities:{str:{score:17},dex:{score:14},con:{score:16},wis:{score:12}},skills:{athletics:{prof:true},stealth:{prof:true,expert:true}},saves:{str:{prof:true}},
      equipment:[{...book(edition,'Chain Mail','armor'),equipped:true},{...book(edition,'Shield','armor'),equipped:true}],weapons:[{...book(edition,'Longsword','weapon'),equipped:true}],
      effects:[{id:'ring',name:'Ring',type:'effect',data:{modifiers:[{target:'ac',operation:'add',value:1},{target:'roll.save',operation:'add',value:1}]}}]},edition);
    assert.equal(total(armorSources(d)),d.effective_ac,`${edition} AC`);assert(armorSources(d).some(row=>row.name==='Ring'));
    assert.equal(total(weaponSources(d,d.weapons[0])),rowValues(d,d.weapons[0],'weapons').hit.value,`${edition} attack`);
    for(const skill of Object.keys(d.skills))assert.equal(total(skillSources(d,skill)),d.skills[skill].bonus,`${edition} ${skill}`);
    for(const ability of Object.keys(d.saves))assert.equal(total(saveSources(d,ability)),d.saves[ability].bonus,`${edition} ${ability}`);
    assert.equal(total(initiativeSources(d)),d.initBonus);
    assert.equal(passiveSkill(d,'athletics'),10+d.skills.athletics.bonus);
  }
});

test('rows of every compendium entry can be classified and valued in both editions',()=>{
  for(const [edition,entries] of Object.entries(books)){
    const d=make({level:5},edition);
    for(const entry of entries){
      const path=LIST[entry.type]||'inventory',kind=actionKind({...entry,equipped:true},path,edition);
      assert([null,'action','bonus','reaction','other'].includes(kind),`${edition} ${entry.name}`);
      entryTags(entry,path,edition);rowValues(d,entry,path);
    }
  }
});

test('actions come from the entry itself; what the text does not say goes to the other group',()=>{
  const kind=(edition,name,type)=>{const entry={...book(edition,name,type),equipped:true};return actionKind(entry,LIST[entry.type]||'inventory',edition);};
  assert.equal(kind('2014','Longsword','weapon'),'action');
  assert.equal(kind('2014','Healing Word','spell'),'bonus');assert.equal(kind('2024','Shield','spell'),'reaction');
  assert.equal(kind('2014','Second Wind'),'bonus');const surge=book('2014','Action Surge');surge.data.uses={value:1,max:1};assert.equal(actionKind(surge,'features','2014'),'other');
  assert.equal(kind('2014','Potion of Healing'),'action');assert.equal(kind('2024','Potion of Healing'),'bonus');
  assert.equal(textActionKind('When you take the Attack action, you can shove the target.'),null);
});

test('formulas merge their flat numbers and typed amounts hurt, heal or set',()=>{
  assert.equal(shortFormula('1d8 + 2+1'),'1d8+3');assert.equal(shortFormula('1d6+(-1)'),'1d6-1');assert.equal(shortFormula('2d6+1d6'),'3d6');
  assert.equal(applyAmount(20,parseAmount('-7')),13);assert.equal(applyAmount(20,parseAmount('+5'),22),22);assert.equal(applyAmount(20,parseAmount('8')),8);assert.equal(applyAmount(3,parseAmount('−9')),0);
  for(const text of ['','abc','1.5','--2'])assert.equal(parseAmount(text),null,text);
});

test('manual order survives new entries and favorites accept only known keys',()=>{
  const rows=['a','b','c','d'].map(id=>({id}));
  assert.deepEqual(manualOrder(rows,['c','a']).map(row=>row.id),['c','a','b','d']);
  assert.deepEqual(moveInOrder(['a','b','c'],'a',null),['b','c','a']);assert.deepEqual(moveInOrder(['a','b','c'],'c','a'),['c','a','b']);assert.deepEqual(moveInOrder(['a'],'x','a'),['a']);
  assert.deepEqual(favoriteKeys({favorites:['item:one','item:one','skill:arcana','slot:pact','save:dex','slot:10','__proto__',4]}),['item:one','skill:arcana','slot:pact','save:dex']);
  assert.deepEqual(toggleFavorite({favorites:['item:one']},'item:one'),[]);assert.deepEqual(toggleFavorite({},'bad'),[]);
});

test('columns leave by importance and the name keeps its room',()=>{
  const columns=[{id:'hit',width:66,priority:4},{id:'damage',width:112,priority:3},{id:'range',width:70,priority:1},{id:'uses',width:44,priority:2}];
  assert.deepEqual(fittingColumns(columns,600,50),['hit','damage','range','uses']);
  assert.deepEqual(fittingColumns(columns,450,50),['hit','damage','uses']);
  assert.deepEqual(fittingColumns(columns,340,50),['hit','damage'],'a phone keeps the damage and wraps the name');
  assert.deepEqual(fittingColumns(columns,230,50),['hit']);assert.deepEqual(fittingColumns(columns,190,50),[]);
  assert.deepEqual(fittingColumns(columns,430,50,60),['hit','damage','range','uses'],'short names free the space');
});

test('carried weight follows Strength and the spell header is not repeated in the rule',()=>{
  const d=make({abilities:{str:{score:10}},inventory:[{id:'rope',name:'Rope',type:'equipment',quantity:2,data:{weight:10}}]});
  assert.deepEqual(carrying(d),{weight:20,capacity:150});
  const text=book('2014','Fireball','spell').data.description,rule=spellRule(text);assert(text.includes('Duration:'));assert(!rule.includes('Duration:'));assert(rule.startsWith('A bright streak'));
  assert.deepEqual(paragraphs('One line\nbroken here.\n\nSecond.'),['One line broken here.','Second.']);
});
