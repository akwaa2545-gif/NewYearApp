const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(reduced=false) {
  const make = tag => ({
    tag,attrs:{},dataset:{},children:[],setAttribute(k,v){this.attrs[k]=String(v);},
    append(n){this.children.push(n);},replaceChildren(...ns){this.children=ns;}
  });
  const host=make('div'), queue=new Map();
  let now=0, ticket=0;
  const env={window:{},document:{createElementNS:(_,tag)=>make(tag)},performance:{now:()=>now},
    requestAnimationFrame(fn){queue.set(++ticket,fn);return ticket;},cancelAnimationFrame(id){queue.delete(id);}};
  for (const script of ['digit-draw','lucky-spin-board']) {
    vm.runInNewContext(fs.readFileSync('static/'+script+'.js','utf8'),env);
  }
  const board=env.window.EventDeskLuckySpinBoard.create(host,{matches:reduced});
  const reels=host.children[0].children.filter(n=>n.attrs['data-spin-reel']!==undefined);
  function at(time) {
    now=time;
    const tasks=Array.from(queue.values());queue.clear();tasks.forEach(fn=>fn(time));
  }
  const visible=()=>reels.filter(n=>n.attrs.display!=='none');
  const band=reel=>reel.children.find(child=>child.attrs['clip-path']).children[0];
  const labels=reel=>band(reel).children.map(row=>row.children.find(n=>n.tag==='text').textContent);
  const coordinates=row=>row.attrs.transform.match(/translate\(0 (-?[\d.]+)\) scale\(1 ([\d.]+)\)/).slice(1).map(Number);
  const center=reel=>{
    const rows=band(reel).children.filter(row=>row.attrs.visibility==='visible');
    return rows.reduce((a,b)=>Math.abs(coordinates(a)[0])<Math.abs(coordinates(b)[0])?a:b);
  };
  function read(reel) {
    const row=center(reel);
    assert.deepEqual(coordinates(row),[0,1]);
    assert.equal(reel.dataset.centerDigit,row.children.find(n=>n.tag==='text').textContent);
    return reel.dataset.centerDigit;
  }
  function checkSpacing() {
    let edge=0;
    for (const reel of visible()) {
      const [,x,width]=reel.attrs.transform.match(/translate\(([\d.]+) 161\) scale\(([\d.]+) 1\)/).map(Number);
      assert.ok(x-98*width>=edge && x+101*width<=600,'Reels have separate lanes inside the physical assembly');
      edge=x+101*width;
    }
  }
  return {board,host,at,visible,labels,read,band,center,coordinates,checkSpacing};
}

test('mechanical reels contain all ten labels in shuffled order and center every saved digit', async()=>{
  const f=fixture(true);
  assert.equal(f.visible().length,2,'The standby drum and all of its projected numerals are out of the display tree');
  for (const digit of '0123456789') {
    const stopped=[];
    await f.board.play([digit,digit],{onStop:i=>stopped.push(i)});
    assert.deepEqual(stopped,[0,1]);
    assert.equal(f.host.dataset.restingDigits,digit.repeat(2));
    for(const reel of f.visible()){
      assert.deepEqual([...f.labels(reel)].sort(),[...'0123456789']);
      assert.equal(f.read(reel),digit);
    }
    f.checkSpacing();
  }
  f.board.prepareRoll(3);
  await f.board.play(['0','9','0']);
  assert.deepEqual(f.visible().map(f.read),['0','9','0']);
  f.checkSpacing();
});

test('all three drums accelerate together, brake onto their saved faces and reject another spin',async()=>{
  const f=fixture(),stops=[],ticks=[];
  f.board.setRestingDigits(['2','7']);
  f.board.prepareRoll(3);
  for(let ms=0;ms<=300;ms+=15){f.at(ms);f.checkSpacing();}
  const original=f.visible().map(r=>f.coordinates(f.center(r)));
  const spin=f.board.play(['9','0','7'],{onStop:i=>stops.push(i),onTick:i=>ticks.push(i)});
  assert.strictEqual(f.board.play(['1','1','1']),spin);
  const orders=f.visible().map(f.labels);
  assert.ok(orders.every(order=>order.join('')!=='0123456789'));
  f.at(400);
  f.visible().forEach((r,i)=>assert.notDeepEqual(f.coordinates(f.center(r)),original[i]));
  for(let ms=420;ms<1950;ms+=16){
    f.at(ms);
    assert.deepEqual(f.visible().map(f.labels),orders);
    assert.equal(f.host.dataset.spinning,'true');
    if(ms===820) assert.ok(f.visible().every(r=>f.band(r).attrs.filter.includes('blur')));
  }
  // This spin started at 300ms. All three move for 4.1s before the first detent.
  f.at(4399);
  assert.deepEqual(stops,[]);
  f.at(4400);
  assert.deepEqual(stops,[0]);
  f.at(4799);
  assert.deepEqual(stops,[0]);
  f.at(4800);
  assert.deepEqual(stops,[0,1]);
  const last=f.visible()[2];
  f.at(4960);
  const near=f.coordinates(f.center(last))[0];
  f.at(5030);
  const nearer=f.coordinates(f.center(last))[0];
  f.at(5100);
  const nearest=f.coordinates(f.center(last))[0];
  assert.ok(Math.abs(nearest-nearer)<Math.abs(nearer-near),'The last reel decelerates into its detent');
  f.at(5199);
  assert.deepEqual(stops,[0,1]);
  f.at(5200);
  assert.equal(await spin,true);
  assert.deepEqual(stops,[0,1,2]);
  assert.ok(ticks.length>=5 && ticks.length<36);
  assert.deepEqual(f.visible().map(f.read),['9','0','7']);
  assert.ok(f.visible().every(r=>f.band(r).attrs.filter==='none'));
});

test('a two-reel round takes 4.5 seconds and lands on both saved digits', async()=>{
  const f=fixture(), stops=[];
  const spin=f.board.play(['0','9'],{onStop:i=>stops.push(i)});
  f.at(4099);
  assert.deepEqual(stops,[]);
  f.at(4100);
  assert.deepEqual(stops,[0]);
  f.at(4499);
  assert.equal(f.host.dataset.spinning,'true');
  f.at(4500);
  assert.equal(await spin,true);
  assert.deepEqual(stops,[0,1]);
  assert.deepEqual(f.visible().map(f.read),['0','9']);
});

test('restoring saved rolls plays no animation, preserves leading zeroes and supports the old one-digit remainder',async()=>{
  const f=fixture();
  const abandoned=f.board.play(['7','6']);
  f.at(130);
  f.board.reset(); f.at(250);
  assert.equal(await abandoned,false);
  f.board.setRestingDigits(['0','8']);
  assert.deepEqual(f.visible().map(f.read),['0','8']);
  f.board.prepareRoll(3); f.at(300);
  const retry=f.board.play(['9','0','0']);
  f.at(350);f.checkSpacing();
  f.board.reset();
  assert.equal(await retry,false);
  f.board.setRestingDigits(['9','0','0']);f.at(6200);
  assert.deepEqual(f.visible().map(f.read),['9','0','0']);
  f.board.setRestingDigits(['1']);
  assert.deepEqual(f.visible().map(f.read),['1']);
  assert.throws(()=>f.board.play(['10']),/saved reel digits/);
});
