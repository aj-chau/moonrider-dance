import {FilesetResolver,PoseLandmarker} from './apollo/tracker/assets/vision_bundle.mjs';
import {normalize,similarity,targetsFrom,judgeTarget,hitWindow,hitRadius,limbs,sequenceMatch} from './dance-core.mjs?v=sequence-1';
const $=id=>document.getElementById(id),ref=$('reference'),webcam=$('webcam');
let referenceModel,liveModel,stream,url,samples=[],targets=[],running=false,busy=false,lastVideo=-1,lastPose=null,lastAt=0,total=0,judged=0,hits=0,misses=0,skipped=0,combo=0,peak=0,latestPose=null;
const detectionFrame=document.createElement('canvas'),detectionContext=detectionFrame.getContext('2d');
let debugMode=false,rawPose=null,measurements=[],debugUpdated=0,previousCapture=0;
let calibration=null,bodyTransform={x:0,y:0,scale:1},lastDetection=0,videoCallback=null;
$('recenter').onclick=()=>{calibration=null;lastPose=null;status('Face forward to center your avatar');};
let points=0,best=0,bursts=[],scoreKey='';
let sequenceMode=false,poseHistory=[],sequenceResult=null,routineData=null;
function readBest(){
  scoreKey=(sequenceMode?'dance-best-sequence-v1:':'dance-best-v2:')+($('demo').value || (($('file').files[0]?.name??'custom')+':'+($('file').files[0]?.size??0)));
  try{best=Number(localStorage.getItem(scoreKey))||0;}catch{best=0;}
}
function award(target,now){
  points+=100+Math.min(combo,20)*10;
  if(points>best){best=points;try{localStorage.setItem(scoreKey,String(best));}catch{}}
  bursts.push({x:target.x,y:target.y,hand:target.hand,at:now});
}
const status=text=>$('status').textContent=text;

$('debug').onclick=()=>{
  debugMode=!debugMode;
  document.body.classList.toggle('debug',debugMode);
  $('debug').setAttribute('aria-pressed',String(debugMode));
  $('debug').textContent=debugMode?'Exit debug':'Tracking debug';
  $('debugPanel').hidden=!debugMode;applyView();updateControls();
};
$('debugReset').onclick=()=>{measurements=[];previousCapture=0;};
$('debugExport').onclick=()=>{
  const data={version:1,camera:stream?.getVideoTracks()[0]?.getSettings(),samples:measurements};
  const a=document.createElement('a'),u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  a.href=u;a.download='tracking-debug.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
};

$('stageSize').oninput=()=>document.documentElement.style.setProperty('--stage-height',$('stageSize').value+'svh');
$('fullscreen').onclick=async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
  catch{status('Fullscreen is unavailable in this browser.');}
};

