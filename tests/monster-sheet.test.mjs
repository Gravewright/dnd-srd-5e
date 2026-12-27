import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONDITIONS,DAMAGE_TYPES,derive} from '../rules.js';
import {blockValues,passiveSkill,paragraphs,readingBlocks} from '../sheet-data.js';
import {abilitiesText,alignmentText,castingText,categoryText,creatureText,durationText,languagesText,rangeText} from '../srd-text.js';
import {measures,plainName,printedArea,printedEntries,printedRows,spokenLanguages,SENSES,SPEEDS} from '../monster-text.js';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
const schema=read('schemas/monster.schema.json');
const books=['2014','2024'].flatMap(edition=>read(`compendiums/monsters-${edition}.json`).packs.flatMap(pack=>pack.entries).map(entry=>({edition,name:entry.name,data:entry.data})));
const monster=(edition,name)=>structuredClone(books.find(entry=>entry.edition===edition&&entry.name===name).data);
const letters=text=>String(text||'').replace(/[^A-Za-z0-9]/g,'');

test('every word printed in a stat block is in a row or behind a button, once',()=>{
  for(const {edition,name,data}of books){
    const {rows}=printedRows(data),stored=[...data.attacks,...data.monsterActions];
    assert.ok(rows.every(row=>row.name&&row.text),`${edition} ${name}: nothing is left without a name`);
    for(const [key,group]of [['traits','trait'],['actions_text','action'],['legendary','legendary']]){
      const {intro,entries}=printedEntries(data[key],group),printed=String(data[key]||'').replace(/^(?:Actions|Bonus Actions|Reactions|Legendary Actions)$/gm,'');
      assert.equal(letters(intro)+entries.map(entry=>letters(entry.name)+letters(entry.text)).join(''),letters(printed),`${edition} ${name}: ${key} keeps every letter in order`);
      for(const entry of entries){
        const shown=rows.filter(row=>row.group===entry.group&&row.name===entry.name).length,buttons=stored.filter(item=>plainName(item.name)===plainName(entry.name)&&(item.type==='weapon'||item.data.group===entry.group)).length;
        assert.ok(shown+buttons>=1&&!(shown&&buttons),`${edition} ${name}: ${entry.name}`);
      }
    }
  }
});

test('text an owner wrote without names stays visible',()=>{
  const {rows}=printedRows({traits:'glows in the dark and hums.',actions_text:'',legendary:'',attacks:[],monsterActions:[]});
  assert.deepEqual(rows,[{id:'text:trait',group:'trait',name:'',text:'glows in the dark and hums.'}]);
});

test('a removed action returns as text',()=>{
  const data=monster('2024','Adult Red Dragon');data.monsterActions=data.monsterActions.filter(item=>!item.name.startsWith('Fire Breath'));
  assert.ok(printedRows(data).rows.some(row=>row.group==='action'&&plainName(row.name)==='Fire Breath'));
});

test('the numbers of a row are the numbers printed in its own text',()=>{
  let hits=0,harms=0;
  for(const {edition,name,data}of books){
    const d=derive(structuredClone(data),'monster',schema,edition);
    for(const item of [...d.attacks,...d.monsterActions]){
      const text=item.data.description.replace(/[–−]/g,'-').replace(/\s/g,''),{hit,damage}=blockValues(d,item),label=`${edition} ${name}: ${item.name}`;
      if(hit?.kind==='attack'){hits++;assert.ok(text.includes(`${hit.value<0?'':'+'}${hit.value}`),label);}
      else if(hit){hits++;assert.ok(text.includes(`DC${hit.dc}`)&&hit.abilities.length,label);}
      for(const part of damage){harms++;assert.ok(text.includes(part.formula.replace(/\s/g,'')),`${label} ${part.formula}`);if(part.type)assert.match(text,new RegExp(part.type,'i'),label);}
      const area=printedArea(item.data.description);if(area)assert.match(item.data.description.replace(/\s+/g,' '),new RegExp(`\\b${area.feet}[- ]f(?:oo|ee)t`),label);
    }
  }
  assert.ok(hits>1200&&harms>1000,`${hits} ${harms}`);
});

