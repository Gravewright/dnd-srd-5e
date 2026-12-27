import test from 'node:test';
import assert from 'node:assert/strict';
import {renderCharacterSources,characterSourceGroups} from '../character-sources-ui.js';

class Element{
  constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this._text='';}
  append(...children){for(const child of children){child.parent=this;this.children.push(child);}}
  set textContent(value){this._text=String(value);this.children=[];}get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
  setAttribute(key,value){this.attributes[key]=String(value);}
  remove(){this.parent.children=this.parent.children.filter(child=>child!==this);}
}
const nodes=node=>[node,...node.children.flatMap(nodes)];
function mount(canEdit=true,selectedIds=['a']){
  const writes=[],snapshot={configured:true,selectedIds,packs:[{id:'a',name:'Authored <b>name</b>',locked:true},{id:'b',name:'Synthetic book',locked:true}]};
  const root=renderCharacterSources({doc:{createElement:tag=>new Element(tag)},t:(key,args)=>key+(args?.count??''),snapshot,canEdit,onChange:ids=>writes.push(ids)});
  return {root,writes,inputs:nodes(root).filter(node=>node.tagName==='input'&&node.dataset.characterSource)};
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
const SRD={s1:'2014',s2:'2014',n1:'2024'};
test('each edition of the SRD and each content module is one source, whatever its collections',()=>{
  const packs=[
    {id:'t',name:'Magias / Truques',locked:false},
    {id:'m2',name:'Magias / Truques',label:'Truques',folder:['My Book','Magias'],locked:true,variant:'2024'},
    {id:'n1',name:'SRD 5.2.1 / Weapons',label:'Weapons',locked:true,variant:'2024'},
    {id:'m1',name:'Origens / Antecedentes',label:'Antecedentes',folder:['My Book'],locked:true,variant:'2024'},
    {id:'o',name:'Other Book / Origins',locked:true}];
  assert.deepEqual(characterSourceGroups(packs,SRD).map(group=>[group.kind,group.edition,group.name,group.ids]),[
    ['srd','2014','',['s1','s2']],['srd','2024','',['n1']],['module','2024','My Book',['m2','m1']],['module','','Other Book',['o']],['table','','',['t']]]);
});
test('one box selects a whole module, shows a partial selection and keeps the other edition',()=>{
  const writes=[],packs=[{id:'a',name:'X / A',folder:['Reef'],locked:true},{id:'b',name:'Y / B',folder:['Reef'],locked:true}];
  const root=renderCharacterSources({doc:{createElement:tag=>new Element(tag)},t:(key,args)=>key+(args?.edition??''),snapshot:{selectedIds:['s1','s2','a'],packs},srdEditions:SRD,edition:'2024',canEdit:true,onChange:ids=>writes.push(ids)});
  const [old,current,all,a,b]=nodes(root).filter(node=>node.tagName==='input');
  assert(old.checked);assert(!current.checked);assert.equal(all.indeterminate,true);assert.equal(all.checked,false);
  assert(root.textContent.includes('characterSources.otherEdition2014'));assert(!root.textContent.includes('characterSources.otherEdition2024'));
  all.checked=true;all.onchange();assert.deepEqual(writes.at(-1),['s1','s2','a','b']);assert(a.checked&&b.checked);
  b.checked=false;b.onchange();assert.deepEqual(writes.at(-1),['s1','s2','a']);assert.equal(all.indeterminate,true);
  all.checked=false;all.onchange();assert(root.textContent.includes('characterSources.none'),'the 2014 SRD alone offers nothing in 2024');
});
test('the packs of the SRD are named by the system and those of a module by the module',()=>{
  const packs=[{id:'s1',name:'SRD / Weapons',label:'Weapons',locked:true},{id:'s2',name:'SRD / Spells',label:'Spells',locked:true},{id:'a',name:'X / Weapons',label:'Weapons',folder:['Reef'],locked:true},{id:'b',name:'Y / Spells',label:'Spells',folder:['Reef'],locked:true}];
  const root=renderCharacterSources({doc:{createElement:tag=>new Element(tag)},t:key=>`[${key}]`,snapshot:{selectedIds:[],packs},srdEditions:SRD,canEdit:true,onChange:()=>{}}),label=id=>nodes(root).find(node=>node.tagName==='label'&&node.children[0].dataset.characterSource===id).textContent;
  assert.deepEqual(['s1','s2','a','b'].map(label),['[weapons]','[dnd5e.ui.magias]','Weapons','Spells']);
});
