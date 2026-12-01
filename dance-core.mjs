export const limbs=[[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,25],[25,27],[24,26],[26,28]];
export function normalize(p,aspect=1){
  if(!p || ![11,12].every(i=>p[i]?.visibility>.5))return null;
  const cx=(p[11].x+p[12].x)/2,cy=(p[11].y+p[12].y)/2;
  const scale=Math.hypot((p[11].x-p[12].x)*aspect,p[11].y-p[12].y);
  if(scale<.025)return null;
  return p.map(v=>({x:(cx-v.x)*aspect/scale,y:(cy-v.y)/scale,visible:v.visibility>.5}));
}
export function similarity(a,b,full=false){
  if(!a||!b)return null;
  let sum=0,count=0;
  const selected=full?limbs:limbs.slice(0,6);
  for(const [i,j] of selected){
    if(!a[i].visible||!a[j].visible||!b[i].visible||!b[j].visible)continue;
    const ax=a[j].x-a[i].x,ay=a[j].y-a[i].y,bx=b[j].x-b[i].x,by=b[j].y-b[i].y;
    const length=Math.hypot(ax,ay)*Math.hypot(bx,by);
    if(length<.001)continue;
    sum+=Math.max(0,1-Math.acos(Math.max(-1,Math.min(1,(ax*bx+ay*by)/length)))/(Math.PI*.65));
    count++;
  }
  return count>=Math.ceil(selected.length*.75)?sum/count*100:null;
}
export function targetsFrom(samples){
  const targets=[];
  for(const hand of [15,16]){
    let last=-1;
    for(let i=1;i<samples.length-1;i++){
      const a=samples[i-1],b=samples[i],c=samples[i+1];
      if(!a.pose?.[hand].visible||!b.pose?.[hand].visible||!c.pose?.[hand].visible)continue;
      const speed=(u,v)=>Math.hypot(u.pose[hand].x-v.pose[hand].x,u.pose[hand].y-v.pose[hand].y)/(v.t-u.t);
      const incoming=speed(a,b),outgoing=speed(b,c);
      if(incoming>.65 && incoming>=outgoing && b.t-last>.55){
        targets.push({t:b.t,hand,x:b.pose[hand].x,y:b.pose[hand].y,state:'pending'});last=b.t;
      }
    }
  }
  return targets.sort((a,b)=>a.t-b.t);
}
export function segmentDistance(p,a,b){
  const dx=b.x-a.x,dy=b.y-a.y,length=dx*dx+dy*dy;
  const t=length?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/length)):0;
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}

export const hitWindow=.35;
export const hitRadius=.65;
export function judgeTarget(target,previous,wrist,elapsed,offset,rate=1){
  if(!previous?.visible || !wrist?.visible || elapsed<=0 || elapsed>=180 || Math.abs(offset)>hitWindow*rate)return false;
  const speed=Math.hypot(wrist.x-previous.x,wrist.y-previous.y)*1000/elapsed;
  return speed>.2*rate && segmentDistance(target,previous,wrist)<hitRadius;
}
