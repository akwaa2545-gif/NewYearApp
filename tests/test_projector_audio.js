const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
  const sources = [], gains = [], statuses = [], saved = new Map(), requests = [];
  let allowPlayback = false;
  const parameter = () => ({value:0, setTargetAtTime(value, _now, duration) {
    this.value = value; this.duration = duration;
  }});
  class AudioContext {
    state = 'suspended';
    sampleRate = 48000;
    addEventListener() {}
    async resume() { if (allowPlayback) this.state = 'running'; }
    decodeAudioData(bytes) { return bytes; }
    createBuffer(_channels, length) {
      const samples = new Float32Array(length);
      return {getChannelData:() => samples};
    }
    createGain() {
      const node = {gain:parameter(), connect(destination) { this.output = destination; return destination; }};
      gains.push(node);
      return node;
    }
    createBufferSource() {
      const node = {playbackRate:parameter(), connect(destination) { this.output = destination; },
        start() { sources.push(this); }, stop() { this.stopped = true; }, disconnect() {}};
      return node;
    }
  }
  const window = {AudioContext, document:{hidden:false}, localStorage:{getItem:key => saved.get(key) ?? null,
    setItem:(key, value) => saved.set(key, value)}};
  vm.runInNewContext(fs.readFileSync('static/projector-audio.js', 'utf8'), {
    window, fetch:async url => {
      requests.push(url);
      return {ok:true, arrayBuffer:async () => url.split('/').pop().replace('.wav', '')};
    }
  });
  const preferences = window.EventDeskProjectorAudio;
  const audio = preferences.create(status => statuses.push(status));
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {audio, preferences, sources, gains, statuses, requests, settle, document:window.document,
    async unlock() { allowPlayback = true; audio.unlock(); await settle(); }};
}

test('projector preloads locally, waits for autoplay permission and mixes each draw once', async () => {
  const f = fixture(), {audio, gains, sources} = f;
  assert.equal(f.requests.length, 0);
  audio.open();
  await f.settle();
  assert.equal(f.requests.length, 4);
  assert.ok(f.requests.every(path => path.startsWith('/static/assets/audio/')));
  assert.equal(f.statuses.at(-1), 'blocked');
  assert.equal(sources.length, 0);
  await f.unlock();
  assert.equal(f.statuses.at(-1), 'enabled');
  assert.deepEqual(sources.map(source => source.buffer), ['festival-loop']);
  f.preferences.saveVolumes({music:.25, effects:.6});
  audio.reloadVolumes();
  assert.equal(gains[0].gain.value, .25);
  assert.equal(gains[1].gain.value, .6);

  audio.startDraw();
  assert.equal(gains[2].gain.value, .18);
  const roll = sources.at(-1);
  assert.equal(roll.buffer, 'drum-roll');
  assert.equal(roll.loop, true);
  audio.reelTick({index:0, phase:'spin'});
  for (let index = 0; index < 7; index++) audio.reelTick({index, phase:'stop'});
  assert.equal(sources.filter(source => source.buffer === 'digit-lock').length, 7);
  assert.equal(roll.playbackRate.value, 1.29);
  audio.finishDraw();
  assert.equal(roll.stopped, true);
  audio.celebrate();
  audio.celebrate();
  assert.equal(sources.filter(source => source.buffer === 'victory').length, 1);
  assert.equal(gains[2].gain.value, .1);
  sources.at(-1).onended();
  assert.equal(gains[2].gain.value, 1);
  assert.equal(sources.filter(source => source.buffer === 'festival-loop').length, 1);
});

test('reset and page close stop their active sounds and reopening uses the decoded clips', async () => {
  const f = fixture(), {audio, sources} = f;
  audio.open();
  await f.settle();
  await f.unlock();
  const music = sources[0];
  audio.startDraw();
  const roll = sources.at(-1);
  audio.reset();
  assert.equal(roll.stopped, true);
  assert.equal(music.stopped, undefined);
  audio.celebrate();
  const fanfare = sources.at(-1);
  audio.close();
  assert.equal(fanfare.stopped, true);
  assert.equal(music.stopped, true);
  audio.open();
  assert.equal(f.requests.length, 4);
  assert.equal(sources.at(-1).buffer, 'festival-loop');
});

