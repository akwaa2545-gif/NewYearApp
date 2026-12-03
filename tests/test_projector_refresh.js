const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

function fixture({includeStorage = true, reducedMotion = true, audio, createPlinkoStage} = {}) {
  const nodes = new Map(), requests = [];
  const entries = new Map();
  const localStorage = {get length() { return entries.size; }, key:index => [...entries.keys()][index] ?? null,
    getItem:key => entries.get(key) ?? null, setItem:(key, value) => entries.set(key, value), removeItem:key => entries.delete(key)};
  function element(id = '') {
    const attributes = new Map(), classes = new Set();
    return {id, children:[], dataset:{}, style:{setProperty() {}}, hidden:false, listeners:{},
      complete:id === 'img', naturalWidth:id === 'img' ? 100 : 0,
      classList:{add:(...names) => names.forEach(name => classes.add(name)), remove:(...names) => names.forEach(name => classes.delete(name)),
        contains:name => classes.has(name),
        toggle(name, force) { if (force ?? !classes.has(name)) classes.add(name); else classes.delete(name); }},
      addEventListener(name, callback) { this.listeners[name] = callback; }, setAttribute:(name, value) => attributes.set(name, value),
      getAttribute:name => attributes.get(name) ?? null, removeAttribute:name => attributes.delete(name),
      hasAttribute:name => attributes.has(name),
      set src(value) { attributes.set('src', value); }, get src() { return attributes.get('src'); },
      replaceWith(next) { nodes.set(this.id, next); },
      append(...items) { for (const item of items) { this.children.push(item); item.parentElement = this; } },
      remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); },
      replaceChildren(...items) { this.children = []; this.append(...items); },
      get firstElementChild() { return this.children[0] || null; },
      querySelector() { return this.children[0] ||= element(); },
      get childElementCount() { return this.children.length; },
    };
  }
  const node = id => {
    if (id === 'prizePlaqueLayer' || id === 'posterPrizePlaque') return {content:{cloneNode:() => element('svg')}};
    if (id === 'mysteryPrizeLayer') return {content:{cloneNode:() => element('mystery-svg')}};
    if (id === 'posterGiftLaurels') return {content:{cloneNode:() => element('laurel-svg')}};
    if (id === 'posterPrizeBase') return {content:{cloneNode:() => element('base-svg')}};
    for (const group of nodes.get('prizeTrack')?.children || []) {
      for (const part of group.children) {
        if (part.id === id) return part;
        if (part.firstElementChild?.id === id) return part.firstElementChild;
      }
    }
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  const context = vm.createContext({document:{getElementById:node, createElement:element,
    createElementNS:(_namespace, tag) => element(tag), body:element(), addEventListener() {}}, window:{addEventListener() {}, crypto:webcrypto, TextEncoder, localStorage},
    location:{search:''}, URLSearchParams, matchMedia:() => ({matches:reducedMotion}),
    localStorage, setInterval() {}, clearInterval() {}, clearTimeout() {}, setTimeout() { return 1; },
    fetch:async path => { requests.push(path); return {ok:true, status:200, json:async () => ({items:[]})}; },
  });
  const run = code => vm.runInContext(code, context);
  if (audio) context.window.EventDeskProjectorAudio = {create:() => audio};
  if (createPlinkoStage) {
    context.window.EventDeskPlinkoStage = {create:createPlinkoStage};
  }
  if (includeStorage) run(fs.readFileSync('static/storage-status.js', 'utf8'));
  run(fs.readFileSync('static/digit-draw.js', 'utf8'));
  run(fs.readFileSync('static/projector-energy.js', 'utf8'));
  run(fs.readFileSync('static/projector.js', 'utf8').replace(/\ninitialize\(\);\s*$/, '\n'));
  run("projectorReady = true; projectorCsrf = 'fixture-csrf'; projectorActivity = {isActive:() => true, touch() {}};");
  const state = extra => ({sequence:1, phase:'waiting', eligible:10, event_name:'Test event',
    server_time:'2026-11-18T00:00:00Z', prize:'', winner:null,
    prizes:[{id:1, name:'Prize one', quantity:2, has_image:true,
      winners:[{employee_id:'0000001', name:'First'}, {employee_id:'0000002', name:'Second'}]}], ...extra});
  return {node, requests, context, run, state, entries,
    render:value => run(`render(${JSON.stringify(value)})`),
    async settle() { for (let index = 0; index < 20; index++) await Promise.resolve(); },
  };
}

function visibleDigit(cell) {
  const strip = cell.children[0].children[0];
  const row = Math.round(-parseFloat(strip.style.transform.slice(11)) / 100);
  return strip.children[row].textContent;
}

// Drive only the scoreboard reading holds. Keep the fixture's fanfare and navigation timers independent.
function landedHolds(f) {
  const timers = [], originalTimeout = f.context.setTimeout;
  f.context.setTimeout = (callback, delay, ...args) => {
    if (delay !== 850 && delay !== 350) return originalTimeout(callback, delay, ...args);
    timers.push({callback, delay});
    return timers.length;
  };
  return async expectedGroups => {
    await f.settle();
    const groups = [];
    while (timers.length) {
      const {callback, delay} = timers.shift();
      if (delay === 850) groups.push(f.node('plinkoResultDigit').dataset.landed);
      callback();
      await f.settle();
    }
    if (expectedGroups) assert.deepEqual(groups, expectedGroups);
  };
}

test('the projector finishes seven mechanical reels before showing an announced winner', async () => {
  const f = fixture({reducedMotion:false});
  let clock = 0, tick;
  f.context.performance = {now:() => clock};
  f.context.cancelAnimationFrame = () => {};
  f.context.requestAnimationFrame = callback => { tick = callback; return 1; };
  const advance = time => { clock = time; tick(time); };
  const winner = {employee_id:'2606801', name:'Test guest', department:'Operations'};
  const state = {sequence:2, prize:'Prize one', draw_employee_id:winner.employee_id};
  f.render(f.state());
  f.render(f.state({...state, phase:'spinning'}));
  const digits = f.node('projectorDigits').children;
  const finishLanded = landedHolds(f);
  advance(5000);
  await f.settle();
  assert.equal(visibleDigit(digits[0]), '2');
  assert.equal(digits[0].classList.contains('is-locked'), false);
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '2');
  assert.equal(f.node('plinkoId').getAttribute('aria-label'), 'Employee ID');
  await finishLanded(['2']);
  assert.equal(digits[0].classList.contains('is-locked'), true);
  assert.equal(f.node('plinkoId').getAttribute('aria-label'), 'Employee ID 2');
  f.render(f.state({...state, phase:'winner_announced', winner}));
  advance(21279);
  assert.equal(f.node('repeatProjectorDraw').hidden, true);
  assert.equal(f.node('projectorDrawWinnerName').hidden, true);
  assert.equal(f.node('projectorWinnerMeta').hidden, true);
  assert.equal(f.node('drawStage').classList.contains('is-revealed'), false);
  advance(21280);
  assert.equal(f.node('projectorDrawWinnerName').hidden, true);
  await finishLanded(['26', '0', '06', '8', '80', '801']);
  assert.equal(f.node('standardScoreboard').hidden, true);
  assert.equal(f.node('drawScoreboardPanel').parentElement, f.node('plinkoStage'));
  assert.equal(digits.map(visibleDigit).join(''), winner.employee_id);
  assert.equal(f.node('projectorDrawWinnerName').hidden, false);
  assert.equal(f.node('drawStage').classList.contains('is-revealed'), true);
  assert.equal(f.node('projectorDrawWinnerName').textContent, winner.name);
  assert.equal(f.node('repeatProjectorDraw').hidden, false);
  assert.equal(f.node('projectorWinnerMeta').hidden, false);
  assert.equal(f.node('projectorWinnerMeta').textContent, winner.department);
});

test('standard reels use the saved positional digits throughout legacy and leading-zero reveals', () => {
  const pool = ['0100042', '1600130', '2205529', '9700137', '9800128'];
  const options = Array.from({length:7}, (_, i) => [...new Set(pool.map(id => id[i]))]);
  for (const id of pool) {
    const f = fixture({reducedMotion:false});
    f.run('Math.random = () => 0.23');
    let frame;
    f.context.performance = {now:() => 0};
    f.context.requestAnimationFrame = callback => { frame = callback; return 1; };
    f.context.cancelAnimationFrame = () => {};
    f.render(f.state());
    const state = f.state({sequence:2, prize:'Prize one', phase:'spinning',
      draw_employee_id:id, draw_digit_options:options});
    f.render(state);
    const cells = f.node('projectorDigits').children;
    const readOrders = () => cells.map(cell => cell.children[0].children[0].children
      .slice(1, 11).map(label => label.textContent).join(''));
    const expected = options.map(valid => f.context.window.EventDeskDigitDraw.displayDigits(valid, 10).join(''));
    assert.deepEqual(readOrders(), expected, 'Each strip uses its own saved positional options');
    for (const labels of expected) {
      assert.equal([...labels].sort().join(''), '0123456789');
      assert.notEqual(labels, '0123456789');
    }
    frame(5000);
    f.render({...state, phase:'winner_announced', winner:{employee_id:id, name:'Synthetic guest'}});
    assert.deepEqual(readOrders(), expected, 'An incoming winner snapshot preserves the spinning labels');
    frame(60000);
    assert.equal(cells.map(visibleDigit).join(''), id);
    assert.deepEqual(readOrders(), expected);
  }
});

