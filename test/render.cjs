// Render stills on a real GPU and compare the shader with kerr.js.
// Usage: node test/render.cjs [check] [rate] [smoke] [hero] [stills:0/3] [hardware].
// The parts are independent, so CI runs them side by side. On Windows it uses
// the software adapter of CI runners unless `hardware` is given. Run from the
// project root.
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
const parts=process.argv.slice(2), has=name=>parts.includes(name);
const smoke=has('smoke'), [shard,shards]=(parts.find(p=>p.startsWith('stills:'))||'stills:-1/1').slice(7).split('/').map(Number);
const types={'.js':'text/javascript','.html':'text/html','.css':'text/css','.bin':'application/octet-stream',
  '.wasm':'application/wasm','.webp':'image/webp','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{
  const file=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html', type=types[path.extname(file)];
  if (file==='blank.html') return res.setHeader('Content-Type','text/html'),res.end('<!doctype html><title>Render</title>'+
    ['portable.js','sky.js','kerr.js','optics.js','renderer.js'].map(f=>'<script src="'+f+'"></script>').join(''));
  if (!type||!/^[\w-]+\.\w+$/.test(file)||!fs.existsSync(file)) return res.writeHead(404).end();
  res.setHeader('Content-Type',type);
  fs.createReadStream(file).pipe(res);
});
const rad=Math.PI/180;
const base={elevation:5.15*rad,bearing:0,roll:3.4*rad,zoom:1,pan:[0,0],spin:.5,distance:96,t:66,
  disk:1,bloom:1,temperature:4100,starlight:1,exposure:1,quality:1};
