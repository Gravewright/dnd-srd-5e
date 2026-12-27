/** Areas of the rules as map markers, in scene pixels. No page and no server here. */
const CONE=2*Math.atan(0.5)*180/Math.PI,NEAR=0.01;
const finite=(value,fallback)=>Number.isFinite(Number(value))&&Number(value)>0?Number(value):fallback;

/** Pixels per square and per foot. Without a known unit one square is 5 feet, as the SRD draws it. */
export function mapScale(map={}){
  const zoom=finite(map.imageScale,1),cell=finite(map.gridSize,70)*zoom,value=finite(map.measureValue,1),unit=String(map.measureUnit||'').trim().toLowerCase().replace(/\.$/,'');
  const feet=/^(?:ft|feet|foot|'|′|pés?|pies?)$/.test(unit)?1:/^(?:m|metros?|met(?:er|re)s?)$/.test(unit)?0.3:0;
  return {cell,foot:feet?cell/value*feet:cell/5,x:Number(map.gridOffsetX||0)*zoom,y:Number(map.gridOffsetY||0)*zoom};
}
export function tokenBox(token,scale){
  const size=finite(token.cells,1)*scale.cell;
  return {x:scale.x+Number(token.gridX||0)*scale.cell+size/2,y:scale.y+Number(token.gridY||0)*scale.cell+size/2,half:size/2,cells:finite(token.cells,1)};
}
const line=(value,offset,step)=>offset+Math.round((value-offset)/step)*step;
const boxAt=(boxes,point)=>boxes.find(box=>Math.abs(point.x-box.x)<=box.half&&Math.abs(point.y-box.y)<=box.half);

/** Whether the area starts at its caster and only turns, only moves, or needs no choice at all. */
export function placementMode(template,caster){
  if(!template.self||!caster)return 'point';
  return template.shape==='emanation'?'fixed':'direction';
}
/** The marker of one area. `aim` is the pointer; `angle`, in radians, replaces it for the keyboard. */
export function areaMarker(template,{caster=null,aim,scale,boxes=[],steps=0}){
  const size=(template.size+(template.perSlot||0)*steps)*scale.foot,mode=placementMode(template,caster),{cell}=scale;
  if(mode==='fixed')return {kind:'circle',origin:{x:caster.x,y:caster.y},length:size+caster.half,width:0,direction:0,angle:90};
  if(mode==='direction'){
    const dx=aim.x-caster.x,dy=aim.y-caster.y,angle=Math.atan2(dy,dx),cos=Math.cos(angle),sin=Math.sin(angle);
    if(template.shape==='cube'){
      const across=Math.abs(dx)>=Math.abs(dy),sign=(across?dx:dy)<0?-1:1,slide=Math.max(-size/2,Math.min(size/2,across?dy:dx));
      const near=(across?caster.x:caster.y)+sign*caster.half,start=sign>0?near:near-size,side=line((across?caster.y:caster.x)+slide-size/2,across?scale.y:scale.x,cell);
      return {kind:'rect',origin:across?{x:start,y:side}:{x:side,y:start},length:size,width:size,direction:0,angle:90};
    }
    // The first square of a cone or a line touches the caster's own space.
    const reach=caster.half/Math.max(Math.abs(cos),Math.abs(sin)),edge={x:caster.x+cos*reach,y:caster.y+sin*reach},direction=((angle*180/Math.PI)%360+360)%360;
    if(template.shape==='cone')return {kind:'cone',origin:edge,length:size,width:0,direction,angle:CONE};
    const half=(template.width||5)*scale.foot/2;
    return {kind:'rect',origin:{x:edge.x+sin*half,y:edge.y-cos*half},length:size,width:half*2,direction,angle:90};
  }
  if(template.shape==='emanation'){
    const box=boxAt(boxes,aim),space=(template.space||5)*scale.foot,half=box?box.half:space/2;
    const center=box||{x:line(aim.x-half,scale.x,cell)+half,y:line(aim.y-half,scale.y,cell)+half};
    return {kind:'circle',origin:{x:center.x,y:center.y},length:size+half,width:0,direction:0,angle:90};
  }
  if(['cube','square'].includes(template.shape))return {kind:'rect',origin:{x:line(aim.x-size/2,scale.x,cell),y:line(aim.y-size/2,scale.y,cell)},length:size,width:size,direction:0,angle:90};
  return {kind:'circle',origin:{x:line(aim.x,scale.x,cell),y:line(aim.y,scale.y,cell)},length:size,width:0,direction:0,angle:90};
}
export function covers(marker,x,y){
  const dx=x-marker.origin.x,dy=y-marker.origin.y;
  if(marker.kind==='circle')return Math.hypot(dx,dy)<=marker.length+NEAR;
  const turn=marker.direction*Math.PI/180,along=dx*Math.cos(turn)+dy*Math.sin(turn),across=dy*Math.cos(turn)-dx*Math.sin(turn);
  if(along<-NEAR||along>marker.length+NEAR)return false;
  if(marker.kind==='rect')return across>=-NEAR&&across<=marker.width+NEAR;
  return Math.abs(across)<=along*Math.tan(marker.angle*Math.PI/360)+NEAR;
}
/** A creature is inside when the area holds the centre of at least one of its squares. */
export function insideArea(marker,box){
  const count=Math.max(1,Math.round(box.cells)),step=box.half*2/count;
  for(let row=0;row<count;row++)for(let column=0;column<count;column++)
    if(covers(marker,box.x-box.half+(column+0.5)*step,box.y-box.half+(row+0.5)*step))return true;
  return false;
}
/** Outline of a marker in its own rotated space, as an SVG path. */
export function areaPath({kind,length,width,angle}){
  if(kind==='circle')return `M${-length} 0a${length} ${length} 0 1 0 ${2*length} 0a${length} ${length} 0 1 0 ${-2*length} 0`;
  if(kind==='rect')return `M0 0H${length}V${width}H0Z`;
  const half=length*Math.tan(angle*Math.PI/360);return `M0 0L${length} ${-half}V${half}Z`;
}
/** Printed range in feet; null when the area starts at the caster or the text gives no distance. */
export function rangeFeet(text){const match=/^(\d+) (ft|feet|miles?)\b/i.exec(String(text||''));return match?Number(match[1])*(/^mi/i.test(match[2])?5280:1):null;}
/** Distance from the caster's space to the point of origin, in feet. */
export function originDistance(marker,caster,scale){
  const center=marker.kind==='rect'?{x:marker.origin.x+marker.length/2,y:marker.origin.y+marker.width/2}:marker.origin;
  return Math.max(0,Math.max(Math.abs(center.x-caster.x),Math.abs(center.y-caster.y))-caster.half)/scale.foot;
}
