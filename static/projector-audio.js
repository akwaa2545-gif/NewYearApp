'use strict';

window.EventDeskProjectorAudio = (() => {
  const volumeKey = 'eventdesk-projector-volumes';
  const muteKey = 'eventdesk-projector-sound';
  const defaultEffects = .72;
  const assets = {roll:'slot-machine-random-wheel.wav',
    lock:'payout-award-ding.wav', victory:'victory.wav'};
  const arcadeAssets = {
    plinko:{peg:'plinko-peg.wav'},
    wheel:{pointer:'lucky-wheel-tick.wav'},
    dice:{'reel-lever-clip':'lucky-spin-lever.wav', 'reel-brake-clip':'lucky-spin-brake.wav'}
  };

  function readVolumes() {
    try {
      const value = JSON.parse(window.localStorage.getItem(volumeKey))?.effects;
      return {effects:Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : defaultEffects};
    } catch (_) { return {effects:defaultEffects}; }
  }

  function saveVolumes(volumes) {
    try { window.localStorage.setItem(volumeKey, JSON.stringify(volumes)); }
    catch (_) { /* Playback can continue with the current mix. */ }
  }

  function create(onStatus) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    const buffers = new Map(), cues = new Set(), requested = new Set();
    let context, effectsGain, rollGain, lockGain;
    let roll, victory, charging, shine;
    let boardCue;
    let active = false, mode = 'idle', enabled = true;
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

    function playEffect(key, options) {
      const cue = play(key, effectsGain, options);
      if (cue) {
        cues.add(cue);
        cue.onended = () => { cues.delete(cue); cue.disconnect(); };
      }
    }

    function sync() {
      if (!active || !Audio) return;
      const running = context?.state === 'running';
      onStatus(enabled ? (running ? 'enabled' : 'blocked') : 'muted');
      if (!running || !enabled) return;
      if (!roll && (mode === 'drawing' || mode === 'final')) {
        roll = play('roll', rollGain, {loop:true, rate:mode === 'final' ? 1.29 : 1});
      }
    }

    function open() {
      active = true;
      if (!Audio) return;
      if (!context) {
        try { context = new Audio(); }
        catch (_) { return; }
        effectsGain = context.createGain();
        effectsGain.gain.value = readVolumes().effects;
        rollGain = context.createGain();
        lockGain = context.createGain();
        effectsGain.connect(context.destination);
        rollGain.connect(effectsGain);
        lockGain.connect(effectsGain);
        rollGain.gain.value = 1;
        lockGain.gain.value = 1.5;
        context.addEventListener('statechange', sync);
        loadAssets(assets);
      }
      reloadVolumes();
      sync();
      if (enabled) unlock();
    }

    function loadAssets(clips) {
      if (!context) return;
      for (const [key, file] of Object.entries(clips)) {
        if (requested.has(key)) continue;
        requested.add(key);
        fetch('/static/assets/audio/' + file)
          .then(response => {
            if (!response.ok) throw new Error('Audio unavailable');
            return response.arrayBuffer();
          })
          .then(bytes => context.decodeAudioData(bytes))
          .then(buffer => { buffers.set(key, buffer); sync(); })
          .catch(() => {}); // A missing clip must never block a draw.
      }
    }

    function prepareArcade(game) {
      const clips = arcadeAssets[game];
      if (clips) loadAssets(clips);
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
      if (rollGain) {
        rollGain.gain.cancelScheduledValues(context.currentTime);
        rollGain.gain.setValueAtTime(1, context.currentTime);
      }
    }

    function reset() {
      if (mode === 'idle' && !cues.size && !charging && !shine) return;
      mode = 'idle';
      clearCues();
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
      sync();
    }

    function reelTick({index, stopIndex = index, phase}) {
      if (phase !== 'stop' || (mode !== 'drawing' && mode !== 'final')) return;
      if (stopIndex === 5) {
        mode = 'final';
        if (roll) ramp(roll.playbackRate, 1.29, .42);
      }
      lockDigit(stopIndex);
    }

    function lockDigit(stopIndex) {
      const chime = play('lock', lockGain, {rate:2 ** ((stopIndex + (stopIndex === 6 ? 3 : 0)) / 12)});
      if (chime) {
        const now = context.currentTime;
        rollGain.gain.cancelScheduledValues(now);
        rollGain.gain.setTargetAtTime(.16, now, .006);
        rollGain.gain.setTargetAtTime(1, now + .12, .035);
        cues.add(chime);
        chime.onended = () => { cues.delete(chime); chime.disconnect(); };
      }
    }

    function startBoard(game) {
      clearCues();
      mode = 'board';
      boardCue = game === 'wheel' ? 'pointer' : 'peg';
      prepareArcade(game);
      if (game === 'plinko') playBoardHit(.68);
    }

    function pegHit(index) {
      playBoardHit([.94, 1.07, 1, 1.13][index % 4]);
    }

    function playBoardHit(rate) {
      if (mode !== 'board' || !active || !enabled || !readVolumes().effects || context?.state !== 'running') return;
      const key = buffers.has(boardCue) ? boardCue : 'peg-fallback';
      if (!buffers.has(key)) {
        const clip = context.createBuffer(1, Math.ceil(context.sampleRate * .085), context.sampleRate);
        const samples = clip.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          const t = i / context.sampleRate;
          const attack = Math.min(1, t * 2200);
          samples[i] = attack * Math.exp(-t * 67) * (.13 * Math.sin(2 * Math.PI * 940 * t)
            + .075 * Math.sin(2 * Math.PI * 2330 * t));
        }
        buffers.set(key, clip);
      }
      playEffect(key, {rate});
    }

    function finishDraw() {
      if (mode !== 'drawing' && mode !== 'final' && mode !== 'reels' && mode !== 'board') return;
      stop(roll);
      roll = null;
      mode = 'settled';
    }

    function startReels() {
      if (mode !== 'settled') clearCues();
      mode = 'reels';
      prepareArcade('dice');
      reelMechanism('lever');
    }

    function reelMechanism(part) {
      if (mode !== 'reels' || !active || !enabled || !readVolumes().effects || context?.state !== 'running') return;
      const key = 'reel-' + part;
      if (buffers.has(key + '-clip')) {
        playEffect(key + '-clip');
        return;
      }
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
      playEffect(key);
    }

    function playShine(rate) {
      if (shine || !active || !enabled || !readVolumes().effects || window.document?.hidden || context?.state !== 'running') return;
      if (!buffers.has('shine')) {
        const clip = context.createBuffer(1, Math.ceil(context.sampleRate * 1.35), context.sampleRate);
        const samples = clip.getChannelData(0);
        // A quiet open fifth accompanies the stage lights.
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
      if (!source) return;
      shine = source;
      source.onended = () => { source.disconnect(); if (shine === source) shine = null; };
    }

    function idleShine() {
      if (mode === 'idle' && !charging) playShine(1);
    }

    function celebrate() {
      finishDraw();
      if (mode === 'celebrating') return;
      victory = play('victory', effectsGain);
      mode = victory ? 'celebrating' : 'idle';
      if (victory) {
        const source = victory;
        source.onended = () => {
          source.disconnect();
          victory = null;
          mode = 'idle';
        };
      }
    }

    function stopPlayback() {
      if (mode === 'celebrating') reset();
      clearCues();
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
      if (context) ramp(effectsGain.gain, readVolumes().effects, .045);
    }

    return {open, close, unlock, toggle, reloadVolumes, startDraw, startCharge, stopCharge, reelTick, lockDigit,
      prepareArcade, startBoard, pegHit, startReels, reelMechanism, idleShine, finishDraw, celebrate, reset};
  }

  return {create, readVolumes, saveVolumes, volumeKey};
})();