function holdShowcaseEntry(f, button) {
  button.animate = () => {};
  f.run(`animatePosterEntry = button => {
    posterMotion = {animations:[]};
    button.classList.add('is-selected');
    byId('posterPrizes').classList.add('is-selecting');
    window.finishShowcaseEntry = () => {
      if (!posterMotion) return;
      clearPosterSelection();
      renderView();
    };
  }`);
}

test('projector card selection reveals the reels after the prize settles and ignores a second click', () => {
  const f = fixture({reducedMotion:false});
  const state = f.state();
  state.prizes.push({id:2, name:'Prize two', quantity:1, has_image:false, winners:[]});
  f.render(state);
  const host = f.node('posterPrizes');
  const first = host.children.find(card => card.title === 'Prize one');
  const second = host.children.find(card => card.title === 'Prize two');
  holdShowcaseEntry(f, first);
  first.listeners.click();
  second.listeners.click();
  assert.equal(first.classList.contains('is-selected'), true);
  assert.equal(host.classList.contains('is-selecting'), true);
  assert.equal(f.node('drawStage').hidden, true);
  assert.equal(f.node('prizeBoard').hidden, false);
  f.run('window.finishShowcaseEntry()');
  assert.equal(f.run('selectedPrizeId'), 1);
  assert.equal(f.node('drawStage').hidden, false);
  assert.equal(host.classList.contains('is-selecting'), false);
});

test('a live staff selection takes precedence over the projector showcase entry', () => {
  const f = fixture({reducedMotion:false});
  const state = f.state();
  state.prizes.push({id:2, name:'Prize two', quantity:1, has_image:false, winners:[]});
  f.render(state);
  const card = f.node('posterPrizes').children[0];
  holdShowcaseEntry(f, card);
  card.listeners.click();
  assert.equal(card.classList.contains('is-selected'), true);
  f.render({...state, sequence:2, phase:'preparing', prize:'Prize two'});
  f.run('window.finishShowcaseEntry()');
  assert.equal(f.run('selectedPrizeId'), 2);
  assert.equal(f.run('localPrizePreviewId'), null);
});

test('projector toolbar advances prizes and returns to the board without clearing staff selection', () => {
  const f = fixture();
  const prizes = [
    {id:2, number:2, name:'Prize two', quantity:1, has_image:false, winners:[]},
    {id:1, number:1, name:'Prize one', quantity:1, has_image:false, winners:[]},
  ];
  f.render(f.state({prizes}));
  assert.equal(f.node('drawNavigation').hidden, true);
  const selected = f.state({sequence:2, phase:'ready_for_next', prize:'Prize two', prizes});
  f.render(selected);
  assert.equal(f.node('drawNavigation').hidden, false);
  assert.equal(f.node('confirmProjectorDraw').disabled, false);
  f.node('prizeNext').listeners.click();
  assert.equal(f.run('selectedPrizeId'), 1);
  assert.equal(f.node('prizeNext').textContent, 'Finish show');
  f.node('prizeNext').listeners.click();
  assert.equal(f.node('prizeBoard').hidden, false);
  assert.equal(f.node('drawNavigation').hidden, true);
  f.render({...selected, eligible:9});
  assert.equal(f.node('prizeBoard').hidden, false);
  assert.equal(f.requests.length, 0);
  f.render({...selected, sequence:3, phase:'preparing'});
  assert.equal(f.node('prizeBoard').hidden, true);
  assert.equal(f.run('selectedPrizeId'), 2);
  f.node('showRewards').listeners.click();
  assert.equal(f.node('prizeBoard').hidden, false);
  f.render({...selected, sequence:3, phase:'spinning', draw_employee_id:'0000001'});
  assert.equal(f.node('drawNavigation').hidden, false);
  assert.equal(f.node('showRewards').disabled, true);
  assert.equal(f.node('confirmProjectorDraw').disabled, true);
  assert.equal(f.node('prizeNext').disabled, true);
});

test('only the MD gift uses Quick Plinko even with the previous three-game map', () => {
  const f = fixture({createPlinkoStage:() => ({show() {}, sync() {}, draw:() => null, busy:() => false})});
  const prizes = [{id:7,name:'Special Gift from MD'},{id:2,name:'Grand Filano 2026'},
    {id:3,name:'iPhone 18 Pro Max'},{id:11,name:'Apple Watch Series 12 GPS'}]
    .map(p => ({...p,quantity:1,has_image:false,winners:[]}));
  f.render(f.state({prizes, plinko_prize_id:7, arcade_game_assignments:{plinko:2,lucky_wheel:3,lucky_doors:7}}));
  for (const prize of prizes) {
    f.run('openPrize(' + prize.id + ')');
    const stage = f.node('presentation');
    assert.equal(stage.classList.contains('is-standard-draw'), prize.id !== 7, prize.name);
    assert.equal(f.node('confirmProjectorDraw').hidden, prize.id === 7, prize.name);
    if (prize.id !== 7) assert.equal(f.node('confirmProjectorDraw').textContent, 'Hold to charge', prize.name);
    f.run('returnToPrizeBoard()');
  }
});

test('an explicit dice prize opens ahead of an older completed game while a live game retains priority', () => {
  let status = 'completed';
  const stage = {busy:() => false, show() {}, sync() {}, draw:() => ({id:'q-old', prize_id:7, status,
    winner:status === 'completed' ? {employee_id:'9700001',name:'Synthetic'} : null})};
  const f = fixture({createPlinkoStage:() => stage});
  const prizes = [{id:7,name:'Special Gift from MD'},{id:2,name:'Grand Filano 2026'}]
    .map(p=>({...p,quantity:1,has_image:false,winners:[]}));
  f.run("staffArcadeRequest = '2'");
  f.render(f.state({prizes,prize:prizes[0].name,plinko_prize_id:7,dice_prize_id:2}));
  assert.equal(f.run('selectedPrizeId'), 2);
  status = 'active';
  f.run('renderView()');
  assert.equal(f.run('selectedPrizeId'), 7);
});

test('Plinko auto-starts once after entry and eligibility, and cancels a dismissed entrance', async () => {
  const f = fixture();
  const timers = new Map(), starts = [];
  let next = 0, eligible = false;
  f.context.setTimeout = callback => { timers.set(++next, callback); return next; };
  f.context.clearTimeout = handle => timers.delete(handle);
  f.context.window.EventDeskPlinkoBoard = {create:() => ({reset() {}, render() {}})};
  f.context.window.EventDeskStorage = {current:() => ({}), prepareOperation:async () => 'test',
    beginRequest() {}, completeOperation:async () => true, update() {}};
  f.context.fetch = async (path, options) => {
    let draw = null;
    if (path === '/api/plinko/start') {
      starts.push(JSON.parse(options.body));
      draw = {id:1, prize_id:7, status:'active', prefix:'', id_length:7, slots:[{digit:'0'}], remaining_count:1};
    }
    return {ok:true, headers:{get:() => null}, json:async () => ({prize_id:7, can_start:eligible, draw})};
  };
  f.run(fs.readFileSync('static/plinko-stage.js', 'utf8'));
  const game = f.run("window.EventDeskPlinkoStage.create({reducedMotion:{matches:true},getCsrf:() => 'test',onChange() {}})");
  const selected = {visible:true, ready:true, selectedId:7, showEmployeeId:true};
  await game.sync();
  game.show(selected);
  game.show({visible:false, ready:false});
  assert.equal(timers.size, 0);
  game.show(selected);
  game.show(selected);
  assert.equal(timers.size, 1);
  [...timers.values()][0]();
  assert.deepEqual(starts, []);
  eligible = true;
  await game.sync();
  game.show(selected);
  game.show(selected);
  await f.settle();
  assert.deepEqual(starts, [{prize_id:7}]);
  assert.equal(f.node('plinkoDrop').disabled, false);
});

test('arcade preview keeps a decorative digit when new check-ins make its old labels eligible', async () => {
  const f = fixture();
  let openStage, shown = [];
  f.context.setTimeout = callback => { openStage = callback; return 1; };
  f.context.document.createElementNS = (_, tag) => f.context.document.createElement(tag);
  f.context.window.EventDeskPlinkoBoard = {create:() => ({
    render(slots) { shown = Array.from(slots, slot => slot.digit); }
  })};
  const slots = digits => Array.from(digits, digit => ({digit}));
  let server = {prize_id:7, can_start:true, slots:slots('0129'), draw:null};
  f.context.fetch = async () => ({ok:true, json:async () => server});
  f.run(fs.readFileSync('static/plinko-stage.js', 'utf8'));
  const game = f.run('window.EventDeskPlinkoStage.create({quick:true,reducedMotion:{matches:true},onChange() {}})');
  await game.sync();
  game.show({visible:true, ready:true, selectedId:7, showEmployeeId:true});
  openStage();
  const eligibleAtStart = [...shown].sort();
  assert.equal(eligibleAtStart.length, 6);
  for (const digit of '0129') assert(eligibleAtStart.includes(digit));
  // Late check-ins now have both of the prefixes that were decorative in the preview.
  server = {prize_id:7, draw:{id:'example', status:'active', round:0, id_length:7,
    prefix:'', slots:slots(eligibleAtStart), remaining_count:6}};
  await game.sync();
  for (const digit of eligibleAtStart) assert(shown.includes(digit));
  assert(shown.some(digit => !eligibleAtStart.includes(digit)), 'At least one digit remains decorative');
  const locked = [...shown];
  await game.sync();
  assert.deepEqual(shown, locked);
});

