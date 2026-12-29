import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {derive,rollFormula,skillRank} from '../rules.js';
import {initiativeSources,skillSources} from '../sheet-data.js';
import {prepareInitiative} from '../combat-rules.js';

const schema=JSON.parse(fs.readFileSync(new URL('../schemas/character.schema.json',import.meta.url)));
const jack=(edition,enabled=true)=>({id:'jack',name:'Jack of All Trades',type:'feature',enabled,data:{identifier:'jack-of-all-trades',rulesEdition:edition}});
const hero=(edition,extra={})=>derive({rulesEdition:edition,level:9,abilities:{dex:{score:14}},skills:{stealth:{prof:true},acrobatics:{expert:true}},...extra},'character',schema,edition);

test('a skill marked by hand receives half of the proficiency bonus, rounded down',()=>{
  const d=hero('2014',{level:5,skills:{arcana:{half:true}}});
  assert.equal(d.prof,3);assert.equal(skillRank(d,'arcana'),'half');assert.equal(d.skills.arcana.bonus,1);
  assert.match(rollFormula({id:'roll.skill.arcana',formula:'1d20'},d),/^1d20 \+ 1$/);
  assert.deepEqual(skillSources(d,'arcana').find(row=>row.key==='halfProficient'||row.labelKey==='halfProficient')?.value,1);
  assert.equal(skillRank(d,'history'),'none');
});

test('Jack of All Trades reaches every untrained skill and leaves trained ones alone',()=>{
  for(const edition of ['2014','2024']){
    const plain=hero(edition),d=hero(edition,{features:[jack(edition)]});
    assert.deepEqual([d.skills.arcana.bonus,d.skills.stealth.bonus,d.skills.acrobatics.bonus],[2,6,10]);
    assert.deepEqual([plain.skills.arcana.bonus,plain.skills.stealth.bonus,plain.skills.acrobatics.bonus],[0,6,10]);
    assert.equal(d.passive_perception,12);
  }
});

test('only SRD 5.1 adds it to ability checks and initiative',()=>{
  const older=hero('2014',{features:[jack('2014')]}),newer=hero('2024',{features:[jack('2024')]});
  assert.deepEqual([older.initBonus,older.abilities.dex.checkBonus,newer.initBonus,newer.abilities.dex.checkBonus],[4,4,2,2]);
  const check={id:'roll.check.dex',formula:'1d20 + @sheet.abilities.dex.mod'};
  assert.equal(rollFormula(check,older),'1d20 + 2 + (2)');assert.equal(rollFormula(check,newer),'1d20 + 2');
  assert.equal(rollFormula({id:'roll.save.dex',formula:'1d20 + 2'},older),'1d20 + 2');
  assert.equal(initiativeSources(older).reduce((sum,row)=>sum+row.value,0),4);
  assert.equal(prepareInitiative('1d20 + @init',older).data.init,4);assert.equal(prepareInitiative('1d20 + @init',newer).data.init,2);
});

test('a feature switched off or of the other edition gives nothing',()=>{
  assert.equal(skillRank(hero('2014',{features:[jack('2014',false)]}),'arcana'),'none');
  assert.equal(skillRank(hero('2014',{features:[jack('2024')]}),'arcana'),'none');
});
