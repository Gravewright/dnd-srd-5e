import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {itemFieldDefinition} from '../item-editor.js';

const read=path=>JSON.parse(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'));
const locales=['en','pt-BR','es'];

test('descriptive item options use translated labels while ability links and mechanical tiers retain their order',()=>{
  const visit=(node,result=[])=>{
    if(node.type==='selectField'&&node.options)result.push(node);
    for(const child of node.children||[])visit(child,result);
    return result;
  };
  const alphabetical=new Set(['sheet.school','sheet.damage_type','sheet.category','sheet.subtype']);
  const nodes=readdirSync(new URL('../layouts/items/',import.meta.url)).flatMap(file=>visit(read(`layouts/items/${file}`).body));
  assert.ok(nodes.length>10);
  for(const locale of locales){
    const messages=read(`locales/${locale}.json`),t=key=>messages[key]||key;
    for(const node of nodes){
      const original=structuredClone(node),rendered=itemFieldDefinition(node,t,locale);
      assert.deepEqual(node,original,'Rendering must not mutate declarative layouts');
      assert.deepEqual([...rendered.options].map(option=>option.value).sort(),node.options.map(option=>option.value).sort(),'Every persisted value must remain available');
      if(alphabetical.has(node.path)){
        const names=rendered.options.map(option=>t(option.labelKey||option.label));
        assert.deepEqual(names,[...names].sort(new Intl.Collator(locale,{sensitivity:'base',numeric:true}).compare));
      }else assert.equal(rendered,node,'Preserve meaningful order for mechanical choices');
    }
  }
});
