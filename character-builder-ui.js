import {ABILITIES} from './rules.js';
import {TABLE_ITEMS,sourceName} from './content-sources.js';
import {chooseAdvancement} from './advancement-ui.js';
import {canCreateCharacter,createCharacterBuildSession,characterClasses,levelUpStatus,planCharacterLevelUp} from './character-builder.js';
import {createAbilityEditor,ABILITY_ERRORS} from './character-abilities-ui.js';
export {canCreateCharacter} from './character-builder.js';

const node=(doc,tag,cls,text)=>{const element=doc.createElement(tag);if(cls)element.className=cls;if(text!==undefined)element.textContent=text;return element;};
const ERRORS={...ABILITY_ERRORS,builder_not_empty:'builderNotEmpty',builder_invalid_source:'builderInvalidSource',builder_invalid_level:'builderInvalidLevel',builder_unresolved:'advancementInvalidChoice',builder_class_exists:'builderClassExists',builder_legacy_class:'builderLegacyClass',builder_level_cap:'builderLevelCap',builder_readonly:'readOnly',source_unavailable:'builderSourceUnavailable',source_edition_mismatch:'builderEditionMismatch',source_changed:'builderSourceChanged',stale_context:'builderSourceChanged'};
const errorKey=error=>ERRORS[error?.code]||'builderError';
const reference=entry=>({packId:entry.packId,id:entry.id});
const referenceKey=entry=>JSON.stringify([entry.packId,entry.id]);

export function openCharacterBuilder(options){return openBuilder({...options,mode:'create'});}
export function openLevelUp(options){return openBuilder({...options,mode:'level'});}