async function playArcadeDraw(gameName, legacy = false) {
  const f = fixture();
  f.context.setTimeout = callback => { queueMicrotask(callback); return 1; };
  const digits = '0789912', requests = [], landings = [];
  const available = [[{digit:'0'},{digit:'9'}], [{digit:'7'}], [{digit:'8'},{digit:'9'}]];
  const completedSteps = Array.from(digits, (digit, index) => ({
    selected_digit:digit, slots:available[index] || [{digit}], remaining_count:index < 2 ? 2 : 1
  }));
  f.context.sessionStorage = f.context.localStorage;
  f.context.document.createElementNS = (_, tag) => f.context.document.createElement(tag);
  let serverRound = 0, releaseBall, releaseFade, releaseSecond, releaseLast, renderedSlots = [];
  const response = round => ({
    prize_id:7, can_start:false, draw:{
      id:'q-demo', prize_id:7, round, id_length:7, status:round === 7 ? 'completed' : 'active',
      eligible_count:3, remaining_count:round ? 2 : 3, prefix:digits.slice(0, round),
      winner:round === 7 ? {employee_id:digits} : null,
      slots:completedSteps[round]?.slots || [],
      rounds:completedSteps.slice(0, round)
    }
  });
  const playedBoards = [];
  let renders = 0;
  const board = {
    reset() {},
    render(slots) {
      renders++;
      renderedSlots = slots;
      if (landings.length === 1 && !releaseFade) return new Promise(resolve => { releaseFade = resolve; });
    },
    play(digit, {forced}) {
      playedBoards.push(Array.from(renderedSlots, slot => slot.digit));
      landings.push([digit, forced]);
      if (landings.length === 1) return new Promise(resolve => { releaseBall = resolve; });
      if (landings.length === 2) return new Promise(resolve => { releaseSecond = resolve; });
      if (landings.length === 7) return new Promise(resolve => { releaseLast = resolve; });
    }
  };
  f.context.window.EventDeskPlinkoBoard = {create:() => board};
  f.context.wheel = gameName === 'Lucky Wheel' ? board : undefined;
  f.context.window.EventDeskStorage = {current:() => ({}), prepareOperation:async () => 'test',
    beginRequest() {}, completeOperation:async () => true, update() {}};
  f.context.fetch = async (path, options) => {
    if (path === '/api/plinko/drop') {
      const round = JSON.parse(options.body).round;
      requests.push(round);
      serverRound = legacy && round >= 2 ? 7 : round + 1;
    }
    return {ok:true, headers:{get:() => null}, json:async () => response(serverRound)};
  };
  f.run(fs.readFileSync('static/plinko-stage.js', 'utf8'));
  const selected = {visible:true, ready:true, selectedId:7, showEmployeeId:true};
  let game, celebrations = 0;
  f.context.rerender = () => game.show(selected);
  f.context.celebrate = () => { celebrations++; };
  const create = () => f.run("window.EventDeskPlinkoStage.create({quick:true,wheel,reducedMotion:{matches:true},getCsrf:() => 'test',onChange:rerender,onWinner:celebrate})");
  game = create();
  await game.sync();
  game.show(selected);
  assert.deepEqual(requests, []);
  assert.equal(f.node('plinkoStats').hidden, true);
  const preview = Array.from(renderedSlots, slot => slot.digit);
  assert.equal(preview.length, 6);
  assert(available[0].every(slot => preview.includes(slot.digit)), 'Every possible landing is on the ready board');
  const completion = f.node('plinkoDrop').listeners.click();
  await f.node('plinkoDrop').listeners.click();
  await f.settle();
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '');
  for (let attempt = 0; attempt < 10 && !releaseBall; attempt++) await f.settle();
  assert.deepEqual(playedBoards[0], preview, 'Starting the reveal preserves the ready board order');
  const rendersDuringDrop = renders;
  game.show(selected);
  await game.sync();
  assert.equal(renders, rendersDuringDrop, 'Polling does not rebuild the moving board');
  assert.deepEqual(Array.from(renderedSlots, s => s.digit), playedBoards[0]);
  releaseBall();
  for (let attempt = 0; attempt < 10 && !releaseFade; attempt++) await f.settle();
  assert.deepEqual(requests, [0]);
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '0');
  assert.equal(f.node('plinkoId').children[0].textContent, '0');
  assert.equal(f.node('plinkoDrop').disabled, true);
  releaseFade();
  for (let attempt = 0; attempt < 10 && !releaseSecond; attempt++) await f.settle();
  assert.deepEqual(requests, [0, 1]);
  assert.equal(game.draw().prefix, '0');
  assert.equal(f.node('plinkoDrop').disabled, true);
  await f.node('plinkoDrop').listeners.click();
  assert.deepEqual(requests, [0, 1]);
  releaseSecond();
  await completion;
  assert.deepEqual(requests, [0, 1]);
  assert.deepEqual(landings, [['0', false], ['7', true]]);
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '07');
  assert.equal(game.draw().prefix, '07');
  assert.equal(f.node('plinkoDrop').disabled, false);
  f.node('plinkoResultDigit').replaceChildren();
  delete f.node('plinkoResultDigit').dataset.landed;
  game = create();
  await game.sync();
  assert.equal(game.draw().prefix, '07');
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '07');
  await f.node('plinkoDrop').listeners.click();
  assert.equal(game.draw().prefix, '0789');
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '89');
  assert.equal(game.draw().winner, null);
  const lastTurn = f.node('plinkoDrop').listeners.click();
  for (let attempt = 0; attempt < 15 && !releaseLast; attempt++) await f.settle();
  assert.ok(releaseLast, 'press three automatically begins the seventh digit');
  assert.equal(f.node('plinkoId').children[6].textContent, '–');
  assert.equal(f.node('plinkoDrop').disabled, true);
  await f.node('plinkoDrop').listeners.click();
  assert.deepEqual(requests, legacy ? [0,1,2] : [0,1,2,3,4,5,6]);
  releaseLast();
  await lastTurn;
  assert.deepEqual(landings.slice(2), [['8', false], ['9', true], ['9', true], ['1', true], ['2', true]]);
  assert.equal(game.draw().winner.employee_id, digits);
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '912');
  assert.equal(celebrations, 1);
  assert.equal(playedBoards.length, digits.length);
  for (const [index, order] of playedBoards.entries()) {
    assert.equal(order.length, 6);
    assert(order.includes(digits[index]), 'The landing digit is present');
    assert(order.every(digit => /^\d$/.test(digit)));
    assert.equal(new Set(order).size, order.length, 'Each digit has a single landing position');
    const possible = completedSteps[index].slots.map(slot => slot.digit);
    assert(possible.every(digit => order.includes(digit)), 'Every candidate has a landing position');
    assert(order.some(digit => !possible.includes(digit)), 'Decorative digits also appear on fixed rounds');
  }
  assert(playedBoards.some(order => order.join('') !== [...order].sort().join('')), 'Digits are shuffled');
  assert(new Set(playedBoards.map(order => order.join(''))).size > 1, 'The display is regenerated across reveals');
}

for (const gameName of ['Quick Plinko', 'Lucky Wheel']) {
  test(`${gameName} plays three locked turns with shuffled display digits`, () => playArcadeDraw(gameName));
  test(`${gameName} finishes a legacy saved reveal in three turns`, () => playArcadeDraw(gameName, true));
}

