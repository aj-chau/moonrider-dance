// Run with a local static server on port 8430 and Playwright on NODE_PATH.
const {chromium}=require('playwright');
const fs=require('node:fs');
const crypto=require('node:crypto');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:8430/');
  const data=await page.evaluate(async()=>{
   const {FilesetResolver,PoseLandmarker}=await import('./apollo/tracker/assets/vision_bundle.mjs');
   const {normalize,targetsFrom}=await import('./dance-core.mjs');
   const files=await FilesetResolver.forVisionTasks('./apollo/tracker/assets/wasm');
   const model=await PoseLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'./apollo/tracker/assets/pose-full.task'},runningMode:'VIDEO',numPoses:1});
   const video=document.createElement('video');video.muted=true;
   const blob=URL.createObjectURL(await (await fetch('./demos/macarena.mp4')).blob());
   await new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=reject;video.src=blob;});
   const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;
   const ctx=canvas.getContext('2d'),samples=[];
   for(let frame=0;frame/30<video.duration-.025;frame++){
    const t=frame/30;
    if(Math.abs(video.currentTime-t)>.0001)await new Promise((resolve,reject)=>{
     const timeout=setTimeout(()=>reject(Error('Seek timed out')),10000);
     video.onseeked=()=>{clearTimeout(timeout);resolve();};video.currentTime=t;
    });
    ctx.drawImage(video,0,0);
    const pose=normalize(model.detectForVideo(canvas,frame*1000/30+1).landmarks[0],video.videoWidth/video.videoHeight);
    samples.push({t,pose});
   }
   // Use a 100 ms neighborhood for target peaks, avoiding frame-to-frame jitter.
   const peakSamples=samples.filter((_,i)=>i%3===0);
   const reliable=s=>s.pose&&[11,12,13,14,15,16].every(i=>s.pose[i].visible);
   samples.forEach(s=>{s.scorable=!!reliable(s);});
   const targets=targetsFrom(peakSamples).filter(target=>{
    const window=samples.filter(s=>s.t>=target.t-.4&&s.t<=target.t);
    return target.t>=.4&&window.length>=10&&window.every(s=>s.scorable);
   });
   const coverage=samples.filter(reliable).length/samples.length;
   const uncertainRanges=[];
   for(const sample of samples){
    if(reliable(sample))continue;
    const last=uncertainRanges.at(-1);
    if(last&&sample.t-last.end<.05)last.end=sample.t;else uncertainRanges.push({start:sample.t,end:sample.t});
   }
   const result={version:2,scoring:'upper-sequence-v1',interval:1/30,duration:video.duration,model:'MediaPipe Pose Full float16 v1',normalization:'shoulder-relative-aspect-corrected',coverage,uncertainRanges,samples,targets};
   model.close();URL.revokeObjectURL(blob);return result;
  });
  data.videoSha256=crypto.createHash('sha256').update(fs.readFileSync('demos/macarena.mp4')).digest('hex');
  if(data.coverage<.6)throw Error('Insufficient reliable upper-body coverage: '+data.coverage);
  fs.writeFileSync('demos/macarena.v2.pose.json',JSON.stringify(data));
  console.log(JSON.stringify({frames:data.samples.length,targets:data.targets.length,coverage:data.coverage,uncertainRanges:data.uncertainRanges,duration:data.duration}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