test('areas and reach come from the effect, not from any distance in the text',()=>{
  const area=(edition,name,action)=>printedArea(monster(edition,name).monsterActions.find(item=>plainName(item.name)===action).data.description);
  assert.deepEqual(area('2014','Adult Red Dragon','Fire Breath'),{shape:'cone',feet:60});
  assert.deepEqual(area('2024','Adult Black Dragon','Acid Breath'),{shape:'line',feet:60});
  assert.deepEqual(area('2014','Behir','Lightning Breath'),{shape:'line',feet:20});
  assert.deepEqual(area('2024','Planetar','Holy Burst'),{shape:'sphere',feet:20});
  assert.deepEqual(area('2014','Lich','Frightening Gaze'),{shape:null,feet:10});
  assert.equal(area('2014','Rust Monster','Antennae'),null);
  assert.equal(area('2024','Kraken','Swallow'),null);
});

test('speed, senses, languages and passive Perception read as printed',()=>{
  assert.deepEqual(measures('walk 40 ft., fly 80 ft. (hover)',SPEEDS,'walk'),[{kind:'walk',feet:40,note:''},{kind:'fly',feet:80,note:'(hover)'}]);
  assert.deepEqual(measures('blindsight 60 ft., sees in smoke',SENSES),[{kind:'blindsight',feet:60,note:''},{text:'sees in smoke'}]);
  assert.deepEqual(spokenLanguages('common, custom 5 other languages, ALL '),['common','5 other languages','All']);
  for(const {edition,name,data}of books){
    const d=derive(structuredClone(data),'monster',schema,edition),printed=/passive\s+Perception\s+(\d+)/i.exec(data.description);
    if(printed)assert.equal(passiveSkill(d,'perception'),Number(printed[1]),`${edition} ${name}`);
  }
});

test('lines broken by the page column join again beside a longer line',()=>{
  const last='Using a Higher-Level Spell Slot. The damage increases by 1d6 for each spell slot level above 3.';
  assert.deepEqual(paragraphs(`A bright streak flashes to a point you\nchoose within range and blossoms in a\n20-foot-radius Sphere.\n${last}`),['A bright streak flashes to a point you choose within range and blossoms in a 20-foot-radius Sphere.',last]);
  assert.deepEqual(paragraphs('The dragon casts one of these spells\nAt Will: Command\n1/Day Each: Fireball'),['The dragon casts one of these spells','At Will: Command','1/Day Each: Fireball']);
});

test('printed SRD values read in each language and an unknown one stays as written',()=>{
  for(const locale of ['en','pt-BR','es']){
    const messages=read(`locales/${locale}.json`),t=(key,values={})=>{assert.ok(messages[key],`${locale} ${key}`);return messages[key].replace(/\{(\w+)\}/g,(_,name)=>values[name]);};
    const odd=new Set();for(const {data}of books){if(creatureText(t,data.type)===data.type)odd.add(data.type);if(data.alignment&&alignmentText(t,data.alignment)===data.alignment&&locale==='es')odd.add(data.alignment);}
    if(locale==='es')assert.deepEqual([...odd].filter(value=>!/^Neutral$/.test(value)),['Neutral Good Evil(50%) or Neutral Evil(50%)']);
    for(const edition of ['2014','2024'])for(const {type,name,data}of read(`compendiums/${edition}.json`).packs.flatMap(pack=>pack.entries))if(type==='spell'){
      const duration=durationText(t,data.duration),casting=castingText(t,data);assert.ok(duration&&casting,name);
      if(locale==='pt-BR'){assert.doesNotMatch(duration,/\b(?:up to|hours?|minutes?|rounds?|days|Until|Instantaneous)\b/,`${name} ${duration}`);assert.doesNotMatch(casting,/^(?:1 )?(?:action|bonus|reaction|\d+ (?:minutes|hours?))\b/i,`${name} ${casting}`);}
    }
  }
  const t=(key,values={})=>read('locales/pt-BR.json')[key].replace(/\{(\w+)\}/g,(_,name)=>values[name]);
  assert.equal(durationText(t,'Concentration, up to 1 minute'),'Concentração, até 1 minuto');
  assert.equal(castingText(t,{casting_time:'1 reaction, which you take when you',description:'Casting Time: 1 reaction, which you take when you\nare hit by an attack\nRange: Self'}),'Reação, when you are hit by an attack');
  assert.equal(rangeText(t,'20/60 ft.'),'20/60 pés');assert.equal(rangeText(t,'1 mile'),'1 milha');assert.equal(rangeText(t,'500 miles'),'500 milhas');assert.equal(rangeText(t,'Self (60--foot cone)'),'Pessoal (cone de 60 pés)');assert.equal(rangeText(t,'Sight'),'À vista');assert.equal(rangeText(t,'near the altar'),'near the altar');assert.equal(creatureText(t,'Beast (swarm)'),'Fera (swarm)');assert.equal(creatureText(t,'homebrew thing'),'homebrew thing');
});

