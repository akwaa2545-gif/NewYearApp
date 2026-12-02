'use strict';

window.EventDeskProjectorAudio = (() => {
  const volumeKey = 'eventdesk-projector-volumes';
  const muteKey = 'eventdesk-projector-sound';
  const defaultEffects = .72;
  const assets = {roll:'slot-machine-random-wheel.wav',
    lock:'payout-award-ding.wav', victory:'victory.wav'};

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
    const buffers = new Map(), cues = new Set();
    let context, effectsGain, rollGain, lockGain;
    let roll, victory;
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
        const loadingContext = context;
        for (const [key, file] of Object.entries(assets)) {
          fetch('/static/assets/audio/' + file)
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
      if (mode === 'idle' && !cues.size) return;
      mode = 'idle';
      clearCues();
    }

    function startDraw() {
      clearCues();
      mode = 'drawing';
      sync();
    }

    function reelTick({index, phase}) {
      if (phase !== 'stop' || (mode !== 'drawing' && mode !== 'final')) return;
      if (index === 5) {
        mode = 'final';
        if (roll) ramp(roll.playbackRate, 1.29, .42);
      }
      const chime = play('lock', lockGain, {rate:2 ** ((index + (index === 6 ? 3 : 0)) / 12)});
      if (chime) {
        const now = context.currentTime;
        rollGain.gain.cancelScheduledValues(now);
        rollGain.gain.setTargetAtTime(.16, now, .006);
        rollGain.gain.setTargetAtTime(1, now + .12, .035);
        cues.add(chime);
        chime.onended = () => { cues.delete(chime); chime.disconnect(); };
      }
    }

    function finishDraw() {
      if (mode !== 'drawing' && mode !== 'final') return;
      stop(roll);
      roll = null;
      mode = 'settled';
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

    return {open, close, unlock, toggle, reloadVolumes, startDraw, reelTick, finishDraw, celebrate, reset};
  }

  return {create, readVolumes, saveVolumes, volumeKey};
})();