test('charge uses one local rising cue on the effects bus and reset stops it', async () => {
  const f = fixture();
  f.audio.open();
  await f.unlock();
  const initial = f.sources.length;
  f.audio.startCharge();
  f.audio.startCharge();
  assert.equal(f.sources.length, initial + 1);
  const charge = f.sources.at(-1);
  assert.equal(charge.output, f.gains[1]);
  assert.ok(charge.buffer.getChannelData(0).some(sample => sample !== 0));
  f.audio.reset();
  assert.equal(charge.stopped, true);
});

test('Lucky Spin plays a quiet ratchet, lever and brakes on the effects bus', async () => {
  const f = fixture();
  f.audio.open();
  await f.unlock();
  const peak = () => f.sources.at(-1).buffer.getChannelData(0).reduce((n, v) => Math.max(n, Math.abs(v)), 0);
  f.audio.startReels();
  const lever = f.sources.at(-1);
  f.audio.reelMechanism('tick');
  const tick = peak();
  f.audio.reelMechanism('brake');
  assert.equal(f.sources.at(-1).output, f.gains[1]);
  assert.notEqual(f.sources.at(-1).buffer, lever.buffer);
  assert.ok(tick > 0 && peak() > tick);
  f.preferences.saveVolumes({music:.4, effects:0});
  f.audio.reloadVolumes();
  const count = f.sources.length;
  f.audio.reelMechanism('tick');
  assert.equal(f.sources.length, count);
  f.preferences.saveVolumes({music:.4, effects:.7});
  f.audio.reloadVolumes();
  f.audio.finishDraw();
  f.audio.reelMechanism('tick');
  assert.equal(f.sources.length, count);
});

test('Plinko peg hits use a short local cue routed through the effects volume', async () => {
  const f = fixture(), {audio, gains, sources} = f;
  audio.open();
  await f.settle();
  audio.pegHit(0);
  assert.equal(sources.length, 0);
  await f.unlock();
  audio.startDraw();
  audio.pegHit(0);
  audio.pegHit(1);
  const [first, second] = sources.slice(-2);
  assert.equal(first.output, gains[1]);
  assert.equal(first.buffer, second.buffer);
  assert.ok(first.buffer.getChannelData(0).some(sample => sample > 0));
  assert.notEqual(first.playbackRate.value, second.playbackRate.value);
  assert.equal(f.requests.length, 4);
  audio.reset();
  assert.equal(second.stopped, true);
});

test('the ambient shine stays quiet during draws and shares mute, effects volume and cleanup with winner audio', async () => {
  const f = fixture(), {audio, sources} = f;
  audio.open();
  audio.idleShine();
  assert.equal(sources.length, 0);
  await f.unlock();
  const initial = sources.length;
  f.document.hidden = true;
  audio.idleShine();
  f.document.hidden = false;
  f.preferences.saveVolumes({music:.4, effects:0});
  audio.reloadVolumes();
  audio.idleShine();
  assert.equal(sources.length, initial);
  f.preferences.saveVolumes({music:.4, effects:.7});
  audio.reloadVolumes();

  audio.idleShine();
  audio.idleShine();
  assert.equal(sources.length, initial + 1);
  const idle = sources.at(-1);
  assert.equal(idle.output, f.gains[1]);
  const peak = idle.buffer.getChannelData(0).reduce((n,x) => Math.max(n,Math.abs(x)),0);
  assert.ok(peak > .02 && peak < .07);
  audio.startCharge();
  assert.equal(idle.stopped, true);
  audio.idleShine();
  assert.equal(sources.length, initial + 2);
  audio.startDraw();
  audio.idleShine();
  audio.finishDraw();
  audio.idleShine();
  assert.equal(sources.length, initial + 3);
  audio.celebrate();
  audio.celebrate();
  audio.idleShine();
  const [winner, fanfare] = sources.slice(-2);
  assert.equal(winner.buffer, idle.buffer);
  assert.ok(winner.playbackRate.value > idle.playbackRate.value);
  assert.equal(fanfare.buffer, 'victory');
  assert.equal(sources.length, initial + 5);
  audio.toggle();
  assert.equal(winner.stopped, true);
  audio.idleShine();
  assert.equal(sources.length, initial + 5);
  audio.toggle();
  audio.idleShine();
  assert.equal(sources.at(-1).buffer, idle.buffer);
  audio.close();
  assert.equal(sources.at(-1).stopped, true);
  assert.equal(f.requests.length, 4);
});
