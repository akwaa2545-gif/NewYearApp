const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function rehearsal() {
  let now = 0, nextTimer = 0;
  const timers = new Map(), requests = [];
  const context = {window:{}, setTimeout(fn, ms) {
    timers.set(++nextTimer, {fn, time:now + ms});
    return nextTimer;
  }, clearTimeout:id => timers.delete(id)};
  vm.runInNewContext(fs.readFileSync('static/projector-energy.js', 'utf8'), context);
  const stage = context.window.EventDeskEnergy.create({
    reducedMotion:{matches:false}, onChange() {}, onDraw:key => requests.push(key)
  });
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const first = [...timers].sort((a, b) => a[1].time - b[1].time)[0];
      if (!first || first[1].time > end) break;
      timers.delete(first[0]);
      now = first[1].time;
      first[1].fn();
    }
    now = end;
  }
  return {stage, advance, requests};
}

test('taps and long holds complete the same charge and issue one prize-only draw', () => {
  for (const held of [0, 70, 1400, 3000]) {
    const {stage, advance, requests} = rehearsal();
    stage.select(11);
    stage.press();
    assert.equal(stage.phase, 'gathering');
    advance(2200);
    stage.press();
    stage.press();
    advance(held);
    assert.deepEqual(requests, [], 'holding alone must never submit the draw');
    stage.release();
    stage.release();
    advance(2000);
    stage.press();
    assert.deepEqual(requests, [11]);
  }
});

test('a full charge can be cancelled before release without issuing an award', () => {
  const {stage, advance, requests} = rehearsal();
  stage.select(4);
  advance(2000);
  stage.press();
  advance(10000);
  assert.equal(stage.charged, true);
  stage.cancel();
  stage.release();
  advance(2000);
  assert.equal(stage.phase, 'ready');
  assert.deepEqual(requests, []);
});

test('polling keeps a charge intact, leaving or losing eligibility cancels it, and repeat introductions are short', () => {
  const {stage, advance, requests} = rehearsal();
  stage.select(11);
  advance(2200);
  stage.press();
  advance(500);
  stage.select(11);
  assert.equal(stage.phase, 'charging');
  stage.select(null);
  advance(2000);
  assert.deepEqual(requests, []);
  stage.select(11);
  advance(650);
  assert.equal(stage.phase, 'ready');
  stage.press();
  stage.select(4);
  advance(2200);
  assert.equal(stage.phase, 'ready');
  assert.deepEqual(requests, []);
});
