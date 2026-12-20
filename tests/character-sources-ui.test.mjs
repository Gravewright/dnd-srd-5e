import test from 'node:test';
import assert from 'node:assert/strict';
import {renderCharacterSources} from '../character-sources-ui.js';

class Element{
  constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this._text='';}
  append(...children){for(const child of children){child.parent=this;this.children.push(child);}}
  set textContent(value){this._text=String(value);this.children=[];}get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
  setAttribute(key,value){this.attributes[key]=String(value);}
  remove(){this.parent.children=this.parent.children.filter(child=>child!==this);}
}
const nodes=node=>[node,...node.children.flatMap(nodes)];
function mount(canEdit=true,selectedIds=['a']){
  const writes=[],snapshot={configured:true,selectedIds,packs:[{id:'a',name:'Authored <b>name</b>'},{id:'b',name:'Synthetic book'}]};
  const root=renderCharacterSources({doc:{createElement:tag=>new Element(tag)},t:(key,args)=>key+(args?.count??''),snapshot,canEdit,onChange:ids=>writes.push(ids)});
  return {root,writes,inputs:nodes(root).filter(node=>node.tagName==='input')};
}
test('unchecking every source keeps an explicit empty selection and authored names as text',()=>{
  const ui=mount();assert(ui.root.textContent.includes('Authored <b>name</b>'));assert(!nodes(ui.root).some(node=>node.tagName==='b'));
  ui.inputs[0].checked=false;ui.inputs[0].onchange();assert.deepEqual(ui.writes,[[]]);assert(ui.root.textContent.includes('characterSources.none'));
  ui.inputs[1].checked=true;ui.inputs[1].onchange();assert.deepEqual(ui.writes.at(-1),['b']);
});
test('unavailable selected IDs survive other changes until explicitly removed',()=>{
  const ui=mount(true,['a','missing']);ui.inputs[1].checked=true;ui.inputs[1].onchange();assert.deepEqual(ui.writes.at(-1),['a','missing','b']);
  nodes(ui.root).find(node=>node.tagName==='button').onclick();assert.deepEqual(ui.writes.at(-1),['a','b']);
  assert(!ui.root.textContent.includes('characterSources.unavailable'));
});
test('read-only controls cannot emit source mutations',()=>{
  const ui=mount(false,['a','missing']);assert(ui.inputs.every(input=>input.disabled));ui.inputs[0].onchange();
  const button=nodes(ui.root).find(node=>node.tagName==='button');assert(button.disabled);button.onclick();assert.deepEqual(ui.writes,[]);
});
