// Lantern Labyrinth — WebAudio synthesised sound. No audio files.
(function (root) {
  'use strict';
  let ctx = null;
  let muted = false;
  let ambientNodes = null;

  function ensure() {
    if (!ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function tone(freq, dur, type, gain, slideTo, delay) {
    if (muted) return;
    const ac = ensure();
    if (!ac) return;
    const t0 = ac.currentTime + (delay || 0);
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || 0.12, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  function noise(dur, gain, freq, delay) {
    if (muted) return;
    const ac = ensure();
    if (!ac) return;
    const t0 = ac.currentTime + (delay || 0);
    const len = Math.max(1, Math.floor(ac.sampleRate * dur));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = freq || 900;
    const g = ac.createGain();
    g.gain.value = gain || 0.08;
    src.connect(filter).connect(g).connect(ac.destination);
    src.start(t0);
  }

  const SFX = {
    click() { tone(660, 0.07, 'triangle', 0.07); },
    step() { noise(0.05, 0.018, 500); },
    bump() { tone(120, 0.09, 'sine', 0.06, 80); },
    gem(n) { const base = 880 * Math.pow(1.059, Math.min(n || 0, 12)); tone(base, 0.16, 'sine', 0.09); tone(base * 1.5, 0.2, 'sine', 0.05, null, 0.04); },
    key() { tone(1175, 0.14, 'triangle', 0.11); tone(1568, 0.22, 'triangle', 0.11, null, 0.09); tone(2093, 0.3, 'sine', 0.07, null, 0.18); },
    unlock() { noise(0.18, 0.1, 2400); tone(392, 0.25, 'square', 0.045); tone(587, 0.35, 'square', 0.045, null, 0.12); },
    locked() { tone(196, 0.14, 'square', 0.05); tone(185, 0.18, 'square', 0.05, null, 0.1); },
    hurt() { tone(320, 0.3, 'sawtooth', 0.09, 90); noise(0.2, 0.08, 700); },
    alarm() { tone(1046, 0.12, 'square', 0.035); tone(1046, 0.12, 'square', 0.035, null, 0.16); },
    heart() { tone(784, 0.16, 'sine', 0.1); tone(1046, 0.26, 'sine', 0.1, null, 0.1); },
    win() { [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.42, 'triangle', 0.11, null, i * 0.11)); },
    lose() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.45, 'triangle', 0.1, null, i * 0.16)); },
    star(i) { tone(1318 * Math.pow(1.122, i || 0), 0.35, 'sine', 0.1); },
  };

  // Soft lantern-room ambience: two detuned low sines + slow LFO gain.
  function startAmbient() {
    const ac = ensure();
    if (!ac || ambientNodes) return;
    const g = ac.createGain();
    g.gain.value = muted ? 0 : 0.016;
    const o1 = ac.createOscillator(); o1.type = 'sine'; o1.frequency.value = 110;
    const o2 = ac.createOscillator(); o2.type = 'sine'; o2.frequency.value = 164.8;
    const lfo = ac.createOscillator(); lfo.frequency.value = 0.13;
    const lfoGain = ac.createGain(); lfoGain.gain.value = 0.007;
    lfo.connect(lfoGain).connect(g.gain);
    o1.connect(g); o2.connect(g); g.connect(ac.destination);
    o1.start(); o2.start(); lfo.start();
    ambientNodes = { g, o1, o2, lfo };
  }

  function setMuted(m) {
    muted = !!m;
    if (ambientNodes) ambientNodes.g.gain.value = muted ? 0 : 0.016;
    return muted;
  }

  root.LLAudio = { SFX, startAmbient, setMuted, isMuted: () => muted, unlockAudio: ensure };
})(typeof window !== 'undefined' ? window : globalThis);
