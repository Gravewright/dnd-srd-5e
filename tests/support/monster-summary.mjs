/** One readable line per stored action, so a test can state what the printed stat block says. */
const duration=until=>until?(until.unit==='turn'?`until the ${until.expires} of the ${until.of}'s next turn`:`for ${until.value} ${until.unit}`):'';
const parts=rows=>(rows||[]).map(part=>`${part.formula} ${part.choice?.join('|')||part.type}`.trim()).join(' + ');
const conditions=rows=>(rows||[]).map(row=>[row.ids.join(' and '),row.always&&'always',row.on&&row.on!=='failure'?`on ${row.on}`:'',row.maxSize&&`up to ${row.maxSize}`,row.escapeDC&&`escape ${row.escapeDC}`,duration(row.until)].filter(Boolean).join(' ')).join(', ');
const outcome=row=>[parts(row.parts),conditions(row.conditions),row.repeat&&`repeats ${row.repeat}`].filter(Boolean).join(', ');

function activity(row,data){
  const save=(row.saveOptions||[row.saveAbility]).join('/');
  return [
    row.attack&&`+${data.attack_bonus} ${data.range}`,
    row.check&&`check ${row.check}`,
    row.damageKind,
    parts(row.parts),
    ...(row.alternatives||[]).map(item=>`or ${parts(item.parts)} ${item.text}`),
    ...(row.extra||[]).map(item=>`extra ${outcome(item)} (${item.text})`),
    row.saveAbility&&`${save} ${row.saveDC}${row.onSave==='half'?' half':''}`,
    row.saveParts&&`failure ${parts(row.saveParts)}`,
    conditions(row.conditions),
    row.repeat&&`repeats ${row.repeat}`,
    row.margin&&`by ${row.margin.by}: ${outcome(row.margin)}`,
    row.second&&`second failure: ${outcome(row.second)}`,
    row.instead&&`or ${conditions(row.instead)}`,
    row.area&&'area',
  ].filter(Boolean).join(' · ');
}

const option=item=>item.spell?`${item.spell}${item.level?` (level ${item.level})`:''}`:item.action;
const step=row=>`${row.count===1?'':`${row.count}x `}${row.options.map(option).join('|')}${row.optional?'?':''}${row.different?' (different)':''}${row.limit?` (${row.limit.action} max ${row.limit.max})`:''}${row.when?` [${row.when}]`:''}`;
function sequence(row){
  return [
    row.lead&&`first ${step(row.lead)}`,
    row.variants.map(item=>(item.form?`${item.form}: `:'')+item.steps.map(step).join(', ')).join(' OR '),
    ...(row.replace||[]).map(item=>`replace ${item.max===99?'any':item.max}${item.for?` ${item.for.join('|')}`:''} with ${item.with.map(option).join('|')}${item.when?` [${item.when}]`:''}`),
    row.note&&`note: ${row.note}`,
  ].filter(Boolean).join(' · ');
}

function casting(row){
  const spell=item=>`${item.name}${item.castLevel&&item.castLevel!==item.level?` at ${item.castLevel}`:''}${item.uses?` ${item.uses.max}/day`:''}${item.note?` (${item.note})`:''}`;
  return [
    [row.ability,row.dc&&`DC ${row.dc}`,row.attack&&`+${row.attack}`,row.casterLevel&&`caster ${row.casterLevel}`].filter(Boolean).join(' '),
    ...row.groups.map(group=>`${group.kind}${group.level?` ${group.level}`:''}${group.uses?` x${group.uses.max}`:''}: ${group.spells.map(spell).join(', ')}`),
  ].join(' · ');
}

export function summarize(monster){
  const lines=[];
  for(const [collection,items]of [['attack',monster.attacks],['action',monster.monsterActions]])for(const item of items||[]){
    const data=item.data;
    lines.push([
      `${collection==='attack'?'attack':data.group} ${item.name}`,
      ...(data.activities||[]).map(row=>activity(row,data)),
      data.sequence&&sequence(data.sequence),
      data.casting&&casting(data.casting),
      data.excludes&&`not ${data.excludes.join(', ')}`,
      data.only&&`only ${data.only.join(', ')}`,
      data.rechargeRoll&&`recharge ${data.rechargeRoll.min}`,
      data.uses&&`${data.uses.max}/${data.recharge==='long'?'day':data.recharge||'use'}`,
      data.legendaryCost&&`cost ${data.legendaryCost}`,
      data.oncePerTurn&&'once per turn',
      data.oncePerRound&&'once per round',
    ].filter(Boolean).join(' · '));
  }
  return lines;
}
