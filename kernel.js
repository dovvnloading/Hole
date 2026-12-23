'use strict';

// Interleave complete scan lines across workers. Each core owns a compact
// read-only copy of the light cone, so SharedArrayBuffer and cross-origin
// isolation headers are unnecessary on GitHub Pages.
const Kernel = (() => {
  function prepare(field,gas) {
    const table=new Uint16Array(field.data.length*2);
    for(let i=0;i<field.data.length;i++){
      table[i*2]=Math.min(65535,Math.max(0,field.data[i]*131070+.5));
      table[i*2+1]=Math.min(65535,field.delay[i]*2048+.5);
    }
    const matter=new Uint8Array(gas.length/4);
    for(let k=0;k<matter.length;k++){
      const q=4*k;
      matter[k]=Math.max(0,Math.min(255,128+
        ((gas[q]-127.5)*1.24+(gas[q+1]-127.5)*1.1+(gas[q+2]-127.5)*1.08)*.51));
    }
    const rgb=Field.stars(), stars=new Uint8Array(rgb.length/4);
    for(let i=0;i<stars.length;i++)stars[i]=rgb[i*4+1];
    return {table,matter,stars,directions:field.directions,bands:Flow.support(field),thermal:Field.thermal()};
  }
  function grow(mod,n){
    const pages=Math.ceil((n-mod.memory.buffer.byteLength)/65536);
    if(pages>0) mod.memory.grow(pages);
    return mod.memory.buffer;
  }
  function raster(code,maps,first,step) {
    const mod=new WebAssembly.Instance(code).exports;
    const T=mod.base(), G=T+maps.table.byteLength, S=G+2796204, dst=S+maps.stars.byteLength;
    const mem=grow(mod,dst);
    function put(ptr,data) {new Uint8Array(mem,ptr,data.byteLength).set(new Uint8Array(data.buffer));}
    put(T,maps.table);
    put(G,maps.matter);
    put(S,maps.stars);
    put(mod.dirPtr(),maps.directions);
    put(mod.bandPtr(),maps.bands);
    put(mod.colorPtr(),maps.thermal);
    mod.init(T,G,S);
    let cache='',n=0,hits=0;
    function shade(w,h,s,buf) {
      const key=[w,h,s.zoom,s.elevation,s.roll,s.bearing,...s.pan,s.temperature,s.disk,s.starlight,s.bundles].join('/');
      const size=w*Math.ceil((h-first)/step);
      if(size!==n) {
        n=size;
        const src=dst+4*n, list=src+4*n, cap=2*n, scratch=list+32*cap;
        grow(mod,scratch+12*n);
        mod.layout(dst,src,list,cap,scratch);
      }
      if(key!==cache){
        cache=key;
        const scale=2.59807621135/(.186*Math.min(h,w*.82)*s.zoom);
        hits=mod.project(w,h,first,step,scale,w*(.5+s.pan[0]),h*(.5-s.pan[1]),
          Math.sin(s.elevation),Math.cos(s.elevation),Math.sin(s.roll),Math.cos(s.roll),
          s.bearing,s.temperature,s.disk,s.starlight,s.bundles?1:0);
      }
      mod.expose(size,s.t,s.exposure);
      mod.luminance(dst,w,size/w);
      const bytes=new Uint8Array(mod.memory.buffer,dst,4*(w>>2)*(size/w));
      if(buf?.byteLength!==bytes.length) buf=new ArrayBuffer(bytes.length);
      new Uint8Array(buf).set(bytes);
      return {buf,hits};
    }
    function finish(w,h,light,buf){
      const extra=dst+88*n;
      const memory=grow(mod,extra+light.byteLength);
      new Uint8Array(memory,extra,light.byteLength).set(light);
      mod.resolve(w,h,first,step,extra);
      if(buf?.byteLength!==4*n)buf=new ArrayBuffer(4*n);
      new Uint8Array(buf).set(new Uint8Array(memory,dst,4*n));
      return buf;
    }
    return {shade,finish};
  }
  function compositor(code) {
    const mod=new WebAssembly.Instance(code).exports;
    const dst=mod.base();
    return (w,h,s,lines) => {
      const len=(w>>2)*4, h4=h>>2;
      const mem=grow(mod,dst+len*(h+h4*2));
      const bytes=new Uint8Array(mem,dst,len*h);
      copy(bytes,lines,len,h);
      mod.diffuse(dst,w,h,dst+len*h,s.bloom);
      return new Uint8Array(mem,dst+len*h,len*h4);
    };
  }
  function copy(dst,lines,len,h) {
    for(let i=0;i<lines.length;i++){
      const src=new Uint8Array(lines[i]);
      for(let y=i,row=0;y<h;y+=lines.length,row+=len)dst.set(src.subarray(row,row+len),y*len);
    }
  }
  function output(code) {
    const mod=new WebAssembly.Instance(code).exports, dst=mod.base();
    return (w,h,rows,bundles) => {
      const mem=grow(mod,dst+4*w*(h+1));
      const frame=new Uint8ClampedArray(mem,dst,4*w*h);
      copy(frame,rows,4*w,h);
      mod.filterFrame(dst,w,h,bundles?1:0);
      return frame;
    };
  }
  return {prepare,raster,compositor,output};
})();
