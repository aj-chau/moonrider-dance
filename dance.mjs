import {FilesetResolver,PoseLandmarker} from './apollo/tracker/assets/vision_bundle.mjs';
import {normalize,similarity,targetsFrom,segmentDistance,limbs} from './dance-core.mjs';
const $=id=>document.getElementById(id),ref=$('reference'),webcam=$('webcam');
let referenceModel,liveModel,stream,url,samples=[],targets=[],running=false,busy=false,lastVideo=-1,lastPose=null,lastAt=0,total=0,judged=0,hits=0,misses=0,skipped=0,combo=0,peak=0,latestPose=null;
const status=text=>$('status').textContent=text;
function applySpeed(){
  ref.playbackRate=Number($('speed').value);
  ref.preservesPitch=true;
  $('speedValue').textContent=ref.playbackRate.toFixed(2)+'×';
  lastPose=null;
}
$('speed').oninput=applySpeed;
ref.addEventListener('loadedmetadata',applySpeed);
let catalog=[];
fetch('./demos.json').then(r=>{if(!r.ok)throw Error('Demo catalog unavailable');return r.json();}).then(demos=>{
  catalog=demos;
  for(const demo of demos) $('demo').add(new Option(demo.title,demo.src));
  $('demoLabel').hidden=!demos.length;
}).catch(()=>{});
$('demo').onchange=async()=>{
  if(!$('demo').value)return;
  $('file').value='';
  selectVideo(new URL($('demo').value,location.href).href);
  const selected=url, entry=catalog.find(d=>new URL(d.src,location.href).href===selected);
  if(!entry?.analysis)return;
  busy=true;updateControls();status('Loading routine…');
  try{
    const response=await fetch(entry.analysis);
    if(!response.ok)throw Error('Routine data unavailable. Use Analyze to rebuild it.');
    const data=await response.json();
    if(data.version!==1 || !Array.isArray(data.samples) || !data.samples.length || !Array.isArray(data.targets))throw Error('Routine data incompatible. Analyze this video again.');
    if(url!==selected)return;
    samples=data.samples;targets=data.targets;reset();status('Ready to dance');
  }catch(e){status(e.message);}
  finally{busy=false;updateControls();}

};
function selectVideo(source){
  pause();samples=[];targets=[];reset();
  if(url?.startsWith('blob:'))URL.revokeObjectURL(url);
  url=source;ref.src=source??'';
  status('Video selected. Analyze the routine before playing.');updateControls();
}
function applyView(){
  webcam.style.opacity=$('viewMode').value==='avatar'?'0':$('viewMode').value==='camera'?'1':'.25';
}
$('viewMode').onchange=applyView;
applyView();
async function models(){
  if(referenceModel)return;
  status('Loading the local pose model…');
  const files=await FilesetResolver.forVisionTasks('./apollo/tracker/assets/wasm');
  const options={baseOptions:{modelAssetPath:'./apollo/tracker/assets/pose.task'},numPoses:1};
  referenceModel=await PoseLandmarker.createFromOptions(files,{...options,runningMode:'IMAGE'});
  try{liveModel=await PoseLandmarker.createFromOptions(files,{...options,runningMode:'VIDEO'});}
  catch(e){referenceModel.close();referenceModel=null;throw e;}
}
function updateControls(){
  $('analyze').disabled=!url||busy||running;
  $('export').disabled=!samples.length||busy||running;
  $('play').disabled=!samples.length||!stream||busy||running;
  $('stop').disabled=!running;
  $('file').disabled=busy||running;
  $('demo').disabled=busy||running;
  $('camera').disabled=!!stream||busy;
}
function pause(){
  running=false;ref.pause();lastPose=null;updateControls();
}
function reset(){
  pause();total=judged=hits=misses=skipped=combo=peak=0;
  targets.forEach(t=>{t.state='pending';t.observed=false;});metrics();
}
function metrics(){
  const dance=judged?Math.round(total/judged):null;
  const rhythm=hits+misses?Math.round(100*hits/(hits+misses)):null;
  const combined=dance!==null&&rhythm!==null?Math.round((dance+rhythm)/2):null;
  $('metrics').textContent='Dance '+(dance??'—')+'% · Targets '+hits+'/'+(hits+misses)+' · Combo '+combo+' · Combined '+(combined??'—');
}
$('file').onchange=()=>{
  $('demo').value='';
  const file=$('file').files[0];
  selectVideo(file?URL.createObjectURL(file):null);
};
$('export').onclick=()=>{
  const data={version:1,interval:.125,duration:ref.duration,samples,targets:targets.map(({t,hand,x,y})=>({t,hand,x,y,state:'pending'}))};
  const link=document.createElement('a'),download=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  link.href=download;link.download='routine.pose.json';link.click();setTimeout(()=>URL.revokeObjectURL(download),1000);
};
ref.onerror=()=>status('The video could not be decoded. Try an H.264 MP4.');
function seek(t){
  return new Promise((resolve,reject)=>{
    if(Math.abs(ref.currentTime-t)<.001 && ref.readyState>=2){resolve();return;}
    const timer=setTimeout(()=>{cleanup();reject(Error('Video seeking timed out.'));},10000);
    const done=()=>{cleanup();resolve();};
    const cleanup=()=>{clearTimeout(timer);ref.removeEventListener('seeked',done);};
    ref.addEventListener('seeked',done);ref.currentTime=t;
  });
}
$('analyze').onclick=async()=>{
  busy=true;samples=[];targets=[];updateControls();
  try{
    await models();
    if(!Number.isFinite(ref.duration)||ref.duration<=0)throw Error('Wait for the video to load, then analyze again.');
    if(!url.startsWith("blob:")){
      const response=await fetch(url);if(!response.ok)throw Error("Video download failed");
      url=URL.createObjectURL(await response.blob());
      await new Promise((resolve,reject)=>{ref.onloadeddata=resolve;ref.onerror=()=>reject(Error("Video decoding failed"));ref.src=url;});
    }
    const aspect=ref.videoWidth/ref.videoHeight;
    const snapshot=document.createElement("canvas");snapshot.width=ref.videoWidth;snapshot.height=ref.videoHeight;
    const capture=snapshot.getContext("2d");
    for(let t=0;t<ref.duration-.04;t+=.125){
      await seek(t);
      capture.drawImage(ref,0,0);
      const pose=normalize(referenceModel.detect(snapshot).landmarks[0],aspect);
      samples.push({t,pose});
      status('Analyzing choreography · '+Math.round(t/ref.duration*100)+'%');
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    const coverage=samples.filter(s=>s.pose).length/samples.length;
    targets=targetsFrom(samples);await seek(0);
    if(coverage<.4){samples=[];targets=[];throw Error('A human dancer was visible in less than 40% of this clip. Choose a clear, full-body human dance video.');}
    reset();
    status('Ready · '+Math.round(coverage*100)+'% reference coverage · '+targets.length+' wrist targets. Enable your camera and stand fully in view.');
  }catch(e){samples=[];targets=[];status(e.message);}
  finally{busy=false;updateControls();}
};
$('camera').onclick=async()=>{
  busy=true;updateControls();
  try{
    await models();
    stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},frameRate:{ideal:30}},audio:false});
    webcam.srcObject=stream;await webcam.play();lastVideo=-1;
    stream.getVideoTracks()[0].onended=release;
    status('Camera ready. Keep shoulders, hips, and wrists visible.');
  }catch(e){release();status(e.message);}
  finally{busy=false;updateControls();}
};
function release(){
  pause();stream?.getTracks().forEach(t=>t.stop());stream=null;webcam.srcObject=null;latestPose=null;updateControls();
}
$('release').onclick=release;
$('stop').onclick=()=>{pause();status('Paused. Play routine resumes from here.');};
$('play').onclick=async()=>{
  if(ref.ended||ref.currentTime>=ref.duration-.1){reset();await seek(0);}
  lastPose=null;
  try{await ref.play();running=true;updateControls();status('Follow the mirrored dancer.');}catch(e){status(e.message);}
};
ref.onended=()=>{
  pause();metrics();
  $('result').textContent='Finished · '+hits+' targets hit · '+misses+' missed · '+skipped+' unscored during tracking loss · best combo '+peak+'. Play routine to retry.';
};
function score(pose,time,now){
  const nearby=samples.filter(s=>Math.abs(s.t-time)<=.18*ref.playbackRate);
  const matches=nearby.map(s=>similarity(pose,s.pose,$('focus').value==='full')).filter(v=>v!==null);
  if(matches.length){const weight=Math.min(.15,Math.max(0,(now-lastAt)/1000));total+=Math.max(...matches)*weight;judged+=weight;}
  const continuous=pose && lastPose && now-lastAt<180;
  for(const target of targets){
    if(target.state!=='pending')continue;
    if(time>target.t+.20*ref.playbackRate){
      target.state=target.observed?'miss':'skipped';
      if(target.observed){misses++;combo=0;}else skipped++;
      continue;
    }
    if(Math.abs(time-target.t)>.20*ref.playbackRate)continue;
    const wrist=pose?.[target.hand];
    if(!wrist?.visible)continue;
    target.observed=true;
    const before=continuous && lastPose[target.hand].visible?lastPose[target.hand]:wrist;
    const speed=continuous?Math.hypot(wrist.x-before.x,wrist.y-before.y)*1000/Math.max(1,now-lastAt):0;
    if(speed>.4*ref.playbackRate && segmentDistance(target,before,wrist)<.42){
      target.state='hit';hits++;combo++;peak=Math.max(peak,combo);
    }
  }
  lastPose=pose;lastAt=now;metrics();
  status(matches.length?'Tracking · match the pose and wrist targets':'Tracking uncertain · show your shoulders, hips, and limbs');
}
function paint(canvas,pose,time,showTargets){
  canvas.width=640;canvas.height=360;
  const ctx=canvas.getContext('2d'),xy=p=>[320+p.x*90,125-p.y*90];
  ctx.lineWidth=3;ctx.strokeStyle='#84e7c3';
  if(pose && (!showTargets || $('viewMode').value!=='camera')){
    for(const [i,j] of [...limbs,[11,12],[23,24]]){
      if(!pose[i].visible||!pose[j].visible)continue;
      ctx.beginPath();ctx.moveTo(...xy(pose[i]));ctx.lineTo(...xy(pose[j]));ctx.stroke();
    }
    if(pose[0].visible && pose[11].visible && pose[12].visible){
      const neck={x:(pose[11].x+pose[12].x)/2,y:(pose[11].y+pose[12].y)/2};
      ctx.beginPath();ctx.moveTo(...xy(neck));ctx.lineTo(...xy(pose[0]));ctx.stroke();
      ctx.beginPath();ctx.arc(...xy(pose[0]),14,0,Math.PI*2);ctx.stroke();
    }
    for(const hand of [15,16])if(pose[hand].visible){ctx.fillStyle=hand===15?'#ff83bb':'#65dcff';ctx.beginPath();ctx.arc(...xy(pose[hand]),9,0,7);ctx.fill();}
  }
  if(showTargets)for(const t of targets){
    const remaining=(t.t-time)/ref.playbackRate;
    if(t.state!=='pending'||remaining<-.2||remaining>1)continue;
    ctx.strokeStyle=t.hand===15?'#ff83bb':'#65dcff';ctx.lineWidth=4;
    ctx.beginPath();ctx.arc(...xy(t),15+Math.max(0,remaining)*35,0,7);ctx.stroke();
    ctx.globalAlpha=.3;ctx.beginPath();ctx.arc(...xy(t),15,0,7);ctx.stroke();ctx.globalAlpha=1;
  }
}
function tick(now){
  try{
    if(stream&&liveModel&&!busy&&webcam.readyState>=2&&lastVideo!==webcam.currentTime){
      lastVideo=webcam.currentTime;
      latestPose=normalize(liveModel.detectForVideo(webcam,now).landmarks[0],webcam.videoWidth/webcam.videoHeight);
      if(running)score(latestPose,ref.currentTime,now);
    }
    paint($('overlay'),latestPose,ref.currentTime,true);
    const index=Math.min(samples.length-1,Math.round(ref.currentTime/.125));
    paint($('referenceOverlay'),samples[index]?.pose,ref.currentTime,false);
  }catch(e){pause();status(e.message);}
  requestAnimationFrame(tick);
}
window.addEventListener('pagehide',()=>{release();if(url)URL.revokeObjectURL(url);});
requestAnimationFrame(tick);
