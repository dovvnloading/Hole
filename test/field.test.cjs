const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const field = vm.runInNewContext(read('field.js') + '\nField');
const table=field.trace();
const {data,escape,delay,directions}=table;
const {critical,width,height,range} = field;
const sample = b => Math.round(field.coordinate(b));

test('the orbit atlas is finite and starts at the observer', () => {
  assert.equal(data.length,width*height);
  assert.ok(data.every(Number.isFinite));
  assert.ok(escape.every(Number.isFinite));
  assert.ok(delay.every(Number.isFinite));
  assert.ok(directions.every(Number.isFinite));
  for (let i=0;i<width;i++) assert.ok(Math.abs(data[i]-1/field.R)<1e-7);
});

test('subcritical rays are captured and escaping rays bend more near the shadow', () => {
  for (const b of [0.1,1,2.5,2.59]) {
    assert.equal(escape[sample(b)],0);
    assert.equal(data[(height-1)*width+sample(b)],1);
  }
  const angles = [2.65,3,4,6,10,20].map(b => escape[sample(b)]);
  assert.ok(angles[0]>2*Math.PI);
  assert.ok(angles.every((a,i) => a>0 && (!i || a<angles[i-1])));
});

test('the turning point satisfies the null geodesic first integral', () => {
  for (const b of [2.75,3.25,6,14]) {
    const i = sample(b);
    const actual = field.impactAt(i);
    let u=0;
    for (let j=0;j<height;j++) u=Math.max(u,data[j*width+i]);
    assert.ok(Math.abs((1-u)*u*u*actual*actual - 1)<.0001);
  }
});