test('languages, item categories and abilities follow the reader and keep names the SRD gives',()=>{
  const messages=read('locales/pt-BR.json'),t=(key,values={})=>messages[key].replace(/\{(\w+)\}/g,(_,name)=>values[name]),line=text=>languagesText(t,spokenLanguages(text));
  assert.equal(line('common, custom 5 other languages'),'Comum, mais 5 idiomas');
  assert.equal(line(' any one language (usually Common)'),'Qualquer idioma (em geral, Comum)');
  assert.equal(line(" understands Abyssal, Celestial, Infernal, and Primordial but can't speak"),'Entende Abissal, Celestial, Infernal, Primordial, mas não fala');
  assert.equal(line('abyssal Telepathy 120 ft.'),'Abissal, Telepatia 120 pés');
  assert.equal(line('goblin Worg'),'goblin Worg');assert.equal(line(''),'');
  for(const {name,data}of books)assert.doesNotMatch(line(data.languages),/\b(?:languages|life|speak them|creator)\b/i,`${name}: ${data.languages}`);
  assert.equal(categoryText(t,'wondrous'),'Item maravilhoso');assert.equal(categoryText(t,'homebrew'),'homebrew');
  assert.equal(abilitiesText(t,'str, dex'),'Força, Destreza');assert.equal(abilitiesText(t,'luck'),'luck');
  for(const edition of ['2014','2024'])for(const {type,name,data}of read(`compendiums/${edition}.json`).packs.flatMap(pack=>pack.entries))if(type==='equipment'&&data.category)assert.notEqual(categoryText(t,data.category),data.category,name);
});

test('names the sheet builds from data exist in every language',()=>{
  const capital=value=>value[0].toUpperCase()+value.slice(1),keys=[...['tiny','small','medium','large','huge','gargantuan'].map(size=>'size'+capital(size)),...SPEEDS.filter(kind=>kind!=='walk').map(kind=>'movement'+capital(kind)),...SENSES.map(kind=>'sense'+capital(kind)),...DAMAGE_TYPES.map(type=>'damageType'+capital(type)),...CONDITIONS.map(id=>'condition'+capital(id)),...['cone','line','emanation','sphere','radius'].map(shape=>`sheet.area.${shape}`)];
  for(const locale of ['en','pt-BR','es']){const messages=read(`locales/${locale}.json`);assert.deepEqual(keys.filter(key=>!messages[key]),[],locale);}
});

test('reading text keeps its own lines and turns piped rows into tables',()=>{
  assert.deepEqual(paragraphs('A bright streak flashes to a\npoint you choose.'),['A bright streak flashes to a point you choose.']);
  const long='Skills: Choose two skills from Acrobatics, Animal Handling, Athletics, History, Insight and Survival';
  assert.deepEqual(paragraphs(`Tools: None\n${long}`),['Tools: None',long]);
  assert.deepEqual(readingBlocks('Level | Bonus\n\n1st | +2\n\nEnd.'),[{rows:[['Level','Bonus'],['1st','+2']]},{text:'End.'}]);
});