test('Lucky Spin accepts click, drag and Space once per turn and restores each saved reel result', async () => {
  const f = fixture();
  f.context.setTimeout = callback => { queueMicrotask(callback); return 1; };
  const id = '9800012', requests = [], rolls = [], readyCounts = [];
  let end = 0, finishRoll, celebrations = 0, keyHandler;
  f.context.sessionStorage = f.context.localStorage;
  f.context.document.createElementNS = (_, tag) => f.context.document.createElement(tag);
  f.context.document.addEventListener = (name, handler) => { if (name === 'keydown') keyHandler = handler; };
  f.context.window.EventDeskStorage = {current:() => ({}), prepareOperation:async () => 'receipt',
    beginRequest() {}, completeOperation:async () => true, update() {}};
  f.context.reels = {reset() {}, setRestingDigits() {}, prepareRoll(count) { readyCounts.push(count); }, play(digits, {onStop}) {
    rolls.push(Array.from(digits).join(''));
    return new Promise(resolve => {
      finishRoll = index => {
        onStop(index);
        if (index === digits.length - 1) resolve();
      };
    });
  }};
  f.context.fetch = async (path, options) => {
    if (path === '/api/plinko/drop') {
      const body = JSON.parse(options.body);
      assert.equal(body.game, 'lucky_dice');
      assert.equal(body.round, end);
      requests.push(end);
      end = end === 0 ? 2 : end === 2 ? 4 : 7;
    } else assert.equal(path, '/api/plinko?game=lucky_dice');
    return {ok:true, headers:{get:() => null}, json:async () => ({prize_id:8, draw:{
      id:'dice-fixture', prize_id:8, round:end, id_length:7, prefix:id.slice(0,end),
      slots:[{digit:'0'}], status:end === 7 ? 'completed' : 'active',
      winner:end === 7 ? {employee_id:id} : null,
      rounds:Array.from(id.slice(0,end), (digit,index) => ({index,selected_digit:digit}))
    }})};
  };
  f.run(fs.readFileSync('static/plinko-stage.js', 'utf8'));
  const selection = {visible:true, ready:true, selectedId:8, showEmployeeId:true};
  let game;
  f.context.rerender = () => game.show(selection);
  f.context.celebrate = () => celebrations++;
  const create = () => f.run("window.EventDeskPlinkoStage.create({quick:true,reels,reducedMotion:{matches:true},getCsrf:() => 'csrf',onChange:rerender,onWinner:celebrate})");
  game = create();
  await game.sync();
  game.show(selection);
  const lever = f.node('luckySpinLever');
  lever.getBoundingClientRect = () => ({height:120});
  lever.setPointerCapture = () => {};
  const pointer = (type, y) => lever.listeners[type]({type, clientY:y, pointerId:8, button:0});
  const click = () => lever.listeners.click({detail:1});
  assert.match(lever.title, /pull down/i);
  assert.match(fs.readFileSync('static/projector.html','utf8'), /id="luckySpinLever"[^>]*>[\s\S]*?PULL TO SPIN<\/span>/);
  const key = repeat => keyHandler({code:'Space',repeat,target:{},preventDefault() {}});
  pointer('pointerdown', 100); pointer('pointermove', 150); pointer('pointercancel', 150); click();
  pointer('pointerdown', 100); pointer('pointermove', 80); pointer('pointerup', 80); click();
  assert.equal(requests.length, 0, 'A cancelled or upward drag must leave the round ready');
  for (const [i, expected] of ['98','00','012'].entries()) {
    assert.equal(readyCounts.at(-1), expected.length);
    finishRoll = null;
    if (i === 0) click();
    if (i === 1) {
      pointer('pointerdown', 100); pointer('pointermove', 155); pointer('pointerup', 155);
      click(); // The native click following a captured drag.
    }
    if (i === 2) key(false);
    key(true);
    click();
    await f.settle();
    assert.equal(rolls.at(-1), expected);
    assert.equal(requests.length, i+1);
    assert.equal(lever.disabled, true);
    assert.equal(f.node('plinkoId').children[i*2].textContent, '–');
    for (let index = 0; index < expected.length; index++) {
      finishRoll(index);
      await f.settle();
      assert.equal(f.node('plinkoResultDigit').dataset.landed, expected.slice(0, index + 1));
    }
    if (i < 2) {
      assert.equal(game.draw().prefix, id.slice(0, (i+1)*2));
      game = create();
      await game.sync(); game.show(selection);
      assert.equal(game.draw().prefix, id.slice(0, (i+1)*2));
      assert.equal(f.node('plinkoResultDigit').dataset.landed, expected);
    }
  }
  assert.deepEqual(requests, [0,2,4]);
  assert.equal(game.draw().winner.employee_id, id);
  assert.equal(celebrations, 1);
});

test('landed LED accumulates 2/2/3 and holds every digit before the employee ID can advance', async () => {
  const f = fixture();
  const {createLandedReveal} = f.context.window.EventDeskDigitDraw;
  const saved = '0079216';
  const groups = ['0', '00', '7', '79', '2', '21', '216'];
  let led, employeeId = '', releaseHold, finishTransfer;
  const present = createLandedReveal({
    onResult(group) { led = group; return group.at(-1); },
    wait(ms) {
      assert.equal(ms, 850);
      return new Promise(resolve => { releaseHold = resolve; });
    },
    onTransfer(face, index) {
      assert.equal(face, saved[index]);
      return new Promise(resolve => { finishTransfer = resolve; });
    },
    onId(prefix) { employeeId = prefix; }
  });
  // Multiple physical stops may arrive within one animation frame.
  const pending = Array.from(saved, (_, index) => present(saved.slice(0, index + 1)));
  for (const [index, group] of groups.entries()) {
    await f.settle();
    assert.equal(led, group);
    assert.equal(employeeId, saved.slice(0, index));
    releaseHold();
    await f.settle();
    assert.equal(employeeId, saved.slice(0, index));
    finishTransfer();
    await pending[index];
    assert.equal(employeeId, saved.slice(0, index + 1));
  }
});

test('unchanged projector snapshots do not rebuild cards, even when server time advances', () => {
  const f = fixture();
  f.run('var renderCount = 0; var originalRenderView = renderView; renderView = () => { renderCount++; originalRenderView(); };');
  f.render(f.state());
  const card = f.node('prizeBoardRows').children[0];
  f.render(f.state({server_time:'2026-11-18T00:00:03Z'}));
  assert.equal(f.run('renderCount'), 1);
  assert.equal(f.node('prizeBoardRows').children[0], card);
});

test('projector shows the published prizes until staff selects one, then returns to the board', () => {
  const f = fixture();
  const names = ['Special Gift form MD', 'Yamaha Grand Filano Hybrid 2026 Motorcycle',
    'iPhone 18 Pro Max 256GB', 'iPad Pro 11 inch', 'Samsung Galaxy S26 Ultra 256GB',
    'Bosch 9 kg Inverter Front-Loading Dryer', 'Bosch 10 kg Front-Loading Washing Machine',
    'Gold Necklace 1 salueng', 'TOSHIBA 16.2Q Two-Door Refrigerator',
    'Samsung Mini LED Smart TV 4K 55"', 'Apple Watch Series 12 GPS'];
  const prizes = names.map((name, index) => ({id:index + 1, name, quantity:1, has_image:true, winners:[]}));
  f.render(f.state({prizes}));
  assert.equal(f.node('prizeTrack').children.length, 0);
  assert.equal(f.node('prizeBoard').hidden, false);
  const poster = f.node('posterPrizes'), cards = poster.children;
  assert.ok(poster.classList.contains('poster-prizes--showcase'));
  assert.deepEqual(cards.map(prize => prize.title), names);
  assert.ok(cards[0].classList.contains('poster-prize--featured'));
  const featuredLabel = cards[0].children.find(child => child.className === 'poster-prize-label');
  assert.ok(featuredLabel.children.some(child => child.id === 'laurel-svg'));
  assert.ok(cards[0].firstElementChild.children.every(child => child.id !== 'base-svg'));
  assert.ok(cards.slice(1).every(card => card.firstElementChild.children.filter(child => child.id === 'base-svg').length === 1));
  assert.ok(cards.every(card => card.children.find(child => child.className === 'poster-prize-label')
    ?.firstElementChild?.id === 'svg'));
  assert.ok(cards.every(card => !card.children.find(child => child.className === 'poster-prize-label')
    .children.some(child => child.className === 'poster-prize-rank')));
  assert.deepEqual(cards.map(card => card.children.find(child => child.className === 'poster-prize-rank')?.textContent),
    [undefined, '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th']);
  assert.equal(cards[0].children.find(child => child.classList.contains('poster-prize-rank--award'))
    ?.getAttribute('aria-label'), 'Secret Prize');
  f.render(f.state({sequence:2, phase:'ready_for_next', prizes}));
  assert.equal(f.node('drawStage').hidden, true);
  assert.equal(f.node('prizeBoard').hidden, false);
  assert.equal(f.node('prizeBoardRows').children.length, 11);
  assert.equal(f.node('prizeBoardRows').children[0].title, names[10]);
  assert.equal(f.node('prizeBoardRows').children[10].title, names[0]);
  f.render(f.state({sequence:3, phase:'spinning', prize:names[10], prizes}));
  assert.equal(f.run('selectedPrizeId'), 11);
  assert.ok(f.node('presentation').classList.contains('is-standard-draw'));
  assert.equal(f.node('projectorPrizeNumber').textContent, 'PRIZE #11');
  assert.equal(f.node('prizeBoard').hidden, true);
  assert.equal(f.node('drawNavigation').hidden, false);
  assert.equal(f.node('confirmProjectorDraw').disabled, true);
  prizes[10].winners = [{name:'Winner', employee_id:'0000001'}];
  f.render(f.state({sequence:3, phase:'winner_announced', prize:names[10],
    winner:{name:'Winner', employee_id:'0000001'}, prizes}));
  f.render(f.state({sequence:4, phase:'ready_for_next', prizes}));
  assert.equal(f.node('prizeTrack').children.length, 0);
  assert.equal(f.node('prizeBoard').hidden, false);
  assert.equal(f.run('nextUnfinishedPrize().id'), 10);
});

