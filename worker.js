'use strict';

importScripts('field.js?v=5', 'flow.js?v=5', 'kernel.js?v=5', 'sky.js?v=1');

let raster;
self.onmessage = ({data}) => {
  const {type,w,h,scene,light,buffer} = data;
  if(type==='prepare'){
    const field=Field.trace(), gas=Flow.make();
    const maps=data.portable ? Kernel.prepare(field,gas) : null;
    const transfer=new Set([...Object.values(field),gas,...Object.values(maps || {})].map(a=>a.buffer));
    postMessage({field,gas,maps},[...transfer]);
    return;
  }
  if(type==='sky'){
    const result=Sky.build(data.stars,data.glow);
    postMessage(result,result.levels.map(a=>a.buffer));
    return;
  }
  if(type==='init'){
    raster=Kernel.raster(data.code,data.maps,data.first,data.step);
    postMessage('ready');
    return;
  }
  const result=type==='shade' ? raster.shade(w,h,scene,buffer).buf : raster.finish(w,h,light,buffer);
  postMessage(result,[result]);
};
