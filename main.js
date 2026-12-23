'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rad = Math.PI / 180;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const origin = {elevation:5, bearing:0, roll:5.2, zoom:1, panX:0, panY:0};
  const lighting = {disk:1, bloom:1, temperature:4800, starlight:1, exposure:1};
  const lens = {...origin}, target = {...origin}, light = {...lighting};
  const views = {
    orbit:'Free orbit', drag:'Pan', auto:'Auto orbit', fly:'Flyby', edge:'Edge-on', pole:'Polar view'
  };
  const settings = {
    light: [
      ['disk','Disk intensity',0,2.5,.01], ['bloom','Bloom',0,2,.01],
      ['temperature','Peak temperature',2800,10000,50], ['starlight','Starlight',0,3,.01],
      ['exposure','Exposure',.15,2.2,.01]
    ],
    camera: [
      ['elevation','Elevation',-89.9,89.9,.1], ['roll','Roll',-180,180,.1],
      ['zoom','Zoom',.4,3.6,.01], ['panX','Horizontal pan',-.48,.48,.005],
      ['panY','Vertical pan',-.48,.48,.005]
    ]
  };
  let canvas = $('space'), renderer, mode = 'orbit', speed = 1;
  let running = !reduced, time = 51, flight = 0, quality = 'auto', page = 'light';
  let field, probing = false, probeX = .5, probeY = .20;
  let opened, timer, raf = 0, last = 0, dirty = true, capturing = false;
  let scale = 1, frameCost = 17, samples = 0;
  let slowFrames = 0, overloaded = false;
  const pointers = new Map();

  function notify(message, duration = 2200) {
    clearTimeout(timer);
    $('toast').textContent = message;
    $('toast').classList.add('show');
    timer = setTimeout(() => $('toast').classList.remove('show'), duration);
  }
  function icon(id) {
    return '<svg aria-hidden="true"><use href="#' + id + '"/></svg>';
  }
  function buttonState(id, symbol, label, tip) {
    const button = $(id);
    button.querySelector('use').setAttribute('href', '#' + symbol);
    button.setAttribute('aria-label', label);
    button.dataset.tip = tip;
  }
  function updateMotion() {
    buttonState('motion', running ? 'pause' : 'play', running ? 'Pause simulation' : 'Play simulation',
      (running ? 'Pause' : 'Play') + ' · Space');
    request();
  }
  function setView(view, reset = false) {
    mode = view;
    if (reset) Object.assign(target, origin);
    if (view === 'edge') Object.assign(target, origin, {elevation:0, roll:0, zoom:1.11});
    if (view === 'pole') Object.assign(target, origin, {elevation:89.9, roll:0, zoom:.62});
    if (view === 'fly') {
      flight = 0;
      target.panX = target.panY = 0;
    }
    if (view === 'drag' || view === 'orbit' && !reset) Object.assign(target,lens);
    if ((view === 'fly' || view === 'auto') && !running) {
      running = true;
      updateMotion();
    }
    $('view').querySelector('use').setAttribute('href','#' + view);
    $('view').querySelector('span').textContent = views[view];
    const pan = mode === 'drag';
    $('dragHint').textContent = pan ? 'Drag to pan' : 'Drag to orbit';
    $('panHint').textContent = pan ? 'Arrows to orbit' : 'Shift-drag to pan';
    $('touchHint').textContent = pan ? 'Drag to pan · Pinch to zoom' : 'Drag to orbit · Two fingers to pan or zoom';
    canvas.setAttribute('aria-label', pan
      ? 'Black hole. Drag to pan. Arrow keys to orbit. Scroll or pinch to zoom.'
      : 'Black hole. Drag or use arrow keys to orbit. Shift-drag or use two fingers to pan. Scroll or pinch to zoom.');
    markChoices('views', view);
    request();
  }
  function takeCamera() {
    if (mode !== 'orbit' && mode !== 'drag') {
      Object.assign(target, lens);
      setView('orbit');
    }
  }
  function reset() {
    setView('orbit', true);
    Sound.distance(1);
  }
  function markChoices(id, value) {
    for (const button of $(id).children) {
      button.setAttribute('aria-pressed', button.dataset.value === String(value));
    }
  }
  function choice(id, value, label, symbol, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = value;
    button.innerHTML = (symbol ? icon(symbol) : '') + label + icon('check');
    button.lastElementChild.classList.add('check');
    button.onclick = () => { handler(value); closeMenu(true); };
    $(id).append(button);
  }
  for (const [id, name] of Object.entries(views)) choice('views', id, name, id, setView);
  for (const multiplier of [1/3600,.1,.25,.5,1,2,4]) {
    choice('speeds', multiplier, multiplier<.01 ? 'Real time' : multiplier + '×', null, value => {
      speed = value;
      $('speed').querySelector('span').textContent = speed<.01 ? 'Real' : speed + '×';
      markChoices('speeds', speed);
    });
  }
  markChoices('speeds', 1);
  markChoices('views', mode);

  function positionMenu() {
    if (!opened) return;
    const {left, width} = opened.button.getBoundingClientRect();
    const w = opened.menu.offsetWidth;
    opened.menu.style.left = clamp(left + width / 2 - w / 2, 12, innerWidth - w - 12) + 'px';
  }
  function closeMenu(focus = false) {
    if (!opened) return;
    opened.button.setAttribute('aria-expanded', 'false');
    opened.menu.hidden = true;
    if (focus) opened.button.focus({preventScroll:true});
    opened = null;
    document.body.classList.remove('open');
  }
  function toggleMenu(button) {
    const wasOpen = opened?.button === button;
    closeMenu();
    if (wasOpen) return;
    button.setAttribute('aria-expanded','true');
    const menu = $(button.getAttribute('aria-controls'));
    opened = {menu, button};
    menu.hidden = false;
    document.body.classList.add('open');
    positionMenu();
    if (button.matches(':focus-visible')) {
      (menu.querySelector('[aria-pressed="true"]') || menu.querySelector('button')).focus();
    }
  }
  for (const button of all('#controls button[aria-controls]')) button.onclick = () => toggleMenu(button);
  document.addEventListener('pointerdown', e => {
    if (opened && e.target !== canvas && !opened.menu.contains(e.target) && !opened.button.contains(e.target)) closeMenu();
  });
  $('dismiss').onclick = () => closeMenu(true);

  function format(key, v) {
    if (key === 'temperature') return Math.round(v) + ' K';
    if (key === 'zoom') return v.toFixed(2) + '×';
    if (key === 'elevation' || key === 'roll') return v.toFixed(1) + '°';
    return Math.round(v * 100) + '%';
  }
  function showRange(input, value) {
    input.value = value;
    const percent = (input.value - input.min) * 100 / (input.max - input.min);
    input.style.setProperty('--p', percent + '%');
    const label = format(input.name, +input.value);
    input.setAttribute('aria-valuetext', label);
    input.previousElementSibling.textContent = label;
  }
  function ranges() {
    const group = $('sliders');
    group.replaceChildren();
    for (const [key, name, min, max, step] of settings[page]) {
      const wrapper = document.createElement('label');
      wrapper.htmlFor = 's-' + key;
      wrapper.innerHTML = name + '<output for="s-' + key + '"></output>';
      const input = document.createElement('input');
      Object.assign(input, {type:'range', min, max, step, name:key, id:'s-' + key});
      input.setAttribute('aria-label',name);
      input.oninput = () => {
        if (page === 'camera') {
          takeCamera();
          target[key] = lens[key] = +input.value;
        } else light[key] = +input.value;
        showRange(input, +input.value);
        request();
      };
      wrapper.append(input);
      group.append(wrapper);
      showRange(input, (page === 'camera' ? lens : light)[key]);
    }
  }
  for (const button of all('[data-page]')) button.onclick = () => {
    page = button.dataset.page;
    for (const item of all('[data-page]')) item.setAttribute('aria-pressed', item === button);
    ranges();
  };
  function setQuality(value) {
    quality = value;
    scale = 1;
    samples = slowFrames = 0;
    overloaded = false;
    frameCost = 17;
    for (const item of all('[data-quality]')) item.setAttribute('aria-pressed', item.dataset.quality === value);
    request();
  }
  for (const button of all('[data-quality]')) button.onclick = () => setQuality(button.dataset.quality);
  $('defaults').onclick = () => {
    Object.assign(light, lighting);
    reset();
    speed = 1;
    markChoices('speeds',speed);
    $('speed').querySelector('span').textContent = '1×';
    setQuality('auto');
    ranges();
    notify('Default view and lighting restored');
  };
  ranges();
  $('motion').onclick = () => { running = !running; updateMotion(); };
  $('home').onclick = reset;

  function toggleHUD() {
    closeMenu();
    const hidden = document.body.classList.toggle('clean');
    $('hud').inert = hidden;
    if (hidden) {
      canvas.focus({preventScroll:true});
      canvas.blur();
      notify('Tap the scene or press H to show controls', 1800);
    } else $('toast').classList.remove('show');
  }
  $('hide').onclick = toggleHUD;
  $('audio').onclick = async () => {
    try {
      const playing = await Sound.toggle();
      $('audio').setAttribute('aria-pressed', playing);
      buttonState('audio','wave',playing ? 'Mute sound' : 'Enable sound', (playing ? 'Mute' : 'Sound on') + ' · M');
      notify(playing ? 'Sound on' : 'Sound off', 1250);
    } catch { notify('Audio is unavailable in this browser'); }
  };
  const full = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  function updateFull() {
    buttonState('full', full() ? 'collapse' : 'expand', full() ? 'Exit fullscreen' : 'Enter fullscreen',
      (full() ? 'Exit fullscreen' : 'Fullscreen') + ' · F');
    request();
  }
  $('full').onclick = async () => {
    const root = document.documentElement;
    try {
      if (full()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else if (document.fullscreenEnabled || document.webkitFullscreenEnabled) {
        await (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
      } else toggleHUD();
    } catch { notify('Fullscreen unavailable here. Press H to hide controls.'); }
  };
  if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) {
    buttonState('full','hide','Hide controls','Hide controls · H');
  }
  document.addEventListener('fullscreenchange',updateFull);
  document.addEventListener('webkitfullscreenchange',updateFull);

  function getScene() {
    return {...light, preview:0, t:time, zoom:lens.zoom, pan:[lens.panX,lens.panY], elevation:lens.elevation*rad,
      bearing:lens.bearing*rad, roll:lens.roll*rad};
  }
  function dimensions(photo, moving = false) {
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
    const ratio = window.devicePixelRatio || 1;
    let dpr = Math.min(1.65, ratio);
    let pixels = 2400000;
    if (quality === 'low') { dpr = 1; pixels = 660000; }
    if (quality === 'high') { dpr = Math.max(1.35,ratio); pixels = 4800000; }
    if (quality === 'auto' && (running || moving)) {
      dpr *= scale;
      if (renderer.software || overloaded) pixels = moving ? 118000 : overloaded ? 500000 : 720000;
      else pixels *= scale * scale;
    }
    if (photo) { dpr = 3600 / Math.max(w,h); pixels = 8200000; }
    if (renderer.cpu) pixels = Math.min(pixels, photo ? 2000000 : moving ? 85000 : 420000);
    const s = Math.min(dpr, Math.sqrt(pixels / (w*h)), renderer.max / Math.max(w,h));
    return [Math.max(1, Math.round(w*s)), Math.max(1, Math.round(h*s))];
  }
  $('capture').onclick = () => {
    if (!renderer || capturing) return;
    capturing = true;
    $('capture').disabled = true;
    notify('Rendering photograph…', 8000);
    const [w,h] = dimensions(true);
    const save = blob => {
      if (blob) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'HOLE-' + new Date().toISOString().replace(/[:.]/g,'-') + '.png';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href),60000);
        notify('Photo captured · ' + w + ' × ' + h);
      } else notify('Unable to save the photo');
      capturing = false;
      $('capture').disabled = false;
    };
    try {
      if (renderer.photo) renderer.photo(w,h,getScene(),save);
      else {
        renderer.draw(w,h,getScene());
        canvas.toBlob(save, 'image/png');
      }
    } catch {
      notify('Unable to capture at this resolution');
      capturing = false;
      $('capture').disabled = false;
    }
    request();
  };

  function zoomBy(factor, x = innerWidth/2, y = innerHeight/2) {
    if (mode === 'fly') takeCamera();
    const next = clamp(target.zoom * factor, .4, 3.6);
    // Keep the ray under the cursor stationary by moving the principal
    // point with the change in focal length, including during a pinch.
    const ratio = next / target.zoom, dx = x / innerWidth - .5, dy = .5 - y / innerHeight;
    target.panX = clamp(dx + (target.panX - dx)*ratio,-.48,.48);
    target.panY = clamp(dy + (target.panY - dy)*ratio,-.48,.48);
    target.zoom = next;
    request();
  }
  function panBy(dx,dy) {
    takeCamera();
    target.panX = clamp(target.panX + dx/innerWidth,-.48,.48);
    target.panY = clamp(target.panY - dy/innerHeight,-.48,.48);
    request();
  }
  function moveBy(dx,dy,roll) {
    takeCamera();
    if (roll) target.roll = clamp(target.roll + dx, -180, 180);
    else {
      target.bearing -= dx;
      target.elevation = clamp(target.elevation + dy,-89.9,89.9);
    }
    request();
  }
  function measureFingers() {
    const [a,b] = pointers.values();
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)};
  }
  function gestures() {
    let tap, hideCursor, panDrag = false;
    canvas.oncontextmenu = e => e.preventDefault();
    canvas.onpointerdown = e => {
      if (e.button > 2) return;
      const point = {x:e.clientX,y:e.clientY};
      tap = pointers.size || opened || e.button ? null : {...point};
      closeMenu();
      pointers.set(e.pointerId,point);
      canvas.setPointerCapture(e.pointerId);
      panDrag = !!(e.shiftKey || e.button || pointers.size > 1 || mode === 'drag');
      canvas.classList.add(panDrag ? 'panning' : 'drag');
    };
    canvas.onpointermove = e => {
      if (document.body.classList.contains('clean')) {
        document.body.classList.add('moving');
        clearTimeout(hideCursor);
        hideCursor = setTimeout(() => document.body.classList.remove('moving'),1600);
      }
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const x = e.clientX, y = e.clientY;
      const fingers = pointers.size === 2 ? measureFingers() : null;
      pointers.set(e.pointerId, {x,y});
      if (tap && Math.hypot(tap.x-x,tap.y-y) < 4) return;
      tap = null;
      if (fingers && fingers.d > 0) {
        const now = measureFingers();
        zoomBy(now.d/fingers.d, fingers.x, fingers.y);
        panBy(now.x - fingers.x,now.y - fingers.y);
      } else if (pointers.size === 1 && (panDrag || e.shiftKey)) {
        panBy(x-prev.x,y-prev.y);
      } else if (pointers.size === 1) {
        const rate = 145 / (Math.min(innerWidth,innerHeight)*Math.sqrt(target.zoom));
        moveBy((x-prev.x)*rate, (y-prev.y)*rate, e.altKey);
      }
    };
    function end(e) {
      if (!pointers.delete(e.pointerId)) return;
      if (!pointers.size) {
        canvas.classList.remove('drag');
        canvas.classList.remove('panning');
        if (tap && e.type === 'pointerup') {
          if (probing && !$('hud').inert) {
            probeX = e.clientX/innerWidth;
            probeY = e.clientY/innerHeight;
            updateProbe();
          } else toggleHUD();
        }
        request();
      }
      tap = null;
    }
    canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = end;
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
      zoomBy(Math.exp(clamp(-delta * (e.ctrlKey ? .009 : .0013),-.5,.5)),e.clientX,e.clientY);
    }, {passive:false});
  }

  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      if (opened) closeMenu(true);
      else if (document.body.classList.contains('clean')) toggleHUD();
      else if (probing) toggleProbe();
      return;
    }
    if (e.target.tagName === 'INPUT' && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    if (e.key === ' ' && e.target.tagName === 'BUTTON' && e.target.matches(':focus-visible')) return;
    const key = e.key.toLowerCase();
    if (opened?.menu.classList.contains('choices') && ['arrowup','arrowdown'].includes(key)) {
      const items = [...opened.menu.children];
      const index = items.indexOf(document.activeElement);
      items[(index + items.length + (key === 'arrowup' ? -1 : 1)) % items.length].focus();
      e.preventDefault();
      return;
    }
    const step = 4;
    if (e.shiftKey && ['arrowleft','arrowright','arrowup','arrowdown'].includes(key)) {
      e.preventDefault();
      panBy((Number(key==='arrowright')-Number(key==='arrowleft'))*28,
        (Number(key==='arrowdown')-Number(key==='arrowup'))*28);
      return;
    }
    const keys = {
      arrowleft:() => moveBy(-step,0), arrowright:() => moveBy(step,0),
      arrowup:() => moveBy(0,step), arrowdown:() => moveBy(0,-step),
      '+':() => zoomBy(1.1), '=':() => zoomBy(1.1), '-':() => zoomBy(1/1.1),
      ' ':() => $('motion').click(), r:reset, m:() => $('audio').click(),
      h:toggleHUD, i:toggleProbe, f:() => $('full').click(), p:() => $('capture').click(),
      s:() => { if ($('hud').inert) toggleHUD(); $('settings').click(); }
    };
    if (!Object.hasOwn(keys,key)) return;
    e.preventDefault();
    if (!e.repeat || key.length > 1 || ['+','=','-'].includes(key)) keys[key]();
  });

  // Probe the first geometrical crossing, independent of display bloom
  // or texture opacity. A click pins the detector to a pixel in the frame.
  function updateProbe() {
    if (!probing || !field) return;
    const x=probeX*innerWidth, y=probeY*innerHeight;
    const ray=Field.inspect(field,getScene(),innerWidth,innerHeight,x,y);
    const hit=light.disk>0 && ray.hits[0];
    const marker=$('probe');
    marker.style.left=x+'px';
    marker.style.top=y+'px';
    const equatorial=Math.abs(lens.elevation)<.00001;
    $('probePath').textContent=hit ? ['Direct disk image','Secondary disk image','Third disk image'][hit.image] :
      equatorial ? 'Coplanar view · tilt to sample' :
      ray.criticality==='Captured' ? 'Captured by the black hole' : 'Escapes to the sky';
    $('probeB').textContent=ray.b.toFixed(3)+' Rₛ';
    $('probeRadius').textContent=hit ? hit.r.toFixed(3)+' Rₛ' : '—';
    $('probeShift').textContent=hit ? hit.g.toFixed(4)+'×' : '—';
    $('probeTime').textContent=hit ? (hit.delay*Field.unitSeconds/3600).toFixed(2)+' h' : '—';
    $('probeTemp').textContent=hit ? Math.round(hit.temperature)+' K' : '—';
  }
  function toggleProbe() {
    closeMenu();
    if ($('hud').inert) toggleHUD();
    probing=!probing;
    $('inspect').setAttribute('aria-pressed',probing);
    $('inspector').hidden=!probing;
    document.body.classList.toggle('probing',probing);
    if (probing) {
      // Start on the upper lensed arc, away from the floating panel.
      const radius=.186*Math.min(innerHeight,innerWidth*.82)*lens.zoom;
      probeX=clamp(.5+lens.panX,.025,.975);
      probeY=clamp(.5-lens.panY-1.57*radius/innerHeight,.08,.92);
      updateProbe();
      notify('Tap anywhere in the scene to inspect a ray');
    }
  }
  $('inspect').onclick=toggleProbe;
  $('quitProbe').onclick=toggleProbe;
  function updateReadout() {
    updateProbe();
    $('elevationValue').textContent = format('elevation',lens.elevation);
    $('zoomValue').textContent = format('zoom',lens.zoom);
    $('grid').setAttribute('transform', 'rotate(' + -lens.roll + ',29,29)');
    const a = lens.elevation * rad;
    $('latitude').setAttribute('ry', Math.max(1.5, Math.abs(24.5*Math.sin(a))));
    $('spot').setAttribute('cx', 29 + 24.5*Math.cos(a)*Math.cos(lens.bearing*rad));
    $('spot').setAttribute('cy', 29 - 24.5*Math.sin(a));
    if (opened?.menu === $('panel') && page === 'camera') {
      for (const input of all('#sliders input')) showRange(input,lens[input.name]);
    }
    Sound.distance(lens.zoom);
  }

  function request() {
    dirty = true;
    if (renderer && !raf && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function measureCost(ms) {
    if (quality !== 'auto' || !running || capturing || document.hidden || ms <= 0) return;
    slowFrames = ms > 105 ? slowFrames + 1 : 0;
    if (slowFrames === 4) overloaded = true;
    frameCost += (Math.min(ms,180)-frameCost)*.12;
    if (++samples >= 45) {
      if (frameCost > 29) scale = Math.max(.57,scale-.13);
      else if (frameCost < 18) scale = Math.min(1,scale+.08);
      if (frameCost < 35) overloaded = false;
      samples = 0;
    }
  }
  function tick(now) {
    raf = 0;
    const elapsed = last ? now-last : 16.7;
    last = now;
    const dt = Math.min(.35,elapsed*.001);
    if (running) {
      time += Math.min(1,elapsed*.001)*speed*3600/Field.unitSeconds;
      if (mode === 'auto') target.bearing += dt*speed*2.8;
      if (mode === 'fly') {
        flight += dt*speed*.103;
        target.bearing += dt*speed*3.6;
        target.elevation = 8 + Math.sin(flight)*28;
        target.roll = 6 + Math.sin(flight*1.5)*14;
        target.zoom = 1.05 + Math.sin(flight*2.0)*.44;
      }
    }
    let moving = pointers.size > 0;
    const ease = reduced ? 1 : 1 - Math.exp(-dt*(moving ? 29 : 12));
    for (const key of Object.keys(lens)) {
      const gap = target[key] - lens[key];
      if (Math.abs(gap) > .00015) {
        lens[key] += gap*ease;
        moving = true;
      } else lens[key] = target[key];
    }
    if (dirty || moving || !running) updateReadout();
    dirty = false;

    // At most one frame in flight. Pointer input keeps updating the camera
    // while the GPU works, so the next frame uses the most recent pose.
    const pending = renderer.busy || (renderer.photo && capturing);
    if (!pending) {
      const scene = getScene();
      const adaptive = quality === 'auto' && (overloaded || renderer.software);
      if (moving && (adaptive || quality === 'low')) scene.preview = 1;
      renderer.draw(...dimensions(false,moving),scene);
      if (!renderer.threaded) {
        canvas.classList.add('ready');
        if (!moving) measureCost(elapsed);
      }
    }
    if (running || moving || pending) raf = requestAnimationFrame(tick);
    else last = 0;
  }

  window.addEventListener('resize', () => { positionMenu(); request(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = last = 0;
    } else request();
  });
  // A separate offscreen surface allows a failed worker or unsupported
  // graphics context to fall back without stranding the visible canvas.
  function startWorker() {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' ||
        location.protocol === 'file:' || !OffscreenCanvas.prototype.transferToImageBitmap ||
        !OffscreenCanvas.prototype.convertToBlob) return false;
    let worker, targetCanvas, save, submitted, wasPreview;
    try { worker = new Worker('worker.js?v=3'); }
    catch { return false; }
    function fallback() {
      if (!worker) return;
      worker.terminate();
      worker = null;
      if (save) save(null);
      cancelAnimationFrame(raf);
      raf = last = 0;
      pointers.clear();
      const replacement = canvas.cloneNode();
      canvas.replaceWith(replacement);
      canvas = replacement;
      canvas.classList.remove('ready','drag','panning');
      renderer = null;
      direct();
    }
    worker.onerror = fallback;
    worker.onmessage = ({data}) => {
      if (!worker) return;
      if (data.type === 'ready') {
        targetCanvas = canvas.getContext('bitmaprenderer');
        if (!targetCanvas) return fallback();
        renderer = {
          threaded:true, software:data.software, max:data.max, busy:false,
          draw(w,h,scene) {
            this.busy = true;
            submitted = performance.now();
            wasPreview = scene.preview;
            worker.postMessage({type:'draw',w,h,scene});
          },
          photo(w,h,scene,callback) {
            save = callback;
            worker.postMessage({type:'photo',w,h,scene});
          }
        };
        gestures();
        updateMotion();
      } else if (data.type === 'frame') {
        const frame = data.frame;
        if (canvas.width !== frame.width) canvas.width = frame.width;
        if (canvas.height !== frame.height) canvas.height = frame.height;
        targetCanvas.transferFromImageBitmap(frame);
        canvas.classList.add('ready');
        renderer.busy = false;
        if (!wasPreview) measureCost(performance.now()-submitted);
      } else if (data.type === 'photo') {
        save(data.blob);
        save = null;
        request();
      } else fallback();
    };
    worker.postMessage({type:'init',field});
    return true;
  }
  function initialize() {
    field = Field.trace();
    if (!startWorker()) direct();
  }
  function direct() {
    try { renderer = makeRenderer(canvas,field); }
    catch (error) { console.warn('Switching to software rendering',error); }
    if (!renderer) {
      const replacement = canvas.cloneNode();
      canvas.replaceWith(replacement);
      canvas = replacement;
      renderer = softwareRenderer(canvas,field);
      notify('Compatibility mode · WebGL 2 is unavailable',3500);
    }
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      raf = 0;
      canvas.classList.remove('ready');
      renderer = null;
      notify('Restoring graphics…');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      renderer = makeRenderer(canvas,field);
      request();
    });
    gestures();
    updateMotion();
  }
  requestAnimationFrame(() => requestAnimationFrame(initialize));
})();