test('the audience board includes prizes beyond the old eleven-item page', () => {
  const f = fixture();
  const prizes = Array.from({length:14}, (_, index) =>
    ({id:index+1, name:`Prize ${index+1}`, quantity:1, has_image:index % 2 === 0, winners:[]}));
  f.render(f.state({prizes}));
  assert.equal(f.node('prizeBoard').hidden, false);
  assert.deepEqual(f.node('posterPrizes').children.map(prize => prize.title), prizes.map(prize => prize.name));
});

test('a live staff prize selection opens the draw after the board has loaded', () => {
  const f = fixture();
  f.render(f.state());
  assert.equal(f.node('prizeBoard').hidden, false);
  f.render(f.state({sequence:2, phase:'ready_for_next', prize:'Prize one'}));
  assert.equal(f.node('drawStage').hidden, false);
  assert.equal(f.node('projectorPrize').textContent, 'Prize one');
});

test('mystery and selected prizes share the slide and clearing cancels an incoming prize', () => {
  const f = fixture({reducedMotion:false}), track = f.node('prizeTrack');
  const slides = [];
  track.animate = (frames, timing) => {
    const slide = {frames, timing, cancel() { this.cancelled = true; }};
    slides.push(slide);
    return slide;
  };
  f.render(f.state({prizes:[]}));
  assert.equal(track.firstElementChild.children.length, 1);
  assert.equal(track.firstElementChild.children[0].id, 'mystery-svg');
  f.render(f.state({sequence:2, phase:'ready_for_next', prize:'Prize one'}));
  assert.equal(track.children.length, 2);
  assert.deepEqual(Array.from(slides[0].frames, frame => frame.transform), ['translateX(0%)','translateX(100%)']);
  f.render(f.state({sequence:3, phase:'ready_for_next', prize:null, prizes:[]}));
  assert.equal(slides[0].cancelled, true);
  slides[0].onfinish();
  assert.equal(track.children.length, 1);
  assert.equal(track.firstElementChild.children[0].id, 'mystery-svg');

  f.render(f.state({sequence:4, phase:'ready_for_next', prize:'Prize one'}));
  slides[1].onfinish();
  assert.equal(f.node('projectorPrize').textContent, 'Prize one');
  f.render(f.state({sequence:5, phase:'ready_for_next', prize:null, prizes:[]}));
  slides[2].onfinish();
  assert.equal(track.children.length, 1);
  assert.equal(track.firstElementChild.children[0].id, 'mystery-svg');
  assert.equal(f.node('drawStage').hidden, true);
});

test('a prize image decoded after clearing the selection never reaches the stage', async () => {
  const f = fixture(), track = f.node('prizeTrack');
  const create = f.context.document.createElement;
  let finishDecode;
  f.context.document.createElement = tag => {
    const node = create(tag);
    if (tag === 'img') node.decode = () => new Promise(resolve => { finishDecode = resolve; });
    return node;
  };
  f.render(f.state());
  f.render(f.state({sequence:2, phase:'ready_for_next', prize:'Prize one'}));
  assert.equal(f.node('prizeBoard').hidden, false);
  f.render(f.state({sequence:3, phase:'ready_for_next', prize:null}));
  finishDecode();
  await f.settle();
  assert.equal(track.children.length, 0);
  assert.equal(f.node('prizeBoard').hidden, false);
  assert.equal(f.node('drawStage').hidden, true);
});

test('decoded prize groups share one horizontal animation and coalesce rapid selections', async () => {
  const f = fixture({reducedMotion:false});
  const loads = [], animations = [], track = f.node('prizeTrack');
  track.animate = (frames, timing) => {
    const animation = {frames, timing, cancel() {}};
    animations.push(animation);
    return animation;
  };
  const create = f.context.document.createElement;
  f.context.document.createElement = tag => {
    const element = create(tag);
    if (tag === 'img') element.decode = () => new Promise((resolve, reject) => loads.push({resolve, reject}));
    return element;
  };
  const prizes = ['Tablet','Watch','Scooter','Phone'].map((name,i) =>
    ({id:i+1,name,has_image:true,quantity:1,winners:[]}));
  const select = (sequence, i) => f.render(f.state({sequence,phase:'ready_for_next',prize:prizes[i].name,prizes}));
  f.render(f.state({sequence:0, prizes}));
  select(1,0); loads[0].resolve(); await f.settle();
  select(2,1); select(3,2);
  loads[1].resolve(); await f.settle();
  assert.equal(track.children.length, 1);
  assert.equal(f.node('projectorPrize').textContent, 'Tablet');
  loads[2].resolve(); await f.settle();
  assert.equal(track.children.length, 2);
  assert.equal(track.children[1].children[2].textContent, 'Scooter');
  assert.equal(f.run('selectedPrizeId'), 1);
  assert.equal(animations.length, 1);
  assert.equal(animations[0].timing.duration, 1200);
  assert.deepEqual(Array.from(animations[0].frames, frame => frame.transform), ['translateX(0%)','translateX(100%)']);
  select(4,3); loads[3].reject(); await f.settle();
  assert.equal(animations.length, 1);
  animations[0].onfinish();
  assert.equal(f.node('projectorPrize').textContent, 'Scooter');
  assert.equal(animations.length, 2);
  animations[1].onfinish();
  assert.equal(f.node('projectorPrizeVisual').hidden, true);
  assert.equal(f.node('projectorPrize').textContent, 'Phone');
  assert.equal(f.run('selectedPrizeId'), 4);
  assert.equal(track.children.length, 1);
  select(4,3);
  assert.equal(animations.length, 2);
});

test('a new selection waits for the last spinning digit before moving the prize', async () => {
  const f = fixture({reducedMotion:false});
  let tick;
  f.context.performance = {now:() => 0};
  f.context.requestAnimationFrame = callback => { tick=callback; return 1; };
  f.context.cancelAnimationFrame = () => {};
  const prizes = ['Tablet','Watch'].map((name,i) => ({id:i+1,name,quantity:1,winners:[]}));
  f.render(f.state({sequence:0, prizes}));
  f.render(f.state({sequence:1,phase:'spinning',prize:'Tablet',draw_employee_id:'0000042',prizes}));
  tick(5000);
  f.render(f.state({sequence:2,phase:'ready_for_next',prize:'Watch',prizes}));
  f.run('openPrize(2)');
  assert.equal(f.node('projectorPrize').textContent,'Tablet');
  assert.equal(f.run('projectorDigits.isSpinning()'),true);
  const finishLanded = landedHolds(f);
  tick(20560);
  await finishLanded();
  assert.equal(f.node('projectorPrize').textContent,'Watch');
});

test('an early next-prize selection waits for the current winner and fanfare', async () => {
  let fanfares = 0;
  const f = fixture({reducedMotion:false, audio:{startDraw() {}, reelTick() {}, finishDraw() {}, reset() {},
    celebrate() { fanfares++; }}});
  let tick, finishHold;
  f.context.performance = {now:() => 0};
  f.context.requestAnimationFrame = callback => { tick = callback; return 1; };
  f.context.cancelAnimationFrame = () => {};
  f.context.setTimeout = (callback, delay) => { if (delay === 5000) finishHold = callback; return 1; };
  let celebrations = 0;
  f.run('createConfetti = () => { window.onCelebration(); };');
  f.context.window.onCelebration = () => celebrations++;
  const prizes = ['Tablet','Watch','Phone'].map((name,i) => ({id:i+1,name,quantity:1,winners:[]}));
  const winner = {employee_id:'0000042',name:'Guest',department:'Operations'};
  f.render(f.state({sequence:0, prizes}));
  f.render(f.state({sequence:1,phase:'spinning',prize:'Tablet',draw_employee_id:winner.employee_id,prizes}));
  tick(7000);
  f.render(f.state({sequence:1,phase:'winner_announced',prize:'Tablet',winner,prizes}));
  f.render(f.state({sequence:2,phase:'ready_for_next',prize:'Watch',prizes}));
  const finishLanded = landedHolds(f);
  tick(20560);
  await finishLanded();
  assert.equal(f.node('projectorPrize').textContent,'Tablet');
  assert.equal(f.node('projectorDrawWinnerName').hidden,false);
  assert.equal(f.node('projectorWinnerMeta').textContent,'Operations');
  assert.equal(celebrations,1);
  assert.equal(fanfares,1);
  f.render(f.state({sequence:3,phase:'ready_for_next',prize:'Phone',prizes}));
  assert.equal(f.node('projectorPrize').textContent,'Tablet');
  finishHold();
  assert.equal(f.node('projectorPrize').textContent,'Phone');
  assert.equal(celebrations,1);
  assert.equal(fanfares,1);
});

