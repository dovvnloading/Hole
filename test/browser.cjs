// Integration benchmark for the static app. Run from the project root.
// Use installed Google Chrome and playwright-core. No production telemetry.
const { chromium } = require('playwright-core');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const os = require('node:os');

const types = {'.js':'text/javascript','.html':'text/html','.css':'text/css',
  '.wasm':'application/wasm','.webp':'image/webp','.svg':'image/svg+xml'};
const server = http.createServer((req,res) => {
  const file = new URL(req.url,'http://localhost').pathname.slice(1) || 'index.html';
  const type = types[path.extname(file)];
  if (!type || !/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(file) || !fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Content-Type',type);
  fs.createReadStream(file).pipe(res);
});

// Record completed computations, excluding CSS-interpolated frames.
// GPU completion is observed on the first animation tick after a fence
// signals. This measures throughput, not physical monitor scan-out.
function instrument() {
  const frames = window.samples = [];
  const record = (surface,backend) => frames.push({
    ms:performance.now(),backend,width:surface.width,height:surface.height
  });
  const surface = CanvasRenderingContext2D.prototype;
  const put = surface.putImageData;
  surface.putImageData = function(...args) {
    const result = put.apply(this,args);
    if (this.canvas.isConnected) record(this.canvas,'Canvas2D');
    return result;
  };
  if (!window.WebGL2RenderingContext) return;
  const gl2 = WebGL2RenderingContext.prototype;
  const fence = gl2.fenceSync;
  gl2.fenceSync = function(...args) {
    const original = fence.apply(this,args);
    if (this.canvas.id !== 'space') return original;
    const sync = fence.apply(this,args);
    if (!sync) return original;
    const poll = () => {
      if (this.isContextLost()) return;
      const state = this.clientWaitSync(sync,0,0);
      if (state === this.TIMEOUT_EXPIRED) return requestAnimationFrame(poll);
      this.deleteSync(sync);
      if (state !== this.WAIT_FAILED && this.canvas.isConnected) record(this.canvas,'WebGL2');
    };
    requestAnimationFrame(poll);
    return original;
  };
}

const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function sample(page,label,w,h,seconds=12) {
  await sleep(1700);
  await page.evaluate(()=>{window.samples.length=0;});
  await sleep(seconds*1000);
  const data = await page.evaluate(()=>({
    samples:window.samples,info:document.querySelector('#stats').textContent,
    elevation:document.querySelector('#elevationValue').textContent
  }));
  fs.writeFileSync('results/'+label+'.json',JSON.stringify(data,null,2));
  const times=data.samples.map(s=>s.ms);
  assert.ok(times.length>=3,label+' did not produce three complete frames');
  assert.ok(data.samples.every(s=>s.width===w && s.height===h),'Unexpected resolution change');
  const gaps=times.slice(1).map((ms,i)=>ms-times[i]).sort((a,b)=>a-b);
  const fps=1000*(times.length-1)/(times.at(-1)-times[0]);
  const p95=gaps[Math.ceil(.95*gaps.length)-1];
  const result={label,backend:data.samples[0].backend,size:w+'x'+h,
    frames:times.length, fps:+fps.toFixed(2), p95_ms:+p95.toFixed(1),display:data.info};
  console.log('MEASURE',JSON.stringify(result));
  await page.screenshot({path:'results/'+label+'.png'});
  return result;
}

async function main(){
  fs.mkdirSync('results',{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/';
  const args=['--enable-gpu'];
  if (process.platform==='darwin') args.push('--use-angle=metal');
  const browser=await chromium.launch({channel:'chrome',headless:false,args});
  try {
    const session=await browser.newBrowserCDPSession();
    const {gpu}=await session.send('SystemInfo.getInfo');
    const adapter={chrome:browser.version(),platform:os.platform(),arch:os.arch(),
      devices:gpu.devices,renderer:gpu.auxAttributes?.glRenderer,webgl:gpu.featureStatus?.webgl2};
    console.log('ADAPTER',JSON.stringify(adapter));
    fs.writeFileSync('results/graphics.json',JSON.stringify(adapter,null,2));
    const errors=[];
    const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1,reducedMotion:'no-preference'});
    page.on('pageerror',e=>{console.log(e.message); errors.push(e.message);});
    page.on('console',m=>{if(['warning','error'].includes(m.type()))console.log(m.text().slice(0,400));});
    await page.addInitScript(instrument);
    page.setDefaultTimeout(60000);
    const start=async suffix=>{
      await page.goto(url+suffix);
      await page.waitForSelector('#space.ready');
      await page.waitForFunction(()=>document.querySelector('#stats').textContent.includes('fps'));
      console.log('READY',await page.locator('#stats').textContent());
    };
    await start('');
    await page.keyboard.press('r');
    const rows=[await sample(page,'fixed',1920,1080)];
    await page.locator('#view').click();
    await page.locator('#views [data-value="auto"]').click();
    const before=await page.locator('#elevationValue').textContent();
    rows.push(await sample(page,'orbit',1920,1080));
    assert.notEqual(await page.locator('#elevationValue').textContent(),before);
    await page.mouse.move(845,500);
    await page.mouse.down();
    await page.mouse.move(1035,564,{steps:12});
    await page.mouse.up();
    await page.waitForFunction(()=>document.querySelector('#view span').textContent==='Free orbit');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('=');
    await page.waitForFunction(()=>Number.parseFloat(document.querySelector('#zoomValue').textContent)>1.09);
    await page.keyboard.press('Space');
    await page.waitForFunction(()=>document.querySelector('#stats').textContent.includes('Paused'));
    await page.screenshot({path:'results/manual.png'});
    await page.keyboard.press('Space');
    await page.waitForFunction(()=>document.querySelector('#stats').textContent.includes('fps'));
    if(!rows[0].display.includes('WebGL 2')){
      // Exercise the full shaders separately even on a slow CPU runner.
      // Keep this smoke test distinct from the 1080p measurements.
      await page.setViewportSize({width:640,height:360});
      await start('?renderer=webgl');
      const shader=await page.locator('#stats').textContent();
      assert.match(shader,/WebGL 2/);
      rows.push(await sample(page,'shader-smoke',640,360,9));
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync('results/summary.json',JSON.stringify({adapter,rows},null,2));
    if(process.env.GITHUB_STEP_SUMMARY) {
      const lines=['### Chrome measurements','',adapter.renderer||'See graphics.json for adapter details','',
        '| View | Resolution | Path | Frames | FPS | 95th percentile interval |',
        '|---|---|---|---:|---:|---:|',
        ...rows.map(r=>['',r.label,r.size,r.backend,r.frames,r.fps,r.p95_ms+' ms',''].join('|')),
        '', 'Interpolated display frames are excluded. The small shader test only checks execution.',''];
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,lines.join('\n'));
    }
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
