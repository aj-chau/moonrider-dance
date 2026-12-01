const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 try{
  const page=await browser.newPage({permissions:['camera']});const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8430/');
  await page.locator('#demo option').nth(2).waitFor({state:'attached'});
  await page.selectOption('#demo','./demos/macarena.mp4');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Upper-body'));
  assert.equal(await page.locator('#focus').isDisabled(),true);
  await page.click('#debug');await page.click('#camera');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Camera ready'),{},{timeout:60000});
  assert.equal(await page.locator('#play').isEnabled(),true);
  await page.click('#play');
  await page.waitForFunction(()=>document.querySelector('#reference').currentTime>2);
  assert.match(await page.locator('#metrics').textContent(),/SCORE 0/);
  assert.match(await page.locator('#debugStats').textContent(),/Sequence:/);
  await page.click('#stop');
  await page.selectOption('#demo','./demos/squirrels.mp4');
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Ready to dance');
  assert.equal(await page.locator('#focus').isDisabled(),false);
  assert.deepEqual(errors,[]);
  console.log('UI passed: cached Macarena, debug playback, no-body no points, legacy Squirrels, no JS errors');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