test('the next snapshot can recover the saved winner when the announcement was missed', async () => {
  const f = fixture({reducedMotion:false});
  let tick, finishHold;
  f.context.performance = {now:() => 0};
  f.context.requestAnimationFrame = callback => { tick = callback; return 1; };
  f.context.cancelAnimationFrame = () => {};
  f.context.setTimeout = callback => { finishHold = callback; return 1; };
  const history = {employee_id:'0000041',name:'Previous winner',department:'IT'};
  const winner = {employee_id:'0000042',name:'Guest',department:'Operations'};
  const prizes = ['Tablet','Watch'].map((name,i) => ({id:i+1,name,quantity:1,winners:[]}));
  prizes[0].winners = [history];
  f.render(f.state({sequence:0, prizes}));
  f.render(f.state({sequence:1,phase:'spinning',prize:'Tablet',draw_employee_id:winner.employee_id,prizes}));
  tick(7000);
  f.render(f.state({sequence:2,phase:'ready_for_next',prize:'Watch',
    prizes:[{...prizes[0],winners:[history,winner]},prizes[1]]}));
  const finishLanded = landedHolds(f);
  tick(20560);
  await finishLanded();
  assert.equal(f.node('projectorPrize').textContent,'Tablet');
  assert.equal(f.node('projectorDrawWinnerName').textContent,'Guest');
  finishHold();
  assert.equal(f.node('projectorPrize').textContent,'Watch');
});

test('a draw arriving mid-slide starts only after its prize reaches the platform', async () => {
  const f = fixture({reducedMotion:false});
  let animation, tick;
  f.context.performance = {now:() => 0};
  f.context.requestAnimationFrame = callback => { tick=callback; return 1; };
  f.context.cancelAnimationFrame = () => {};
  const prizes = ['Tablet','Watch'].map((name,i) => ({id:i+1,name,quantity:1,winners:[]}));
  f.node('prizeTrack').animate = () => (animation={cancel() {}});
  f.render(f.state({sequence:0, prizes}));
  f.render(f.state({sequence:1,phase:'ready_for_next',prize:'Tablet',prizes}));
  f.render(f.state({sequence:2,phase:'ready_for_next',prize:'Watch',prizes}));
  f.render(f.state({sequence:3,phase:'spinning',prize:'Watch',draw_employee_id:'0000042',prizes}));
  f.render(f.state({sequence:3,phase:'winner_announced',prize:'Watch',winner:{employee_id:'0000042',name:'Guest'},prizes}));
  assert.equal(f.run('projectorDigits.isSpinning()'),false);
  animation.onfinish();
  assert.equal(f.node('projectorPrize').textContent,'Watch');
  assert.equal(f.run('projectorDigits.isSpinning()'),true);
  const finishLanded = landedHolds(f);
  tick(20560);
  await finishLanded();
  assert.equal(f.node('projectorDrawWinnerName').textContent,'Guest');
});

test('opening or refreshing with a saved selection or winner starts on All Prizes', () => {
  const winner = {name:'First', employee_id:'0000001'};
  const prizes = Array.from({length:11}, (_, index) => ({
    id:index+1, name:`Prize ${index+1}`, has_image:true, quantity:1, winners:index === 0 ? [winner] : [],
  }));
  for (const phase of ['ready_for_next','preparing','spinning','winner_announced']) {
    const f = fixture();
    f.run('openingWelcome = true');
    const saved = f.state({sequence:2, phase, prizes, prize:'Prize 1', winner});
    f.render(saved);
    f.render({...saved, eligible:9});
    assert.equal(f.node('drawStage').hidden, true, phase);
    assert.equal(f.node('prizeBoard').hidden, false, phase);
    assert.equal(f.node('posterPrizes').children.length, 11);
    assert.equal(f.run('selectedPrizeId'), null);
    assert.equal(f.run('latestState.prizes[0].winners[0].name'), 'First');
    assert.equal(f.requests.length, 0);
    if (phase === 'spinning') {
      f.render({...saved, phase:'winner_announced'});
      assert.equal(f.node('prizeBoard').hidden, false);
    }
    f.node('posterPrizes').children[0].listeners.click();
    assert.equal(f.node('drawStage').hidden, false, phase);
    assert.equal(f.node('projectorPrize').textContent, 'Prize 1');
    assert.equal(f.node('confirmProjectorDraw').textContent, 'Hold to charge');
    f.node('showRewards').listeners.click();
    assert.equal(f.node('prizeBoard').hidden, false);
  }
});

test('clicking a projector prize shows it above seven zero digits', () => {
  const f = fixture();
  f.render(f.state({sequence:2, phase:'ready_for_next'}));
  const posterPrize = f.node('posterPrizes').children[0];
  assert.equal(posterPrize.type, 'button');
  posterPrize.listeners.click();
  assert.equal(f.node('prizeBoard').hidden, true);
  assert.equal(f.node('drawStage').hidden, false);
  assert.equal(f.node('projectorPrize').textContent, 'Prize one');
  assert.equal(f.node('projectorDigits').children.map(visibleDigit).join(''), '0000000');
  f.render(f.state({sequence:3, phase:'ready_for_next'}));
  assert.equal(f.node('drawStage').hidden, false);
});

test('the draw nameplate carries the matching separate showcase rank badge', () => {
  const f = fixture();
  const prizes = [{id:100, name:'Special Gift from MD', number:1, winners:[]},
    ...Array.from({length:10}, (_, i) => ({id:i+1, name:`Prize ${i+1}`, number:11-i, winners:[]}))];
  f.render(f.state({prizes}));
  const cards = f.node('posterPrizes').children;
  cards[10].listeners.click();
  const drawParts = f.node('prizeTrack').children[0].children;
  assert.equal(drawParts.find(child => child.className === 'poster-prize-rank')?.textContent, '10th');
  assert.equal(f.node('projectorPrize').textContent, 'Prize 10');
  f.node('showRewards').listeners.click();
  cards[0].listeners.click();
  const medal = f.node('prizeTrack').children[0].children.find(child => child.classList.contains('poster-prize-rank--award'));
  assert.equal(medal?.getAttribute('aria-label'), 'Secret Prize');
  assert.equal(f.node('projectorPrize').textContent, 'Special Gift from MD');
});

test('poster uses published reward photos and refreshes them after a change', () => {
  const f = fixture();
  const prize = {id:7, name:'Bosch 10 kg Front-Loading Washing Machine', quantity:1, has_image:true, winners:[]};
  f.render(f.state({sequence:1, prizes:[prize]}));
  assert.equal(f.node('posterPrizes').children.length, 1);
  assert.equal(f.node('posterPrizes').children[0].firstElementChild.firstElementChild.src, '/api/rewards/image?id=7&v=1');
  f.render(f.state({sequence:2, prizes:[prize]}));
  assert.equal(f.node('posterPrizes').children[0].firstElementChild.firstElementChild.src, '/api/rewards/image?id=7&v=2');
});

function drawReplies(f, replies) {
  const posts = [];
  f.context.fetch = async (path, options = {}) => {
    if (options.method !== 'POST') return {ok:true, status:200, headers:{get:() => null}, json:async () => f.state()};
    posts.push({path, options});
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return {ok:reply.status < 400, status:reply.status,
      headers:{get:name => ({'content-type':reply.type || 'application/json',
        ...reply.headers,
        'x-eventdesk-operation-resolved':reply.receipt || (reply.resolved ? options.headers['X-EventDesk-Operation-Id'] : null)})[name.toLowerCase()] ?? null},
      json:async () => reply.payload || {winner:{winner_id:1, employee_id:'0000001'}},
    };
  };
  return posts;
}

