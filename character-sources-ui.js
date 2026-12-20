export function renderCharacterSources({doc,t,snapshot,canEdit,onChange}){
  const make=(tag,cls,text)=>{const node=doc.createElement(tag);node.className=cls||'';if(text!==undefined)node.textContent=text;return node;};
  const section=make('section','gw5-character-sources'),title=make('h3','',t('characterSources.title'));
  section.append(title);
  const selected=new Set(snapshot.selectedIds),list=make('div','gw5-character-sources-list'),notice=make('p','gw5-notice');notice.setAttribute('role','status');
  const update=()=>{notice.textContent=selected.size?t('characterSources.selected',{count:selected.size}):t('characterSources.none');};
  for(const pack of snapshot.packs){
    const label=make('label','gw5-checkbox'),input=make('input');input.type='checkbox';input.checked=selected.has(pack.id);input.disabled=!canEdit;input.dataset.characterSource=pack.id;
    input.onchange=()=>{if(!canEdit)return;input.checked?selected.add(pack.id):selected.delete(pack.id);update();onChange([...selected]);};
    label.append(input,make('span','',pack.name));list.append(label);
  }
  const available=new Set(snapshot.packs.map(pack=>pack.id)),missing=[...selected].filter(id=>!available.has(id));
  if(missing.length){
    const warning=make('p','gw5-notice',t('characterSources.unavailable',{count:missing.length}));warning.setAttribute('role','status');list.append(warning);
    const remove=make('button','gw5-button',t('characterSources.removeUnavailable'));remove.type='button';remove.disabled=!canEdit;
    remove.onclick=()=>{if(!canEdit)return;for(const id of missing)selected.delete(id);warning.remove();remove.remove();update();onChange([...selected]);};list.append(remove);
  }
  if(!snapshot.packs.length)list.append(make('p','gw5-notice',t('characterSources.noVisible')));
  update();section.append(list,notice);return section;
}
