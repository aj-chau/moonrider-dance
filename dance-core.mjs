export const limbs=[[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,25],[25,27],[24,26],[26,28]];
export function bodyProjection(raw,width,height,videoWidth,videoHeight){
  if(!raw||![11,12].every(i=>raw[i]?.visibility>.5)||!videoWidth||!videoHeight)return null;
  const aspect=videoWidth/videoHeight;
  const cx=(raw[11].x+raw[12].x)/2,cy=(raw[11].y+raw[12].y)/2;
  const span=Math.hypot((raw[11].x-raw[12].x)*aspect,raw[11].y-raw[12].y);
  if(!Number.isFinite(span)||span<.025)return null;
  const fit=Math.min(width/videoWidth,height/videoHeight),vw=videoWidth*fit,vh=videoHeight*fit;
  const unit=span*vh;
  return {unit,xy:p=>[(width-vw)/2+(1-cx)*vw+p.x*unit,(height-vh)/2+cy*vh-p.y*unit]};
}
export function normalize(p,aspect=1){
  if(!p || ![11,12].every(i=>p[i]?.visibility>.5))return null;
  const cx=(p[11].x+p[12].x)/2,cy=(p[11].y+p[12].y)/2;
  const scale=Math.hypot((p[11].x-p[12].x)*aspect,p[11].y-p[12].y);
  if(scale<.025)return null;
  return p.map(v=>({x:(cx-v.x)*aspect/scale,y:(cy-v.y)/scale,visible:v.visibility>.5,confidence:v.visibility}));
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

// Compare a 400 ms movement sequence with one coherent reference time offset.
// All times are video seconds; rate keeps the forgiveness window in real time.
export function sequenceMatch(history,reference,time,rate=1){
  if(history.length<6)return null;
  const nearest=(list,t,tolerance)=>{
    let lo=0,hi=list.length;
    while(lo<hi){const m=(lo+hi)>>1;if(list[m].t<t)lo=m+1;else hi=m;}
    const a=list[lo],b=list[lo-1];
    const best=!a?b:!b?a:Math.abs(a.t-t)<Math.abs(b.t-t)?a:b;
    return best&&Math.abs(best.t-t)<=tolerance?best:null;
  };
  let best=null;
  for(let step=-5;step<=5;step++){
    const offset=step*.05*rate,pairs=[];
    for(let k=5;k>=0;k--){
      const t=time-k*.08*rate;
      const player=nearest(history,t,.045*rate),teacher=nearest(reference,t+offset,.055);
      if(!player?.pose||!teacher?.pose||teacher.scorable===false){pairs.push(null);continue;}
      pairs.push({player:player.pose,teacher:teacher.pose});
    }
    let poses=[],motions=[];
    for(let k=0;k<pairs.length;k++){
      const pair=pairs[k];if(!pair)continue;
      const {player:a,teacher:b}=pair;
      const angle=similarity(a,b,false);
      const joints=[13,14,15,16].filter(i=>a[i]?.visible&&b[i]?.visible);
      if(angle===null||joints.length<3)continue;
      const position=joints.reduce((s,i)=>s+Math.max(0,1-Math.hypot(a[i].x-b[i].x,a[i].y-b[i].y)/1.2),0)/joints.length*100;
      poses.push(angle*.6+position*.4);
      const prev=pairs[k-2];if(!prev)continue;
      for(const i of joints){
        if(!prev.player[i]?.visible||!prev.teacher[i]?.visible)continue;
        const ax=a[i].x-prev.player[i].x,ay=a[i].y-prev.player[i].y;
        const bx=b[i].x-prev.teacher[i].x,by=b[i].y-prev.teacher[i].y;
        const al=Math.hypot(ax,ay),bl=Math.hypot(bx,by);
        if(bl<.08){motions.push(Math.max(0,1-al/.25));continue;}
        const direction=al>.015?Math.max(0,(ax*bx+ay*by)/(al*bl)):0;
        motions.push(direction*Math.min(al,bl)/Math.max(al,bl));
      }
    }
    if(poses.length<5||motions.length<9)continue;
    const pose=poses.reduce((a,b)=>a+b,0)/poses.length;
    const motion=motions.reduce((a,b)=>a+b,0)/motions.length*100;
    const timing=100*(1-Math.abs(step)/10);
    const score=.4*pose+.35*motion+.25*timing;
    if(!best||score>best.score)best={pose,motion,timing,offsetMs:Math.round(offset/rate*1000),score};
  }
  return best;
}
