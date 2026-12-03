const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(reducedMotion = false, random = () => .5, led = false) {
  const frames = new Map(), events = [], steps = [];
  let clock = 0, ticket = 0;
  function element() {
    const names = new Set();
    let content = '';
    return {children:[], dataset:{}, attributes:{}, style:{setProperty() {}},
      get textContent() { return content; },
      set textContent(value) { content = value; this.replaceChildren(); },
      setAttribute(name, value) { this.attributes[name] = value; },
      classList:{add:name => names.add(name), remove:(...list) => list.forEach(name => names.delete(name)),
        toggle:(name, active) => active ? names.add(name) : names.delete(name), contains:name => names.has(name)},
      append(item) { this.children.push(item); }, replaceChildren(...items) { this.children = items; }};
  }
  const math = Object.create(Math);
  math.random = random;
  const ctx = vm.createContext({window:{}, Math:math, document:{createElement:element, createElementNS:element}, performance:{now:() => clock},
    requestAnimationFrame:cb => { frames.set(++ticket, cb); return ticket; }, cancelAnimationFrame:id => frames.delete(id)});
  vm.runInContext(fs.readFileSync('static/digit-draw.js', 'utf8'), ctx);
  const host = element(), draw = ctx.window.EventDeskDigitDraw.create(host, {
    led, reducedMotion, onTick:e => events.push(e), onStep:step => steps.push(step)
  });
  const strips = host.children.map(cell => cell.children[0].children[0]);
  const centerRow = strip => -parseFloat(strip.style.transform.slice(11)) / 100;
  return {draw, strips, frames, events, steps, scoreboard:ctx.window.EventDeskDigitDraw, element,
    displayDigits:ctx.window.EventDeskDigitDraw.displayDigits,
    positions:() => strips.map(strip => (centerRow(strip) - 2) % 10),
    centerGlyphs:() => strips.map(strip => strip.children[Math.round(centerRow(strip))].textContent).join(''),
    triplet:i => {
      const strip = strips[i], center = centerRow(strip);
      return [-1, 0, 1].map(offset => strip.children[center + offset].textContent).join('');
    },
    active:() => host.children.filter(cell => cell.classList.contains('is-active')).length,
    highlighted:() => host.children.flatMap((cell, index) => cell.classList.contains('is-just-locked') ? [index] : []),
    at(time) { clock = time; const queued = [...frames.values()]; frames.clear(); queued.forEach(cb => cb(clock)); }};
}

const order = [0, 4, 6, 2, 5, 1, 3];
const stops = [5000, 7990, 10470, 13110, 15350, 17670, 20880];
const forwardTravel = (from, to) => (to - from + 10) % 10;

test('LED reels reuse the scoreboard glyphs as they roll from placeholders to the saved ID', () => {
  const f = fixture(false, () => .5, true);
  const glyph = (strip, row) => strip.children[row].children[0].children[0].attributes.href;
  assert.equal(glyph(f.strips[0], 1), '#plinko-led-glyph-question');
  assert.equal(fixture().strips[0].children[1].children.length, 0);

  f.draw.play('0926809');
  stops.forEach(time => f.at(time));
  assert.equal(f.centerGlyphs(), '0926809');
  f.strips.forEach((strip, index) => {
    const row = -parseFloat(strip.style.transform.slice(11)) / 100;
    assert.equal(glyph(strip, row), '#plinko-led-glyph-' + '0926809'[index]);
  });
});

test('only newly revealed scoreboard digits are marked for a growth animation', () => {
  const {scoreboard, element} = fixture();
  const result = element();
  const isGrowing = face => face.children[0].attributes.class.includes('is-newly-revealed');
  const restored = scoreboard.renderLandedResult(result, '2');
  assert.equal(isGrowing(restored), false);

  const landed = scoreboard.renderLandedResult(result, '24', true);
  assert.equal(isGrowing(landed), true);
  assert.equal(result.children[0], restored);
  assert.equal(isGrowing(restored), false);
  assert.equal(scoreboard.renderLandedResult(result, '24', true), landed);
  assert.equal(result.attributes['aria-label'], '2 4');

  const idDigit = element();
  scoreboard.setScoreboardDigit(idDigit, '4', true);
  assert.equal(isGrowing(idDigit), true);
  scoreboard.setScoreboardDigit(idDigit, '4');
  assert.equal(isGrowing(idDigit), false);
});

