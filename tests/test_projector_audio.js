const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture({missing = []} = {}) {
  const sources = [], gains = [], statuses = [], saved = new Map(), requests = [];
  let allowPlayback = false;
  const parameter = () => ({
    value:1, automation:[],
    cancelScheduledValues(time) { this.automation.push({cancel:time}); },
    setValueAtTime(value, time) { this.value = value; this.automation.push({value,time}); },
    setTargetAtTime(value, time, duration) {
      this.automation.push({value,time,duration,previousValue:this.value});
      this.value = value; this.duration = duration;
    }
  });
  class AudioContext {
    state = 'suspended';
    currentTime = 10;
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
      const file = url.split('/').pop();
      return {ok:!missing.includes(file), arrayBuffer:async () => file};
    }
  });
  const preferences = window.EventDeskProjectorAudio;
  const audio = preferences.create(status => statuses.push(status));
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {audio, preferences, sources, gains, statuses, requests, settle, document:window.document,
    async unlock() { allowPlayback = true; audio.unlock(); await settle(); }};
}

test('special games load only their own recorded effects and keep the winner cue', async () => {
  const {audio, requests, sources, settle, unlock} = fixture();
  audio.open();
  await unlock();
  const initialRequests = requests.length;
  audio.prepareArcade('wheel');
  audio.prepareArcade('wheel');
  await settle();
  assert.deepEqual(requests.slice(initialRequests), ['/static/assets/audio/lucky-wheel-tick.wav']);

  audio.startBoard('wheel');
  audio.pegHit(2);
  assert.equal(sources.at(-1).buffer, 'lucky-wheel-tick.wav');
  assert.equal(sources.at(-1).loop, false);
  audio.finishDraw();
  audio.celebrate();
  assert.equal(sources.at(-1).buffer, 'victory.wav');

  audio.prepareArcade('plinko');
  audio.prepareArcade('dice');
  await settle();
  audio.startBoard('plinko');
  const release = sources.at(-1);
  assert.equal(release.buffer, 'plinko-peg.wav');
  assert.ok(release.playbackRate.value < .8, 'the ball release is a lower note than peg hits');
  audio.pegHit(1);
  assert.equal(sources.at(-1).buffer, 'plinko-peg.wav');
  assert.ok(sources.at(-1).playbackRate.value > release.playbackRate.value);

  audio.startReels();
  assert.equal(sources.at(-1).buffer, 'lucky-spin-lever.wav');
  audio.reelMechanism('brake');
  assert.equal(sources.at(-1).buffer, 'lucky-spin-brake.wav');
  assert.equal(sources.some(source => source.loop), false);
  assert.equal(new Set(requests).size, requests.length);
  audio.toggle();
  const mutedCount = sources.length;
  audio.reelMechanism('brake');
  assert.equal(sources.length, mutedCount);
  audio.close();
  assert.equal(sources.at(-1).stopped, true);
});

test('projector preloads locally, waits for autoplay permission and mixes each draw once', async () => {
  const f = fixture(), {audio, gains, sources} = f;
  assert.equal(f.requests.length, 0);
  audio.open();
  await f.settle();
  assert.deepEqual(f.requests, ['slot-machine-random-wheel.wav', 'payout-award-ding.wav', 'victory.wav']
    .map(file => '/static/assets/audio/' + file));
  assert.equal(f.statuses.at(-1), 'blocked');
  assert.equal(sources.length, 0);
  await f.unlock();
  assert.equal(f.statuses.at(-1), 'enabled');
  assert.equal(sources.length, 0, 'waiting is quiet');
  f.preferences.saveVolumes({music:.25, effects:.6});
  audio.reloadVolumes();
  assert.equal(gains[0].gain.value, .6);

  audio.startDraw();
  const roll = sources.at(-1);
  assert.equal(roll.buffer, 'slot-machine-random-wheel.wav');
  assert.equal(roll.loop, true);
  assert.equal(roll.output.output, gains[0], 'spin has an independent gain under effects volume');
  const beforeStop = roll.output.gain.automation.length;
  audio.reelTick({index:0, phase:'spin'});
  audio.reelTick({index:0, phase:'almost'});
  assert.equal(sources.at(-1), roll);
  assert.equal(roll.output.gain.automation.length, beforeStop);
  const order = [5, 2, 6, 0, 4, 1, 3];
  order.forEach((index, stopIndex) => {
    audio.reelTick({index, stopIndex, phase:'stop'});
    const stops = sources.filter(source => source.buffer === 'payout-award-ding.wav');
    assert.equal(stops.length, stopIndex + 1);
    const expectedRate = 2 ** ((stopIndex + (stopIndex === 6 ? 3 : 0)) / 12);
    assert.equal(stops.at(-1).playbackRate.value, expectedRate);
    assert.equal(roll.playbackRate.value, stopIndex >= 5 ? 1.29 : 1);
    assert.ok(stops.at(-1).output.gain.value > 1, 'the stop click is amplified');
    assert.equal(stops.at(-1).output.output, gains[0], 'the click respects the effects slider');
    const [duck, recover] = roll.output.gain.automation.slice(-2);
    assert.ok(duck.value < .3, 'the spin briefly gets quieter when a digit stops');
    assert.equal(recover.value, 1);
    assert.ok(recover.time > duck.time && recover.time - duck.time < .25);
  });
  audio.finishDraw();
  assert.equal(roll.stopped, true);
  audio.celebrate();
  audio.celebrate();
  assert.equal(sources.filter(source => source.buffer === 'victory.wav').length, 1);
  sources.at(-1).onended();
  assert.equal(sources.length, 9, 'the draw plays one roll, seven stop dings and one winner cue');
});

