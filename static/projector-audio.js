'use strict';

window.EventDeskProjectorAudio = (() => {
  const volumeKey = 'eventdesk-projector-volumes';
  const muteKey = 'eventdesk-projector-sound';
  const defaults = {music: .38, effects: .72};
  const assets = {music:'festival-loop', roll:'drum-roll', lock:'digit-lock', victory:'victory'};

  function readVolumes() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(volumeKey)) || {};
      return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) =>
        [key, Number.isFinite(saved[key]) ? Math.max(0, Math.min(1, saved[key])) : fallback]));
    } catch (_) { return {...defaults}; }
  }

  function saveVolumes(volumes) {
    try { window.localStorage.setItem(volumeKey, JSON.stringify(volumes)); }
    catch (_) { /* Playback can continue with the current mix. */ }
  }

  function create(onStatus) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    const buffers = new Map(), cues = new Set();
    let context, musicGain, effectsGain, duckGain;
    let music, roll, victory, charging, shine;
    let active = false, mode = 'idle', enabled = true;
    let volumes = readVolumes();
    try { enabled = window.localStorage.getItem(muteKey) !== 'off'; } catch (_) {}

    function ramp(parameter, value, seconds) {
      parameter.setTargetAtTime(value, context.currentTime, seconds);
    }

    function play(key, output, {loop = false, rate = 1} = {}) {
      if (!active || !enabled || context?.state !== 'running' || !buffers.has(key)) return null;
      const source = context.createBufferSource();
      source.buffer = buffers.get(key);
      source.loop = loop;
      source.playbackRate.value = rate;
      source.connect(output);
      source.start();
      return source;
    }

    function stop(source) {
      if (!source) return;
      source.onended = null;
      source.stop();
      source.disconnect();
    }

    function sync() {
      if (!active || !Audio) return;
      const running = context?.state === 'running';
      onStatus(enabled ? (running ? 'enabled' : 'blocked') : 'muted');
      if (!running || !enabled) return;
      if (!music) music = play('music', duckGain, {loop:true});
      if (!roll && (mode === 'drawing' || mode === 'final')) {
        roll = play('roll', effectsGain, {loop:true, rate:mode === 'final' ? 1.29 : 1});
      }
    }

    function open() {
      active = true;
      if (!Audio) return;
      if (!context) {
        try { context = new Audio(); }
        catch (_) { return; }
        musicGain = context.createGain();
        effectsGain = context.createGain();
        duckGain = context.createGain();
        duckGain.connect(musicGain).connect(context.destination);
        effectsGain.connect(context.destination);
        musicGain.gain.value = volumes.music;
        effectsGain.gain.value = volumes.effects;
        duckGain.gain.value = mode === 'idle' ? 1 : .18;
        context.addEventListener('statechange', sync);
        const loadingContext = context;
        for (const [key, file] of Object.entries(assets)) {
          fetch('/static/assets/audio/' + file + '.wav')
            .then(response => {
              if (!response.ok) throw new Error('Audio unavailable');
              return response.arrayBuffer();
            })
            .then(bytes => loadingContext.decodeAudioData(bytes))
            .then(buffer => { buffers.set(key, buffer); sync(); })
            .catch(() => {}); // A missing clip must never block a draw.
        }
      }
      reloadVolumes();
      sync();
      if (enabled) unlock();
    }

    function unlock() {
      if (!active || !enabled || !context || context.state === 'running') return;
      void context.resume().then(sync, sync);
    }

    function clearCues() {
      stopCharge();
      stop(shine);
      shine = null;
      stop(roll);
      stop(victory);
      cues.forEach(stop);
      cues.clear();
      roll = victory = null;
    }

    function reset() {
      if (mode === 'idle' && !cues.size && !charging) return;
      mode = 'idle';
      clearCues();
      if (context) ramp(duckGain.gain, 1, .25);
    }

    function stopCharge() {
      stop(charging);
      charging = null;
    }

    function startCharge() {
      if (!active || !enabled || context?.state !== 'running' || charging) return;
      stop(shine);
      shine = null;
      if (!buffers.has('charge')) {
        const clip = context.createBuffer(1, Math.ceil(context.sampleRate * 1.7), context.sampleRate);
        const samples = clip.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          const t = i / context.sampleRate, fraction = i / samples.length;
          const wave = 2 * Math.PI * (155 * t + 68 * t * t);
          const envelope = Math.min(1, t * 10, (1 - fraction) * 14) * (.035 + .09 * fraction);
          samples[i] = envelope * (Math.sin(wave) + .24 * Math.sin(wave * 2));
        }
        buffers.set('charge', clip);
      }
      charging = play('charge', effectsGain);
    }

    function startDraw() {
      clearCues();
      mode = 'drawing';
      if (context) ramp(duckGain.gain, .18, .11);
      sync();
    }

    function reelTick({index, phase}) {
      if (phase !== 'stop' || (mode !== 'drawing' && mode !== 'final')) return;
      if (index === 5) {
        mode = 'final';
        if (roll) ramp(roll.playbackRate, 1.29, .42);
        if (context) ramp(duckGain.gain, .08, .15);
      }
      lockDigit(index);
    }

    function lockDigit(index) {
      const chime = play('lock', effectsGain, {rate:2 ** ((index + (index === 6 ? 3 : 0)) / 12)});
      if (chime) {
        cues.add(chime);
        chime.onended = () => { cues.delete(chime); chime.disconnect(); };
      }
    }

    function pegHit(index) {
      if (!active || !enabled || context?.state !== 'running' || typeof context.createBuffer !== 'function') return;
      if (!buffers.has('peg')) {
        const clip = context.createBuffer(1, Math.ceil(context.sampleRate * .085), context.sampleRate);
        const samples = clip.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          const t = i / context.sampleRate;
          const attack = Math.min(1, t * 2200);
          samples[i] = attack * Math.exp(-t * 67) * (.13 * Math.sin(2 * Math.PI * 940 * t)
            + .075 * Math.sin(2 * Math.PI * 2330 * t));
        }
        buffers.set('peg', clip);
      }
      const cue = play('peg', effectsGain, {rate: [.94, 1.07, 1, 1.13][index % 4]});
      if (cue) {
        cues.add(cue);
        cue.onended = () => { cues.delete(cue); cue.disconnect(); };
      }
    }

    function finishDraw() {
      if (mode !== 'drawing' && mode !== 'final' && mode !== 'reels') return;
      stop(roll);
      roll = null;
      mode = 'settled';
    }

    function startReels() {
      clearCues();
      mode = 'reels';
      if (context) ramp(duckGain.gain, .24, .12);
      reelMechanism('lever');
    }

    function reelMechanism(part) {
      if (mode !== 'reels' || !active || !enabled || !volumes.effects || context?.state !== 'running') return;
      const key = 'reel-' + part;
      if (!buffers.has(key)) {
        // A light ratchet across the teeth, then a deeper knock as the brake engages.
        const [duration, pitch, level] = {lever:[.12, 290, .19], tick:[.028, 1530, .055], brake:[.095, 440, .23]}[part];
        const clip = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
        const samples = clip.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          const t = i / context.sampleRate;
          const phase = 2 * Math.PI * pitch * t;
          const strike = (Math.random() * 2 - 1) * Math.exp(-t * 380);
          const resonance = Math.sin(phase) + .34 * Math.sin(phase * 2.7);
          samples[i] = level * (strike + resonance * Math.exp(-6 * t / duration)) * Math.min(1, t * 2000);
        }
        buffers.set(key, clip);
      }
      const cue = play(key, effectsGain);
      if (cue) {
        cues.add(cue);
        cue.onended = () => { cues.delete(cue); cue.disconnect(); };
      }
    }

    function playShine(rate) {
      if (shine || !active || !enabled || !volumes.effects || window.document?.hidden || context?.state !== 'running') return;
      if (!buffers.has('shine')) {
        const clip = context.createBuffer(1, Math.ceil(context.sampleRate * 1.35), context.sampleRate);
        const samples = clip.getChannelData(0);
        // A quiet open fifth, tuned to the festival loop and victory music.
        for (const [frequency, onset] of [[1046.5, 0], [1568, .19]]) {
          const start = Math.round(onset * context.sampleRate);
          for (let i = start; i < samples.length; i++) {
            const t = (i - start) / context.sampleRate, phase = 2 * Math.PI * frequency * t;
            const envelope = Math.min(1, t / .026) * Math.exp(-5.8 * t);
            samples[i] += .036 * envelope * (Math.sin(phase) + .18 * Math.sin(2.01 * phase));
          }
        }
        buffers.set('shine', clip);
      }
      const source = play('shine', effectsGain, {rate});
      shine = source;
      source.onended = () => { source.disconnect(); if (shine === source) shine = null; };
    }

    function idleShine() {
      if (mode === 'idle' && !charging) playShine(1);
    }

    function celebrate() {
      finishDraw();
      if (mode === 'celebrating') return;
      playShine(1.25);
      victory = play('victory', effectsGain);
      mode = victory ? 'celebrating' : 'idle';
      if (context) ramp(duckGain.gain, victory ? .1 : 1, .19);
      if (victory) {
        const source = victory;
        source.onended = () => {
          source.disconnect();
          victory = null;
          mode = 'idle';
          ramp(duckGain.gain, 1, .36);
        };
      }
    }

    function stopPlayback() {
      if (mode === 'celebrating') reset();
      clearCues();
      stop(music);
      music = null;
    }

    function close() {
      active = false;
      stopPlayback();
    }

    function toggle() {
      enabled = !enabled;
      try { window.localStorage.setItem(muteKey, enabled ? 'on' : 'off'); } catch (_) {}
      if (!enabled) stopPlayback();
      else unlock();
      sync();
    }

    function reloadVolumes() {
      volumes = readVolumes();
      if (!context) return;
      ramp(musicGain.gain, volumes.music, .045);
      ramp(effectsGain.gain, volumes.effects, .045);
    }

    return {open, close, unlock, toggle, reloadVolumes, startDraw, startCharge, stopCharge, reelTick, lockDigit, pegHit, startReels, reelMechanism, idleShine, finishDraw, celebrate, reset};
  }

  return {create, readVolumes, saveVolumes, volumeKey};
})();
