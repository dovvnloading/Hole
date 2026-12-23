'use strict';

// Each worker has at most one outstanding request. A frame uses two
// barriers. The first collects the incident light for the diffusion
// pyramid. The second gathers the tone-mapped image for the detector.
function dispatch(worker,message) {
  return new Promise((resolve,reject)=>{
    worker.onerror = reject;
    worker.onmessageerror = reject;
    worker.onmessage = event => resolve(event.data);
    const buffer=message.buffer;
    worker.postMessage(message,buffer ? [buffer] : []);
  });
}
const computeWorker = () => new Worker('worker.js?v=5');

async function prepareScene(portable) {
  if(typeof Worker!=='undefined' && location.protocol!=='file:'){
    let worker;
    try {
      worker=computeWorker();
      return await dispatch(worker,{type:'prepare',portable});
    } catch (e) {
      console.warn('Preparing tables on the main thread',e);
    } finally {
      worker?.terminate();
    }
  }
  const field=Field.trace(), gas=Flow.make();
  return {field,gas};
}

async function makePortable(canvas,maps) {
  const response=await fetch('transfer.wasm?v=5');
  if (!response.ok) throw Error('Ray kernel unavailable');
  const code=await WebAssembly.compile(await response.arrayBuffer());
  const composite=Kernel.compositor(code), output=Kernel.output(code);
  const pool=[], lines=[], frames=[];
  const step=Math.max(3,Math.min(navigator.deviceMemory<=4?4:7,navigator.hardwareConcurrency||5));
  // Two consecutive physical samples can be presented across the display
  // refreshes between them. Never blend different camera projections.
  const layer=document.createElement('canvas');
  layer.className='exposure';
  layer.setAttribute('aria-hidden','true');
  canvas.after(layer);
  let prior,front=0,stamp=0,animation;
  function align(view){
    if(!prior)return;
    const dx=view.panX,dy=view.panY,r=view.zoom/prior.zoom;
    const a=prior.roll-view.roll*Math.PI/180;
    const w=innerWidth,h=innerHeight;
    const tx=(.5+dx)*w,ty=(.5-dy)*h;
    const x=(.5+prior.pan[0])*w,y=(.5-prior.pan[1])*h;
    const transform=Math.abs(r-1)+Math.abs(a)+Math.abs(x-tx)+Math.abs(y-ty)<.0001 ? '' :
      'translate3d('+tx+'px,'+ty+'px,0) rotate('+a+'rad) scale('+r+') translate('+(-x)+'px,'+(-y)+'px)';
    layer.style.transform=canvas.style.transform=transform;
  }
  function present(frame,scene,same){
    const now=performance.now(),dt=now-stamp;
    const old=front;
    front=Number(frame===layer);
    animation?.cancel();
    layer.style.opacity=String(front);
    // Linear temporal reconstruction for fixed-camera gas. A pause,
    // seek, lighting change or any move displays the new sample directly.
    if(same && scene.shutter && scene.t>prior.t && dt>27 && dt<190 && layer.animate) {
      animation=layer.animate([{opacity:old},{opacity:front}],{
        duration:Math.min(110,dt*.93),easing:'linear'
      });
    }
    canvas.style.transform=layer.style.transform='';
    prior=scene;
    stamp=now;
  }
  function dispose(){
    layer.remove();
    canvas.style.transform="";
    for (const worker of pool) worker.terminate();
  }
  try {
    for(let i=0;i<step;i++)pool.push(computeWorker());
    await Promise.all(pool.map((worker,first)=>dispatch(worker,{type:'init',first,step,code,maps})));
  } catch(e) {
    dispose();
    throw e;
  }
  async function render(surface,w,h,scene){
    await Promise.all(pool.map(async(worker,i)=>{
      lines[i]=await dispatch(worker,{type:'shade',w,h,scene,buffer:lines[i]});
    }));
    const light=composite(w,h,scene,lines);
    await Promise.all(pool.map(async(worker,i)=>{
      frames[i]=await dispatch(worker,{type:'finish',w,h,light,buffer:frames[i]});
    }));
    const bytes=output(w,h,frames,scene.bundles);
    let same=false;
    const display=surface===canvas;
    if(display && prior) {
      same=canvas.width===w && canvas.height===h && prior.pan[0]===scene.pan[0] && prior.pan[1]===scene.pan[1] &&
        ['elevation','bearing','zoom','roll','disk','starlight','temperature','exposure','bloom','bundles'].every(k=>prior[k]===scene[k]);
      if(same && !front)surface=layer;
    }
    if(surface.width!==w)surface.width=w;
    if(surface.height!==h)surface.height=h;
    surface.getContext('2d',{alpha:false}).putImageData(new ImageData(bytes,w,h),0,0);
    if(display)present(surface,scene,same);
  }
  let pending;
  return {
    portable:true, max:4096, dispose, align,
    draw(w,h,scene){
      pending=render(canvas,w,h,scene);
      return pending;
    },
    async photo(w,h,scene,save){
      try {
        await pending;
        const frame=document.createElement('canvas');
        await render(frame,w,h,scene);
        frame.toBlob(save,'image/png');
      } catch(e) {
        console.warn('Photograph unavailable',e);
        save(null);
      }
    }
  };
}
