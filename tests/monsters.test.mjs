import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {derive,weaponBonuses} from '../rules.js';
const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
const schema=read('schemas/monster.schema.json');
for(const [edition,count] of [['2014',317],['2024',330]]){
 const entries=read(`compendiums/monsters-${edition}.json`).packs[0].entries;
 test(`${edition}: all ${count} licensed monsters preserve official AC, HP and ability scores after sheet derivation`,()=>{
  assert.equal(entries.length,count);assert.equal(new Set(entries.map(e=>e.id)).size,count);
  for(const entry of entries){
   const d=entry.data,derived=derive(d,'monster',schema,edition);
   assert.equal(d.ac,Number(d.description.match(/(?:Armor Class|AC)\s+(\d+)/)[1]),entry.name);
   assert.equal(d.hp.max,Number(d.description.match(/(?:Hit Points|HP)\s+(\d+)/)[1]),entry.name);
   assert.equal(derived.effective_ac,d.ac,entry.name);assert.equal(derived.hp.max,d.hp.max,entry.name);
   for(const [ability,value] of Object.entries(d.abilities))assert.equal(derived.abilities[ability].score,value.score,entry.name);
   assert.equal(d.provenance.contentLicense,'CC-BY-4.0');assert.ok(d.provenance.officialPage);
   assert.doesNotMatch(d.description,/@UUID|\[\[|<script|System Reference Document/);
   for(const attack of d.attacks){
    const bonuses=weaponBonuses(derived,attack);
    assert.equal(bonuses.attackBonus,attack.data.attack_bonus,entry.name);
    assert.equal(bonuses.damageBonus,0,entry.name);
    // Swarm bites and webs print a flat number or no damage at all.
    assert.match(attack.data.damage,/^(?:\d+d\d+(?:[+-]\d+)?|\d+)?$/);
   }
  }
 });
 test(`${edition}: Aboleth retains edition-specific mechanics and full action descriptions`,()=>{
  const d=entries.find(e=>e.name==='Aboleth').data;
  assert.equal(d.hp.max,edition==='2014'?135:150);assert.equal(d.ac,17);
  assert.match(d.actions_text,edition==='2014'?/Enslave/:/Dominate Mind/);
  assert.ok(d.attacks.some(a=>a.name==='Tentacle'));
 });
}
test('direct PDF conversions include Giant Centipede and Giant Wasp without unlicensed YAML',()=>{
 const entries=read('compendiums/monsters-2024.json').packs[0].entries;
 for(const name of ['Giant Centipede','Giant Wasp']){
  const d=entries.find(e=>e.name===name).data;assert.match(d.provenance.adaptation,/Direct official PDF/);
  assert.ok(d.actions_text);assert.equal(d.init_misc,0);
 }
});
test('2014 stat blocks end with their own text, without the heading or paragraph the PDF prints next',()=>{
 const entries=new Map(read('compendiums/monsters-2014.json').packs[0].entries.map(entry=>[entry.name,entry.data]));
 for(const [name,data] of entries){
  assert.doesNotMatch(data.description,/--|\u2011|\u00ad/,name);
  for(const key of ['actions_text','legendary'])if(data[key])assert.match(data[key],/(?:[.)]|\)|[a-z*])$/,name);
 }
 assert.ok(entries.get('Goblin').actions_text.endsWith('piercing damage.'));
 assert.ok(entries.get('Aboleth').legendary.endsWith('the creature takes.'));
 assert.doesNotMatch(entries.get('Sea Hag').description,/Half-Dragon/);
 assert.doesNotMatch(entries.get('Swarm of Ravens').description,/Wasps/);
 assert.doesNotMatch(entries.get('Mage').actions_text,/Mages spend/);assert.match(entries.get('Mage').description,/Mages spend/);
});
const flat=text=>text.replace(/\s+/g,' ');
test('blocks split across PDF pages keep the official text and values',()=>{
 const text=(edition,name)=>flat(read(`compendiums/monsters-${edition}.json`).packs[0].entries.find(entry=>entry.name===name).data.description);
 for(const [edition,name,printed] of [
  ['2014','Magma Mephit','Innate Spellcasting (1/Day). The mephit can innately cast heat metal (spell save DC 10), requiring no material components. Its innate spellcasting ability is Charisma.'],
  ['2014','Chain Devil','If the creature can see the devil, it must succeed on a DC 14 Wisdom saving throw or be frightened until the end of its turn.'],
  ['2014','Drow','Hand Crossbow. Ranged Weapon Attack: +4 to hit, range 30/120 ft., one target. Hit: 5 (1d6 + 2) piercing damage, and the target must succeed on a DC 13 Constitution saving throw or be poisoned for 1 hour.'],
  ['2014','Giant Wasp','Sting. Melee Weapon Attack: +4 to hit, reach 5 ft., one creature. Hit: 5 (1d6 + 2) piercing damage, and the target must make a DC 11 Constitution saving throw, taking 10 (3d6) poison damage on a failed save, or half as much damage on a successful one.'],
  ['2014','Succubus/Incubus','The target must make a DC 15 Constitution saving throw against this magic, taking 32 (5d10 + 5) psychic damage on a failed save, or half as much damage on a successful one.'],
  ['2024','Bone Devil','Infernal Sting. Melee Attack Roll: +8, reach 10 ft. Hit: 15 (2d10 + 4) Piercing damage plus 18 (4d8) Poison damage, and the target has the Poisoned condition until the start of the devil’s next turn.'],
  ['2024','Invisible Stalker','Vortex. Constitution Saving Throw: DC 14, one Large or smaller creature in the stalker’s space. Failure: 7 (1d8 + 3) Thunder damage, and the target has the Grappled condition (escape DC 13).'],
 ])assert.ok(text(edition,name).includes(printed),name);
 for(const {name,data} of read('compendiums/monsters-2024.json').packs[0].entries)assert.doesNotMatch(data.traits,/MOD SAVE/,name);
});

test('every printed skill bonus of both editions is the one the sheet rolls',()=>{
  const names={'Animal Handling':'animal_handling','Sleight of Hand':'sleight_of_hand'};let checked=0,adjusted=0;
  for(const edition of ['2014','2024'])for(const entry of JSON.parse(readFileSync(new URL(`../compendiums/monsters-${edition}.json`,import.meta.url))).packs[0].entries){
    const line=entry.data.description.replace(/\s+/g,' ').replace(/[−–]/g,'-').match(/\bSkills ((?:[A-Z][a-z]+(?: of Hand| Handling)? [+-]\d+(?:, )?)+)/);if(!line)continue;
    const d=derive(structuredClone(entry.data),'monster',schema,edition);
    for(const [,name,bonus]of line[1].matchAll(/([A-Z][a-z]+(?: of Hand| Handling)?) ([+-]\d+)/g)){
      const skill=names[name]||name.toLowerCase();checked++;adjusted+=d.skills[skill].adjustment?1:0;
      assert.equal(d.skills[skill].bonus,Number(bonus),`${entry.name} (${edition}): ${name}`);
    }
  }
  assert.deepEqual([checked,adjusted],[810,10]);
});
