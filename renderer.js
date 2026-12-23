'use strict';

// Real-time renderer. One pass follows the light through curved spacetime
// and the gas. The rest reconstructs, scatters and develops the image.
function makeRenderer(canvas, changed = () => {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    powerPreference: 'high-performance', preserveDrawingBuffer: false
  });
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null;
  const T = gl.TEXTURE_2D, V = gl.TEXTURE_3D, FB = gl.FRAMEBUFFER;
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const software = debug && /SwiftShader|llvmpipe|software/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
  for (const flag of [gl.DEPTH_TEST,gl.BLEND,gl.DITHER]) gl.disable(flag);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);

  function compile(type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    return shader;
  }
  // Submit every program before asking for a result, so that drivers with
  // parallel compilers can work on all of them at once.
  const vertex = compile(gl.VERTEX_SHADER, Optics.vertex);
  const sources = ['volume','scene','resolve','down','up','finish'].map(name => {
    const id = gl.createProgram(), fragment = compile(gl.FRAGMENT_SHADER, Optics[name]);
    gl.attachShader(id, vertex);
    gl.attachShader(id, fragment);
    gl.linkProgram(id);
    return {name,id,fragment};
  });
  const programs = {};
  for (const {name,id,fragment} of sources) {
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) {
      throw Error(name+': '+(gl.getShaderInfoLog(fragment) || gl.getProgramInfoLog(id)));
    }
    gl.deleteShader(fragment);
    const slots = {};
    for (let i = 0; i < gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS); i++) {
      const {name:key} = gl.getActiveUniform(id, i);
      slots[key] = gl.getUniformLocation(id, key);
    }
    programs[name] = {id, slots};
  }
  gl.deleteShader(vertex);

  function texture(target, filter, wrap = gl.CLAMP_TO_EDGE, wrapT = wrap) {
    const tex = gl.createTexture();
    gl.bindTexture(target, tex);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrapT);
    if (target === V) gl.texParameteri(target, gl.TEXTURE_WRAP_R, wrap);
    return tex;
  }
  function buffer(w, h, count = 1) {
    const fb = gl.createFramebuffer(), tex = [];
    gl.bindFramebuffer(FB, fb);
    for (let i = 0; i < count; i++) {
      tex.push(texture(T, gl.LINEAR));
      gl.texStorage2D(T, 1, gl.RGBA16F, w, h);
      gl.framebufferTexture2D(FB, gl.COLOR_ATTACHMENT0+i, T, tex[i], 0);
    }
    gl.drawBuffers(tex.map((_,i) => gl.COLOR_ATTACHMENT0+i));
    if (gl.checkFramebufferStatus(FB) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Render target unavailable');
    return {fb, tex, w, h};
  }
  const release = b => {
    if (!b) return;
    gl.deleteFramebuffer(b.fb);
    b.tex.forEach(t => gl.deleteTexture(t));
  };

  function pass(name, output, inputs, values) {
    const {id, slots} = programs[name];
    gl.bindFramebuffer(FB, output?.fb ?? null);
    gl.viewport(0, 0, output?.w ?? canvas.width, output?.h ?? canvas.height);
    gl.useProgram(id);
    let unit = 0;
    for (const [key, tex] of Object.entries(inputs)) {
      gl.activeTexture(gl.TEXTURE0+unit);
      gl.bindTexture(key === 'gas' ? V : T, tex);
      gl.uniform1i(slots[key] ?? null, unit++);
    }
    for (const [key, v] of Object.entries(values)) {
      if (!slots[key]) continue;
      if (typeof v === 'number') gl.uniform1f(slots[key], v);
      else gl.uniform2fv(slots[key], v);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Bake the turbulence volume, one slice at a time.
  function turbulence() {
    const w = 128, d = 64, tex = texture(V, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    gl.texStorage3D(V, 8, gl.RGBA8, w, w, d);
    const fb = gl.createFramebuffer();
    for (let i = 0; i < d; i++) {
      gl.bindFramebuffer(FB, fb);
      gl.framebufferTextureLayer(FB, gl.COLOR_ATTACHMENT0, tex, 0, i);
      pass('volume', {fb, w, h:w}, {}, {depth:(i+.5)/d});
    }
    gl.deleteFramebuffer(fb);
    gl.bindTexture(V, tex);
    gl.generateMipmap(V);
    return tex;
  }

  const maps = {gas:turbulence()};
  maps.spectral = texture(T, gl.LINEAR);
  gl.texImage2D(T, 0, gl.RGBA16F, Kerr.SIZE, 1, 0, gl.RGBA, gl.FLOAT, Kerr.spectrum());
  maps.matter = texture(T, gl.NEAREST);
  let spin, table, meter;
  function matter(a) {
    if (a === spin) return;
    spin = a;
    const {data, start, range, meter:m} = Kerr.structure(a);
    table = [start, range];
    meter = m;
    gl.bindTexture(T, maps.matter);
    gl.texImage2D(T, 0, gl.RGBA32F, Kerr.SIZE, 2, 0, gl.RGBA, gl.FLOAT, data);
  }
  for (const key of ['milky','points']) {
    maps[key] = texture(T, gl.NEAREST);
    gl.texImage2D(T, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  // The sky arrives after the first frame. Without it the disk still renders.
  let sky = 0, disposed = false;
  async function loadSky() {
    const [image, stars] = await Promise.all(['milkyway.webp?v=1','stars.bin?v=1'].map(async url => {
      const r = await fetch(url);
      if (!r.ok) throw Error('Sky data unavailable');
      return url.startsWith('stars') ? r.arrayBuffer() : createImageBitmap(await r.blob(),{colorSpaceConversion:'none'});
    }));
    // Surface brightness on a coarse grid sets the density of faint stars.
    const small = document.createElement('canvas');
    small.width = 256; small.height = 128;
    const ctx = small.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,0,0,256,128);
    const glow = ctx.getImageData(0,0,256,128).data;
    const {levels:stack, size} = await chart(stars, glow);
    if (disposed || gl.isContextLost()) return;
    gl.deleteTexture(maps.milky);
    gl.deleteTexture(maps.points);
    maps.milky = texture(T, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT, gl.CLAMP_TO_EDGE);
    gl.texImage2D(T, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(T);
    image.close();
    maps.points = texture(T, gl.NEAREST_MIPMAP_NEAREST);
    gl.texParameteri(T, gl.TEXTURE_MAX_LEVEL, stack.length-1);
    stack.forEach((data,i) => gl.texImage2D(T, i, gl.RGBA8, size>>i, size>>i, 0, gl.RGBA, gl.UNSIGNED_BYTE, data));
    sky = 1;
    prior = null;
    changed();
  }

  let scene, history = [], levels = [], scatter = [], prior = null, still = 0, frame = 0, scale = 1;
  const SETTLED = 64;
  function resize(w, h, k) {
    const iw = Math.max(8,Math.round(w*k)), ih = Math.max(8,Math.round(h*k));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (history[0]?.w !== w || history[0]?.h !== h) {
      [...history,...levels,...scatter].forEach(release);
      history = [buffer(w,h),buffer(w,h)];
      levels = []; scatter = [];
      for (let i = 1; i <= 8 && Math.min(w,h)>>i > 3; i++) {
        levels.push(buffer(w>>i,h>>i));
        scatter.push(buffer(w>>i,h>>i));
      }
      prior = null;
    }
    if (scene?.w !== iw || scene?.h !== ih) {
      release(scene);
      scene = buffer(iw,ih,2);
    }
  }
  const halton = (i, b) => {
    let f = 1, r = 0;
    for (; i > 0; i = Math.floor(i/b)) { f /= b; r += f*(i%b); }
    return r;
  };

  // Keep at most two submitted frames. Polling a fence is non-blocking
  // and prevents the GPU queue from growing behind a live pointer.
  const queue = [];
  function pending(limit = 2) {
    if (gl.isContextLost()) return true;
    while (queue.length) {
      if (gl.clientWaitSync(queue[0],0,0) === gl.TIMEOUT_EXPIRED) break;
      gl.deleteSync(queue.shift());
    }
    return queue.length >= limit;
  }

  function draw(w, h, state, resolution = state.quality < .5 ? .6 : state.fine ? 1 : scale) {
    resize(w, h, resolution);
    matter(state.spin);
    const s = {...state, station:state.distance, t:state.t*2, resolution:[scene.w,scene.h]};
    const same = keys => prior && keys.every(k => prior[k] === s[k]);
    if (!same(['disk','temperature','starlight','quality'])) prior = null;
    const drift = prior ? s.t-prior.t : 0;
    if (Math.abs(drift) > 30) prior = null;
    // Framing changes are exact. A change of viewpoint is not, so trust the
    // history less as the observer moves.
    const moved = prior ? Math.abs(s.elevation-prior.elevation)*60+Math.abs(s.distance/prior.distance-1)*60+Math.abs(s.spin-prior.spin)*40 : 0;
    const fixed = same(['elevation','bearing','roll','zoom','distance','spin','t']) &&
      prior.pan[0] === s.pan[0] && prior.pan[1] === s.pan[1];
    still = fixed ? still+1 : 0;
    const unit = Math.PI/1.35;
    const cap = !prior ? 0 : fixed ? (still === 1 ? 2*unit : 1e4) : unit*Math.max(1.5,9*Math.exp(-moved));
    frame = (frame+1)%4096;
    const jitter = [halton(frame%64+1,2)-.5,halton(frame%64+1,3)-.5];
    pass('scene', scene, maps, {...s, jitter, frame, table, sky, drift, sweep:prior ? s.bearing-prior.bearing : 0,
      gain:.42/(Kerr.luminance(s.temperature*meter)**.62*Kerr.luminance(s.temperature)**.38),
      spacing:s.quality < .5 ? 1.2 : s.fine ? .55 : .9});
    const [past, next] = history;
    pass('resolve', next, {current:scene.tex[0],vectors:scene.tex[1],past:past.tex[0]}, {
      resolution:[w,h], jitter, cap, clip:fixed ? 0 : 1.3, pan:s.pan, roll:s.roll, zoom:s.zoom,
      pan0:prior?.pan ?? s.pan, roll0:prior?.roll ?? s.roll, zoom0:prior?.zoom ?? s.zoom});
    history = [next, past];
    prior = s;
    let source = next;
    for (const level of levels) {
      pass('down', level, {source:source.tex[0]}, {texel:[1/source.w,1/source.h]});
      source = level;
    }
    for (let i = levels.length-2; i >= 0; i--) {
      pass('up', scatter[i], {source:levels[i].tex[0],coarse:source.tex[0]}, {texel:[1/source.w,1/source.h],gain:.62});
      source = scatter[i];
    }
    pass('finish', null, {source:next.tex[0],glow:source.tex[0]}, {bloom:s.bloom,exposure:s.exposure});
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    if (fence) queue.push(fence);
  }

  // Finish the queue without blocking the page.
  function wait() {
    return new Promise(resolve => {
      gl.flush();
      const poll = () => {
        if (gl.isContextLost() || !pending(1)) resolve();
        else requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    });
  }
  // Do not depend on the unmasked renderer string. Some browsers conceal
  // software adapters. Warm up shader compilation before timing.
  async function measure(state) {
    draw(384,256,state,1);
    await wait();
    let best = Infinity;
    for (let i = 0; i < 2; i++) {
      const start = performance.now();
      draw(384,256,{...state,t:state.t+.061*(i+1)},1);
      await wait();
      best = Math.min(best,performance.now()-start);
      if (best < 75 || best > 350) break;
    }
    return best;
  }

  // Auto keeps the output resolution and lowers only the number of rays per
  // frame. Undo a step that does not help, as the display may be the limit.
  let pace0 = 0, slow = 0, before = null, locked = false;
  function pace(dt) {
    if (locked || dt > .25) return;
    pace0 = pace0 ? pace0+(dt-pace0)*.07 : dt;
    slow = pace0 > .0245 ? slow+1 : 0;
    if (slow < 40) return;
    slow = 0;
    if (before && pace0 > before.dt*.93) { scale = before.scale; locked = true; return; }
    if (scale <= .5) { locked = true; return; }
    before = {dt:pace0, scale};
    scale = Math.max(.5,scale*.82);
    pace0 = 0;
  }

  async function photo(w, h, state, save) {
    try {
      prior = null;
      for (let i = 0; i < 32; i++) {
        draw(w,h,{...state,quality:1,fine:true},1);
        await wait();
        if (gl.isContextLost()) throw Error('Context lost');
      }
      draw(w,h,{...state,quality:1,fine:true},1);
      canvas.toBlob(save,'image/png');
    } catch (e) {
      console.warn('Photograph unavailable',e);
      save(null);
    }
    prior = null;
  }
  function dispose() {
    disposed = true;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  loadSky().catch(e => console.warn('Rendering without the star catalogue',e));
  return {draw,pending,software,measure,pace,photo,dispose,wait,
    settling:() => still < SETTLED, rays:() => scene ? scene.w/history[0].w : 1, hasSky:() => !!sky,
    max:Math.min(6144,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),gl.getParameter(gl.MAX_TEXTURE_SIZE))};
}
