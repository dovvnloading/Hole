'use strict';

function makeRenderer(canvas, field, flow) {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    powerPreference: 'high-performance', preserveDrawingBuffer: false
  });
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < Field.width) return null;

  const T = gl.TEXTURE_2D;
  const FB = gl.FRAMEBUFFER;
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const software = debug && /SwiftShader|llvmpipe|software/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.disable(gl.DITHER);

  function compile(type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw Error(gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  const vertex = compile(gl.VERTEX_SHADER, Optics.vertex);
  function program(src, vs = vertex) {
    const id = gl.createProgram();
    gl.attachShader(id, vs);
    const fragment = compile(gl.FRAGMENT_SHADER, src);
    gl.attachShader(id, fragment);
    gl.linkProgram(id);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(id));
    const slots = {};
    for (let i = 0; i < gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS); i++) {
      const {name} = gl.getActiveUniform(id, i);
      slots[name] = gl.getUniformLocation(id, name);
    }
    return {id, slots};
  }

  const pointVertex = compile(gl.VERTEX_SHADER, Optics.starVertex);
  const points = program(Optics.starFragment, pointVertex);
  gl.deleteShader(pointVertex);
  const up = program(Optics.up);
  const scene = program(Optics.scene);
  const down = program(Optics.down);
  const finish = program(Optics.finish);
  gl.deleteShader(vertex);

  const hdr=!!gl.getExtension('EXT_color_buffer_float');
  function texture(w, h, data, repeat = false, dual = false) {
    const tex = gl.createTexture();
    const fp = data instanceof Float32Array;
    gl.bindTexture(T, tex);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, fp ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, fp ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(T, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(T, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    const rgbaFloat = fp && data.length === w*h*4;
    if (data===null && hdr)
      gl.texImage2D(T,0,gl.RGBA16F,w,h,0,gl.RGBA,gl.HALF_FLOAT,null);
    else gl.texImage2D(T, 0, rgbaFloat ? gl.RGBA32F : dual ? gl.RG32F : fp ? gl.R32F : gl.RGBA8, w, h, 0,
      rgbaFloat ? gl.RGBA : dual ? gl.RG : fp ? gl.RED : gl.RGBA, fp ? gl.FLOAT : gl.UNSIGNED_BYTE, data);
    return tex;
  }

  function mipmap(tex) {
    gl.bindTexture(T, tex);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(T);
    return tex;
  }

  function buffer(w, h) {
    const tex = texture(w, h, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(FB, fb);
    gl.framebufferTexture2D(FB, gl.COLOR_ATTACHMENT0, T, tex, 0);
    if (gl.checkFramebufferStatus(FB) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Render target unavailable');
    return {tex, fb, w, h};
  }

  function pass({id, slots}, output, inputs, values, count = 0) {
    gl.bindFramebuffer(FB, output?.fb ?? null);
    gl.viewport(0, 0, output?.w ?? canvas.width, output?.h ?? canvas.height);
    gl.useProgram(id);
    let unit = 0;
    for (const [key, tex] of Object.entries(inputs)) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(T, tex);
      gl.uniform1i(slots[key], unit++);
    }
    for (const [key, v] of Object.entries(values)) {
      if (!slots[key]) continue;
      if (typeof v === 'number') gl.uniform1f(slots[key], v);
      else gl.uniform2fv(slots[key], v);
    }
    if (count) {
      gl.clearColor(0,0,0,1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE,gl.ONE);
      gl.drawArrays(gl.POINTS,0,count);
      gl.disable(gl.BLEND);
    } else gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function packRays() {
    const packed = new Float32Array(field.data.length*2);
    for (let i=0;i<field.data.length;i++) {
      packed[i*2] = field.data[i];
      packed[i*2+1] = field.delay[i];
    }
    return texture(Field.width, Field.height, packed, false, true);
  }
  const maps = {
    orbits: packRays(),
    support: texture(2048,1,Flow.support(field)),
    material:mipmap(texture(Flow.W,Flow.H,flow || Flow.make(),true)),
    dustMap: mipmap(texture(2048,2048,Field.stars(),true)),
    spectral: texture(1024, 1, Field.thermal()),
    directions: texture(Field.width, 1, field.directions),
    grain: texture(512, 512, Field.noise(), true),
  };
  const projection = texture(4096, 1, Field.starProjection(field.escape), false, true);

  const levels=[], scatter=[];
  const gain=[0,.09,.078,.071,.064,.044,.025];
  let starBuffer,cachedSky;
  function resize(w,h) {
    if (levels.length && canvas.width===w && canvas.height===h) return;
    if (canvas.width!==w) canvas.width=w;
    if (canvas.height!==h) canvas.height=h;
    for (const t of [...levels,...scatter,starBuffer]) if (t) {
      gl.deleteFramebuffer(t.fb);
      gl.deleteTexture(t.tex);
    }
    starBuffer=buffer(w,h);
    maps.stars=starBuffer.tex;
    cachedSky=null;
    for(let i=0;i<=7;i++){
      levels[i]=buffer(Math.max(1,w>>i),Math.max(1,h>>i));
      if(i>0 && i<7)scatter[i]=buffer(levels[i].w,levels[i].h);
    }
  }
  // Keep at most two submitted frames. Polling a fence is non-blocking
  // and prevents the GPU queue from growing behind a live pointer.
  const queue=[];
  function pending(){
    if(gl.isContextLost())return true;
    while(queue.length){
      if(gl.clientWaitSync(queue[0],0,0)===gl.TIMEOUT_EXPIRED)break;
      gl.deleteSync(queue.shift());
    }
    return queue.length>=2;
  }
  function draw(w,h,state) {
    resize(w,h);
    const uniforms={...state,resolution:[w,h]};
    const skyKey=[state.elevation,state.bearing,state.roll,state.zoom,...state.pan].join(',');
    if(skyKey!==cachedSky){
      pass(points,starBuffer,{projection},uniforms,284000);
      cachedSky=skyKey;
    }
    pass(scene,levels[0],maps,uniforms);
    for(let i=1;i<=7;i++){
      const prev=levels[i-1];
      pass(down,levels[i],{source:prev.tex},{texel:[1/prev.w,1/prev.h]});
    }
    let p=levels[7];
    for(let i=6;i>0;i--){
      pass(up,scatter[i],{source:levels[i].tex,coarse:p.tex},{texel:[1/p.w,1/p.h],gain:gain[i]});
      p=scatter[i];
    }
    pass(finish,null,{source:levels[0].tex,glow:p.tex,wide:levels[4].tex},uniforms);
    const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    if(fence)queue.push(fence);
  }
  async function measure(scene) {
    // Do not depend on the unmasked renderer string. Some browsers
    // conceal software adapters. Warm up shader compilation first.
    function wait(){
      return new Promise(resolve=>{
        gl.flush();
        function poll(){
          pending();
          if(!queue.length||gl.isContextLost())resolve();
          else requestAnimationFrame(poll);
        }
        requestAnimationFrame(poll);
      });
    }
    draw(384,256,scene);
    await wait();
    let best=Infinity;
    for(let i=0;i<2;i++){
      const start=performance.now();
      draw(384,256,{...scene,t:scene.t+.061*(i+1)});
      await wait();
      best=Math.min(best,performance.now()-start);
      if(best<75 || best>350)break;
    }
    return best;
  }
  function dispose(){gl.getExtension('WEBGL_lose_context')?.loseContext();}
  return {draw,pending,software,measure,dispose,max:Math.min(6144,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),gl.getParameter(gl.MAX_TEXTURE_SIZE))};
}
