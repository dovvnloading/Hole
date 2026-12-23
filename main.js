'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rad = Math.PI / 180;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const origin = {elevation:5.15, bearing:0, roll:3.4, zoom:1, panX:0, panY:0};
  const lighting = {disk:1, bloom:1, temperature:4100, starlight:1, exposure:1};
  // Spin is J/M² along the disk axis. Distance is in Schwarzschild radii.
  const nature = {spin:.5, distance:48};
  const lens = {...origin}, target = {...origin}, light = {...lighting}, hole = {...nature}, near = {...nature};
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
    ],
    hole: [
      ['spin','Spin',-.998,.998,.002], ['distance','Observer distance',8,100,.5]
    ]
  };
  let canvas = $('space'), renderer, mode = 'orbit', speed = 1;
  let running = !reduced, time = 66, flight = 0, quality = 'auto', page = 'light';
  let field, probing = false, probeX = .5, probeY = .20;
  let opened, timer, raf = 0, last = 0, dirty = true, capturing = false;
  let gas, busy = false, touched = false, fps = 0, samples = 0, epoch = 0;
  const preference=new URLSearchParams(location.search).get('renderer');
  const canCompute=typeof Worker!=='undefined' && typeof WebAssembly!=='undefined' && location.protocol!=='file:';
  let exposureTime = 1/60,stalls=0;
  let viewStart = {...origin};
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
    if (view === 'auto' || view === 'fly') {
      flight = 0;
      viewStart = {...lens};
    }
    if (view === 'fly') {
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
    if (key === 'spin') return (v<0?'−':'')+Math.abs(v).toFixed(3);
    if (key === 'distance') return v.toFixed(1) + ' Rₛ';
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
        } else (page === 'hole' ? near : light)[key] = +input.value;
        showRange(input, +input.value);
        request();
      };
      wrapper.append(input);
      group.append(wrapper);
      showRange(input, {camera:lens,light,hole:near}[page][key]);
      input.disabled = page === 'hole' && fallback();
    }
    if (page === 'hole' && fallback()) {
      const note = document.createElement('p');
      note.className = 'scale-note';
      note.textContent = 'The compatibility renderer shows a non-spinning hole at 48 Rₛ. Spin and distance need WebGL 2.';
      group.append(note);
    }
  }
  for (const button of all('[data-page]')) button.onclick = () => {
    page = button.dataset.page;
    for (const item of all('[data-page]')) item.setAttribute('aria-pressed', item === button);
    ranges();
  };
  function setQuality(value) {
    quality = value;
    for (const item of all('[data-quality]')) item.setAttribute('aria-pressed', item.dataset.quality === value);
    request();
  }
  for (const button of all('[data-quality]')) button.onclick = () => setQuality(button.dataset.quality);
  $('defaults').onclick = () => {
    Object.assign(light, lighting);
    Object.assign(near, nature);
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

  const fallback = () => !!(renderer?.portable || renderer?.cpu);
  function getScene() {
    const shutter=running ? .5*speed*3600/Field.unitSeconds*exposureTime : 0;
    return {...light,spin:hole.spin,distance:hole.distance*2,fine:quality==='high',tracking:mode==='auto' && !probing,bundles:quality==='low',quality:quality==='low'?0:1,shutter,t:time,zoom:lens.zoom,
      pan:[lens.panX,lens.panY],elevation:lens.elevation*rad,bearing:lens.bearing*rad,roll:lens.roll*rad};
  }
  // The drawing buffer is independent of gestures, animation and load.
  // High supersamples even on a 1x monitor. The area ceiling bounds VRAM.
  function dimensions(photo) {
    const w=Math.max(1,innerWidth), h=Math.max(1,innerHeight);
    const ratio=Math.max(1,window.devicePixelRatio||1);
    let dpr=quality==='high' ? Math.max(1.65,Math.min(3,ratio*1.2)) :
      quality==='low' ? 1 : Math.min(ratio,2);
    let pixels=8294400;
    if (renderer.portable) {
      pixels=quality==='high'||photo ? 4194304 : 2359296;
      if (quality!=='high') dpr=Math.min(dpr,1.5);
    }
    if (renderer.cpu) pixels=photo ? 2359296 : 1440000;
    if (photo) dpr=3840/Math.max(w,h);
    const scale=Math.min(dpr,Math.sqrt(pixels/(w*h)),renderer.max/Math.max(w,h));
    return [Math.max(16,Math.round(w*scale)),Math.max(16,Math.round(h*scale))];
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
      request();
    };
    try {
      if (renderer.photo) renderer.photo(w,h,{...getScene(),bundles:false,quality:1,shutter:0},save);
      else {
        renderer.draw(w,h,{...getScene(),bundles:false,quality:1,shutter:0});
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
    if (mode === 'fly' || mode === 'auto') takeCamera();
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
    if (!probing || !renderer) return;
    const x=probeX*innerWidth, y=probeY*innerHeight;
    const kerr=!fallback();
    const ray=kerr ? Kerr.inspect(getScene(),innerWidth,innerHeight,x,y) :
      Field.inspect(field,getScene(),innerWidth,innerHeight,x,y);
    // Kerr lengths and times are in units of half a Schwarzschild radius.
    const half=kerr ? .5 : 1;
    const hit=light.disk>0 && ray.hits[0];
    const marker=$('probe');
    marker.style.left=x+'px';
    marker.style.top=y+'px';
    const equatorial=Math.abs(lens.elevation)<.00001;
    $('probePath').textContent=hit ? ['Direct disk image','Secondary disk image','Third disk image'][hit.image] :
      equatorial ? 'Coplanar view · tilt to sample' :
      ray.criticality==='Captured' ? 'Captured by the black hole' : 'Escapes to the sky';
    $('probeB').textContent=(ray.b*half).toFixed(3)+' Rₛ';
    $('probeRadius').textContent=hit ? (hit.r*half).toFixed(3)+' Rₛ' : '—';
    $('probeShift').textContent=hit ? hit.g.toFixed(4)+'×' : '—';
    $('probeTime').textContent=hit ? (hit.delay*half*Field.unitSeconds/3600).toFixed(2)+' h' : '—';
    $('probeModel').textContent=kerr ? 'Kerr, spin '+format('spin',hole.spin) : 'Schwarzschild';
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
    dirty=true;
    if(renderer?.align && (mode==='orbit'||mode==='drag'))renderer.align(target);
    schedule();
  }
  function schedule() {
    if (renderer && !raf && !busy && !capturing && !document.hidden) raf=requestAnimationFrame(tick);
  }
  function report(now) {
    const first=!canvas.classList.contains('ready');
    if(first) {
      canvas.classList.add('ready');
      canvas.parentElement.style.backgroundImage='none';
      $('loading').hidden=true;
    }
    ++samples;
    if(!running || first || !epoch || now-epoch>=800) {
      if(!running) fps=0;
      else if(epoch && !first) fps=samples*1000/(now-epoch);
      epoch=running?now:0;
      samples=0;
      const rays=Math.round((renderer.rays?.() ?? 1)*100);
      const driver=renderer.portable?'WebAssembly':renderer.cpu?'Canvas':rays<100?rays+'% rays · WebGL 2':'WebGL 2';
      const pace=running ? fps ? (fps<1?fps.toFixed(1):Math.round(fps))+' fps' : 'Playing' : 'Paused';
      $('stats').textContent=canvas.width+' × '+canvas.height+' · '+pace+' · '+driver;
    }
  }
  function animate(dt) {
    if(!running)return;
    time+=dt*speed*3600/Field.unitSeconds;
    flight+=dt;
    if(mode==='auto') {
      target.bearing+=dt*1.35;
      target.elevation=clamp(viewStart.elevation+2.7*Math.sin(flight*.154),-89.9,89.9);
      target.zoom=clamp(viewStart.zoom*(1+.085*Math.sin(.12*flight)),.4,3.6);
      target.roll=clamp(viewStart.roll+1.85*Math.sin(.091*flight),-180,180);
    }
    if(mode==='fly') {
      const a=flight*.098, blend=1-Math.exp(-.32*flight*flight);
      target.bearing+=dt*(3.6+1.8*Math.sin(a));
      target.elevation=viewStart.elevation*(1-blend)+(14+32*Math.sin(a))*blend;
      target.roll=viewStart.roll*(1-blend)+(5+13*Math.sin(1.5*a))*blend;
      target.zoom=viewStart.zoom*(1-blend)+(1.07+.4*Math.sin(2*a))*blend;
    }
  }
  function tick(now) {
    raf=0;
    if(!renderer || busy || capturing || document.hidden)return;
    if(renderer.pending?.()){schedule();return;}
    if(renderer.pending && canCompute && preference!=='webgl' && running && quality==='auto') {
      stalls=last && now-last>200 ? stalls+1 : 0;
      if(stalls>=3){
        const gpu=renderer;
        renderer=null;
        if(mode==='auto')setView('orbit');
        replaceCanvas();
        gpu.dispose();
        last=epoch=samples=stalls=0;
        startPortable();
        return;
      }
    }
    const dt=last?Math.max(.0001,Math.min(.35,(now-last)*.001)):1/60;
    last=now;
    if(running && quality==='auto')renderer.pace?.(dt);
    if(running)exposureTime+=(Math.min(.05,dt)-exposureTime)*.08;
    animate(dt);
    let moving=pointers.size>0;
    const ease=reduced||moving&&renderer.portable?1:1-Math.exp(-dt*(moving?31:10));
    for(const key of Object.keys(lens)) {
      if(renderer.portable && (mode==='orbit'||mode==='drag') && ['zoom','panX','panY','roll'].includes(key)){
        lens[key]=target[key];
        continue;
      }
      const gap=target[key]-lens[key];
      if(Math.abs(gap)>.0001){
        lens[key]+=gap*ease;
        moving=true;
      } else lens[key]=target[key];
    }
    for(const key of Object.keys(near)) {
      const gap=near[key]-hole[key], small=key==='spin'?.0005:.01;
      if(Math.abs(gap)>small){
        hole[key]+=gap*ease;
        moving=true;
      } else hole[key]=near[key];
    }
    if(dirty || moving || !running && !renderer.settling)updateReadout();
    dirty=false;
    const done=()=>{
      busy=false;
      if(!renderer || document.hidden)return;
      const end=performance.now();
      report(end);
      if(dirty && renderer.align && (mode==='orbit'||mode==='drag'))renderer.align(target);
      if(running || moving || dirty || renderer.settling?.()){
        // Start the next CPU job immediately when the preceding one
        // spans more than a refresh interval. No queued stale gestures.
        if(renderer.portable && end-now>=16 && !capturing)tick(end);
        else schedule();
      } else last=0;
    };
    try {
      busy=true;
      const job=renderer.draw(...dimensions(false),getScene());
      if(job)job.then(done,fail);
      else done();
    } catch(e) { fail(e); }
  }

  window.addEventListener('resize',()=>{positionMenu();request();});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      cancelAnimationFrame(raf);
      raf=last=epoch=samples=0;
    } else request();
  });
  function replaceCanvas(){
    pointers.clear();
    const next=canvas.cloneNode();
    canvas.replaceWith(next);
    canvas=next;
    canvas.classList.remove('ready','drag','panning');
  }
  function fail(error){
    console.warn('Rendering fallback',error);
    const software=renderer?.portable||renderer?.cpu;
    if(software)renderer?.dispose?.();
    cancelAnimationFrame(raf);
    raf=last=epoch=samples=0;
    busy=capturing=false;
    $('capture').disabled=false;
    renderer=null;
    replaceCanvas();
    if(software)compatibility().catch(e=>console.error(e));
    else startPortable();
  }
  function ready(){
    gestures();
    if(running && !touched && !fallback())setView('auto');
    // The simpler gas of the fallbacks has no hot interior to look into.
    if(fallback() && light.temperature===lighting.temperature)light.temperature=lighting.temperature=4950;
    if(page)ranges();
    updateMotion();
  }
  async function compatibility() {
    if(!field)({field,gas}=await prepareScene(false));
    renderer=softwareRenderer(canvas,field);
    notify('Compatibility rendering · Limited detail',3500);
    ready();
  }
  // The table-based fallbacks share a Schwarzschild ray atlas. Build it only
  // when one of them is needed.
  async function startPortable(){
    let maps;
    try {
      if(typeof Worker==='undefined'||typeof WebAssembly==='undefined'||location.protocol==='file:'){
        await compatibility();
        return;
      }
      if(!field)({field,gas,maps}=await prepareScene(true));
      renderer=await makePortable(canvas,maps||Kernel.prepare(field,gas));
    } catch(e){
      console.warn('Portable renderer unavailable',e);
      await compatibility();
      return;
    }
    ready();
  }
  async function initialize() {
    const probe=document.createElement('canvas').getContext('webgl2',{powerPreference:'high-performance'});
    const float=probe && (probe.getExtension('EXT_color_buffer_float') || probe.getExtension('EXT_color_buffer_half_float'));
    const info=probe?.getExtension('WEBGL_debug_renderer_info');
    const slow=info && /SwiftShader|llvmpipe|software|softpipe/i.test(probe.getParameter(info.UNMASKED_RENDERER_WEBGL));
    const portable=preference==='cpu'||!float||
      (preference!=='webgl' && slow && location.protocol!=='file:');
    probe?.getExtension('WEBGL_lose_context')?.loseContext();
    if(portable)return startPortable();
    try {
      const gpu=makeRenderer(canvas,request);
      if(!gpu)throw Error('No WebGL 2 context');
      if(preference!=='webgl' && canCompute && await gpu.measure(getScene())>78) {
        gpu.dispose();
        replaceCanvas();
        return startPortable();
      }
      renderer=gpu;
    } catch(e) {fail(e);return;}
    canvas.addEventListener('webglcontextlost',e=>{
      e.preventDefault();
      if(e.target===canvas)fail(Error('WebGL context lost'));
    },{once:true});
    ready();
  }
  for(const key of ['pointerdown','wheel','keydown'])window.addEventListener(key,()=>{touched=true;},{once:true});
  requestAnimationFrame(initialize);
})();
