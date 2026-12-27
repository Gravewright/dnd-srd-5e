import {numeric} from './rules.js';
import {ACTION_GROUPS,actionBlocked,addMissingActions,castingLevels,castingUses,choosesDamage,hasLimits,optionName,sequenceSlots,setRecharged,slotOptions,takeSlot} from './monster-actions.js';
import {compendiumItem} from './item-drop.js';
import {matchesEdition} from './edition.js';

const el=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const fail=code=>Object.assign(new Error(code),{code});
const SYSTEM='gravewright.5e-srd';

/** Windows that run a stat block: its attack sequence and its spell list. */
export function createMonsterActions(host,system,ui){
  const {api,signal}=host,t=(key,args)=>api.i18n.t(key,args),controller=ui.controller;
  async function document(kind,match){
    const {packs}=await api.compendiums.state();
    for(const pack of packs){
      if(pack.systemId!==SYSTEM)continue;
      const entry=pack.entries.find(entry=>entry.kind===kind&&match(entry));if(!entry)continue;
      const {entries}=await api.compendiums.read({packId:pack.id,ids:[entry.id]});
      if(entries?.[0])return {raw:entries[0],id:entry.id};
    }
    return null;
  }
  async function spellOf(ref){
    const found=await document('item',entry=>entry.id===ref),item=found&&compendiumItem(found.raw,found.id);
    if(item?.type!=='spell')throw fail('monsterSpellMissing');return item;
  }
  /** Copy what the compendium monster of the same name and edition has and this sheet lacks. */
  async function addFromCompendium(data,name){
    const edition=data.rulesEdition||'2014',wanted=String(name||'').trim().toLowerCase();
    const {packs}=await api.compendiums.state();
    for(const pack of packs){
      if(pack.systemId!==SYSTEM)continue;
      const ids=pack.entries.filter(entry=>entry.kind==='actor'&&entry.type==='monster'&&entry.name.trim().toLowerCase()===wanted&&(!entry.variant||entry.variant===edition)).map(entry=>entry.id);
      if(!ids.length)continue;
      const {entries}=await api.compendiums.read({packId:pack.id,ids});
      for(const raw of entries){
        const document=raw.type?raw:raw.data,source=document?.data;
        if(source&&matchesEdition(source,edition))return addMissingActions(data,source);
      }
    }
    throw fail('monsterCompendiumMissing');
  }
  function modeSelect(doc,body){return ui.select(doc,body,'dnd5e.ui.modo',[['normal',t('dnd5e.ui.normal')],['advantage',t('dnd5e.ui.vantagem')],['disadvantage',t('dnd5e.ui.desvantagem')]],'normal');}
  async function sheet(source){const view=await api.actors.sheet(source.actorId,source.tokenId?{tokenId:source.tokenId}:{});if(!view.canEdit)throw fail('permission_denied');return view.data;}
  const stored=(data,id)=>[...(data.attacks||[]),...(data.monsterActions||[])].find(row=>row.id===id);

  /** A task lock shared by every control of one window. */
  function runner(body,notice){
    let busy=false;
    return async task=>{
      if(busy||signal?.aborted)return;busy=true;notice.hidden=true;body.setAttribute('aria-busy','true');
      const controls=[...body.querySelectorAll('button,select,input')].filter(node=>!node.disabled);controls.forEach(node=>{node.disabled=true;});
      try{await task();}catch(cause){ui.showError(notice,cause);}finally{busy=false;body.removeAttribute('aria-busy');controls.forEach(node=>{if(node.isConnected)node.disabled=false;});}
    };
  }
  /** Open whatever one action does. A plain attack is rolled by the sequence itself. */
  async function use({doc,source,item,option={}}){
    source=await ui.context(source);
    if(item.data?.casting){
      if(!option.spell)return openCasting({doc,source,item});
      const groups=item.data.casting.groups,group=groups.findIndex(row=>row.spells.some(spell=>spell.name===option.spell)),spell=groups[group]?.spells.findIndex(row=>row.name===option.spell);
      if(group<0)throw fail('monsterSpellMissing');
      return cast({doc,source,item,group,spell,level:option.level});
    }
    if(item.data?.sequence&&!item.data.activities?.length)return openSequence({doc,source,item});
    return ui.open({doc,source,collection:item.type==='weapon'?'attacks':'monsterActions',item,direct:true});
  }
  async function cast({doc,source,item,group,spell,slot=group,level}){
    const entry=item.data.casting.groups[group].spells[spell];
    return ui.open({doc,source,collection:'monsterActions',item,spell:await spellOf(entry.ref),casting:{group,spell,slot,...(level?{level}:{})},direct:true});
  }
  async function openSequence({doc,source,item}){
    source=await ui.context(source);
    const {window,body}=ui.modal(doc,item.name),notice=ui.noticeFor(doc),run=runner(body,notice),parentId=crypto.randomUUID();
    let variant=0,count,used=[],results=[],paid=!hasLimits(item);
    const ids=new Map();let mode='normal',data=await sheet(source);
    async function pay(){
      if(paid)return;
      const parent=await controller.prepare({id:parentId,source,collection:'monsterActions',itemId:item.id});
      await controller.use(parent.id);paid=true;
    }
    function draw(){
      if(!window.isConnected)return;
      const plan=sequenceSlots(data,item,{variant,count});body.replaceChildren(el(doc,'p','gw5-item-description',item.data.description));
      const settings=el(doc,'div','gw5-activity-options');body.append(settings);
      const variants=item.data.sequence.variants;
      if(variants.length>1&&!used.some(Boolean)){
        const label=row=>[row.form,row.steps.map(step=>`${step.count} × ${step.options.map(option=>option.spell||option.action).join(' / ')}`).join(' + ')].filter(Boolean).join(': ');
        const input=ui.select(doc,settings,'monsterSequence',variants.map((row,index)=>[index,label(row)]),variant);input.onchange=()=>{variant=Number(input.value);draw();};
      }
      const modes=modeSelect(doc,settings);modes.value=mode;modes.onchange=()=>{mode=modes.value;};
      if(plan.roll&&!Number.isInteger(count)){
        const roll=el(doc,'button','gw5-button',t('monsterRollCount',{die:plan.roll}));roll.type='button';roll.dataset.gw5SequenceCount='';ids.set('count',ids.get('count')||crypto.randomUUID());
        roll.onclick=()=>run(async()=>{const message=await api.dice.roll(plan.roll,{label:item.name.slice(0,48),visibility:'public'},{requestId:ids.get('count'),signal});count=Number((message.roll?.result??message.result??message).value.value);draw();});settings.append(roll);
      }
      const rows=el(doc,'section','gw5-activity-targets');body.append(rows,notice);
      if(item.data.sequence.note)rows.append(el(doc,'p','gw5-item-detail',item.data.sequence.note));
      plan.slots.forEach((slot,index)=>{
        const row=el(doc,'div','gw5-activity-target gw5-sequence-slot'),options=slotOptions(plan,index,used),done=results[index];row.dataset.gw5SequenceSlot=String(index);
        if(used[index]?.skipped){row.append(el(doc,'strong','',t('monsterReplaced')));rows.append(row);return;}
        if(done){
          row.append(el(doc,'strong','',done.name),el(doc,'span','',done.total===undefined?t('monsterUsed'):`${done.total}${done.natural===20?` · ${t('critical')}`:''}`));
          if(done.id){const next=el(doc,'button','gw5-button',t('activityContinue'));next.type='button';next.dataset.gw5SequenceContinue='';next.onclick=()=>void ui.open({doc,id:done.id});row.append(next);}
          rows.append(row);return;
        }
        if(!options.length){row.append(el(doc,'strong','',t('monsterNoOption')));rows.append(row);return;}
        const input=options.length>1?ui.select(doc,row,'monsterOption',options.map((option,key)=>[key,optionName(option)+(option.replaces?` · ${t('monsterReplaces')}`:'')]),0):null;
        if(!input)row.append(el(doc,'strong','',optionName(options[0])));
        const detail=[slot.optional?t('monsterOptional'):'',slot.when].filter(Boolean).join(' · ');if(detail)row.append(el(doc,'span','gw5-item-detail',detail));
        const go=el(doc,'button','gw5-button',t('useActivity'));go.type='button';go.dataset.gw5SequenceUse='';
        const label=()=>{const option=options[Number(input?.value||0)];go.textContent=t(option.item.type==='weapon'?'activityAttack':'useActivity');};if(input)input.onchange=label;label();
        go.onclick=()=>run(async()=>{
          const option=options[Number(input?.value||0)];
          // The parent charges its legendary cost or use with the first step.
          await pay();
          if(option.item.type==='weapon'){
            const key=`${index}:${option.item.id}`;ids.set(key,ids.get(key)||crypto.randomUUID());
            const action=await controller.prepare({id:ids.get(key),source,collection:'attacks',itemId:option.item.id,options:{mode,visibility:'public'}});
            const rolled=await controller.roll(action.id,'attack');await ui.attach(action,doc);
            results[index]={id:action.id,name:optionName(option),total:rolled.total,natural:rolled.natural};
          }else{
            data=await sheet(source);await use({doc,source,item:stored(data,option.item.id)||option.item,option});
            results[index]={name:optionName(option)};
          }
          used=takeSlot(plan,used,index,option);data=await sheet(source);draw();
        });
        row.append(go);rows.append(row);
      });
      if(!plan.slots.length&&!plan.roll)rows.append(el(doc,'p','gw5-empty',t('empty')));
    }
    draw();return window;
  }
  async function openCasting({doc,source,item}){
    source=await ui.context(source);
    const {window,body}=ui.modal(doc,item.name),notice=ui.noticeFor(doc),run=runner(body,notice);
    function draw(){
      if(!window.isConnected)return;
      const {casting}=item.data,facts=[casting.ability?t('advancement.ability.'+casting.ability):'',casting.dc?t('monsterCastingDC',{dc:casting.dc}):'',Number.isInteger(casting.attack)?t('monsterCastingAttack',{bonus:casting.attack}):'',casting.casterLevel?t('monsterCasterLevel',{level:casting.casterLevel}):''].filter(Boolean);
      body.replaceChildren(el(doc,'p','gw5-item-detail',facts.join(' · ')),notice);
      casting.groups.forEach((group,index)=>{
        const box=el(doc,'section','gw5-casting-group'),title=group.kind==='slots'?`${t('spellLevel'+group.level)} · ${numeric(group.uses.value)} / ${numeric(group.uses.max)}`:t({atWill:'monsterAtWill',day:'monsterPerDay',free:'monsterSpells'}[group.kind]);
        box.append(el(doc,'h4','',title));
        group.spells.forEach((entry,spell)=>{
          const row=el(doc,'div','gw5-activity-target'),name=el(doc,'strong','',entry.name),details=[entry.castLevel?t('spellLevel'+entry.castLevel):entry.level===0?t('monsterCantrip'):'',entry.note==='included in AC'?t('monsterIncludedInAC'):entry.note||'',entry.uses?`${numeric(entry.uses.value)} / ${numeric(entry.uses.max)}`:''].filter(Boolean);
          row.append(name);if(details.length)row.append(el(doc,'span','gw5-item-detail',details.join(' · ')));
          const levels=castingLevels(item,{group:index,spell}).filter(level=>!level.uses||numeric(level.uses.value)>0),slot=entry.level>0&&levels.length>1?ui.select(doc,row,'slotLevel',levels.map(level=>[level.group,t('spellLevel'+level.level)]),levels[0].group):null;
          const uses=castingUses({group,entry}),go=el(doc,'button','gw5-button',t('castSpell'));go.type='button';go.dataset.gw5MonsterSpell=entry.name;
          go.disabled=!!uses&&!levels.length;
          go.onclick=()=>run(async()=>{const chosen=slot?levels.find(level=>level.group===Number(slot.value)):levels[0];await cast({doc,source,item,group:index,spell,slot:chosen?.group??index,level:chosen?.level||undefined});const data=await sheet(source);item=stored(data,item.id)||item;draw();});
          row.append(go);box.append(row);
        });
        body.append(box);
      });
    }
    draw();return window;
  }
  return {use,openSequence,openCasting,addFromCompendium};
}