function openBuilder({doc,t,modal,draft,edition=draft.rulesEdition||'2014',sources,signal,rollHitPoints,rollAbilityScores,onOpen,role='gm',canEdit=true,mode,normalize,choose=chooseAdvancement}){
  if(signal?.aborted)return Promise.resolve(null);
  const original=structuredClone(draft),window=modal(t(mode==='create'?'builderTitle':'builderLevelTitle'),{width:700});
  window.classList.add('gw5-character-builder');onOpen?.(window);
  const body=node(doc,'div','gw5-modal-body gw5-builder-body');window.append(body);
  return new Promise(resolve=>{
    const lifetime=new AbortController();let resolved=false,busy=false,entries=[],form,notice,progress,proposal,session,sessionKey,next,abilityEditor;
    const abort=()=>{finish(null);window.close();};
    function finish(value){if(resolved)return;resolved=true;signal?.removeEventListener('abort',abort);lifetime.abort();resolve(value);}
    signal?.addEventListener('abort',abort,{once:true});window.addEventListener('close',()=>finish(null),{once:true});
    if(signal?.aborted){abort();return;}
    const button=(key,action)=>{const control=node(doc,'button','gw5-button',t(key));control.type='button';control.onclick=action;return control;};
    function updateContinue(){if(next)next.disabled=busy||mode==='create'&&!abilityEditor?.isComplete();}
    function setBusy(value){busy=value;body.setAttribute('aria-busy',String(value));for(const control of body.querySelectorAll('input,select,button'))if(!control.hasAttribute('data-builder-cancel'))control.disabled=value;abilityEditor?.setBusy(value);updateContinue();}
    function cancelButton(){const cancel=button('cancel',()=>window.close());cancel.setAttribute('data-builder-cancel','');return cancel;}
    function failure(error){if(resolved)return;if(['source_changed','stale_context'].includes(error?.code)){session=undefined;sessionKey=undefined;}setBusy(false);notice.textContent=t(errorKey(error));}
    function selectField(key,values){
      const label=node(doc,'label','gw5-field',t(key)),select=node(doc,'select');select.required=true;select.name=key;
      const empty=node(doc,'option','',t('chooseOption'));empty.value='';select.append(empty);
      for(const [value,text] of values){const option=node(doc,'option','',text);option.value=value;select.append(option);}
      label.append(select);form.append(label);return select;
    }
    function entryLabel(entry){return entry.source?`${entry.name} · ${sourceName(entry.source,t)}`:entry.packName?`${entry.name} · ${entry.packName}`:entry.name;}
    function review(){
      body.replaceChildren(node(doc,'h3','',t('builderReview')));form=undefined;
      const summary=node(doc,'dl','gw5-builder-summary');
      const add=(label,value)=>{summary.append(node(doc,'dt','',t(label)),node(doc,'dd','',String(value??'')));};
      add('level',proposal.data.level);add('builderSpecies',proposal.data.race||'');add('builderBackground',proposal.data.background||'');
      for(const parent of characterClasses(proposal.data))add('builderClass',t('builderClassLevel',{name:parent.item.name,level:parent.level}));
      add('advancement.hitPoints',proposal.data.bars?.bar_1?.max??proposal.data.hpBaseMax??0);
      for(const ability of ABILITIES)add('advancement.ability.'+ability,proposal.data.abilities?.[ability]?.score??10);
      body.append(summary);
      const grants=[...new Set(proposal.summary.filter(item=>item.kind==='grant'&&item.name).map(item=>item.name))];
      if(grants.length){body.append(node(doc,'h3','',t('builderBenefits')));const list=node(doc,'ul');for(const grant of grants)list.append(node(doc,'li','',grant));body.append(list);}
      if(proposal.warnings.length)body.append(node(doc,'p','gw5-notice',t('advancementManualNotice')));
      notice=node(doc,'p','gw5-notice');notice.role='alert';body.append(notice);
      const footer=node(doc,'footer','gw5-row'),apply=button('builderApply',()=>{if(busy||resolved)return;finish(proposal);window.close();});
      footer.append(cancelButton(),button('builderEdit',()=>{proposal=undefined;session=undefined;sessionKey=undefined;draw();}),apply);body.append(footer);
      apply.focus();
    }
    let selected={race:'',background:'',class:''},levelSelection='';
    if(mode==='create')abilityEditor=createAbilityEditor({doc,t,roll:rollAbilityScores,signal:lifetime.signal,onChange:updateContinue});
    function loading(step){if(!resolved)progress.textContent=`${t('builderProgress',step)} · ${t('advancementLoading')}`;}
    async function resolveChoices(input){
      if(resolved)return null;
      progress.textContent=t('builderProgress',{current:input.stage,total:input.total,name:input.item.name});
      return choose({doc,t,modal,...input,signal:lifetime.signal,rollHitPoints,options:{...input.options,onOpen}});
    }
    function draw(){
      body.replaceChildren();form=node(doc,'form','gw5-builder-form');body.append(form);
      const choices={};
      if(mode==='create'){
        for(const [type,key] of [['race','builderSpecies'],['background','builderBackground'],['class','builderClass']]){
          const values=entries.filter(entry=>entry.type===type).map(entry=>[referenceKey(entry),entryLabel(entry)]),select=selectField(key,values);
          select.value=selected[type];select.required=type==='class'||values.length>0;select.onchange=()=>{selected[type]=select.value;};choices[type]=select;
          if(!values.length)form.append(node(doc,'p','gw5-notice',t('builderEmptyCategory',{category:t(key)})));
        }
        form.append(abilityEditor.element);
      }else{
        const status=levelUpStatus(original),values=[];
        for(const parent of status.classes)if(parent.item.origin==='table'&&!entries.some(entry=>entry.type==='class'&&[parent.source,parent.item.id].includes(entry.id)))entries.push({id:parent.source,packId:TABLE_ITEMS,name:parent.item.name,type:'class',kind:'item'});
        for(const parent of status.classes){const entry=entries.find(entry=>entry.type==='class'&&(entry.id===parent.source||entry.id===parent.item.id));if(entry)values.push(['existing:'+parent.id,t('builderExistingClass',{name:parent.item.name,level:parent.level+1})]);}
        for(const entry of entries.filter(entry=>entry.type==='class'&&!status.classes.some(parent=>parent.source===entry.id||parent.item.id===entry.id)))values.push(['new:'+referenceKey(entry),t('builderNewClass',{name:entryLabel(entry)})]);
        const select=selectField('builderClass',values);select.value=levelSelection;select.onchange=()=>{levelSelection=select.value;};choices.level=select;
        if(!values.length)form.append(node(doc,'p','gw5-notice',t('builderEmptyCategory',{category:t('builderClass')})));
      }
      progress=node(doc,'p','gw5-builder-progress');progress.role='status';progress.setAttribute('aria-live','polite');form.append(progress);
      notice=node(doc,'p','gw5-notice');notice.role='alert';form.append(notice);
      const footer=node(doc,'footer','gw5-row');next=button('builderContinue',()=>{});next.type='submit';footer.append(cancelButton(),next);form.append(footer);updateContinue();
      form.onsubmit=async event=>{
        event.preventDefault();if(busy||resolved||mode==='create'&&!abilityEditor.isComplete()||!form.reportValidity())return;
        notice.textContent='';setBusy(true);
        try{
          if(mode==='create'){
            const selections=Object.fromEntries(Object.entries(choices).map(([type,select])=>[type,type!=='class'&&!entries.some(entry=>entry.type===type)?null:reference(entries.find(entry=>referenceKey(entry)===select.value))]));
            const abilities=abilityEditor.selection(),key=JSON.stringify({selections,...abilities});if(sessionKey!==key){session=createCharacterBuildSession({draft:original,...abilities,selections,sources,choose:resolveChoices,edition,role,canEdit,signal:lifetime.signal,normalize,onStep:({type,stage,total})=>loading({current:stage,total,name:entries.find(entry=>referenceKey(entry)===choices[type].value)?.name})});sessionKey=key;}
            proposal=await session.run();
          }else{
            const value=choices.level.value,parentId=value.startsWith('existing:')?value.slice(9):undefined;
            const parent=characterClasses(original).find(candidate=>candidate.id===parentId);
            const entry=entries.find(entry=>parent?(entry.id===parent.source||entry.id===parent.item.id):referenceKey(entry)===value.slice(4));
            loading({current:1,total:1,name:entry.name});
            proposal=await planCharacterLevelUp({draft:original,selection:{parentId,reference:reference(entry)},sources,choose:resolveChoices,edition,role,canEdit,signal:lifetime.signal,normalize});
          }
          if(resolved)return;if(!proposal){finish(null);window.close();return;}setBusy(false);review();
        }catch(error){failure(error);}
      };
      form.querySelector('select')?.focus();
    }
    async function initialize(){
      body.replaceChildren(node(doc,'p','gw5-builder-progress',t('advancementLoading')));notice=node(doc,'p','gw5-notice');notice.role='alert';body.append(notice,cancelButton());
      if(!canEdit){notice.textContent=t('readOnly');return;}
      if(mode==='create'&&!canCreateCharacter(original)){notice.textContent=t('builderNotEmpty');return;}
      const status=levelUpStatus(original);if(mode==='level'&&!status.available){notice.textContent=t(errorKey(status));return;}
      try{entries=await sources.list({types:mode==='create'?['race','background','class']:['class'],kind:'item',edition});if(!resolved)draw();}
      catch(error){if(resolved)return;failure(error);body.append(button('builderRetry',initialize));}
    }
    void initialize();
  });
}
