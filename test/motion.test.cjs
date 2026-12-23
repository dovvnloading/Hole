'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name));
const {Field,Flow,Kernel}=new Function(['field.js','flow.js','kernel.js'].map(read).join('\n')+
  '\nreturn {Field,Flow,Kernel};')();
const code=new WebAssembly.Module(read('transfer.wasm'));
const field=Field.trace();
const gas=Flow.make();
const maps=Kernel.prepare(field,gas);
const scene={elevation:5.15*Math.PI/180,roll:3.4*Math.PI/180,bearing:0,t:66,zoom:1,
  pan:[0,0],disk:1,temperature:4950,exposure:1,bloom:1,starlight:1};

test('the projected annuli bound the direct and both lensed disk images',()=>{
  const b=maps.bands;
  assert.equal(b.length,2048*4);
  assert.ok(b.every(Number.isFinite));
  for(let i=0;i<2048;i++){
    const phi=i*3*Math.PI/2047;
    const row=b.subarray(i*4,i*4+4);
    const expected=[3,4.4,7.2,19];
    for(let k=1;k<4;k++)assert.ok(row[k]>=row[k-1]);
    // Close to the critical curve projection into float32 limits accuracy.
    if(i>20 && i<1150)for(let k=0;k<4;k++) {
      const u=Field.sample(field.data,Field.coordinate(Field.impact(row[k])),phi);
      assert.ok(Math.abs(u-1/expected[k])<.0001,[i,k,u]);
    }
  }
});

function camera(n) {
  const pool=Array.from({length:n},(_,first)=>Kernel.raster(code,maps,first,n));
  const composite=Kernel.compositor(code),output=Kernel.output(code);
  return (frame,w=413,h=267)=>{
    const lines=pool.map(worker=>worker.shade(w,h,frame).buf);
    const light=composite(w,h,frame,lines);
    const pixels=pool.map(worker=>worker.finish(w,h,light));
    return output(w,h,pixels,frame.bundles).slice();
  };
}
function distance(a,b){
  let sum=0;
  for(let i=0;i<a.length;i+=4)sum+=Math.abs(a[i+1]-b[i+1]);
  return sum*4/a.length;
}
test('native raster stays continuous in time and matches after seeking back',t=>{
  const render=camera(3);
  const a=render(scene);
  assert.ok(a.every((v,i)=>i%4!==3 || v===255));
  const subframe=distance(a,render({...scene,t:66.001}));
  const frame=distance(a,render({...scene,t:66+3600/Field.unitSeconds/60}));
  const hour=distance(a,render({...scene,t:66+3600/Field.unitSeconds}));
  t.diagnostic(JSON.stringify({subframe,frame,hour}));
  assert.ok(subframe<.1 && subframe<frame && frame<hour && hour>2);
  assert.deepEqual(render(scene),a);
  const panned=render({...scene,pan:[1/413,0]});
  assert.ok(distance(panned,a)>.3);
  assert.deepEqual(render(scene),a);
});

test('worker partitioning preserves the image on odd rasters and after resize',()=>{
  const a=camera(1),b=camera(4);
  for(const state of [scene,{...scene,bundles:true},{...scene,elevation:0},{...scene,elevation:1.566},{...scene,disk:0}]){
    const x=a(state,203,139), y=b(state,203,139);
    assert.deepEqual(x,y);
    assert.equal(y.length,203*139*4);
    b(scene,187,91);
  }
});
test('Eco reconstructs opaque pixels and protects the critical annulus',()=>{
  const render=camera(2);
  const w=301,h=203,x=render(scene,w,h), y=render({...scene,bundles:true},w,h);
  assert.ok(y.every((c,i)=>i%4!==3||c===255));
  assert.ok(distance(x,y)>0 && distance(x,y)<8);
  for(let i=0;i<w*h;i++){
    const d=Math.hypot(i%w+.5-.5*w,Math.floor(i/w)+.5-.5*h);
    if(Math.abs(d-.186*h)<1.5)assert.ok(Math.abs(x[i*4]-y[i*4])<6);
  }
});
test('frame dimensions stay independent of running state and pointer activity',()=>{
  const source=String(read('main.js')).match(/function dimensions\(photo\) \{[\s\S]*?\n  \}/)[0];
  for(const renderer of [{max:4096},{max:4096,portable:true}]){
    const context=vm.createContext({innerWidth:1363,innerHeight:936,window:{devicePixelRatio:1},quality:'auto',renderer});
    const dims=vm.runInContext('('+source+')',context);
    assert.deepEqual(Array.from(dims(false)),[1363,936]);
    context.running=context.moving=true;
    assert.deepEqual(Array.from(dims(false)),[1363,936]);
    context.quality='high';
    assert.ok(dims(false)[0]>2000);
    assert.ok(dims(true)[0]>=dims(false)[0]);
  }
});