/** The buttons of one stat block, grouped the way the block prints them. */
export function renderMonsterActions(env){
  const {doc,t,button,field}=env,root=el(doc,'div','gw5-monster-actions'),draft=env.draft(),edition=env.edition(),editable=env.view().canEdit;
  const rows=(draft.monsterActions||[]).filter(item=>matchesEdition(item.data,edition));
  const change=(id,update)=>{const list=structuredClone(env.draft().monsterActions||[]),row=list.find(item=>item.id===id);if(!row)return;update(row,list);env.changed('sheet.monsterActions',list);env.onUpdate?.();};
  const head=el(doc,'div','gw5-row gw5-monster-actions-tools');
  if(choosesDamage(draft))head.append(env.chooser(t('monsterDamageChoice'),[['',t('damageUntyped')],...env.damageTypes],draft.chosenDamageType||'',value=>{env.changed('sheet.chosenDamageType',value);env.onUpdate?.();}));
  if(env.addFromCompendium){const add=button(t('monsterAddActions'),env.addFromCompendium,!editable);add.dataset.gw5AddActions='';head.append(add);}
  if(head.childElementCount)root.append(head);
  for(const group of ACTION_GROUPS){
    const list=rows.filter(item=>item.data.group===group);if(!list.length)continue;
    const box=el(doc,'div','gw5-list gw5-monster-action-group');box.dataset.gw5ActionGroup=group;
    box.append(el(doc,'h4','',t({action:'monsterActionButtons',bonus:'bonusAction',reaction:'reaction',legendary:'dnd5e.ui.acoes.lendarias',trait:'monsterTraits'}[group])));
    for(const item of list){
      const data=item.data,row=el(doc,'article','gw5-item gw5-monster-action'),details=el(doc,'details','gw5-monster-action-text'),blocked=actionBlocked(draft,item);row.dataset.entryId=item.id;row.dataset.gw5MonsterAction=item.name;
      details.append(el(doc,'summary','',item.name),el(doc,'p','gw5-item-description',data.description||''));row.append(details);
      const badges=el(doc,'div','gw5-row gw5-monster-action-limits');
      if(data.rechargeRoll)badges.append(rechargeToggle(env,item,ready=>{const next=structuredClone(env.draft());setRecharged(next,item.id,ready);env.changed('sheet.monsterActions',next.monsterActions);env.onUpdate?.();}));
      if(data.uses&&numeric(data.uses.max)>0)badges.append(env.pips(t(data.recharge==='long'?'monsterPerDay':'dnd5e.ui.usos'),numeric(data.uses.value),numeric(data.uses.max),value=>change(item.id,target=>{target.data.uses.value=value;})));
      if(data.legendaryCost)badges.append(el(doc,'span','gw5-item-detail',t(data.legendaryCost===1?'monsterLegendaryCostOne':'monsterLegendaryCost',{count:data.legendaryCost})));
      if(data.usedThisRound)badges.append(el(doc,'span','gw5-item-detail',t('monsterUsedThisRound')));
      if(JSON.stringify(data.sequence||'').includes('"heads"')){const heads=field({type:'numberField',path:'sheet.heads',labelKey:'monsterHeads'});heads.dataset.gw5Heads='';badges.append(heads);}
      if(badges.childElementCount)row.append(badges);
      const controls=el(doc,'div','gw5-row gw5-item-actions');
      const act=(label,run)=>{const node=button(t(label),run,!editable||!!blocked);node.classList.add('gw5-monster-action-use');node.setAttribute('aria-label',`${t(label)} · ${item.name}`);if(blocked)node.title=t(blocked);controls.append(node);return node;};
      if(data.sequence)act('monsterSequence',()=>env.runAction('sequence',item)).dataset.gw5Sequence='';
      if(data.casting)act('dnd5e.ui.magias',()=>env.runAction('casting',item)).dataset.gw5Casting='';
      if(data.activities?.length||!data.sequence&&!data.casting)act('useActivity',()=>env.runAction('activity',item)).dataset.gw5UseAction='';
      row.append(controls);box.append(row);
    }
    root.append(box);
  }
  return root;
}
export function rechargeToggle({doc,t,button,view},item,onChange){
  const {min,ready}=item.data.rechargeRoll,label=t('monsterRecharge',{range:min>=6?'6':`${min}–6`}),node=button(label,()=>onChange(!ready),!view().canEdit);
  node.classList.add('gw5-monster-recharge');node.dataset.gw5Recharge='';node.setAttribute('aria-pressed',String(ready!==false));node.title=t(ready!==false?'monsterRecharged':'monsterNotRecharged');node.setAttribute('aria-label',`${label} · ${item.name} · ${node.title}`);return node;
}
