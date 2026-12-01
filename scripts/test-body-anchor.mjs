import assert from 'node:assert/strict';
import {bodyProjection,normalize} from '../dance-core.mjs';
const raw=Array.from({length:33},()=>({x:.5,y:.5,visibility:1}));
raw[11].x=.4;raw[12].x=.6;
for(const [width,height] of [[1200,600],[500,900]]){
 const a=bodyProjection(raw,width,height,640,480);
 const moved=raw.map(p=>({...p,x:p.x+.1,y:p.y+.1}));
 const b=bodyProjection(moved,width,height,640,480);
 const target={x:.7,y:-.3},fit=Math.min(width/640,height/480);
 assert.ok(Math.abs(b.xy(target)[0]-a.xy(target)[0]+64*fit)<1e-8);
 assert.ok(Math.abs(b.xy(target)[1]-a.xy(target)[1]-48*fit)<1e-8);
 const bigger=raw.map(p=>({...p,x:.5+(p.x-.5)*1.5,y:.5+(p.y-.5)*1.5}));
 assert.ok(Math.abs(bodyProjection(bigger,width,height,640,480).unit/a.unit-1.5)<1e-8);
 const normalized=normalize(raw,640/480);
 for(const i of [11,12,15,16]){
  const [x,y]=a.xy(normalized[i]);
  assert.ok(Math.abs(x-((width-640*fit)/2+(1-raw[i].x)*640*fit))<1e-8);
  assert.ok(Math.abs(y-((height-480*fit)/2+raw[i].y*480*fit))<1e-8);
 }
}
assert.equal(bodyProjection(null,800,600,640,480),null);
raw[11].visibility=.2;
assert.equal(bodyProjection(raw,800,600,640,480),null);
console.log('Body anchor follows translation and size; avatar matches camera; uncertain shoulders have no fallback');
