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
const computeWorker = () => new Worker('worker.js?v=4');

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
  const response=await fetch('transfer.wasm?v=4');
  if (!response.ok) throw Error('Ray kernel unavailable');
  const code=await WebAssembly.compile(await response.arrayBuffer());
  const composite=Kernel.compositor(code), output=Kernel.output(code);
  const pool=[], lines=[], frames=[];
  const step=Math.max(2,Math.min(navigator.deviceMemory<=4 ? 4 : 7,
    (navigator.hardwareConcurrency||5)-1));
  function dispose(){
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
    const bytes=output(w,h,frames);
    if(surface.width!==w)surface.width=w;
    if(surface.height!==h)surface.height=h;
    surface.getContext('2d',{alpha:false}).putImageData(new ImageData(bytes,w,h),0,0);
  }
  let pending;
  return {
    portable:true, max:4096, dispose,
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