test('reset and page close stop their active sounds and reopening uses the decoded clips', async () => {
  const f = fixture(), {audio, sources} = f;
  audio.open();
  await f.settle();
  await f.unlock();
  audio.startDraw();
  const roll = sources.at(-1);
  audio.reelTick({index:0, phase:'stop'});
  audio.reset();
  assert.equal(roll.stopped, true);
  assert.deepEqual(roll.output.gain.automation.slice(-2), [{cancel:10}, {value:1,time:10}]);
  audio.celebrate();
  const fanfare = sources.at(-1);
  audio.close();
  assert.equal(fanfare.stopped, true);
  audio.open();
  assert.equal(f.requests.length, 3);
  assert.equal(sources.at(-1), fanfare);
  audio.startDraw();
  assert.equal(sources.at(-1).buffer, 'slot-machine-random-wheel.wav');
});

test('a saved zero effects volume applies before audio can start', () => {
  const f = fixture();
  f.preferences.saveVolumes({effects:0});
  f.audio.open();
  assert.equal(f.gains[0].gain.automation[0].previousValue, 0);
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
  assert.equal(charge.output, f.gains[0]);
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
  assert.equal(f.sources.at(-1).output, f.gains[0]);
  assert.notEqual(f.sources.at(-1).buffer, lever.buffer);
  assert.ok(tick > 0 && peak() > tick);
  f.preferences.saveVolumes({effects:0});
  f.audio.reloadVolumes();
  const count = f.sources.length;
  f.audio.reelMechanism('tick');
  assert.equal(f.sources.length, count);
  f.preferences.saveVolumes({effects:.7});
  f.audio.reloadVolumes();
  f.audio.finishDraw();
  f.audio.reelMechanism('tick');
  assert.equal(f.sources.length, count);
});

test('starting the next Lucky Spin turn lets the previous digit ding finish', async () => {
  const {audio, sources, unlock} = fixture();
  audio.open();
  await unlock();
  audio.startReels();
  audio.finishDraw();
  audio.lockDigit(1);
  const ding = sources.at(-1);
  assert.equal(ding.buffer, 'payout-award-ding.wav');
  audio.startReels();
  assert.notEqual(ding.stopped, true);
  audio.toggle();
  assert.equal(ding.stopped, true);
});

test('Plinko peg hits fall back to a short cue when the recording is unavailable', async () => {
  const f = fixture({missing:['plinko-peg.wav']}), {audio, gains, sources} = f;
  audio.open();
  await f.settle();
  audio.pegHit(0);
  assert.equal(sources.length, 0);
  await f.unlock();
  audio.startBoard('plinko');
  await f.settle();
  audio.pegHit(0);
  audio.pegHit(1);
  const [first, second] = sources.slice(-2);
  assert.equal(first.output, gains[0]);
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
  f.preferences.saveVolumes({effects:0});
  audio.reloadVolumes();
  audio.idleShine();
  assert.equal(sources.length, initial);
  f.preferences.saveVolumes({effects:.7});
  audio.reloadVolumes();

  audio.idleShine();
  audio.idleShine();
  assert.equal(sources.length, initial + 1);
  const idle = sources.at(-1);
  assert.equal(idle.output, f.gains[0]);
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
  const fanfare = sources.at(-1);
  assert.equal(fanfare.buffer, 'victory.wav');
  assert.equal(sources.length, initial + 4);
  audio.toggle();
  assert.equal(fanfare.stopped, true);
  audio.idleShine();
  assert.equal(sources.length, initial + 4);
  audio.toggle();
  audio.idleShine();
  assert.equal(sources.at(-1).buffer, idle.buffer);
  audio.close();
  assert.equal(sources.at(-1).stopped, true);
  assert.equal(f.requests.length, 3);
});
