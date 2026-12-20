import {deriveActivities} from './activities.js';
import {ABILITIES,DAMAGE_TYPES} from './rules.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const KINDS=['weapon','spell','feature','utility','damage','healing','temporary'];
const kindLabels={weapon:'dnd5e.ui.arma',spell:'dnd5e.ui.magia',feature:'dnd5e.ui.caracteristica',utility:'activityEditorUtility',damage:'damage',healing:'activityEditorHealing',temporary:'activityEditorTemporary'};

// Explicit mechanics are edited independently from descriptions and source data.
// Invalid field drafts stay local until the entire activity list is valid.
export function renderActivityEditor({doc,t,data,canEdit=false,onChange}){
  const invalidShape=data?.activities!==undefined&&!Array.isArray(data.activities);
  let rows=structuredClone(Array.isArray(data?.activities)?data.activities:[]);
  const root=el(doc,'section','gw5-activity-editor gw5-item-group-box');
  const header=el(doc,'div','gw5-row'),heading=el(doc,'h3','',t('activityEditorTitle'));
  const add=el(doc,'button','gw5-button',t('activityEditorAdd'));add.type='button';add.dataset.activityAction='add';
  const list=el(doc,'div','gw5-activity-editor-list');
  const error=el(doc,'p','gw5-error');error.setAttribute('role','status');error.setAttribute('aria-live','polite');error.hidden=true;
  header.append(heading,add);root.append(header,list,error);
  function validate(){
    try{if(invalidShape)throw Error();deriveActivities({data:{activities:rows}});error.hidden=true;error.textContent='';return true;}
    catch{error.textContent=t('activity_invalid');error.hidden=false;return false;}
  }
  function publish(){if(canEdit&&validate())onChange?.(structuredClone(rows));}
  function render(){
    list.replaceChildren();
    add.disabled=!canEdit||invalidShape||rows.length>=16;
    for(let index=0;index<rows.length;index++){
      const row=rows[index],card=el(doc,'fieldset','gw5-activity-editor-card'),title=el(doc,'legend','',typeof row?.label==='string'&&row.label.trim()?row.label:t('activityEditorNew'));
      card.dataset.activityIndex=String(index);card.append(title);
      const controls=new Map(),conditional=[];
      const group=()=>{const node=el(doc,'div','gw5-row');card.append(node);return node;};
      function field(parent,key,label,{options,type='text',min,max,optional=false}={}){
        const wrap=el(doc,'label','gw5-field'),caption=el(doc,'span','',t(label)),input=el(doc,options?'select':'input');
        input.setAttribute('aria-label',t(label));
        input.dataset.activityField=key;input.disabled=!canEdit;
        if(options)for(const [value,key] of options){const option=el(doc,'option','',t(key));option.value=value;input.append(option);}
        else input.type=type;
        if(type==='number'){input.min=String(min);input.max=String(max);input.step='1';}
        if(type==='text')input.maxLength=key==='label'?120:180;
        const current=key.startsWith('cost.')?row?.cost?.[key.slice(5)]:row?.[key];
        if(type==='checkbox')input.checked=current===true;
        else input.value=String(current??(key==='kind'?'utility':key==='cost.kind'?'none':key==='cost.amount'?1:key==='onSave'?'manual':''));
        input.addEventListener(options||type==='checkbox'?'change':'input',()=>{
          if(!canEdit)return;
          const value=type==='checkbox'?input.checked:type==='number'?(input.value===''?undefined:Number(input.value)):input.value;
          const next={...rows[index]};
          if(key.startsWith('cost.'))next.cost={...next.cost,[key.slice(5)]:value};
          else if(optional&&(value===''||value===undefined))delete next[key];else next[key]=value;
          rows[index]=next;
          if(key==='label')title.textContent=value.trim()?value:t('activityEditorNew');
          refresh();publish();
        });
        wrap.append(caption,input);parent.append(wrap);controls.set(key,input);return wrap;
      }
      const identity=group();field(identity,'label','name');field(identity,'kind','activityEditorKind',{options:KINDS.map(value=>[value,kindLabels[value]])});
      const attack=group();field(attack,'attack','activityEditorAttack',{type:'checkbox'});
      const attackFormula=field(attack,'attackFormula','activityEditorAttackFormula',{optional:true});conditional.push([attackFormula,()=>rows[index]?.attack===true]);
      const damage=group();field(damage,'damageKind','activityEditorDamageKind',{options:[['','activityEditorNone'],...['damage','healing','temporary'].map(value=>[value,kindLabels[value]])]});
      const damageFields=group();field(damageFields,'damageFormula','activityEditorDamageFormula',{optional:true});field(damageFields,'damageType','damageType',{options:[['','activityEditorNone'],...DAMAGE_TYPES.map(value=>[value,'damageType'+value[0].toUpperCase()+value.slice(1)])]});
      conditional.push([damageFields,()=>!!damageKind()]);
      const saves=group();field(saves,'saveAbility','activityEditorSaveAbility',{options:[['','activityEditorNone'],...ABILITIES.map(value=>[value,'advancement.ability.'+value])]});
      const saveFields=group();field(saveFields,'saveDC','activityEditorSaveDC',{type:'number',min:1,max:100,optional:true});field(saveFields,'onSave','activityEditorOnSave',{options:[['manual','activityEditorManual'],['none','activityEditorNone'],['half','activityEditorHalf'],['full','activityEditorFull']]});conditional.push([saveFields,()=>!!rows[index]?.saveAbility]);
      const costs=group();field(costs,'cost.kind','activityEditorCost',{options:[['none','activityEditorNone'],['spell','activityEditorSpell'],['uses','activityEditorUses'],['quantity','activityEditorQuantity']]});
      const amount=field(costs,'cost.amount','amount',{type:'number',min:1,max:100});conditional.push([amount,()=>['uses','quantity'].includes(rows[index]?.cost?.kind)]);
      const remove=el(doc,'button','gw5-button',t('activityEditorRemove'));remove.type='button';remove.disabled=!canEdit;remove.dataset.activityAction='remove';
      remove.addEventListener('click',()=>{
        if(!canEdit)return;
        rows.splice(index,1);render();publish();
        const next=list.children[Math.min(index,rows.length-1)];(next?.querySelector('[data-activity-field="label"]')||add).focus();
      });card.append(remove);list.append(card);
      function damageKind(){const current=rows[index];return current?.damageKind||(['damage','healing','temporary'].includes(current?.kind)?current.kind:'');}
      function refresh(){
        controls.get('damageKind').value=damageKind();
        controls.get('damageKind').children[0].disabled=['damage','healing','temporary'].includes(rows[index]?.kind);
        for(const [node,visible] of conditional)node.hidden=!visible();
      }
      refresh();
    }
    validate();
  }
  add.addEventListener('click',()=>{
    if(!canEdit||invalidShape||rows.length>=16)return;
    rows.push({id:'activity-'+crypto.randomUUID().replaceAll('-',''),label:t('activityEditorNew'),kind:'utility',cost:{kind:'none',amount:1}});
    render();publish();list.children[rows.length-1]?.querySelector('[data-activity-field="label"]')?.focus();
  });
  render();return root;
}