function applySpeed(){
  ref.playbackRate=Number($('speed').value);
  ref.preservesPitch=true;
  $('speedValue').textContent=ref.playbackRate.toFixed(2)+'×';
  lastPose=null;
  poseHistory=[];sequenceResult=null;
}
$('speed').oninput=applySpeed;
ref.addEventListener('loadedmetadata',applySpeed);
let catalog=[];
fetch('./demos.json?v=sequence-1').then(r=>{if(!r.ok)throw Error('Demo catalog unavailable');return r.json();}).then(demos=>{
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
    if(![1,2].includes(data.version) || !Array.isArray(data.samples) || !data.samples.length || !Array.isArray(data.targets))throw Error('Routine data incompatible. Analyze this video again.');
    if(url!==selected)return;
    routineData=data;sequenceMode=data.scoring==='upper-sequence-v1';
    $('focus').disabled=sequenceMode;if(sequenceMode)$('focus').value='upper';
    samples=data.samples;targets=data.targets;readBest();reset();status(sequenceMode?'Ready · Upper-body movement scoring':'Ready to dance');
  }catch(e){status(e.message);}
  finally{busy=false;updateControls();}

};
function selectVideo(source){
  pause();samples=[];targets=[];sequenceMode=false;routineData=null;$('focus').disabled=false;reset();
  if(url?.startsWith('blob:'))URL.revokeObjectURL(url);
  url=source;ref.src=source??'';readBest();metrics();
  status('Video selected. Analyze the routine before playing.');updateControls();
}
function applyView(){
  webcam.style.opacity=debugMode?'1':$('viewMode').value==='avatar'?'0':$('viewMode').value==='camera'?'1':'.25';
}
$('viewMode').onchange=applyView;
applyView();
async function models(){
  if(referenceModel)return;
  status('Loading the local pose model…');
  const files=await FilesetResolver.forVisionTasks('./apollo/tracker/assets/wasm');
  const options={baseOptions:{modelAssetPath:'./apollo/tracker/assets/pose.task'},numPoses:1};
  referenceModel=await PoseLandmarker.createFromOptions(files,{...options,runningMode:'IMAGE'});
  try{
    try{liveModel=await PoseLandmarker.createFromOptions(files,{...options,baseOptions:{modelAssetPath:'./apollo/tracker/assets/pose-full.task',delegate:'GPU'},runningMode:'VIDEO'});}
    catch{liveModel=await PoseLandmarker.createFromOptions(files,{...options,baseOptions:{modelAssetPath:'./apollo/tracker/assets/pose-full.task'},runningMode:'VIDEO'});}
  }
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
  running=false;ref.pause();lastPose=null;poseHistory=[];sequenceResult=null;updateControls();
}
function reset(){
  pause();total=judged=hits=misses=skipped=combo=peak=0;points=0;bursts=[];
  $('scoreDebug').textContent=sequenceMode?'Sequence: press Play to compare movement':'Classic wrist scoring';
  targets.forEach(t=>{t.state='pending';t.observed=false;});metrics();
}
function metrics(){
  const dance=judged?Math.round(total/judged):null;
  $('metrics').textContent='SCORE '+points.toLocaleString()+' · BEST '+best.toLocaleString()+' · COMBO '+combo+' · DANCE '+(dance??'—')+'%';
}
$('file').onchange=()=>{
  $('demo').value='';
  const file=$('file').files[0];
  selectVideo(file?URL.createObjectURL(file):null);
};
$('export').onclick=()=>{
  const data={...(routineData??{version:1,interval:.125}),duration:ref.duration,samples,targets:targets.map(({t,hand,x,y})=>({t,hand,x,y,state:'pending'}))};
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
  busy=true;samples=[];targets=[];sequenceMode=false;routineData=null;$('focus').disabled=false;readBest();updateControls();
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
    webcam.srcObject=stream;await webcam.play();lastVideo=-1;calibration=null;
    if(webcam.requestVideoFrameCallback)videoCallback=webcam.requestVideoFrameCallback(cameraFrame);
    stream.getVideoTracks()[0].onended=release;
    status('Camera ready. Keep shoulders, hips, and wrists visible.');
  }catch(e){release();status(e.message);}
  finally{busy=false;updateControls();}
};
function release(){
  if(videoCallback!==null)webcam.cancelVideoFrameCallback?.(videoCallback);videoCallback=null;
  pause();stream?.getTracks().forEach(t=>t.stop());stream=null;webcam.srcObject=null;latestPose=null;rawPose=null;previousCapture=0;updateControls();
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
  $('result').textContent='Finished · '+hits+' targets hit · '+misses+' missed · '+skipped+' unscored with insufficient tracking · best combo '+peak+'. Play routine to retry.';
};
function score(pose,time,now){
  if(sequenceMode){
    if(!pose||now-lastAt>=180)poseHistory=[];
    poseHistory.push({t:time,pose});
    poseHistory=poseHistory.filter(p=>p.t>=time-.65*ref.playbackRate);
    sequenceResult=sequenceMatch(poseHistory,samples,time,ref.playbackRate);
  }
  const nearby=samples.filter(s=>Math.abs(s.t-time)<=.3*ref.playbackRate);
  const matches=sequenceMode?(sequenceResult?[sequenceResult.score]:[]):nearby.map(s=>similarity(pose,s.pose,$('focus').value==='full')).filter(v=>v!==null);
  if(matches.length){const weight=Math.min(.15,Math.max(0,(now-lastAt)/1000));total+=Math.max(...matches)*weight;judged+=weight;}
  const continuous=pose && lastPose && now-lastAt<180;
  for(const target of targets){
    if(target.state!=='pending')continue;
    if(time>target.t+hitWindow*ref.playbackRate){
      target.state=target.observed?'miss':'skipped';
      if(target.observed){misses++;combo=0;}else skipped++;
      continue;
    }
    if(Math.abs(time-target.t)>hitWindow*ref.playbackRate)continue;
    const wrist=pose?.[target.hand];
    if(!wrist?.visible)continue;
    if(sequenceMode&&!sequenceResult)continue;
    target.observed=true;
    if(sequenceMode&&(sequenceResult.pose<65||sequenceResult.motion<45||sequenceResult.score<65))continue;
    const before=continuous && lastPose[target.hand].visible?lastPose[target.hand]:wrist;
    if(judgeTarget(target,continuous?before:null,wrist,now-lastAt,time-target.t,ref.playbackRate)){
      target.state='hit';hits++;combo++;peak=Math.max(peak,combo);award(target,now);
    }
  }
  lastPose=pose;lastAt=now;metrics();
  $('scoreDebug').textContent=sequenceMode?(sequenceResult?
    'Pose '+Math.round(sequenceResult.pose)+'% · Motion '+Math.round(sequenceResult.motion)+'% · Timing '+(sequenceResult.offsetMs>0?'+':'')+sequenceResult.offsetMs+' ms · Match '+Math.round(sequenceResult.score)+'%':
    'Sequence: waiting for 0.4 s of clear upper-body movement'):'Classic wrist scoring';
  status(matches.length?'':pose&&sequenceMode?'Waiting for a clear movement sequence':'Step into view');
}
function paint(canvas,pose,time,showTargets){
  const width=Math.round(canvas.clientWidth),height=Math.round(canvas.clientHeight);
  if(!width||!height)return;
  const ratio=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(width*ratio)||canvas.height!==Math.round(height*ratio)){canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);}
  const ctx=canvas.getContext('2d');
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
  let unit=Math.min(width/5.8,height/6);
  const transform=showTargets?bodyTransform:{x:0,y:0,scale:1};
  let xy=p=>[width/2+(p.x*transform.scale+transform.x)*unit,height*.25-(p.y*transform.scale+transform.y)*unit];
  // All player views share the contained mirrored camera coordinates.
  if(showTargets && pose && rawPose){
    const aspect=webcam.videoWidth/webcam.videoHeight;
    const fit=Math.min(width/webcam.videoWidth,height/webcam.videoHeight);
    const vw=webcam.videoWidth*fit,vh=webcam.videoHeight*fit;
    const cx=(rawPose[11].x+rawPose[12].x)/2,cy=(rawPose[11].y+rawPose[12].y)/2;
    const span=Math.hypot((rawPose[11].x-rawPose[12].x)*aspect,rawPose[11].y-rawPose[12].y);
    unit=span*vh;
    xy=p=>[(width-vw)/2+(1-cx)*vw+p.x*unit,(height-vh)/2+cy*vh-p.y*unit];
  }
  const circle=(p,r,color)=>{ctx.fillStyle=color;ctx.beginPath();ctx.arc(...xy(p),r,0,Math.PI*2);ctx.fill();};
  ctx.lineCap='round';ctx.lineJoin='round';
  if(pose && (!showTargets || $('viewMode').value!=='camera')){
    // A soft shirt follows the shoulder and hip polygon.
    if([11,12,23,24].every(i=>pose[i].visible)){
      ctx.fillStyle='#ffda53';ctx.beginPath();
      [11,12,24,23].forEach((i,n)=>n?ctx.lineTo(...xy(pose[i])):ctx.moveTo(...xy(pose[i])));
      ctx.closePath();ctx.fill();
    }
    for(const [i,j] of limbs){
      if(!pose[i].visible||!pose[j].visible)continue;
      ctx.strokeStyle=i>=23?'#a18aff':i%2?'#ff81bd':'#66e6ff';
      ctx.lineWidth=unit*.23;ctx.beginPath();ctx.moveTo(...xy(pose[i]));ctx.lineTo(...xy(pose[j]));ctx.stroke();
      circle(pose[j],unit*.13,ctx.strokeStyle);
    }
    for(const foot of [27,28])if(pose[foot].visible)circle(pose[foot],unit*.19,'#fcfcff');
    if(pose[0].visible){
      const face=pose[0],radius=unit*.38;
      circle(face,radius+unit*.06,'#a18aff');circle(face,radius,'#ffe0ac');
      const [x,y]=xy(face);
      ctx.fillStyle='#35214e';
      for(const offset of [-.12,.12]){ctx.beginPath();ctx.arc(x+unit*offset,y-unit*.06,unit*.045,0,Math.PI*2);ctx.fill();}
      ctx.strokeStyle='#b94a6c';ctx.lineWidth=Math.max(2,unit*.035);ctx.beginPath();ctx.arc(x,y+unit*.03,unit*.13,0,Math.PI);ctx.stroke();
    }
    for(const hand of [15,16])if(pose[hand].visible){
      circle(pose[hand],unit*.21,'white');circle(pose[hand],unit*.16,hand===15?'#ff55ab':'#40dfff');
    }
  }
  if(showTargets)for(const t of targets){
    const remaining=(t.t-time)/ref.playbackRate;
    if(t.state!=='pending'||remaining < -hitWindow||remaining>1)continue;
    ctx.strokeStyle=t.hand===15?'#ff83bb':'#65dcff';ctx.lineWidth=4;
    const [tx,ty]=xy(t),size=unit*.6;
    ctx.save();ctx.translate(tx,ty);ctx.rotate(Math.PI/4);
    ctx.fillStyle=t.hand===15?'#ff55ab':'#40dfff';ctx.shadowColor=ctx.fillStyle;ctx.shadowBlur=14;
    ctx.fillRect(-size/2,-size/2,size,size);ctx.shadowBlur=0;ctx.strokeStyle='white';ctx.lineWidth=2;ctx.strokeRect(-size/2,-size/2,size,size);ctx.restore();
    ctx.beginPath();ctx.arc(...xy(t),unit*(hitRadius+Math.max(0,remaining)*.5),0,7);ctx.stroke();
    ctx.globalAlpha=.3;ctx.beginPath();ctx.arc(...xy(t),unit*hitRadius,0,7);ctx.stroke();ctx.globalAlpha=1;
  }
  if(showTargets){
    const now=performance.now();bursts=bursts.filter(b=>now-b.at<650);
    for(const burst of bursts){
      const age=(now-burst.at)/650,[x,y]=xy(burst);
      ctx.save();ctx.globalAlpha=1-age;ctx.fillStyle=burst.hand===15?'#ff55ab':'#40dfff';
      for(let i=0;i<8;i++){
        const angle=i*Math.PI/4,distance=unit*(.25+age*1.2);
        ctx.save();ctx.translate(x+Math.cos(angle)*distance,y+Math.sin(angle)*distance+age*age*unit*.5);ctx.rotate(angle+age*3);
        const size=unit*.18*(1-age);ctx.fillRect(-size/2,-size/2,size,size);ctx.restore();
      }
      ctx.fillStyle='white';ctx.font='900 '+Math.max(14,unit*.28)+'px system-ui';ctx.textAlign='center';ctx.fillText('NICE!',x,y-unit*(.5+age));ctx.restore();
    }
  }
}
function detectCamera(now){
  const start=performance.now();
  let input=webcam;
  if(debugMode){
    if(detectionFrame.width!==webcam.videoWidth || detectionFrame.height!==webcam.videoHeight){detectionFrame.width=webcam.videoWidth;detectionFrame.height=webcam.videoHeight;}
    detectionContext.drawImage(webcam,0,0);input=detectionFrame;
  }
  const raw=liveModel.detectForVideo(input,now).landmarks[0];
  rawPose=raw;
  const aspect=webcam.videoWidth/webcam.videoHeight;
  latestPose=normalize(raw,aspect);
  if(latestPose){
    const cx=(raw[11].x+raw[12].x)/2,cy=(raw[11].y+raw[12].y)/2;
    const span=Math.hypot((raw[11].x-raw[12].x)*aspect,raw[11].y-raw[12].y);
    calibration??={cx,cy,span};
    bodyTransform={x:(calibration.cx-cx)*aspect/calibration.span,y:(calibration.cy-cy)/calibration.span,scale:span/calibration.span};
  }
  const elapsed=performance.now()-start;
  if(now-lastDetection>0)$('trackingStats').textContent=Math.round(1000/(now-lastDetection))+' pose FPS · '+Math.round(elapsed)+' ms inference';
  if(debugMode){
    measurements.push({at:Math.round(now),interval:previousCapture?now-previousCapture:null,inferenceMs:elapsed,detected:!!raw,
      joints:raw?Object.fromEntries([11,12,13,14,15,16,23,24,25,26,27,28].map(i=>[i,{x:raw[i].x,y:raw[i].y,confidence:raw[i].visibility}])):null});
    if(measurements.length>1800)measurements.shift();
  }
  previousCapture=now;
  lastDetection=now;
  if(running)score(latestPose,ref.currentTime,now);
}
function cameraFrame(now){
  try{if(stream&&liveModel&&!busy&&webcam.readyState>=2)detectCamera(now);}
  catch(e){pause();status(e.message);}
  if(stream)videoCallback=webcam.requestVideoFrameCallback(cameraFrame);
}
function paintDebug(now){
  const canvas=$('overlay'),w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  // Match object-fit: contain and the video's horizontal mirror exactly.
  const scale=Math.min(w/(webcam.videoWidth||640),h/(webcam.videoHeight||480));
  const vw=(webcam.videoWidth||640)*scale,vh=(webcam.videoHeight||480)*scale;
  const xy=p=>[(w-vw)/2+(1-p.x)*vw,(h-vh)/2+p.y*vh];
  const fresh=stream && now-lastDetection<250;
  if(fresh && detectionFrame.width){
    ctx.save();ctx.translate((w+vw)/2,(h-vh)/2);ctx.scale(-1,1);ctx.drawImage(detectionFrame,0,0,vw,vh);ctx.restore();
  }
  if(fresh && rawPose){
    ctx.lineWidth=3;
    for(const [i,j] of [...limbs,[11,12],[23,24]]){
      if(rawPose[i].visibility<.25||rawPose[j].visibility<.25)continue;
      ctx.strokeStyle=Math.min(rawPose[i].visibility,rawPose[j].visibility)>.5?'#65ffbd':'#ffbf47';
      ctx.beginPath();ctx.moveTo(...xy(rawPose[i]));ctx.lineTo(...xy(rawPose[j]));ctx.stroke();
    }
    rawPose.forEach((p,i)=>{if(i<11 || p.visibility<.25)return;ctx.fillStyle=p.visibility>.5?'#65ffbd':'#ffbf47';ctx.beginPath();ctx.arc(...xy(p),4,0,7);ctx.fill();});
    ctx.font='bold 14px system-ui';
    for(const [i,label] of [[15,'L wrist'],[16,'R wrist']]){
      const [x,y]=xy(rawPose[i]);ctx.fillStyle='black';ctx.fillRect(x+8,y-16,120,23);ctx.fillStyle='white';ctx.fillText(label+' '+Math.round(rawPose[i].visibility*100)+'%',x+12,y);
    }
  }
  if(now-debugUpdated>300){
    debugUpdated=now;const recent=measurements.slice(-90),gaps=recent.filter(v=>v.interval);
    const average=(items,key)=>items.length?items.reduce((s,v)=>s+v[key],0)/items.length:0;
    const gap=average(gaps,'interval'),detected=recent.filter(v=>v.detected).length;
    $('debugStats').textContent=(!stream?'Camera off':!fresh?'Waiting for fresh camera frames':rawPose?'Body detected · Full model':'Body not detected · Full model')+
      '\nCamera '+(webcam.videoWidth||0)+' × '+(webcam.videoHeight||0)+' · Pose '+(gap?(1000/gap).toFixed(1):'—')+' FPS · Inference '+average(recent,'inferenceMs').toFixed(1)+' ms'+
      '\nLast result '+(fresh?Math.round(now-lastDetection)+' ms ago':'stale')+' · Detection '+(recent.length?Math.round(detected/recent.length*100):0)+'% · Gaps >100 ms '+gaps.filter(v=>v.interval>100).length+
      '\nLocal measurement samples '+measurements.length+' / 1800';
    if(sequenceMode)$('debugStats').textContent+='\n'+$('scoreDebug').textContent;
  }
}
function tick(now){
  try{
    if(!webcam.requestVideoFrameCallback && stream&&liveModel&&!busy&&webcam.readyState>=2&&lastVideo!==webcam.currentTime){
      lastVideo=webcam.currentTime;detectCamera(now);
    }
    if(now-lastDetection>250)latestPose=null;
    if(debugMode)paintDebug(now);else paint($('overlay'),latestPose,ref.currentTime,true);

  }catch(e){pause();status(e.message);}
  requestAnimationFrame(tick);
}
window.addEventListener('pagehide',()=>{release();if(url)URL.revokeObjectURL(url);});
requestAnimationFrame(tick);
