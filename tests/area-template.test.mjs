import test from 'node:test';
import assert from 'node:assert/strict';
import {areaMarker,insideArea,mapScale,originDistance,placementMode,rangeFeet,tokenBox} from '../area-template.js';

const scale=mapScale({gridSize:50,imageScale:1}),box=(gridX,gridY,cells=1)=>tokenBox({gridX,gridY,cells},scale);
const held=(marker,...boxes)=>boxes.map(row=>insideArea(marker,row));

test('a square is five feet unless the map says otherwise',()=>{
  assert.equal(scale.foot,10);assert.equal(mapScale({gridSize:50,measureValue:10,measureUnit:'ft'}).foot,5);
  assert.ok(Math.abs(mapScale({gridSize:50,measureValue:1.5,measureUnit:'m'}).foot-10)<1e-9);assert.equal(mapScale({gridSize:50,imageScale:2}).foot,20);
});
test('a sphere snaps to a corner and holds the creatures whose square centre it covers',()=>{
  const ball=areaMarker({shape:'sphere',size:20},{aim:{x:502,y:497},scale});
  assert.deepEqual([ball.kind,ball.origin,ball.length],['circle',{x:500,y:500},200]);
  assert.deepEqual(held(ball,box(10,10),box(13,10),box(14,10),box(13,13),box(12,12)),[true,true,false,false,true]);
  assert.deepEqual(held(ball,box(14,10,2)),[false]);assert.deepEqual(held(ball,box(13,10,3)),[true],'One covered square is enough for a large creature.');
});
test('a cone is as wide as it is long and leaves from the caster',()=>{
  const caster=box(10,10),cone=areaMarker({shape:'cone',size:15,self:true},{caster,aim:{x:caster.x+500,y:caster.y},scale});
  assert.equal(cone.kind,'cone');assert.deepEqual(cone.origin,{x:550,y:525});assert.equal(cone.length,150);
  assert.ok(Math.abs(2*cone.length*Math.tan(cone.angle*Math.PI/360)-150)<1e-9);
  assert.deepEqual(held(cone,box(11,10),box(13,10),box(13,11),box(14,10),box(13,13),caster),[true,true,true,false,false,false]);
});
test('a line and a cube turn with the pointer, and an emanation needs no choice',()=>{
  const caster=box(10,10),line=areaMarker({shape:'line',size:60,width:5,self:true},{caster,aim:{x:caster.x,y:caster.y+500},scale});
  assert.deepEqual(held(line,box(10,11),box(10,22),box(10,23),box(11,15),caster),[true,true,false,false,false]);
  const cube=areaMarker({shape:'cube',size:15,self:true},{caster,aim:{x:caster.x-200,y:caster.y},scale});
  assert.deepEqual(held(cube,box(9,10),box(7,9),box(7,11),box(6,10),caster),[true,true,true,false,false]);
  assert.equal(placementMode({shape:'emanation',self:true},caster),'fixed');assert.equal(placementMode({shape:'sphere'},caster),'point');
  const aura=areaMarker({shape:'emanation',size:15,self:true},{caster,scale});
  assert.deepEqual(held(aura,box(13,10),box(14,10)),[true,false]);
});
test('a higher slot widens the area, and the distance starts at the edge of the caster',()=>{
  assert.equal(areaMarker({shape:'sphere',size:20,perSlot:20},{aim:{x:0,y:0},scale,steps:2}).length,600);
  const ball=areaMarker({shape:'sphere',size:20},{aim:{x:1050,y:500},scale});
  assert.equal(originDistance(ball,box(10,10),scale),50);
  assert.equal(rangeFeet('150 feet'),150);assert.equal(rangeFeet('1 mile'),5280);assert.equal(rangeFeet('Self (60-foot cone)'),null);
});

test('on hexagons an area covers creatures by the centres of their hexagons',()=>{
  const root=Math.sqrt(3),rowOf=index=>1/root+index*root/2-0.5;
  for(const [gridType,turned]of[['hex-vertical',false],['hex-horizontal',true]]){
    const hex=mapScale({gridSize:50,gridType,gridOffsetX:7,gridOffsetY:3}),at=(column,row,cells=1)=>{
      const along=column+row/2,down=rowOf(row);return tokenBox({gridX:turned?down:along,gridY:turned?along:down,cells},hex);};
    assert.equal(hex.grid,gridType);
    const middle=at(4,4),centre={x:middle.x,y:middle.y};
    assert.equal(middle.centres.length,1);assert.ok(Math.hypot(middle.centres[0].x-middle.x,middle.centres[0].y-middle.y)<1e-6);
    // The six neighbours are one cell away in every direction.
    const near=[[5,4],[3,4],[4,5],[4,3],[5,3],[3,5]].map(([column,row])=>at(column,row));
    for(const box of near)assert.ok(Math.abs(Math.hypot(box.x-middle.x,box.y-middle.y)-50)<1e-6);
    const ball=areaMarker({shape:'sphere',size:5},{aim:{x:centre.x+3,y:centre.y-2},scale:hex});
    assert.ok(Math.hypot(ball.origin.x-centre.x,ball.origin.y-centre.y)<1e-6,'The nearest hexagon centre is a point of origin.');
    assert.deepEqual(held(ball,middle,...near,at(6,4)),[true,true,true,true,true,true,true,false]);
    const corner=areaMarker({shape:'sphere',size:5},{aim:turned?{x:centre.x+29,y:centre.y+1}:{x:centre.x+1,y:centre.y+29},scale:hex});
    assert.ok(Math.abs(Math.hypot(corner.origin.x-centre.x,corner.origin.y-centre.y)-50/root)<1e-6,'So is the nearest corner.');
    assert.equal([middle,...near].filter(box=>insideArea(corner,box)).length,3);
    assert.equal(Math.round(originDistance(areaMarker({shape:'sphere',size:5},{aim:{x:at(7,4).x,y:at(7,4).y},scale:hex}),middle,hex)*10)/10,12.5);
    const aura=areaMarker({shape:'emanation',size:5,self:true},{caster:middle,scale:hex});
    assert.deepEqual(held(aura,...near),near.map(()=>true));
    const cube=areaMarker({shape:'cube',size:10},{aim:centre,scale:hex});assert.deepEqual([Math.round(cube.origin.x-centre.x),Math.round(cube.origin.y-centre.y)],[-50,-50]);
  }
  assert.equal(mapScale({gridSize:50,gridType:'toString'}).grid,'square');
});
