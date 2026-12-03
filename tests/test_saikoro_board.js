const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(reduced = false) {
  const make = tag => ({
    tag, attrs:{}, dataset:{}, children:[],
    setAttribute(k,v) { this.attrs[k] = String(v); },
    append(n) { this.children.push(n); },
    replaceChildren(...children) { this.children = children; }
  });
  const host = make('div'), queue = new Map();
  let now = 0, ticket = 0;
  const context = {
    window:{}, document:{createElementNS:(_, tag) => make(tag)}, performance:{now:() => now},
    requestAnimationFrame(callback) { queue.set(++ticket,callback); return ticket; },
    cancelAnimationFrame(id) { queue.delete(id); }
  };
  vm.runInNewContext(fs.readFileSync('static/saikoro-board.js','utf8'),context);
  const board = context.window.EventDeskSaikoroBoard.create(host, {matches:reduced});
  const bodies = host.children[0].children.filter(n => n.attrs['data-saikoro-die'] !== undefined);
  function at(time) {
    now = time;
    const work = Array.from(queue.values()); queue.clear();
    work.forEach(callback => callback(now));
  }
  function visible(body) { return body.children.filter(g => g.attrs.visibility === 'visible'); }
  function geometry(body) { return visible(body).map(g => g.children[0].attrs.points).join(';'); }
  function bounds(body) {
    const points = visible(body).flatMap(g => g.children[0].attrs.points.split(' ').map(p => p.split(',').map(Number)));
    return {top:Math.min(...points.map(p=>p[1])),bottom:Math.max(...points.map(p=>p[1])),
      left:Math.min(...points.map(p=>p[0])),right:Math.max(...points.map(p=>p[0]))};
  }
  function checkLanded(body,digit) {
    assert.equal(body.dataset.topDigit,digit);
    assert.equal(body.children.length,10);
    const top = visible(body).find(g => g.attrs['data-face-digit'] === digit);
    assert.ok(top,'The saved digit is on a visible face');
    const corners = top.children[0].attrs.points.split(' ');
    assert.equal(new Set(corners).size,4,'The physical result face is a kite');
    const mark = top.children[3];
    assert.equal(mark.children[0].textContent,digit);
    const [a,b,c,d] = mark.attrs.transform.slice(7,-1).split(' ').map(Number);
    assert.ok(a > 0 && d > 0,'Result numeral is upright');
    assert.ok(Math.abs(Math.atan2(b,a))<.15,'Result numeral faces the audience');
    assert.ok(Math.abs(Math.hypot(b,d)/Math.hypot(a,c)-Math.sin(.72))<.001,'The result face is horizontally flat on the tray');
  }
  return {board,host,bodies,at,bounds,geometry,checkLanded};
}

test('Saikoro lands every saved digit on an upright physical D10 face, including zero and repeated results', async () => {
  const f = fixture(true);
  for (const digit of '0123456789') {
    await f.board.play([digit,digit]);
    const visible=f.bodies.filter(body=>body.attrs.visibility==='visible');
    assert.equal(visible.length,2);
    for (const body of visible) f.checkLanded(body,digit);
    const [left,right]=visible.map(f.bounds);
    assert.ok(left.right < right.left);
    assert.equal(f.host.dataset.restingDigits,digit+digit);
    await f.board.play([digit,digit,digit]);
    for (const body of f.bodies) f.checkLanded(body,digit);
    assert.equal(f.host.dataset.restingDigits,digit.repeat(3));
  }
  f.board.setRestingDigits(['0']);
  f.checkLanded(f.bodies[1],'0');
  assert.equal(f.bodies[0].attrs.visibility,'hidden');
  assert.equal(f.bodies[2].attrs.visibility,'hidden');
  const single=f.bounds(f.bodies[1]);
  assert.ok(Math.abs((single.right+single.left)/2-300)<12,'The final single die is centered on the tray');
});