test('the page is self-contained under a project subpath', () => {
  const html = read('index.html').replace(/<a [^>]*>/g,'');
  const paths = [...html.matchAll(/(?:src|href)="([^"#][^"]*)"/g)].map(m => m[1].split('?')[0]);
  assert.ok(paths.includes('main.js'));
  for (const file of paths) {
    assert.ok(!file.startsWith('/') && !file.includes('://') && !file.includes('..'));
    assert.ok(fs.statSync(path.join(root,file)).isFile());
    if (file.endsWith('.js')) new vm.Script(read(file),{filename:file});
  }
  for (const [,id] of html.matchAll(/<use href="#([^"]+)"/g)) assert.ok(html.includes('id="'+id+'"'));
});

// Independent scalar quadrature in u, rather than RK integration in angle.
function reference(b,r,outgoing=false){
  const V=u=>u*u*(1-u);
  const steps=2048;
  let angle=0, time=0;
  function integrate(hi,fn){
    const step=hi/steps;
    for(let i=0;i<=steps;i++){
      const [u,dphi]=fn(i*step);
      const weight=step/3*((i===0||i===steps)?1:i%2?4:2);
      angle+=dphi*weight;
      time+=dphi*weight/(b*V(u));
    }
  }
  if(outgoing){
    let l=0,h=2/3;
    for(let i=0;i<60;i++){
      const mid=(l+h)/2;
      if(V(mid)<1/(b*b)) l=mid; else h=mid;
    }
    // Remove the square-root singularity at periapsis using u = l - z².
    const toTurn=z=>{
      const u=l-z*z;
      return [u,2/Math.sqrt(l+u-l*l-l*u-u*u)];
    };
    integrate(Math.sqrt(l-1/field.R),toTurn);
    integrate(Math.sqrt(l-1/r),toTurn);
  }else{
    integrate(1/r-1/field.R,d=>{
      const u=1/field.R+d;
      return [u,b/Math.sqrt(1-b*b*V(u))];
    });
  }
  return {angle,time};
}
function audit(){
  let maxRadius=0, maxTime=0, maxPosition, maxDelay, count=0;
  for(const b of [.08,.17,.31,.5,.9,1.4,2.15,2.58,2.601,2.62,2.7,2.9,3.3,3.5,4.1,5.2,6.4,7.7,9.3,11.2,14.8,16.5,18.2]){
    for(const r of [3.02,3.77,4.775,5.5,7.25,8.5,10.3,12.44,15,18.5]){
      if(b*b*(r-1)>=r**3)continue;
      for (const out of [false,true]){
        if(out && b<critical)continue;
        const {angle,time}=reference(b,r,out);
        if(angle>=Math.PI*3)continue;
        const x=field.coordinate(b);
        const radius=1/field.sample(table.data,x,angle);
        const duration=field.flight(radius,field.sample(table.delay,x,angle),table,x,angle);
        const dr=Math.abs(radius/r-1), dt=Math.abs(duration/time-1);
        if(dr>maxRadius) { maxRadius=dr;maxPosition={b,r,out,angle,radius}; }
        if(dt>maxTime) { maxTime=dt;maxDelay={b,r,out,time,duration}; }
        count++;
      }
    }
  }
  return {count,maxRadius,maxTime,maxPosition,maxDelay};
}

test('interpolated radius and coordinate time agree with independent radial quadrature', () => {
  const result=audit();
  assert.equal(result.count,280);
  assert.ok(result.maxRadius<.00008,JSON.stringify(result.maxPosition));
  assert.ok(result.maxTime<.00002,JSON.stringify(result.maxDelay));
  console.log(result);
});

test('off-axis projection and the inverse star table round trip', () => {
  const projection=field.starProjection(escape);
  for(const angle of [2.25,2.8,3.19,3.45,4.5,5.75]){
    const i=Math.round(angle*4095/(2*Math.PI));
    const b=field.impact(projection[i*2]);
    const x=field.coordinate(b), j=Math.floor(x);
    const a=escape[j]*(1+j-x)+escape[j+1]*(x-j);
    assert.ok(Math.abs(a-2*Math.PI*i/4095)<.0001);
    assert.ok(projection[i*2+1]>0);
  }
  for (const b of [.08,.2,2.59,2.61,10,39]) {
    assert.ok(Math.abs(field.impactAt(field.coordinate(b))-b)<1e-10);
  }
});

test('ISCO boundary, two-sided Doppler shift and static-observer calibration', () => {
  assert.equal(field.flux(2.99),0);
  assert.equal(field.flux(3),0);
  assert.ok(field.peakFlux>field.flux(4.7) && field.peakFlux>field.flux(4.8));
  const b=3/Math.sqrt(1-1/3);
  assert.ok(Math.abs(field.transfer(3,b)/field.transfer(3,-b)-3)<1e-12);
  assert.ok(Math.abs(field.omega(3)**2-1/54)<1e-15);
  for (const r of [3,4,5,10,18]) {
    assert.ok(Math.abs(field.transfer(r,0)**2*field.lapse2-(1-1.5/r))<1e-12);
  }
});

test('the inspector follows a pan and measures the same ray in portrait and landscape', () => {
  const scene={elevation:.09,roll:.1,zoom:1,pan:[0,0],temperature:4800};
  const hit=field.inspect(table,scene,1000,800,500,168);
  assert.equal(hit.hits.length,1);
  scene.pan=[.2,.1];
  const moved=field.inspect(table,scene,1000,800,700,88);
  assert.ok(Math.abs(hit.hits[0].g-moved.hits[0].g)<1e-10);
  assert.ok(Math.abs(hit.hits[0].r-moved.hits[0].r)<1e-10);
  const phone=field.inspect(table,scene,400,840,280,336-232*328/800);
  assert.ok(Math.abs(phone.hits[0].delay-hit.hits[0].delay)<1e-10);
  assert.equal(field.inspect(table,scene,1000,800,700,320).criticality,'Captured');
});

test('the formal model uses neither proof placeholders nor custom axioms', () => {
  const source=read('formal/Schwarzschild.lean');
  assert.doesNotMatch(source,/\b(sorry|admit|axiom|unsafe)\b/);
});

test('visible-band response is red at low temperatures and bluer at high temperatures', () => {
  const map=field.thermal();
  assert.equal(map.length,4096);
  const rgb=T=>{
    const i=4*Math.round(1023*(T-800)/23200);
    return Array.from(map.subarray(i,i+3),v=>(v/255)**2);
  };
  const cold=rgb(2800), warm=rgb(4800), hot=rgb(9700);
  assert.ok(cold[0]>cold[1] && cold[1]>cold[2]);
  assert.ok(hot[2]>hot[1] && hot[1]>hot[0]);
  assert.ok(cold[2]/cold[0]<warm[2]/warm[0] && warm[2]/warm[0]<hot[2]/hot[0]);
  assert.equal(map[3],0);
  assert.equal(map[4095],0);
  for(let i=0;i<1024;i++){
    const flux=field.flux(3+16*i/1023)/field.peakFlux;
    assert.ok(Math.abs((map[4*i+3]/255)**2-flux)<.004);
  }
});

test('the Lean dependency audit covers every theorem', () => {
  const names=[...read('formal/Schwarzschild.lean').matchAll(/^theorem (\w+)/gm)].map(m=>m[1]);
  const audited=[...read('formal/Audit.lean').matchAll(/^#print axioms Hole\.(\w+)/gm)].map(m=>m[1]);
  assert.deepEqual(audited,names);
  assert.ok(names.length>=25);
});

test('the rendering worker can resolve all scripts under the Pages project path', async () => {
  const script=read('main.js').match(/new Worker\('([^']+)'\)/)[1];
  const files=[];
  const sent=[];
  const fakeFrame={width:800,height:600};
  class Surface {
    addEventListener() {}
    transferToImageBitmap(){return fakeFrame;}
    async convertToBlob(){return 'image/png';}
  }
  const context=vm.createContext({
    self:{},OffscreenCanvas:Surface,postMessage:m=>sent.push(m),
    importScripts(...paths){
      for(const url of paths){
        assert.match(url,/^\w+\.js\?v=\d+$/);
        assert.ok(read('index.html').includes('src="'+url+'"'));
        files.push(url.split('?')[0]);
        vm.runInContext(read(files.at(-1)),context);
      }
    }
  });
  assert.match(script,/^worker\.js\?v=\d+$/);
  vm.runInContext(read(script.split('?')[0]),context);
  assert.deepEqual(files,['field.js','optics.js','renderer.js']);
  assert.equal(vm.runInContext('typeof Field.trace',context),'function');
  assert.equal(vm.runInContext('typeof Optics.scene',context),'string');
  assert.equal(typeof context.makeRenderer,'function');

  const draws=[];
  context.makeRenderer=()=>({draw:(...data)=>draws.push(data),max:4096,software:false});
  const send=type=>context.self.onmessage({data:{type,w:800,h:600,scene:{t:1}}});
  await send('init');
  await send('draw');
  await send('photo');
  assert.deepEqual(sent.map(m=>m.type),['ready','frame','photo']);
  assert.equal(sent[1].frame,fakeFrame);
  assert.equal(sent[2].blob,'image/png');
  assert.deepEqual(draws[0],[800,600,{t:1}]);
  context.makeRenderer=()=>null;
  await send('init');
  assert.equal(sent.at(-1).type,'fallback');
});