// `play` renders consecutive real-time frames. The rest converge at rest.
const shots=[
  ['live',{},{play:30}],['default',{}],['edge',{elevation:0,roll:0,zoom:1.11}],['pole',{elevation:89.9*rad,roll:0,zoom:.62}],
  ['tilt',{elevation:32*rad,bearing:.9}],['fast',{spin:.998,elevation:12*rad,zoom:1.5}],['still',{spin:0}],
  ['retrograde',{spin:-.9,elevation:14*rad}],['ring',{zoom:3.6,elevation:9*rad}],['close',{distance:30,elevation:10*rad,zoom:.5}],
  ['lens',{disk:0,zoom:.8}],['seven',{spin:.7}],['slow',{spin:.3}],['orbiting',{elevation:18*rad},{play:30,turn:.0004}]
];
async function compare(page) {
  return page.evaluate(base=>{
    const w=96,h=60,canvas=document.createElement('canvas'),gl=canvas.getContext('webgl2');
    if (!gl.getExtension('EXT_color_buffer_float')) return {skipped:true};
    const id=gl.createProgram();
    for (const [type,src] of [[gl.VERTEX_SHADER,Optics.vertex],[gl.FRAGMENT_SHADER,Optics.probe]]) {
      const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); gl.attachShader(id,s);
      if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    }
    gl.linkProgram(id); gl.useProgram(id);
    const make=(W,H,data)=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,W,H,0,gl.RGBA,gl.FLOAT,data);return t;};
    const target=make(w,h,null), fb=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
    gl.viewport(0,0,w,h);
    const set=(k,...v)=>gl['uniform'+v.length+'f'](gl.getUniformLocation(id,k),...v);
    const rows=[];
    for (const spin of [-.9,0,.7,.95]) {
      const s={...base,spin,elevation:.3,roll:.1}, m=Kerr.structure(spin);
      const matter=make(Kerr.SIZE,2,m.data);
      gl.bindTexture(gl.TEXTURE_2D,matter);
      set('spin',spin);set('station',s.distance);set('elevation',s.elevation);set('bearing',0);set('roll',s.roll);
      set('zoom',1);set('resolution',w,h);set('pan',0,0);set('jitter',0,0);set('table',m.start,m.range);
      const out=[0,1].map(want=>{set('want',want);gl.drawArrays(gl.TRIANGLES,0,3);
        const a=new Float32Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,a);return a;});
      const row={spin,pixels:w*h,disk:0,sky:0,mismatched:0,radius:[],shift:[],delay:[],sky_angle:[]};
      for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
        const k=4*(y*w+x), ray=Kerr.launch(s,Kerr.aim(s,w,h,x+.5,h-y-.5));
        const cpu=Kerr.crossings(ray,{angle:.04}), first=cpu.hits[0], gpu=out[0].subarray(k,k+4);
        if (cpu.captured!==(gpu[3]===2)) {row.mismatched++;continue;}
        if (first && first.r<Kerr.RIM*.99 && first.r>m.start*1.05 && gpu[0]>0) {
          row.disk++;
          row.radius.push(Math.abs(gpu[0]/first.r-1));row.shift.push(Math.abs(gpu[1]-first.g));row.delay.push(Math.abs(gpu[2]-first.delay));
        }
        if (!cpu.captured) {
          row.sky++;
          const d=out[1].subarray(k,k+3);
          row.sky_angle.push(Math.hypot(...cpu.direction.map((v,i)=>v-d[i])));
        }
      }
      for (const key of ['radius','shift','delay','sky_angle']) {
        const v=row[key].sort((a,b)=>a-b);
        row[key]={median:v[v.length>>1],p99:v[Math.floor(v.length*.99)]};
      }
      rows.push(row);
    }
    return rows;
  },base);
}
async function main() {
  fs.mkdirSync('results',{recursive:true});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const args=['--enable-gpu','--ignore-gpu-blocklist'];
  if (process.platform==='darwin') args.push('--use-angle=metal');
  if (process.platform==='win32') args.push('--use-angle='+(has('hardware')?'d3d11':'d3d11-warp'));
  const browser=await chromium.launch({channel:'chrome',headless:has('hardware'),args});
  try {
    const page=await browser.newPage({viewport:{width:900,height:600}});
    const problems=[];
    page.on('pageerror',e=>problems.push(e.message));
    page.on('console',m=>{if (['warning','error'].includes(m.type())) console.log(m.text().slice(0,600));});
    await page.goto('http://127.0.0.1:'+server.address().port+'/blank.html');
    const setup=await page.evaluate(async()=>{
      const start=performance.now(), canvas=document.createElement('canvas');
      document.body.append(canvas);
      window.gpu=makeRenderer(canvas);
      if (!window.gpu) throw Error('No renderer');
      const compiled=performance.now()-start;
      while (!gpu.hasSky() && performance.now()-start<30000) await new Promise(r=>setTimeout(r,50));
      const info=canvas.getContext('webgl2').getExtension('WEBGL_debug_renderer_info');
      return {compiled:Math.round(compiled),sky:Math.round(performance.now()-start),hasSky:gpu.hasSky(),
        adapter:canvas.getContext('webgl2').getParameter(info.UNMASKED_RENDERER_WEBGL)};
    });
    console.log('SETUP',JSON.stringify(setup));
    assert.ok(setup.hasSky,'The sky did not load');
    const report=has('check')||smoke ? await compare(page) : [];
    for (const row of [].concat(report)) console.log('GPU-CPU',JSON.stringify(row));
    const size=(parts.find(p=>p.startsWith('size:'))||'size:1600x900').slice(5).split('x').map(Number);
    const [W,H]=smoke?[480,270]:size, list=smoke?shots.slice(1,3):shots.filter((_,i)=>i%shards===shard);
    for (const [name,change,{play=0,turn=0}={}] of list) {
      const {url,ms}=await page.evaluate(async({s,W,H,play,turn,rest})=>{
        const start=performance.now(), step=3600/985.0981895/60;
        for (let i=0;i<(play||rest);i++) {
          gpu.draw(W,H,play?{...s,t:s.t+i*step,bearing:s.bearing+i*turn}:s);
          await gpu.wait();
        }
        gpu.draw(W,H,play?{...s,t:s.t+play*step,bearing:s.bearing+play*turn}:s);
        const url=document.querySelector('canvas').toDataURL('image/png');
        return {url,ms:Math.round(performance.now()-start)};
      },{s:{...base,...change},W,H,play,turn,rest:smoke?4:Number((parts.find(p=>p.startsWith('rest:'))||'rest:40').slice(5))});
      fs.writeFileSync('results/'+name+'.png',Buffer.from(url.split(',')[1],'base64'));
      console.log('SHOT',name,ms+' ms');
    }
    if (has('hero')) {
      // The startup image and README picture. Copy it over horizon.webp.
      const url=await page.evaluate(async s=>{
        for (let i=0;i<32;i++) {gpu.draw(2048,1260,s); await gpu.wait();}
        gpu.draw(2048,1260,s);
        return document.querySelector('canvas').toDataURL('image/webp',.86);
      },base);
      fs.writeFileSync('results/horizon.webp',Buffer.from(url.split(',')[1],'base64'));
    }
    if (has('rate')) for (const [label,change] of [['default',{}],['tilt',{elevation:32*rad}],['ring',{zoom:3.6}]]) {
      const rate=await page.evaluate(async s=>{
        const start=performance.now(); let n=0;
        while (performance.now()-start<4000) {
          while (gpu.pending()) await new Promise(r=>{const c=new MessageChannel();c.port1.onmessage=r;c.port2.postMessage(0);});
          gpu.draw(1920,1080,{...s,t:s.t+n++*.06});
        }
        await gpu.wait();
        return n*1000/(performance.now()-start);
      },{...base,...change});
      console.log('RATE',label,'1920x1080 full rays',rate.toFixed(1)+' frames/s');
    }
    assert.deepEqual(problems,[]);
    if (!report.skipped) for (const r of report) {
      assert.ok(r.disk>600 && r.sky>2000,'Too few comparable pixels');
      assert.ok(r.mismatched<=6,'Capture differs at '+r.mismatched+' pixels');
      assert.ok(r.radius.p99<2e-3 && r.shift.p99<2e-3 && r.delay.p99<.05 && r.sky_angle.p99<3e-3,JSON.stringify(r));
    }
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