test('Saikoro dice rise, tumble over multiple axes, bounce, and settle once on the two supplied digits', async () => {
  const f = fixture();
  const ready=f.bodies.map(f.bounds), impacts=[];
  const contact=f.host.children[0].children.flatMap(n=>n.children).find(n=>n.attrs['data-floor-impact']==='0');
  let floorHighlights=0;
  const movement=f.board.play(['9','0'],{onImpact:impact=>impacts.push(impact)});
  assert.strictEqual(movement,f.board.play(['7','1']));
  assert.equal(f.host.dataset.restingDigits,'');
  const orientations=new Set();
  // A sequence of frame times is enough to exercise the actual projector animation.
  for (let ms=16;ms<2000;ms+=16) {
    f.at(ms);
    const b=f.bounds(f.bodies[0]);
    assert.ok(b.top >= 0 && b.bottom <=324 && b.left >=0 && b.right<=600);
    if (ms===384) assert.ok(b.bottom < ready[0].bottom-20,'The die has left the surface');
    if (Number(contact.attrs.opacity)>0) {
      assert.ok(impacts.includes(0),'Floor glint begins at first contact');
      floorHighlights++;
    }
    if (ms<1500) { assert.equal(f.host.dataset.rolling,'true'); orientations.add(f.geometry(f.bodies[0])); }
  }
  assert.ok(orientations.size>80);
  assert.ok(floorHighlights>=9 && floorHighlights<=12,'The floor glint lasts about 170 ms');
  assert.equal(Number(contact.attrs.opacity),0);
  assert.equal(await movement,true);
  assert.deepEqual(impacts.sort(),[0,0,1,1,2,2,3,3]);
  assert.equal(f.host.dataset.rolling,'false');
  assert.equal(f.host.dataset.restingDigits,'90');
  f.checkLanded(f.bodies[0],'9'); f.checkLanded(f.bodies[2],'0');
  const stopped=f.geometry(f.bodies[0]);
  f.at(3000);
  assert.equal(f.geometry(f.bodies[0]),stopped);
});

test('Saikoro cancels a dismissed roll and restores saved digits without replaying it', async () => {
  const f=fixture();
  const first=f.board.play(['6']);
  f.at(200);
  f.board.reset();
  assert.equal(await first,false);
  f.board.setRestingDigits(['0','8']);
  f.at(3000);
  assert.equal(f.host.dataset.restingDigits,'08');
  f.checkLanded(f.bodies[0],'0'); f.checkLanded(f.bodies[2],'8');
  assert.throws(()=>f.board.play(['12']),/saved dice digits/);
});

test('Saikoro prepares a third die, rolls all three simultaneously in separate lanes and restores leading zeroes', async () => {
  const f=fixture();
  const independent=()=>{
    const boxes=f.bodies.map(f.bounds);
    for(const box of boxes) assert.ok(box.left>=0 && box.right<=600 && box.top>=0 && box.bottom<=324);
    assert.ok(boxes[0].right+4<boxes[1].left && boxes[1].right+4<boxes[2].left,'All painted silhouettes stay in separate lanes');
  };
  f.board.setRestingDigits(['7','8']);
  f.board.prepareRoll(3);
  for(let ms=16;ms<=320;ms+=16){
    f.at(ms); f.board.prepareRoll(3); independent();
  }
  assert.equal(f.host.dataset.restingDigits,'78');
  f.checkLanded(f.bodies[0],'7'); f.checkLanded(f.bodies[2],'8');
  assert.equal(f.bodies[1].dataset.topDigit,undefined);
  let impacts=0;
  const rest=f.bodies.map(f.bounds);
  const roll=f.board.play(['0','9','0'],{onImpact:()=>{impacts++;}});
  assert.strictEqual(roll,f.board.play(['2','2','2']));
  for(let ms=336;ms<=2200;ms+=16){
    f.at(ms); independent();
    if(ms===704) f.bodies.forEach((body,i)=>assert.ok(f.bounds(body).bottom<rest[i].bottom-20));
  }
  assert.equal(await roll,true);
  assert.equal(impacts,12);
  assert.equal(f.host.dataset.restingDigits,'090');
  [...'090'].forEach((digit,i)=>f.checkLanded(f.bodies[i],digit));
  f.board.reset();
  f.board.setRestingDigits(['0','0','7']);
  [...'007'].forEach((digit,i)=>f.checkLanded(f.bodies[i],digit));
  independent();
});

test('Saikoro can roll during preparation, cancel a triple, and prepare the legacy single die', async () => {
  const f=fixture();
  f.board.setRestingDigits(['3','4']); f.board.prepareRoll(3); f.at(64);
  const roll=f.board.play(['1','1','1']); f.at(180);
  f.board.reset(); f.at(3000);
  assert.equal(await roll,false);
  assert.equal(f.host.dataset.restingDigits,'');
  assert.equal(f.bodies[1].attrs.visibility,'hidden');
  f.board.setRestingDigits(['9','3']); f.board.prepareRoll(1); f.at(3400);
  assert.deepEqual(f.bodies.map(b=>b.attrs.visibility),['hidden','visible','hidden']);
  assert.equal(f.host.dataset.restingDigits,'93');
  assert.throws(()=>f.board.play(['0','0','0','0']),/saved dice digits/);
});
