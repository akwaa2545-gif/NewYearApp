const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(reduced = true) {
  const parts = new Map();
  const makeElement = () => ({
    children:[], style:{}, attrs:{}, classes:new Set(),
    get classList() {
      const classes = this.classes;
      return {add:name => classes.add(name), remove:name => classes.delete(name),
        toggle:(name, on) => on ? classes.add(name) : classes.delete(name)};
    },
    querySelector(selector) {
      if (!parts.has(selector)) parts.set(selector, makeElement());
      return parts.get(selector);
    },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    animate() { return {finished:Promise.resolve(), cancel() {}}; }
  });
  const context = {window:{matchMedia:() => ({matches:reduced})}, document:{createElementNS:makeElement},
    cancelAnimationFrame() {}};
  for (const script of ['digit-draw','plinko-board']) {
    vm.runInNewContext(fs.readFileSync('static/' + script + '.js', 'utf8'), context);
  }
  const board = context.window.EventDeskPlinkoBoard.create(makeElement(), {quick:true});
  const load = round => board.render([{digit:'8'}], {round});
  const release = round => board.play('8', {round});
  function check(remaining, chamberSize) {
    const visible = parts.get('.plinko-launcher-balls').children.filter(ball => ball.attrs.visibility === 'visible');
    assert.equal(visible.length, remaining);
    assert.equal(parts.get('.plinko-launcher-count').textContent, remaining + '/7');
    const chamber = visible.map(ball => {
      const match = ball.style.transform.match(/translate\(([\d.]+)px,([\d.]+)px\)/);
      return {x:Number(match[1]), y:Number(match[2]), radius:Number(ball.children[0].attrs.r)};
    }).filter(ball => ball.x < 402);
    assert.equal(chamber.length, chamberSize);
    if (chamber.length) assert.deepEqual([chamber[0].x, chamber[0].y], [350,194]);
    for (const [index, a] of chamber.entries()) {
      assert.ok(Math.hypot(a.x - 350, a.y - 177) + a.radius <= 46, 'Fits inside the glass chamber');
      for (const b of chamber.slice(index + 1)) {
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius, 'Balls have separate seats');
      }
    }
  }
  return {load, release, check, feeding:() => parts.get('.plinko-launcher').classes.has('is-feeding')};
}

test('Plinko loads two, two and three distinct balls, releasing one at a time from the same outlet', async () => {
  const f = fixture();
  for (const [round, chamber] of [2,1,2,1,3,2,1].entries()) {
    await f.load(round);
    f.check(7 - round, chamber);
    await f.release(round);
    f.check(6 - round, chamber - 1);
  }
  await f.load(7);
  f.check(0,0);
});

test('Plinko restores the remaining seats mid-turn and only opens the feeder at new turn boundaries', async () => {
  const f = fixture(false);
  await f.load(1);
  for (let round = 2; round <= 7; round++) {
    const ready = f.load(round);
    assert.equal(f.feeding(), round === 2 || round === 4);
    await ready;
    assert.equal(f.feeding(), false);
    const fresh = fixture();
    await fresh.load(round);
    fresh.check(7 - round, [2,1,3,2,1,0][round - 2]);
  }
});
