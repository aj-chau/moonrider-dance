import assert from 'node:assert/strict';
import fs from 'node:fs';
import {sequenceMatch,judgeTarget,hitWindow} from '../dance-core.mjs';
const data=JSON.parse(fs.readFileSync(new URL('../demos/macarena.v2.pose.json',import.meta.url)));
assert.equal(data.version,2);assert.equal(data.samples.length,255);
const results={matched:[],stationary:[],opposite:[],delayed:[]};
for(let t=1;t<6.5;t+=.2){
 const history=data.samples.filter(s=>s.t>=t-.6&&s.t<=t);
 const end=history.at(-1).t;
 const match=sequenceMatch(history,data.samples,end);
 if(!match)continue;
 results.matched.push(match.score);
 const stationary=history.map(s=>({...s,pose:history.at(-1).pose}));
 const still=sequenceMatch(stationary,data.samples,end);if(still)results.stationary.push(still.motion);
 const wrong=history.map(s=>({...s,pose:s.pose?.map(p=>({...p,x:-p.x}))}));
 const opposite=sequenceMatch(wrong,data.samples,end);if(opposite)results.opposite.push(opposite.score);
 const delayed=history.map(s=>({...s,t:s.t+.15}));
 const late=sequenceMatch(delayed,data.samples,end+.15);if(late)results.delayed.push(late.offsetMs);
 assert.equal(sequenceMatch(history.map(s=>({...s,pose:null})),data.samples,end),null);
 assert.equal(sequenceMatch(history.slice(-2),data.samples,end),null);
}
const avg=a=>a.reduce((s,v)=>s+v,0)/a.length;
assert.ok(results.matched.length>20);
assert.ok(avg(results.matched)>98);
assert.ok(avg(results.stationary)<35);
assert.ok(avg(results.opposite)<85);
assert.ok(avg(results.delayed)<-80);
// Identical movement at half speed retains its score.
const slow=data.samples.filter(s=>s.t>=2.65&&s.t<=3);
assert.ok(sequenceMatch(slow,data.samples,slow.at(-1).t,.5).score>98);
assert.equal(sequenceMatch(slow,data.samples.map(s=>({...s,scorable:false})),slow.at(-1).t,.5),null);
assert.ok(data.targets.every(t=>t.t>=.4&&t.t<7));
const hit=new Set();let previous=null;
for(const sample of data.samples){
 const history=data.samples.filter(s=>s.t<=sample.t&&s.t>=sample.t-.65);
 const match=sequenceMatch(history,data.samples,sample.t);
 if(match&&match.pose>=65&&match.motion>=45&&match.score>=65&&previous){
  data.targets.forEach((target,i)=>{
   if(Math.abs(sample.t-target.t)<=hitWindow&&judgeTarget(target,previous.pose?.[target.hand],sample.pose?.[target.hand],(sample.t-previous.t)*1000,sample.t-target.t))hit.add(i);
  });
 }
 previous=sample;
}
assert.equal(hit.size,data.targets.length,'Teacher replay should hit every scored target');
console.log('Teacher replay hit '+hit.size+'/'+data.targets.length+' targets');
console.log(JSON.stringify(Object.fromEntries(Object.entries(results).map(([k,v])=>[k,{n:v.length,mean:avg(v)}])),null,2));
