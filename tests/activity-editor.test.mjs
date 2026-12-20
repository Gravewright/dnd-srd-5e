import test from 'node:test';
import assert from 'node:assert/strict';
import {renderActivityEditor} from '../activity-editor.js';
import {deriveActivities} from '../activities.js';

class Element {
  constructor(doc,tag){this.ownerDocument=doc;this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.events=new Map();this.value='';this._text='';}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=[...children];this._text='';}
  get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
  set textContent(text){this.replaceChildren();this._text=String(text);}
  setAttribute(key,value){this.attributes[key]=String(value);}
  addEventListener(type,listener){this.events.set(type,listener);}
  querySelector(selector){const match=selector.match(/^\[data-activity-field="(.+)"\]$/);return nodes(this).slice(1).find(node=>node.dataset.activityField===match?.[1])||null;}
  focus(){this.ownerDocument.activeElement=this;}
  fire(type){this.events.get(type)?.({target:this});}
}
const nodes=node=>[node,...node.children.flatMap(nodes)];
const t=key=>key;
function mount(data={},canEdit=true){
  const doc={createElement:tag=>new Element(doc,tag)},writes=[],before=structuredClone(data);
  const root=renderActivityEditor({doc,t,data,canEdit,onChange:rows=>writes.push(rows)});
  return {doc,root,writes,data,before,
    rows:()=>nodes(root).filter(node=>node.dataset.activityIndex!==undefined),
    add:()=>nodes(root).find(node=>node.dataset.activityAction==='add'),
    remove:index=>nodes(root).filter(node=>node.dataset.activityAction==='remove')[index],
    field:(key,index=0)=>nodes(root).filter(node=>node.dataset.activityField===key)[index],
    error:()=>nodes(root).find(node=>node.attributes.role==='status'),
    edit(key,value,index=0){const input=this.field(key,index);if(input.type==='checkbox')input.checked=value;else input.value=String(value);input.fire(input.tagName==='select'||input.type==='checkbox'?'change':'input');},
  };
}
const activity=(extra={})=>({id:'test',label:'Authored activity',kind:'utility',cost:{kind:'none',amount:1},...extra});

test('adding an explicit activity preserves authored item data and uses independent stable IDs',()=>{
  const ui=mount({description:'Authored <b>description</b>',damage:'1d8',other:{value:7}});
  assert.equal(ui.rows().length,0);assert.equal(ui.writes.length,0);
  ui.add().fire('click');const first=ui.writes.at(-1)[0];
  assert.equal(first.kind,'utility');assert.equal(first.label,'activityEditorNew');assert.equal(deriveActivities({data:{activities:[first]}}).length,1);
  assert.equal(ui.doc.activeElement,ui.field('label'));assert.deepEqual(ui.data,ui.before);
  ui.add().fire('click');assert.equal(ui.rows().length,2);assert.notEqual(ui.writes.at(-1)[1].id,first.id);assert.equal(ui.writes.at(-1)[0].id,first.id);
});

test('editing mechanics preserves unknown authored properties and validates before publishing',()=>{
  const ui=mount({activities:[activity({extension:{source:'authored'},cost:{kind:'none',amount:1,note:'preserve'}})]});
  ui.edit('label','Edited activity');ui.edit('kind','spell');ui.edit('attack',true);ui.edit('attackFormula','1d20 + 4');ui.edit('damageKind','damage');ui.edit('damageFormula','2d6');ui.edit('damageType','fire');ui.edit('saveAbility','dex');ui.edit('saveDC',15);ui.edit('onSave','half');ui.edit('cost.kind','uses');ui.edit('cost.amount',2);
  const saved=ui.writes.at(-1)[0];
  assert.equal(saved.label,'Edited activity');assert.equal(saved.attack,true);assert.equal(saved.saveDC,15);assert.equal(saved.damageFormula,'2d6');assert.equal(saved.onSave,'half');assert.deepEqual(saved.extension,{source:'authored'});assert.deepEqual(saved.cost,{kind:'uses',amount:2,note:'preserve'});
  assert.equal(deriveActivities({data:{activities:[saved]}})[0].damageKind,'damage');assert.deepEqual(ui.data,ui.before);
  saved.extension.source='external change';ui.edit('label','Another edit');assert.equal(ui.writes.at(-1)[0].extension.source,'authored');
});

