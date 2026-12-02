const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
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
    addEventListener() {}
    async resume() { if (allowPlayback) this.state = 'running'; }
    decodeAudioData(bytes) { return bytes; }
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
  const window = {AudioContext, localStorage:{getItem:key => saved.get(key) ?? null,
    setItem:(key, value) => saved.set(key, value)}};
  vm.runInNewContext(fs.readFileSync('static/projector-audio.js', 'utf8'), {
    window, fetch:async url => {
      requests.push(url);
      return {ok:true, arrayBuffer:async () => url.split('/').pop()};
    }
  });
  const preferences = window.EventDeskProjectorAudio;
  const audio = preferences.create(status => statuses.push(status));
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {audio, preferences, sources, gains, statuses, requests, settle,
    async unlock() { allowPlayback = true; audio.unlock(); await settle(); }};
}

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
  for (let index = 0; index < 7; index++) {
    audio.reelTick({index, phase:'stop'});
    const stops = sources.filter(source => source.buffer === 'payout-award-ding.wav');
    assert.equal(stops.length, index + 1);
    assert.ok(stops.at(-1).output.gain.value > 1, 'the stop click is amplified');
    assert.equal(stops.at(-1).output.output, gains[0], 'the click respects the effects slider');
    const [duck, recover] = roll.output.gain.automation.slice(-2);
    assert.ok(duck.value < .3, 'the spin briefly gets quieter when a digit stops');
    assert.equal(recover.value, 1);
    assert.ok(recover.time > duck.time && recover.time - duck.time < .25);
  }
  assert.equal(roll.playbackRate.value, 1.29);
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
