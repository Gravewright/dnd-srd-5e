import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarize} from './support/monster-summary.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
/* Five reviewed examples and ten drawn stat blocks per edition, read line by
   line against SRD 5.1 and SRD 5.2.1. Change a line only with the PDF open. */
const expected=read('tests/support/monster-examples.json');
const books=Object.fromEntries(['2014','2024'].map(edition=>[edition,read(`compendiums/monsters-${edition}.json`).packs[0].entries]));

for(const [edition,monsters]of Object.entries(expected))for(const [name,lines]of Object.entries(monsters))test(`${name} (${edition}) does what its stat block prints`,()=>{
  assert.deepEqual(summarize(books[edition].find(entry=>entry.name===name).data),lines);
});

test('every die, DC and bonus of a stored action is printed in its own text',()=>{
  const squeeze=text=>text.replace(/[\s\u00ad]+/g,'').replace(/[−–‐]/g,'-');
  for(const [edition,entries]of Object.entries(books))for(const {name,data}of entries)for(const item of [...data.attacks,...data.monsterActions]){
    const text=squeeze(item.data.description),label=`${name} (${edition}): ${item.name}`;
    const values=[];
    const collect=(value,key)=>{
      if(Array.isArray(value))value.forEach(row=>collect(row,key));
      else if(value&&typeof value==='object')for(const [name,row]of Object.entries(value))collect(row,name);
      else if(key==='formula')values.push(value);
      else if(key==='saveDC'||key==='escapeDC')values.push(`DC${value}`);
    };
    collect(item.data.activities||[],'');
    if(data.attacks.includes(item)&&item.data.attack_bonus)values.push(`${item.data.attack_bonus>0?'+':''}${item.data.attack_bonus}`);
    for(const value of values)assert.ok(text.includes(squeeze(value)),`${label} prints ${value}`);
  }
});