test('invalid formulas and bounds remain local, announce errors, and recover without losing other edits',()=>{
  const ui=mount({activities:[activity({damageKind:'damage',damageFormula:'1d6'})]});
  for(const [key,value] of [['damageFormula','window.alert(1)'],['saveDC',101],['cost.amount',0]]){
    const before=ui.writes.length;ui.edit(key,value);assert.equal(ui.writes.length,before);assert.equal(ui.error().hidden,false);assert.equal(ui.error().textContent,'activity_invalid');
    ui.edit(key,key==='damageFormula'?'2d6':key==='saveDC'?15:2);assert.equal(ui.error().hidden,true);assert.equal(ui.writes.length,before+1);
  }
  ui.edit('saveDC','');assert.equal(Object.hasOwn(ui.writes.at(-1)[0],'saveDC'),false);
  ui.edit('damageFormula','');assert.equal(Object.hasOwn(ui.writes.at(-1)[0],'damageFormula'),false);
});

test('removing the last explicit activity restores automatic derivation and sensible focus',()=>{
  const ui=mount({activities:[activity(),activity({id:'second'})]});
  ui.remove(0).fire('click');assert.equal(ui.writes.at(-1).length,1);assert.equal(ui.writes.at(-1)[0].id,'second');assert.equal(ui.doc.activeElement,ui.field('label'));
  ui.remove(0).fire('click');assert.deepEqual(ui.writes.at(-1),[]);assert.equal(ui.doc.activeElement,ui.add());
  assert.equal(deriveActivities({type:'weapon',data:{activities:ui.writes.at(-1),damage:'1d8'}})[0].derived,true);
});

test('the 16 activity limit prevents adds but preserves existing over-limit data for explicit repair',()=>{
  const ui=mount({activities:Array.from({length:16},(_,i)=>activity({id:'activity-'+i}))});
  assert.equal(ui.add().disabled,true);ui.add().fire('click');assert.equal(ui.writes.length,0);assert.equal(ui.rows().length,16);
  ui.remove(0).fire('click');assert.equal(ui.add().disabled,false);ui.add().fire('click');assert.equal(ui.writes.at(-1).length,16);
  const oversized=mount({activities:Array.from({length:17},(_,i)=>activity({id:'activity-'+i}))});
  assert.equal(oversized.rows().length,17);assert.equal(oversized.error().hidden,false);assert.equal(oversized.writes.length,0);
  oversized.remove(0).fire('click');assert.equal(oversized.writes.at(-1).length,16);assert.equal(oversized.error().hidden,true);
});

test('read-only and malformed activity documents cannot emit accidental writes',()=>{
  const ui=mount({activities:[activity()]},false);
  assert(nodes(ui.root).filter(node=>['input','select','button'].includes(node.tagName)).every(node=>node.disabled));
  ui.add().fire('click');ui.remove(0).fire('click');ui.edit('label','Changed');assert.deepEqual(ui.writes,[]);assert.deepEqual(ui.data,ui.before);
  const malformed=mount({activities:{authored:'preserve'}});assert.equal(malformed.error().hidden,false);assert.equal(malformed.add().disabled,true);malformed.add().fire('click');assert.deepEqual(malformed.data,malformed.before);assert.deepEqual(malformed.writes,[]);
});

test('mechanical groups follow selected options while preserving hidden authored values',()=>{
  const ui=mount({activities:[activity({attackFormula:'1d20+3',saveDC:12,damageFormula:'1d6'})]});
  ui.edit('kind','healing');assert.equal(ui.field('damageKind').value,'healing');assert.equal(ui.field('damageKind').children[0].disabled,true);
  ui.edit('attack',true);ui.edit('saveAbility','wis');ui.edit('cost.kind','quantity');
  const saved=ui.writes.at(-1)[0];assert.equal(saved.attackFormula,'1d20+3');assert.equal(saved.saveDC,12);assert.equal(saved.damageFormula,'1d6');
  ui.edit('attack',false);ui.edit('saveAbility','');assert.equal(ui.writes.at(-1)[0].attackFormula,'1d20+3');assert.equal(ui.writes.at(-1)[0].saveDC,12);
});