test('projector draw sends a secure UUID and resolves the confirmed operation', async () => {
  const f = fixture(), posts = drawReplies(f, [{status:200, resolved:true}]);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(posts.length, 1);
  assert.match(posts[0].options.headers['X-EventDesk-Operation-Id'], /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(posts[0].options.headers['X-CSRF-Token'], 'fixture-csrf');
  assert.equal(f.entries.size, 0);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
});

test('Draw again submits once for the same standard prize after its winner is revealed', async () => {
  for (const quantity of [1, 3]) {
    const f = fixture(), posts = drawReplies(f, [{status:200, resolved:true}]);
    const winner = {employee_id:'0000042', name:'Test Guest', department:'Engineering'};
    const prize = {id:42, name:quantity === 1 ? 'Special Gift from MD' : 'Test Watch', quantity, has_image:false, winners:[winner]};
    const initial = f.state({prizes:[prize]});
    f.render(initial);
    assert.ok(!f.node('posterPrizes').children[0].children.some(node => node.textContent === 'Awarded'));
    const result = {...initial, sequence:2, phase:'winner_announced', prize:prize.name, winner};
    f.render({...result, eligible:0});
    const repeat = f.node('repeatProjectorDraw');
    const click = () => repeat.listeners.click({currentTarget:repeat});
    assert.equal(repeat.disabled, true);
    await click();
    assert.equal(posts.length, 0);
    f.render({...result, eligible:1});
    assert.equal(repeat.hidden, false);
    assert.equal(repeat.disabled, false);
    const submission = click();
    await click();
    await submission;
    assert.equal(posts.length, 1);
    assert.equal(posts[0].path, '/api/draw');
    assert.deepEqual(JSON.parse(posts[0].options.body), {prize_id:prize.id});
    assert.equal(f.run('selectedPrizeId'), prize.id);
    assert.equal(repeat.hidden, true);
  }
});

test('a lost projector draw reply blocks another prize and retries the same UUID', async () => {
  const f = fixture(), posts = drawReplies(f, [new Error('reply lost'), {status:200, resolved:true}]);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  await f.run('drawProjectorPrize({id:2})');
  assert.equal(posts.length, 1);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(posts.length, 2);
  assert.equal(posts[0].options.headers['X-EventDesk-Operation-Id'], posts[1].options.headers['X-EventDesk-Operation-Id']);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
  assert.equal(f.entries.size, 0);
});

test('a mismatched projector draw receipt remains unresolved and keeps the saved identity', async () => {
  const f = fixture(), posts = drawReplies(f, [{status:200, receipt:'11111111-1111-4111-8111-111111111111'}]);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(posts.length, 1);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  assert.equal(f.entries.size, 1);
  assert.match(f.node('projectorMessage').textContent, /confirm|retry/i);
});

test('an unresolved draw exposes Retry draw and locks other prizes even after the winner appears', async () => {
  const f = fixture(); drawReplies(f, [new Error('reply lost')]);
  f.render(f.state({phase:'ready_for_next', prize:'Prize one'}));
  await f.run('drawProjectorPrize({id:1})');
  f.render(f.state({sequence:2, eligible:0, phase:'winner_announced', prize:'Prize one',
    winner:{name:'First', employee_id:'0000001'}}));
  assert.equal(f.node('confirmProjectorDraw').textContent, 'Retry draw');
  assert.equal(f.node('confirmProjectorDraw').disabled, false);
  assert.equal(f.node('prizeNext').disabled, true);
  assert.equal(f.node('showRewards').disabled, true);
  f.run('openPrize(2)');
  assert.equal(f.run('selectedPrizeId'), 1);
});

test('only a matching receipt resolves a business rejection after an uncertain draw', async () => {
  const f = fixture(), posts = drawReplies(f, [new Error('reply lost'),
    {status:409, payload:{error:'Wait'}}, {status:409, payload:{error:'Wait'}, resolved:true}]);
  await f.run('drawProjectorPrize({id:1})');
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(f.entries.size, 1);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(f.entries.size, 0);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
  assert.equal(new Set(posts.map(item => item.options.headers['X-EventDesk-Operation-Id'])).size, 1);
});

test('a failed display refresh after a confirmed draw cannot make the draw uncertain', async () => {
  const f = fixture(), posts = drawReplies(f, [{status:200, resolved:true}]);
  f.render(f.state());
  f.run('openPrize(1)');
  const send = f.context.fetch;
  f.context.fetch = (path, options) => options?.method === 'POST' ? send(path, options) : Promise.reject(new Error('display offline'));
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(posts.length, 1);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
  assert.equal(f.entries.size, 0);
  assert.match(f.node('projectorMessage').textContent, /saved/i);
  assert.equal(f.node('confirmProjectorDraw').disabled, true);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(posts.length, 1);
});

test('recovering a lost reply after refresh reconciles the visible winner with the original draw', async () => {
  const f = fixture(), posts = drawReplies(f, [new Error('lost reply'), {status:200, resolved:true}]);
  f.render(f.state());
  f.run('openPrize(1)');
  await f.run('drawProjectorPrize({id:1})');
  f.run('pendingPrize = null; localPrizePreviewId = null');
  f.render(f.state({sequence:2, phase:'winner_announced', prize:'Prize one', winner:{name:'Synthetic winner'}}));
  assert.equal(f.node('prizeNext').disabled, true);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(posts[0].options.headers['X-EventDesk-Operation-Id'], posts[1].options.headers['X-EventDesk-Operation-Id']);
  assert.equal(f.run('awaitingStandardResult()'), false);
  assert.equal(f.node('prizeNext').disabled, false);
});

test('a synced SQL state re-enables the original draw retry without resolving its saved UUID', async () => {
  const f = fixture();
  const display = f.state({phase:'preparing', prize:'Prize one', prizes:[{id:1, name:'Prize one', quantity:1, has_image:false, winners:[]}]});
  f.render(display); f.node('posterPrizes').children[0].listeners.click();
  drawReplies(f, [{status:503, payload:{error:'Draws are unavailable offline.'},
    headers:{'x-eventdesk-storage':'sqlite', 'x-eventdesk-sync':'pending'}}]);
  const send = f.context.fetch;
  let synced = false;
  f.context.fetch = (path, options) => options?.method === 'POST' ? send(path, options) : Promise.resolve({
    ok:true, status:200, headers:{get:name => ({'x-eventdesk-storage':'sql',
      ...(synced ? {'x-eventdesk-sync':'synced'} : {})})[name.toLowerCase()] ?? null}, json:async () => display});
  await f.run('drawProjectorPrize({id:1})');
  const savedId = [...f.entries.values()][0];
  assert.equal(f.node('confirmProjectorDraw').disabled, true);
  await f.run('loadState()');
  assert.equal(f.node('confirmProjectorDraw').disabled, true, 'a cached SQL read without sync proof cannot clear offline status');
  synced = true; await f.run('loadState()');
  assert.equal(f.context.window.EventDeskStorage.current().offline, false);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  assert.equal(f.node('confirmProjectorDraw').disabled, false);
  assert.equal(f.node('confirmProjectorDraw').textContent, 'Retry draw');
  assert.deepEqual([...f.entries.values()], [savedId], 'GET never completes the pending mutation');
});

test('direct SQL online state enables the projector retry while retaining a separate pending queue', async () => {
  const f = fixture();
  const display = f.state({phase:'preparing', prize:'Prize one', prizes:[{id:1, name:'Prize one', quantity:1, has_image:false, winners:[]}]});
  f.render(display); f.node('posterPrizes').children[0].listeners.click();
  const posts = drawReplies(f, [new Error('Draw reply lost'), {status:200, resolved:true,
    headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'online','x-eventdesk-queue':'unknown'}}]);
  await f.run('drawProjectorPrize({id:1})');
  const savedId = [...f.entries.values()][0];
  const send = f.context.fetch;
  f.context.window.EventDeskStorage.update({get:name => ({'x-eventdesk-storage':'sqlite',
    'x-eventdesk-sync':'pending','x-eventdesk-queue':'pending'})[name.toLowerCase()] ?? null}, {});
  assert.equal(f.node('confirmProjectorDraw').disabled, true);
  f.context.fetch = (path, options) => options?.method === 'POST' ? send(path, options) : Promise.resolve({
    ok:true, status:200, headers:{get:name => ({'x-eventdesk-storage':'sql',
      'x-eventdesk-sync':'online','x-eventdesk-queue':'unknown',
      'x-eventdesk-backup':'unavailable'})[name.toLowerCase()] ?? null}, json:async () => display});
  await f.run('loadState()');
  const status = f.context.window.EventDeskStorage.current();
  assert.equal(status.offline, false);
  assert.equal(status.queue, 'pending');
  assert.equal(status.uncertain, true);
  assert.equal(f.node('confirmProjectorDraw').disabled, false);
  assert.equal(f.node('confirmProjectorDraw').textContent, 'Retry draw');
  assert.deepEqual([...f.entries.values()], [savedId]);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(posts.length, 2);
  assert.equal(posts[0].options.headers['X-EventDesk-Operation-Id'], posts[1].options.headers['X-EventDesk-Operation-Id']);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
  assert.equal(f.context.window.EventDeskStorage.current().queue, 'pending', 'one confirmed draw cannot clear a separate outbox');
});

test('an invalid success reply and unconfirmed server failure retain the draw UUID', async () => {
  for (const reply of [{status:200, type:'text/html'}, {status:503, payload:{error:'Offline'}}, {status:200, payload:{}}]) {
    const f = fixture(); drawReplies(f, [reply]);
    await f.run('drawProjectorPrize({id:1})');
    assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
    assert.equal(f.entries.size, 1);
  }
});

test('the projector cannot post a draw without the storage helper', async () => {
  const f = fixture({includeStorage:false}), posts = drawReplies(f, [{status:200, resolved:true}]);
  await f.run('drawProjectorPrize({id:1})');
  assert.equal(posts.length, 0);
  assert.match(f.node('projectorMessage').textContent, /refresh/i);
});

test('projector loads deferred storage helper before the draw script', () => {
  const html = fs.readFileSync('static/projector.html', 'utf8');
  assert.match(html, /<script defer src="\/static\/storage-status\.js"><\/script>/);
  assert.ok(html.indexOf('/static/storage-status.js') < html.indexOf('/static/projector.js'));
  assert.ok(html.indexOf('/static/digit-draw.js') < html.indexOf('/static/projector.js'));
});

