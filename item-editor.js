import {get,numeric} from './rules.js';
import {renderActivityEditor} from './activity-editor.js';
import {readingBlocks,spellRule} from './sheet-data.js';
import {icon} from './icons.js';
import {castingText,durationText,rangeText,categoryText} from './srd-text.js';
import {CASTING_TIMES,DURATIONS,FEATURE_SOURCES,choicesText,readCost,readRange,writeChoices} from './choices.js';
import {choiceField,costField,rangeField,abilityField,abilityBonusText} from './choice-field.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const typeKeys={weapon:'dnd5e.ui.arma',armor:'dnd5e.ui.armadura',equipment:'dnd5e.ui.equipamento',consumable:'dnd5e.ui.consumivel',spell:'dnd5e.ui.magia',feat:'dnd5e.ui.talento',feature:'dnd5e.ui.caracteristica',race:'dnd5e.ui.raca',background:'dnd5e.ui.antecedente',class:'dnd5e.ui.classe',effect:'dnd5e.ui.efeito'};
const glyphs={weapon:'swords',armor:'shield',equipment:'backpack',consumable:'flask',spell:'book',feat:'star',feature:'leaf',race:'token',background:'scroll',class:'shield',effect:'sun'};

// Descriptive choices are alphabetical; ability, duration and mechanical tiers
// retain the order declared by their layout and their explicit saved values.
export function itemFieldDefinition(node,t,locale='en',value) {
  // Printed lists keep the words the SRD stores and show them in the reader's language.
  if(node.type==='selectField'&&['casting_time','duration'].includes(node.choices)){
    const text=stored=>node.choices==='duration'?durationText(t,stored):castingText(t,{casting_time:stored});
    const options=(node.choices==='duration'?DURATIONS:CASTING_TIMES.map(([stored])=>stored)).map(stored=>({value:stored,text:text(stored)}));
    // "1 action" and "Action" are the same choice in two editions.
    const same=value&&options.find(option=>option.text===text(value));if(same)same.value=value;else if(value)options.push({value,text:text(value)});
    node={...node,options};
  }
  if(node.type==='selectField'&&value===''&&!node.options?.some(option=>option.value===''))node={...node,options:[{value:'',labelKey:'chooseOption'},...node.options||[]]};
  if(!['sheet.school','sheet.damage_type','sheet.category','sheet.subtype'].includes(node.path)||!node.options)return node;
  const collator=new Intl.Collator(locale,{sensitivity:'base',numeric:true});
  const [empty,rest]=[node.options.filter(option=>option.value===''),node.options.filter(option=>option.value!=='')];
  return {...node,options:[...empty,...rest.sort((left,right)=>collator.compare(t(left.labelKey||left.label),t(right.labelKey||right.label)))]};
}

