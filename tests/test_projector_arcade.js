const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('the live wheel gives each candidate the same angular share, including tiny and fixed sectors', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync('static/weighted-wheel.js','utf8'), {window});
  for (const counts of [[7],[1,2,7],[2000,1,1],Array(10).fill(3)]) {
    const slots = counts.map((count,i) => ({digit:'5210437698'[i],count}));
    const sectors = window.EventDeskWeightedWheel.sectors(slots);
    assert.deepEqual(Array.from(sectors, sector => sector.digit), slots.map(slot => slot.digit));
    let end = 0;
    for (const s of sectors) {
      assert.equal(s.start,end);
      assert.ok(Math.abs((s.end-s.start)/360 - 1 / slots.length) < 1e-12);
      assert.ok(s.start < s.middle && s.middle < s.end);
      end = s.end;
    }
    assert.equal(end,360);
  }
});

test('the live wheel takes a sustained braking pass before revealing the saved sector', async () => {
  const animations = [];
  function surface() {
    return {
      style:{}, dataset:{}, children:[], attrs:{}, classList:{add(){}, remove(){}},
      setAttribute(k,v){ this.attrs[k]=v; },
      append(...nodes){ this.children.push(...nodes); },
      replaceChildren(...nodes){ this.children=nodes; },
      querySelector(selector){ return this.children.find(node=>selector.includes('"'+node.attrs['data-wheel-digit']+'"')); },
      animate(frames,timing){
        let finish;
        const finished = new Promise(resolve=>{finish=resolve;});
        const animation = {frames,timing,finished,finish,cancel(){}};
        animations.push(animation);
        return animation;
      }
    };
  }
  const dial=surface(), window={};
  vm.runInNewContext(fs.readFileSync('static/weighted-wheel.js','utf8'), {
    window,document:{createElementNS:surface,getElementById:surface},
    requestAnimationFrame:()=>1, cancelAnimationFrame(){}
  });
  const wheel=window.EventDeskWeightedWheel.create(dial,{matches:false});
  wheel.render(['9','0','2'].map(digit=>({digit})));
  const play=wheel.play('0',{forced:false});
  const [rotor,...labels]=animations;
  assert.ok(rotor.timing.duration>=3500);
  assert.deepEqual(labels.map(label=>label.timing),[rotor.timing,rotor.timing,rotor.timing]);
  const angle=Number(rotor.frames.at(-1).transform.match(/[\d.]+/)[0]);
  assert.equal(angle%360,180,'Middle of the saved 0 sector finishes under the pointer');
  const target=dial.children[1].children[1].children[1];
  assert.equal(target.dataset.plinkoDigit,undefined);
  rotor.finish();
  assert.strictEqual(await play,target);
  assert.equal(target.dataset.plinkoDigit,'0');
});

function cabinet() {
  function surface() {
    return {style:{}, animate(frames) {
      this.frames = frames;
      return {cancel() {}};
    }};
  }
  const wheel = surface(), digit = surface(), leaves = [surface(), surface()];
  const host = {dataset:{}, removeAttribute() {}, querySelectorAll:() => leaves,
    querySelector:selector => selector === '.wheel-dial' ? wheel : digit};
  const window = {};
  vm.runInNewContext(fs.readFileSync('static/projector-arcade.js', 'utf8'), {window});
  return {game:window.EventDeskArcade.create(host, {matches:false}), wheel, digit, leaves};
}
test('each wheel sector lands under the pointer on the supplied digit across consecutive spins', () => {
  const {game, wheel} = cabinet();
  game.select('lucky_wheel', 32);
  for (const digit of [9,0,2,5,1,8,7,3,4,6,0]) {
    game.step({index:0, digit, duration:2400});
    const angle = Number(wheel.style.transform.match(/[0-9]+/)[0]);
    assert.equal((360 - angle % 360) % 360, digit * 36);
    assert.equal(wheel.frames.at(-1).transform, wheel.style.transform);
  }
});
test('the lit door reveals the supplied digit and switching draws clears the result', () => {
  const {game, digit, leaves} = cabinet();
  game.select('lucky_doors', 11);
  for (const n of [0,7,4,3]) {
    game.step({index:1, digit:n, duration:2400});
    assert.equal(digit.textContent, String(n));
    assert.equal(digit.frames[0].opacity, 0);
    assert.match(leaves[n % 2].frames.at(-1).transform, /79deg/);
    assert.match(leaves[1 - n % 2].frames.at(-1).transform, /\(0deg\)/);
  }
  game.select('', 12);
  assert.equal(digit.textContent, '');
});