test('decorative digits are unique, shuffled and always include the saved digit', () => {
  let n = 0;
  const f = fixture(false, () => (n++ * 47 % 101) / 101);
  const positions = new Set(), previews = new Set();
  for (let i = 0; i < 50; i++) {
    const required = String(i % 10);
    const digits = Array.from(f.displayDigits(required));
    assert.equal(digits.length, 6);
    assert.equal(new Set(digits).size, 6);
    assert(digits.every(digit => typeof digit === 'string' && /^[0-9]$/.test(digit)));
    assert(digits.includes(required));
    assert.notEqual(digits.join(''), [...digits].sort().join(''));
    if (required === '0') positions.add(digits.indexOf('0'));
    previews.add(f.displayDigits().join(''));
  }
  assert(positions.size > 1);
  assert(previews.size > 1);
  // Exercise nonascending fallback and insertion of a missing result.
  const fixed = fixture(false, () => .99999);
  assert(fixed.displayDigits('9').includes('9'));
  const full = Array.from(fixed.displayDigits('', 10));
  assert.notEqual(full.join(''), '0123456789');
  assert.equal(full.sort().join(''), '0123456789');
  assert(fixture(false, () => 0).displayDigits(0).includes('0'));
});

test('wide candidate sets keep every possible landing plus a decorative digit when available', () => {
  const {displayDigits} = fixture(false, () => 0.95);
  for (const required of ['0134579', '0123456789']) {
    const digits = Array.from(displayDigits([...required]));
    assert.equal(digits.length, Math.min(10, required.length + 1));
    assert.equal(new Set(digits).size, digits.length);
    assert([...required].every(digit => digits.includes(digit)));
    assert(digits.every(digit => /^[0-9]$/.test(digit)));
    assert.notEqual(digits.join(''), [...digits].sort().join(''));
  }
});