/** One sheet for library documents and copies embedded in an actor. It opens to read; the pencil shows every field. */
export function itemEditor(env){
  const {doc,t,layout,type,button,changed:write,modifiers,resource}=env;
  const field=(node,owner,callback)=>{
    const value=get(owner,node.path,''),common={doc,t,label:t(node.labelKey||'name'),value,disabled:env.canEdit===false,onChange:next=>callback(node.path,next)};
    if(node.type==='choiceField')return choiceField({...common,locale:env.locale,kind:node.choices,key:node.path,onChange:entries=>callback(node.path,writeChoices(entries))});
    if(node.type==='abilityField')return abilityField(common);
    // Text these fields cannot express, such as "Self (15-foot cone)", stays editable as it was written.
    if(node.type==='costField'&&readCost(value))return costField(common);
    if(node.type==='rangeField'&&readRange(value))return rangeField({...common,named:node.named,far:node.far});
    return env.field(['costField','rangeField'].includes(node.type)?{...node,type:'textField'}:itemFieldDefinition(node,t,env.locale,value),owner,callback);
  };
  const changed=(path,value)=>{
    if(type==='weapon'&&path==='sheet.proficient')write('sheet.proficiencyMode','manual');
    if(type==='weapon'&&path==='sheet.category')write('sheet.weaponGroup',value);
    if(type==='feature'&&path==='sheet.source'&&FEATURE_SOURCES.includes(value))write('sheet.category',value==='other'?'':value);
    if(type==='spell'&&path==='sheet.casting_time'){const kind=CASTING_TIMES.find(([stored])=>stored===value)?.[1];if(kind)write('sheet.actionType',kind);}
    if(type==='spell'&&path==='sheet.duration'&&DURATIONS.includes(value)){const held=value.startsWith('Concentration');write('sheet.concentration',held);const box=root.querySelector('[data-gw5-path="sheet.concentration"]');if(box)box.checked=held;}
    write(path,value);
  };
  const root=el(doc,'section','gw5-item-editor');root.dataset.itemType=type;
  const all=[];function collect(node){if(node.edition&&node.edition!==env.edition()||node.legacy&&!get(env.data(),node.path,''))return;if(node.path||node.type==='resourceField')all.push(node.path==='sheet.attack_type'?{...node,labelKey:'weaponAttackType'}:node);else for(const child of node.children||[])collect(child);}collect(layout.body);
  if(type==='weapon')all.push({type:'selectField',path:'sheet.attack_ability',labelKey:'weaponAbility',options:[{value:'none',labelKey:'weaponAbilityManual'},{value:'auto',labelKey:'weaponAbilityAuto'},...['str','dex','con','int','wis','cha'].map(value=>({value,labelKey:{str:'dnd5e.ui.forca',dex:'dnd5e.ui.destreza',con:'dnd5e.ui.constituicao',int:'dnd5e.ui.inteligencia',wis:'dnd5e.ui.sabedoria',cha:'dnd5e.ui.carisma'}[value]}))]},{type:'checkboxField',path:'sheet.proficient',labelKey:'weaponProficient'});
  if(type==='spell')all.push({type:'textField',path:'sheet.healingFormula',labelKey:'healingFormula'},{type:'selectField',path:'sheet.spell_ability',labelKey:'spellAbility',options:[{value:'default',labelKey:'defaultSpellAbility'},...['str','dex','con','int','wis','cha'].map(value=>({value,labelKey:{str:'dnd5e.ui.forca',dex:'dnd5e.ui.destreza',con:'dnd5e.ui.constituicao',int:'dnd5e.ui.inteligencia',wis:'dnd5e.ui.sabedoria',cha:'dnd5e.ui.carisma'}[value]}))]});
  if(type==='effect')all.push({type:'selectField',path:'sheet.duration.expires',labelKey:'expiryTiming',options:[{value:'',labelKey:'expiryManual'},{value:'start',labelKey:'expiryStart'},{value:'end',labelKey:'expiryEnd'}]});
  if(['weapon','armor','equipment','consumable'].includes(type))all.push({type:'checkboxField',path:'sheet.requiresAttunement',labelKey:'requiresAttunement'},{type:'numberField',path:'sheet.magicBonus',labelKey:'magicBonus'});
  const definitions=new Map(all.filter(node=>node.path).map(node=>[node.path,node]));
  const state=env.state||{edit:true},editable=env.canEdit!==false;root.classList.add('gw5-item-sheet');
  const values=type==='weapon'?[['sheet.damage','damage'],['sheet.range','range'],['sheet.weight','weight'],['sheet.cost','dnd5e.ui.custo']]:type==='armor'?[['sheet.base_ac','armorClass'],['sheet.str_req','dnd5e.ui.forca.minima'],['sheet.weight','weight'],['sheet.cost','dnd5e.ui.custo']]:type==='spell'?[['sheet.level','spellLevel'],['sheet.casting_time','castingTime'],['sheet.range','range'],['sheet.duration','duration']]:type==='effect'?[['sheet.category','dnd5e.ui.categoria'],['sheet.duration','duration']]:type==='class'?[['sheet.hit_die','dnd5e.ui.dado.de.vida'],['sheet.primary_ability','dnd5e.ui.atributo.primario']]:type==='race'?[['sheet.size','size'],['sheet.speed','speed']]:type==='feat'?[['sheet.prerequisite','dnd5e.ui.pre.requisito']]:type==='background'?[['sheet.feature_name','dnd5e.ui.caracteristica.de.antecedente']]:type==='feature'?[['sheet.source','dnd5e.ui.origem.classe.raca.etc'],['sheet.level','level']]:[['sheet.quantity','quantity'],['sheet.weight','weight'],['sheet.cost','dnd5e.ui.custo']];
  const descriptions=all.filter(node=>node.type==='textArea'&&!['sheet.materials','sheet.equipment'].includes(node.path));
  if(!descriptions.some(node=>node.path==='sheet.description'))descriptions.unshift({type:'textArea',path:'sheet.description',labelKey:'dnd5e.ui.descricao'});
  const modifier=all.find(node=>node.type==='modifierBuilder'),activities=['weapon','spell','feature','feat','equipment','consumable'].includes(type);
  const groups={
    weapon:[['itemCombat',['sheet.category','sheet.attack_type','sheet.damage','sheet.damage_type','sheet.versatile','sheet.range','sheet.attack_ability','sheet.proficient','sheet.attack_bonus','sheet.damage_bonus']],['dnd5e.ui.propriedades',all.filter(node=>node.path?.startsWith('sheet.props.')),'gw5-item-properties'],['itemPhysical',['sheet.weight','sheet.cost','sheet.requiresAttunement','sheet.magicBonus']]],
    armor:[['itemDefense',['sheet.armor_type','sheet.base_ac','sheet.add_dex','sheet.max_dex','sheet.str_req','sheet.stealth_disadvantage']],['itemPhysical',['sheet.weight','sheet.cost','sheet.requiresAttunement','sheet.magicBonus']]],
    equipment:[['itemPhysical',['sheet.category','sheet.quantity','sheet.weight','sheet.cost','sheet.costQuantity','sheet.requiresAttunement','sheet.magicBonus']]],
    consumable:[['itemConsumable',['sheet.subtype','sheet.quantity','sheet.uses','sheet.weight','sheet.cost','sheet.costQuantity','sheet.requiresAttunement','sheet.magicBonus']]],
    spell:[['dnd5e.ui.conjuracao',['sheet.level','sheet.school','sheet.casting_time','sheet.range','sheet.duration','sheet.classes']],['itemSpellResolution',['sheet.resolution','sheet.damage','sheet.healingFormula','sheet.spell_ability','sheet.concentration','sheet.ritual']],['dnd5e.ui.componentes',['sheet.components.v','sheet.components.s','sheet.components.m','sheet.materials'],'gw5-item-properties']],
    effect:[['itemEffectSetup',['sheet.category','sheet.duration.type','sheet.duration.value','sheet.duration.expires','sheet.concentration']]],
    feat:[['itemRequirements',['sheet.prerequisite']]],
    feature:[['itemFeatureSetup',['sheet.source','sheet.level',...all.filter(node=>node.type==='resourceField'),'sheet.recharge']]],
    race:[['itemAncestry',['sheet.subrace','sheet.age_alignment','sheet.size','sheet.senses.darkvision','sheet.ability_bonuses','sheet.ability_points','sheet.asi']],['itemMovement',['sheet.speed','sheet.movement.fly','sheet.movement.swim','sheet.movement.climb','sheet.movement.burrow']],['itemTraining',['sheet.languages','sheet.language_count','sheet.skill_proficiencies','sheet.damage_resistances']]],
    background:[['itemTraining',['sheet.skill_proficiencies','sheet.tool_proficiencies','sheet.languages','sheet.language_count','sheet.ability_options','sheet.equipment','sheet.feature_name']]],
    class:[['itemClassSetup',['sheet.hit_die','sheet.primary_ability','sheet.saving_throws','sheet.spellcasting_ability','sheet.spellcasting.progression']],['itemTraining',['sheet.armor_proficiencies','sheet.weapon_proficiencies','sheet.tool_proficiencies','sheet.skills','sheet.skill_count']]],
  };
  const own=node=>node.path||node.valuePath;
  /** Every field once, in the order of its group. Whatever a layout adds later lands in the last group. */
  function sections(skip=[]){
    const used=new Set(['core.name',...descriptions.map(own),...skip]),result=[],take=(label,paths,cls='')=>{const nodes=paths.map(path=>typeof path==='string'?definitions.get(path):path).filter(node=>node&&!used.has(own(node)));nodes.forEach(node=>used.add(own(node)));if(nodes.length)result.push({label,nodes,cls});};
    for(const [label,paths,cls]of groups[type]||[])take(label,paths,cls);
    take('itemOtherDetails',all.filter(node=>node.type!=='modifierBuilder'));return result;
  }
  function valueLabel(path){const value=get(env.data(),path,'');if(path==='sheet.range'&&value)return rangeText(t,value);if(path==='sheet.category'&&value&&type!=='weapon'&&type!=='effect')return categoryText(t,value);const own=definitions.get(path);if(own?.type==='choiceField')return choicesText(own.choices,value,t)||'—';if(own?.type==='abilityField')return abilityBonusText(value,t)||'—';if(type==='spell'&&value){if(path==='sheet.casting_time')return castingText(t,env.data().sheet||env.data());if(path==='sheet.duration'&&typeof value==='string')return durationText(t,value);}const choice=definitions.get(path)?.options?.find(option=>option.value===value);if(choice)return t(choice.labelKey||choice.label);if(typeof value==='boolean')return value?t('yes'):t('no');if(path==='sheet.uses'&&value&&typeof value==='object')return t('usesValue',{value:numeric(value.value),max:numeric(value.max)});if(path==='sheet.duration'&&value&&typeof value==='object')return value.type==='permanent'?t('permanent'):`${numeric(value.value)} ${t({rounds:'rounds',minutes:'minutes',session:'session'}[value.type]||'rounds')}`;if(path==='sheet.level'&&type==='spell'&&numeric(value)===0)return t('cantrips');if(path==='sheet.weight')return `${numeric(value)} ${t('weightUnit')}`;return String(value||value===0?value:'—');}
  const empty=path=>{const value=get(env.data(),path,'');return value===''||value===0||value===false||value===null||['none','default','manual','0'].includes(value)||typeof value==='object'&&path==='sheet.uses'&&!numeric(value.max)||valueLabel(path)==='—';};
  const damageName=id=>{const key=id&&'damageType'+id[0].toUpperCase()+id.slice(1);return key&&t(key)!==key?t(key).toLocaleLowerCase(env.locale):'';};
  function heading(){
    const box=el(doc,'header','gw5-item-hero'),glyph=el(doc,'div','gw5-item-emblem'),identity=el(doc,'div','gw5-item-identity-block'),tools=el(doc,'div','gw5-item-tools'),caption=type==='race'&&env.edition()==='2024'?t('species'):t(typeKeys[type]||'items');glyph.append(icon(doc,glyphs[type]||'star'));
    if(state.edit){const name=field({type:'textField',path:'core.name',labelKey:'name'},env.data(),changed);name.classList.add('gw5-item-name-field');name.querySelector('input').value=env.name();identity.append(name);}
    else identity.append(el(doc,'h2','',env.name()));
    const kinds=(type==='weapon'?['sheet.category','sheet.attack_type']:type==='spell'?['sheet.school']:type==='armor'?['sheet.armor_type']:type==='consumable'?['sheet.subtype']:[]).filter(path=>!empty(path)).map(valueLabel);
    identity.append(el(doc,'p','gw5-item-summary',[caption,...kinds].join(' · ')));
    tools.append(el(doc,'span','gw5-item-edition',t('edition'+env.edition())));
    if(editable&&env.state){
      const mode=el(doc,'button','gw5-head-button');mode.type='button';mode.append(icon(doc,'pencil'));mode.title=t('sheet.editMode');mode.setAttribute('aria-label',t('sheet.editMode'));mode.setAttribute('aria-pressed',String(!!state.edit));mode.dataset.gw5ItemEdit='';
      mode.onclick=()=>{state.edit=!state.edit;draw();root.querySelector('[data-gw5-item-edit]')?.focus();};tools.append(mode);
    }
    box.append(glyph,identity,tools);if(env.status)box.append(env.status());return box;
  }
  function written(text){
    return readingBlocks(text).map(block=>{
      if(!block.rows)return el(doc,'p',block.heading?'gw5-item-subhead':'',block.text);
      const table=el(doc,'table','gw5-item-table'),wrap=el(doc,'div','gw5-item-table-scroll');block.rows.forEach((cells,index)=>{const row=el(doc,'tr');row.append(...cells.map(cell=>el(doc,index?'td':'th','',cell)));table.append(row);});wrap.append(table);return wrap;
    });
  }
  // ---- reading: what the item does, without a field in sight
  function reading(){
    const nodes=[],facts=el(doc,'dl','gw5-item-facts'),shown=values.filter(([path])=>path==='sheet.level'&&type==='spell'||!empty(path));
    for(const [path,label]of shown){const fact=el(doc,'div');fact.append(el(doc,'dt','',t(label)),el(doc,'dd','',path==='sheet.damage'&&type==='weapon'?`${valueLabel(path)} ${damageName(get(env.data(),'sheet.damage_type',''))}`.trim():valueLabel(path)));facts.append(fact);}
    if(facts.childElementCount)nodes.push(facts);
    const text=el(doc,'div','gw5-item-reading');
    for(const node of descriptions){const value=String(get(env.data(),node.path,'')||''),body=type==='spell'&&node.path==='sheet.description'?spellRule(value):value;if(!body.trim())continue;if(node.path!=='sheet.description')text.append(el(doc,'h3','',t(node.labelKey)));text.append(...written(body));}
    if(text.childElementCount)nodes.push(text);
    const list=el(doc,'dl','gw5-item-reading-facts'),fact=(label,value)=>{if(!value)return;const line=el(doc,'div');line.append(el(doc,'dt','',label),el(doc,'dd','',value));list.append(line);};
    const repeated=[...shown.map(([path])=>path),...(type==='weapon'?['sheet.category','sheet.attack_type','sheet.damage_type']:type==='spell'?['sheet.school']:type==='armor'?['sheet.armor_type']:type==='consumable'?['sheet.subtype']:[])];
    for(const {label,nodes}of sections(repeated)){
      const marks=nodes.filter(node=>node.type==='checkboxField'&&get(env.data(),node.path,false)===true);
      for(const node of nodes)if(node.type==='resourceField'){const max=numeric(get(env.data(),node.maxPath,0));if(max)fact(t(node.labelKey),`${numeric(get(env.data(),node.valuePath,0))} / ${max}`);}else if(node.type!=='checkboxField'&&!empty(node.path))fact(t(node.path==='sheet.damage'?'damage':node.labelKey),valueLabel(node.path));
      if(marks.length)fact(t(label),marks.map(node=>t(node.labelKey)).join(', '));
    }
    if(modifier)for(const row of [get(env.data(),modifier.path,[])].flat().filter(row=>row?.target)){const target=modifier.targets?.find(entry=>entry.id===row.target),operation=target?.operations?.find(entry=>entry.id===row.operation);fact(target?t(target.labelKey):row.target,`${operation?t(operation.labelKey):row.operation} ${row.value}`);}
    if(activities)for(const row of [get(env.data(),'sheet.activities',[])].flat().filter(row=>row?.label)){
      const parts=[...(row.parts||[]),...(row.damageFormula?[{formula:row.damageFormula,type:row.damageType}]:[])].map(part=>`${part.formula} ${damageName(part.type)}`.trim());
      const save=row.saveAbility?`${t('dnd5e.ui.salvaguarda')} · ${t('advancement.ability.'+row.saveAbility)}${row.saveDC?` ${t('sheet.saveDC')} ${row.saveDC}`:''}`:'';if(parts.length||save)fact(row.label,[save,parts.join(' + ')].filter(Boolean).join(' · '));
    }
    if(list.childElementCount)nodes.push(list);if(!nodes.length)nodes.push(el(doc,'p','gw5-empty',t('noDescription')));return nodes;
  }
  // ---- editing: every field on one page
  function editing(){
    const nodes=[],narrative=el(doc,'div','gw5-item-narrative'),grid=el(doc,'div','gw5-item-detail-grid'),box=(label,cls='')=>{const section=el(doc,'section',`gw5-item-group-box ${cls}`);section.append(el(doc,'h3','',t(label)));return section;};
    for(const node of descriptions){const wrap=field(node,env.data(),changed);wrap.classList.add('gw5-item-text');narrative.append(wrap);}
    for(const {label,nodes,cls}of sections()){
      const section=box(label,cls),fields=el(doc,'div','gw5-item-field-grid');
      for(const node of nodes){const rendered=node.type==='resourceField'?resource(node):field(node,env.data(),changed);if(['textArea','resourceField','choiceField','abilityField'].includes(node.type)||node.type==='rangeField'&&node.named||node.path==='sheet.spell_ability')rendered.classList.add('gw5-item-field-wide');if(['sheet.attack_ability','sheet.materials'].includes(node.path))rendered.classList.add('gw5-item-field-wide');fields.append(rendered);}
      section.append(fields);grid.append(section);
    }
    nodes.push(narrative,grid);
    if(modifier){const section=box('dnd5e.ui.modificadores','gw5-item-modifiers');section.append(modifiers(modifier,env.data,changed));nodes.push(section);}
    if(activities)nodes.push(renderActivityEditor({doc,t,data:env.data(),canEdit:editable,onChange:rows=>changed('sheet.activities',rows)}));
    return nodes;
  }
  function draw(){root.dataset.edit=String(!!state.edit);const body=el(doc,'div','gw5-item-body');body.append(...(state.edit?editing():reading()));root.replaceChildren(heading(),body);}
  draw();return root;
}
