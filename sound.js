'use strict';

// An original, slowly beating chord over filtered noise. Nothing is created
// until the listener explicitly enables sound.
const Sound = (() => {
  let ctx, out, filter, enabled = false;
  function build() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    out = ctx.createGain();
    out.gain.value = 0;
    out.connect(ctx.destination);
    filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 280;
    filter.Q.value = .5;
    filter.connect(out);

    const random = Field.random(932104);
    function modulate(param, frequency, amount) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = frequency;
      const depth = ctx.createGain();
      depth.gain.value = amount;
      lfo.connect(depth).connect(param);
      lfo.start();
    }
    const voices = [[36.71,.18],[55.04,.08],[73.42,.16],[73.66,.08],[110,.07],
      [146.83,.08],[164.81,.035],[220.1,.03],[277.18,.023],[329.63,.02],[440.1,.016]];
    for (const [freq, amplitude] of voices) {
      const oscillator = ctx.createOscillator();
      const amp = ctx.createGain();
      oscillator.type = freq > 100 ? 'sine' : 'triangle';
      oscillator.frequency.value = freq;
      amp.gain.value = amplitude;
      modulate(amp.gain, .018 + .081 * random(), amplitude * .82);
      modulate(oscillator.detune, .07 + random() * .04, 3.1);
      oscillator.connect(amp).connect(filter);
      oscillator.start();
    }
    const buffer = ctx.createBuffer(2, ctx.sampleRate * 7, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      for (let j = 0; j < data.length; j++) data[j] = random() * .44 - .22;
    }
    const wind = ctx.createBufferSource();
    wind.buffer = buffer;
    wind.loop = true;
    wind.connect(filter);
    wind.start();
  }

  function volume() {
    if (!ctx) return;
    out.gain.setTargetAtTime(enabled && !document.hidden ? .44 : 0, ctx.currentTime, .26);
  }
  document.addEventListener('visibilitychange', volume);
  return {
    async toggle() {
      if (!ctx) build();
      await ctx.resume();
      enabled = !enabled;
      volume();
      return enabled;
    },
    distance(zoom) {
      if (enabled) filter.frequency.setTargetAtTime(115 + 168 * zoom, ctx.currentTime, .25);
    }
  };
})();
