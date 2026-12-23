'use strict';

function makeRenderer(canvas, field) {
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
  function program(src) {
    const id = gl.createProgram();
    gl.attachShader(id, vertex);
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

  const bake = program(Optics.atlas);
  const scene = program(Optics.scene);
  const down = program(Optics.down);
  const finish = program(Optics.finish);
  gl.deleteShader(vertex);

  function texture(w, h, data, repeat = false) {
    const tex = gl.createTexture();
    const fp = data instanceof Float32Array;
    gl.bindTexture(T, tex);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, fp ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, fp ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(T, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(T, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texImage2D(T, 0, fp ? gl.R32F : gl.RGBA8, w, h, 0,
      fp ? gl.RED : gl.RGBA, fp ? gl.FLOAT : gl.UNSIGNED_BYTE, data);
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

  function pass({id, slots}, output, inputs, values) {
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
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  const maps = {
    orbits: texture(Field.width, Field.height, field.data),
    directions: texture(Field.width, 1, field.escape),
    grain: texture(512, 512, Field.noise(), true),
    stars: mipmap(texture(2048, 2048, Field.stars(), true))
  };
  const atlas = buffer(software ? 1024 : 2048, 2048);
  pass(bake, atlas, {grain: maps.grain}, {});
  gl.bindFramebuffer(FB, null);
  gl.deleteFramebuffer(atlas.fb);
  gl.deleteProgram(bake.id);
  maps.material = mipmap(atlas.tex);
  gl.texParameteri(T, gl.TEXTURE_WRAP_S, gl.REPEAT);

  const levels = [];
  let outputs;
  function resize(w, h) {
    if (levels.length && canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    for (const {tex, fb} of levels) {
      gl.deleteFramebuffer(fb);
      gl.deleteTexture(tex);
    }
    levels.length = 0;
    outputs = {};
    for (let i = 0; i <= 7; ++i) {
      const target = buffer(Math.max(1, w >> i), Math.max(1, h >> i));
      levels.push(target);
      outputs[i === 0 ? 'source' : 'b' + (i - 1)] = target.tex;
    }
  }

  function draw(w, h, state) {
    resize(w, h);
    pass(scene, levels[0], maps, {...state, resolution: [w,h]});
    for (let i = 1; i < levels.length; ++i) {
      const last = levels[i-1];
      pass(down, levels[i], {source:last.tex}, {texel:[1 / last.w,1 / last.h]});
    }
    pass(finish, null, outputs, {bloom:state.bloom, exposure:state.exposure});
  }
  return {draw, software, max: Math.min(4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))};
}