test('all strips roll together and settle in shuffled order between their neighbours', () => {
  const f = fixture(), id = '0926809';
  let completed = 0;
  f.draw.play(id, () => completed++);
  assert.equal(f.active(), 7);
  assert.equal(f.centerGlyphs(), '???????');
  f.at(550);
  assert.ok(f.positions().every(row => row > 0));
  for (let i = 0; i < 7; i++) {
    f.at(stops[i] - 100);
    const before = f.positions();
    assert.equal(f.active(), 7 - i);
    f.at(stops[i]);
    const after = f.positions();
    for (const index of order.slice(0, i)) assert.equal(after[index], before[index]);
    for (const index of order.slice(i + 1)) assert.ok(forwardTravel(before[index], after[index]) > 0);
    const index = order[i], target = Number(id[index]);
    assert.equal(after[index], target);
    assert.equal(f.triplet(index), [(target + 9) % 10, target, (target + 1) % 10].join(''));
    assert.equal(f.active(), 6 - i);
    assert.equal(completed, i === 6 ? 1 : 0);
  }
  const locks = f.events.filter(e => e.phase === 'stop');
  assert.deepEqual(locks.map(e => e.index), order);
  assert.deepEqual(locks.map(e => e.stopIndex), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(f.steps.map(step => step.index), order);
  assert.deepEqual(f.steps.map(step => step.digit), order.map(index => Number(id[index])));
  assert.equal(f.positions().join(''), id);
  assert.equal(f.frames.size, 0);
});

test('question marks roll away on the same strips as the first digits', () => {
  const f = fixture();
  const transforms = () => f.strips.map(strip => strip.style.transform);
  const resting = transforms();
  assert.equal(f.centerGlyphs(), '???????');
  f.draw.pending();
  assert.equal(f.centerGlyphs(), '???????');
  f.draw.play('0926809');
  f.at(0);
  assert.deepEqual(transforms(), resting);
  let previous = f.positions();
  for (const time of [16, 48, 80, 120]) {
    f.at(time);
    const positions = f.positions();
    assert.ok(positions.every((row, index) => row > previous[index] && row < 0));
    previous = positions;
  }
  assert.equal(f.centerGlyphs(), '???????');
  f.at(550);
  assert.match(f.centerGlyphs(), /^\d{7}$/);
});

test('the highlight follows the newest stopped reel and survives the final winner render', () => {
  const f = fixture(), id = '0926809';
  f.draw.play(id, () => f.draw.show(id));
  f.at(stops[0] - 1);
  assert.deepEqual(f.highlighted(), []);
  for (const [step, time] of stops.entries()) {
    f.at(time);
    assert.deepEqual(f.highlighted(), [order[step]]);
  }
  f.draw.show('7654321');
  assert.deepEqual(f.highlighted(), []);
  f.draw.play(id);
  f.at(stops.at(-1) + stops[3]);
  assert.deepEqual(f.highlighted(), [order[3]]);
  f.draw.reset();
  assert.deepEqual(f.highlighted(), []);
});

test('immediate results leave all reels evenly styled', () => {
  const f = fixture(true);
  f.draw.play('0926809');
  assert.deepEqual(f.highlighted(), []);
  assert.equal(f.centerGlyphs(), '0926809');
});

test('the selected duration sets the last reel stop while retaining all seven shuffled stops', () => {
  for (const duration of [3000, 7000, 8000, 15000, 30000]) {
    const f = fixture();
    let complete = false;
    f.draw.play('0926809', () => { complete = true; }, duration);
    for (let elapsed = 0; elapsed < duration; elapsed += 10) f.at(elapsed);
    assert.equal(f.active(), 1);
    assert.equal(complete, false);
    f.at(duration);
    assert.equal(f.active(), 0);
    assert.deepEqual(f.events.filter(event => event.phase === 'stop').map(event => event.index), order);
    assert.equal(f.centerGlyphs(), '0926809');
    assert.equal(complete, true);
  }
});

test('different reveals separate the two pairs at the edges', () => {
  let seed = 42;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const observed = new Set();
  for (let draw = 0; draw < 32; draw++) {
    const f = fixture(false, random);
    f.draw.play('0926809');
    let elapsed = 0;
    f.at(elapsed);
    for (let step = 0; step < 7; step++) {
      const interval = f.steps.at(-1).duration;
      assert.ok(interval > 0);
      elapsed += interval;
      f.at(elapsed);
    }
    const indices = f.events.filter(event => event.phase === 'stop').map(event => event.index);
    assert.deepEqual([...indices].sort(), [0, 1, 2, 3, 4, 5, 6]);
    assert.ok(Math.abs(indices.indexOf(0) - indices.indexOf(1)) > 1);
    assert.ok(Math.abs(indices.indexOf(5) - indices.indexOf(6)) > 1);
    observed.add(indices.join(''));
    assert.equal(f.positions().join(''), '0926809');
  }
  assert.ok(observed.size > 1);
});

test('each strip eases in and slows into its target', () => {
  stops.forEach((stop, step) => {
    const i = order[step], f = fixture();
    f.draw.play('0926809');
    const travel = time => {
      f.at(time); const from = f.positions()[i];
      f.at(time + 100); return forwardTravel(from, f.positions()[i]);
    };
    const launch = travel(0), cruise = travel(1000);
    const brake = travel(stop - 1000), approach = travel(stop - 500), settle = travel(stop - 100);
    assert.ok(launch > 0 && launch < cruise && cruise > brake);
    assert.ok(brake > approach && approach > settle && settle > 0);
  });
});

test('later reels cruise through another one to two turns after the previous lock', () => {
  const f = fixture();
  f.draw.play('0926809');
  for (let i = 1; i < stops.length; i++) {
    const brakeStart = stops[i] - (i === 6 ? 1900 : 1400);
    const cruiseTime = brakeStart - stops[i - 1];
    assert.ok(cruiseTime >= 800 && cruiseTime < 1600);
    f.at(stops[i - 1]);
    const index = order[i];
    let position = f.positions()[index];
    for (let elapsed = 80; elapsed <= cruiseTime; elapsed += 80) {
      f.at(stops[i - 1] + elapsed);
      const next = f.positions()[index];
      assert.ok(Math.abs(forwardTravel(position, next) - 1) < 1e-8);
      position = next;
    }
  }
});

test('reset cancels callbacks, resets every strip, and allows the same draw to replay', () => {
  const f = fixture();
  let finished = 0;
  f.draw.play('0000042', () => finished++);
  f.at(4000);
  assert.equal(f.draw.play('0000042'), true);
  assert.equal(f.draw.play('0000001'), false);
  assert.equal(f.frames.size, 1);
  f.draw.reset();
  f.at(60000);
  assert.equal(finished, 0);
  assert.equal(f.centerGlyphs(), '???????');
  f.draw.play('0000042', () => finished++);
  f.at(120000);
  assert.equal(finished, 1);
  assert.equal(f.positions().map(r => r % 10).join(''), '0000042');
  assert.equal(f.steps.at(-1).index, order.at(-1));
  assert.equal(f.steps.at(-1).digit, Number("0000042"[order.at(-1)]));
  assert.equal(f.steps.at(-1).duration, 0);
});

test('reduced motion and saved winners display the exact ID immediately', () => {
  const f = fixture(true);
  let called = false;
  f.draw.play('42', () => { called = true; });
  assert.ok(called);
  assert.equal(f.frames.size, 0);
  assert.equal(f.positions().join(''), '0000042');
  assert.equal(f.steps.length, 1);
  assert.equal(f.steps[0].digit, 2);
  assert.equal(f.triplet(0), '901');
  assert.equal(f.draw.show('9999999'), true);
  assert.equal(f.triplet(6), '890');
  assert.equal(f.draw.show('invalid'), false);
});
