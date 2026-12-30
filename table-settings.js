import {mergeCharacterRules,SRD_SOURCE_EDITIONS,TABLE_ITEMS} from './character-sources.js';
import {renderCharacterSources} from './character-sources-ui.js';

/** The edition and the content sources of the table, opened from its preferences. */
export function createTableSettings({api,storage,signal,system,changed}){
  const {t}=system,doc=document,element=(tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  let window,opening;
  api.settings.addSection(root=>{
    const button=element('button','gw5-button gw5-settings-open',t('settings'));button.type='button';
    button.onclick=async()=>{button.disabled=true;notice.hidden=true;try{await open();}catch{if(!signal.aborted){notice.textContent=t('settingsError');notice.hidden=false;}}finally{button.disabled=false;}};
    const notice=element('p','gw5-notice');notice.setAttribute('role','alert');notice.hidden=true;
    root.append(button,notice);
    const watch=api.i18n.onChange(()=>{button.textContent=t('settings');});
    return ()=>watch();
  },{for:'everyone'}).style(...system.styles);
  const open=()=>opening??=show().finally(()=>{opening=undefined;});

  async function show(){
    if(window?.isConnected){window.focus();return;}
    const state=await api.actors.state(),{characterSources}=system;
    await characterSources.refresh();if(signal.aborted)return;
    let {current}=characterSources;
    const storedIds=()=>[...(current?.value?.characterSources?.packIds||Object.keys(SRD_SOURCE_EDITIONS)),...current?.value?.characterSources?.tableItems===false?[]:[TABLE_ITEMS]];
    let packIds=[...storedIds()];
    const modal=window=system.openModal(t('settings')),form=element('form','gw5-modal-body');modal.append(form);
    const label=element('label','gw5-field',t('edition')),select=element('select');select.name='edition';
    for(const edition of ['2014','2024']){const option=element('option','',t('edition'+edition));option.value=edition;select.append(option);}
    select.value=current?.value?.edition||'2014';select.disabled=!state.is_gm;label.append(select);form.append(label);
    let editor;
    function drawSources(){
      const {packs}=characterSources.snapshot,shown=new Set([...packs.map(pack=>pack.id),...Object.keys(SRD_SOURCE_EDITIONS)]);
      const next=renderCharacterSources({doc,t,snapshot:{packs,selectedIds:packIds.filter(id=>shown.has(id))},srdEditions:SRD_SOURCE_EDITIONS,edition:select.value,canEdit:state.is_gm,
        onChange:ids=>{packIds=[...packIds.filter(id=>!shown.has(id)),...ids];}});
      if(editor)editor.replaceWith(next);else form.append(next);editor=next;
    }
    drawSources();select.onchange=drawSources;
    const notice=element('p','gw5-notice');notice.setAttribute('role','alert');
    const submit=element('button','gw5-button',t('save'));submit.type='submit';submit.disabled=!state.is_gm;form.append(notice,submit);
    form.onsubmit=async event=>{
      event.preventDefault();if(submit.disabled)return;
      const controls=[...form.querySelectorAll('input, select, button')],disabled=controls.map(control=>control.disabled);
      controls.forEach(control=>control.disabled=true);form.setAttribute('aria-busy','true');
      try{
        current=await storage.table.set('rules',mergeCharacterRules(current,{edition:select.value,packIds,tableItems:packIds.includes(TABLE_ITEMS)}),{expectedRevision:current?.revision??null});
        if(signal.aborted)return;
        characterSources.updateRules(current);changed();modal.close();
      }catch(error){
        if(!modal.isConnected)return;
        notice.textContent=t(error.code==='conflict'?'conflict':'saveError');
        if(error.code==='conflict')try{
          await characterSources.refresh();if(!modal.isConnected)return;
          ({current}=characterSources);packIds=[...storedIds()];select.value=current?.value?.edition||'2014';drawSources();
        }catch{if(modal.isConnected)notice.textContent=t('saveError');}
      }finally{controls.forEach((control,index)=>control.disabled=disabled[index]);form.setAttribute('aria-busy','false');}
    };
  }
}