test('projector draws the stage poster once, outside the SVG effects layer', () => {
  const html = fs.readFileSync('static/projector.html', 'utf8');
  const poster = '/static/assets/ceremony-hall.webp';
  const baseTemplate = /<template id="posterPrizeBase">[\s\S]*?<\/template>/;
  assert.match(html.match(baseTemplate)?.[0] || '', /href="#podium-enamel"/);
  assert.match(html, /<image id="podium-enamel" href="\/static\/assets\/overview-podium.webp"/);
  assert.match(html, /<div id="centralPodium"[^>]*>\s*<svg[^>]*>\s*<use href="#podium-enamel"\/>\s*<use href="#podium-gold-tier"\/>/);
  const stage = html.replace(baseTemplate, '');
  const sources = stage.match(/<(?:img|image)\b[^>]*>/gi) || [];
  const posterElements = sources.filter(tag => tag.includes(`"${poster}"`));
  assert.equal(posterElements.length, 1);
  assert.match(posterElements[0], /^<img\b/i);
  for (const [svg] of stage.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)) {
    assert.ok(!svg.includes(poster), 'SVG effects must not resample the poster');
  }
});

test('each prize includes the gold plaque without a second image request', () => {
  const html = fs.readFileSync('static/projector.html', 'utf8');
  const artwork = fs.readFileSync('static/assets/nameplate/award-plaque.svg', 'utf8');
  const symbol = html.match(/<symbol id="award-plaque"[^>]*>([\s\S]*?)<\/symbol>/);
  const normalize = markup => markup.trim().replace(/>\s+</g, '><').replace(/\s+/g, ' ');
  assert.ok(symbol);
  assert.equal(normalize(symbol[1]), normalize(artwork.match(/<svg[^>]*>([\s\S]*)<\/svg>/)[1]));
  assert.match(html, /<template id="prizePlaqueLayer">\s*<svg[^>]*>\s*<use href="#award-plaque"/);

  const f = fixture();
  const block = f.run("makePrizeGroup({label:'Grand Prize'}).group");
  assert.ok(block.children.some(child => child.id === 'svg'));
});

test('draw prizes use the visible bounds of the complete source image for podium placement', () => {
  const f = fixture();
  const visual = f.node('samplePhoto');
  const properties = new Map();
  visual.style.setProperty = (name, value) => properties.set(name, value);
  const cases = [
    {width:800, height:400, bounds:[.125,.25,.625,.875], expected:[.5,.625,12.5,12.5]},
    {width:300, height:900, bounds:[0,0,1,1], expected:[1,1,0,0]},
    {width:452, height:694, bounds:null, expected:[1,1,0,0]}
  ];
  for (const {width,height,bounds,expected} of cases) {
    properties.clear();
    const image = {naturalWidth:width, naturalHeight:height};
    const canvas = {getContext:() => ({
      drawImage(source, ...args) {
        assert.equal(source, image);
        // Sample the entire uploaded photo, including its transparent margins.
        const destination = [0,0,canvas.width,canvas.height];
        assert.deepEqual(args, args.length === 8 ? [0,0,width,height,...destination] : destination);
      },
      getImageData(x,y,w,h) {
        assert.deepEqual([x,y,w,h], [0,0,canvas.width,canvas.height]);
        assert(Math.max(w,h) <= 256 && Math.abs(w - h * width / height) <= 1);
        const data = new Uint8ClampedArray(w * h * 4);
        if (bounds) {
          const [left,top,right,bottom] = bounds.map((value,i) => Math.round(value * (i % 2 ? h : w)));
          for (let row = top; row < bottom; row++) {
            for (let col = left; col < right; col++) data[(row*w+col)*4+3] = 255;
          }
          if (bottom < h) data[data.length-1] = 95; // A faint shadow outside the product.
        }
        return {data};
      }
    })};
    f.context.document.createElement = () => canvas;
    f.context.sourcePhoto = image;
    f.run("alignPrizePhoto(byId('samplePhoto'), sourcePhoto)");
    assert.equal(Number(properties.get('--photo-ratio')), width/height);
    const names = ['--ink-width','--ink-height','--photo-center-shift','--photo-bottom-gap'];
    for (const [i, name] of names.entries()) {
      const fallback = i < 2 ? 1 : '0%';
      const raw = properties.get(name) ?? fallback;
      if (i >= 2 && expected[i]) assert(String(raw).endsWith('%'));
      assert(Math.abs(parseFloat(raw) - expected[i]) < .005, name);
    }
  }
});

test('winner label rotation preserves the reward card and image elements', () => {
  const f = fixture(); f.render(f.state());
  const card = f.node('prizeBoardRows').children[0], visual = card.children[1], image = visual.children[0];
  assert.match(card.children[3].textContent, /First/);
  f.run('boardWinnerIndex += 1; renderPrizeBoard();');
  assert.equal(f.node('prizeBoardRows').children[0], card);
  assert.equal(card.children[1].children[0], image);
  assert.match(card.children[3].textContent, /Second/);
});

test('same-sequence eligibility and prize changes refresh the display', async () => {
  const f = fixture(); f.render(f.state());
  const selected = f.state({sequence:2, phase:'ready_for_next', prize:'Updated prize', eligible:0,
    prizes:[{id:1, name:'Updated prize', quantity:3, has_image:false, winners:[]}]});
  f.render(selected);
  assert.equal(f.node('confirmProjectorDraw').disabled, true);
  f.render({...selected, eligible:11});
  await f.settle();
  assert.equal(f.node('confirmProjectorDraw').disabled, false);
  assert.doesNotMatch(fs.readFileSync('static/projector.html', 'utf8'), /energy-readout|id="eligibleCount"/);
  assert.equal(f.node('prizeBoardRows').children[0].title, 'Updated prize');
  assert.equal(f.node('prizeBoardRows').children[0].children.at(-1).style.display, 'none');
  assert.equal(f.requests.filter(path => path === '/api/draw/eligible-ids').length, 0);
});

test('projector shows the saved seven-digit ID without polling the eligible ID list', async () => {
  const f = fixture(), winner = {name:'Winner', employee_id:'0000042', department:'IT'};
  const finishLanded = landedHolds(f);
  assert.equal(f.node('projectorDigits').children.map(visibleDigit).join(''), '0000000');
  f.render(f.state());
  f.render(f.state({sequence:2, phase:'spinning', prize:'Prize one',
    draw_employee_id:'0000042', show_employee_id:true}));
  assert.equal(f.node('projectorDigits').children.length, 7);
  assert.equal(f.node('projectorDigits').children.map(visibleDigit).join(''), '0000042');
  f.render(f.state({sequence:2, phase:'winner_selected', prize:'Prize one', winner, show_employee_id:true}));
  assert.equal(f.node('projectorDigits').children.map(visibleDigit).join(''), '0000042');
  f.render(f.state({sequence:2, phase:'winner_announced', prize:'Prize one', winner, show_employee_id:true}));
  assert.equal(f.node('drawStage').hidden, false);
  assert.equal(f.node('winnerStage').hidden, true);
  assert.equal(f.node('projectorDigits').children.map(visibleDigit).join(''), '0000042');
  assert(f.node('projectorDigits').children.every(cell => !cell.classList.contains('is-locked')));
  await finishLanded(['0','00','0','00','0','04','042']);
  assert.equal(f.node('projectorDrawWinnerName').textContent, 'Winner');
  assert.equal(f.node('projectorDrawWinnerName').hidden, false);
  assert.equal(f.requests.filter(path => path === '/api/draw/eligible-ids').length, 0);
});

test('disabling employee ID display during an active LED hold clears the result and prevents late updates', async () => {
  const f = fixture(), finishLanded = landedHolds(f);
  f.render(f.state());
  const state = f.state({sequence:2, phase:'spinning', prize:'Prize one', draw_employee_id:'9700001'});
  f.render(state);
  await f.settle();
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '9');
  f.render({...state, phase:'winner_selected', show_employee_id:false});
  await finishLanded();
  assert.equal(f.node('standardScoreboard').hidden, true);
  assert.equal(f.node('plinkoResultDigit').dataset.landed, '');
  assert.equal(f.node('plinkoId').children.length, 0);
  assert(f.node('projectorDigits').children.every(cell => !cell.classList.contains('is-locked')));
});

test('legacy nonnumeric employee IDs remain readable at the winner reveal', () => {
  const f = fixture();
  f.render(f.state());
  f.render(f.state({sequence:2, phase:'spinning', prize:'Prize one', draw_employee_id:'P100'}));
  f.render(f.state({sequence:2, phase:'winner_announced', prize:'Prize one',
    winner:{name:'Winner', employee_id:'P100'}}));
  assert.equal(f.node('projectorDrawIdFallback').textContent, 'P100');
  assert.equal(f.node('projectorDrawIdFallback').hidden, false);
  assert.equal(f.node('projectorDrawWinnerName').textContent, 'Winner');
});

test('an older draw phase cannot replace the saved winner display', () => {
  const f = fixture();
  f.render(f.state({sequence:2, phase:'winner_announced'}));
  f.render(f.state({sequence:2, phase:'spinning'}));
  f.render(f.state({sequence:1, phase:'winner_announced'}));
  assert.equal(f.run('latestState.sequence'), 2);
  assert.equal(f.run('latestState.phase'), 'winner_announced');
});
