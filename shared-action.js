/** Bounds of a rolled action that travels from a player's sheet to the GM. */
import {DAMAGE_TYPES,RuleError} from './rules.js';

const invalid=()=>{throw new RuleError('activity_invalid');};
const DOCUMENT=/^(?:actor|token)-[\w%.~-]{1,120}$/,STEP=/^(?:use|attack|damage|(?:attack|damage|apply)\.p\d{1,2}|(?:save|resist|apply)\.(?:actor|token)-[\w%.~-]{1,120})$/;
const id=(value,limit=100)=>{if(typeof value!=='string'||!value||value.length>limit)invalid();return value;};
const optional=value=>value==null?null:id(value);
const whole=(value,low,high)=>{if(!Number.isInteger(value)||value<low||value>high)invalid();return value;};
const number=(value,limit=1e6)=>{if(!Number.isFinite(value)||Math.abs(value)>limit)invalid();return value;};
const documentKey=value=>{if(typeof value!=='string'||!DOCUMENT.test(value))invalid();return value;};

function cleanResult(name,row){
  const kind=name.split('.')[0],result={};
  if(kind==='use')return {used:true,...(row.castId?{castId:id(row.castId)}:{})};
  if(kind==='resist')return {resisted:true};
  if(kind==='apply')return {applied:true,amount:whole(row.amount||0,0,1e5),kind:['damage','healing','temporary'].includes(row.kind)?row.kind:null,
    ...(row.documentKey?{documentKey:documentKey(row.documentKey)}:{})};
  if(row.target)Object.assign(result,{target:{actorId:row.target.tokenId?optional(row.target.actorId):id(row.target.actorId),tokenId:optional(row.target.tokenId),sceneId:optional(row.target.sceneId)},documentKey:documentKey(row.documentKey)});
  result.total=row.total===null&&kind==='save'?null:whole(row.total,-1000,1e5);
  if(kind==='save')return {...result,dc:whole(row.dc,0,100),success:row.success===true};
  Object.assign(result,{natural:Number.isInteger(row.natural)?whole(row.natural,1,20):null,expression:String(row.expression||'').slice(0,400),critical:row.critical===true});
  if(kind==='damage'&&row.parts){
    if(!Array.isArray(row.parts)||row.parts.length>16)invalid();
    result.parts=row.parts.map(part=>({amount:whole(part?.amount,0,1e5),type:part.type===''||DAMAGE_TYPES.includes(part.type)?part.type:invalid(),group:part.group==='save'?'save':'main'}));
    result.extra=[];
  }
  if(row.source&&typeof row.source==='object')result.source=Object.fromEntries(Object.entries(row.source).filter(([key,value])=>key.length<=40&&(typeof value==='boolean'||typeof value==='string'&&value.length<=60)).slice(0,12));
  return result;
}
export function cleanResults(results){
  const rows=Object.entries(results||{}).filter(([,row])=>row&&typeof row==='object');
  if(rows.length>400)invalid();
  return Object.fromEntries(rows.filter(([name])=>STEP.test(name)).map(([name,row])=>[name,cleanResult(name,row)]));
}
function cleanArea(area){
  if(!Array.isArray(area?.markers)||area.markers.length>20||!Array.isArray(area.tokens)||area.tokens.length>500)invalid();
  const center=area.center&&{x:number(area.center.x),y:number(area.center.y)};
  return {markers:area.markers.map(value=>id(value)),tokens:area.tokens.map(value=>id(value)),...(center?{center}:{})};
}
export function cleanShared(entry){
  if(!entry||typeof entry!=='object'||Array.isArray(entry)||!Array.isArray(entry.marks)||entry.marks.length>200)invalid();
  return {id:id(entry.id),tokenId:optional(entry.tokenId),sceneId:optional(entry.sceneId),collection:id(entry.collection,40),itemId:id(entry.itemId,200),activityId:id(entry.activityId,48),
    slotLevel:entry.slotLevel===null?null:whole(entry.slotLevel,0,9),marks:entry.marks.map(value=>id(value)),results:cleanResults(entry.results),messageId:String(entry.messageId||'').slice(0,60),
    ...(entry.area?{area:cleanArea(entry.area)}:{})};
}
