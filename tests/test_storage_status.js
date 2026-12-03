const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

const appSource = fs.readFileSync('static/app.js', 'utf8').replace(/\ninitialize\(\);\s*$/, '\n');
const helperSource = () => fs.readFileSync('static/storage-status.js', 'utf8');
const headers = values => ({get:name => values[name.toLowerCase()] ?? null});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function helper(crypto = webcrypto) {
  const context = vm.createContext({window:{crypto}, Uint8Array});
  vm.runInContext(helperSource(), context);
  return context.window.EventDeskStorage;
}
function memoryStorage() {
  const entries = new Map();
  return {get length() {return entries.size;}, key:index => [...entries.keys()][index] ?? null,
    getItem:key => entries.get(key) ?? null, setItem:(key, value) => entries.set(key, value),
    removeItem:key => entries.delete(key), entries};
}
function fixture(replies, localStorage = memoryStorage()) {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {hidden:true, disabled:false, textContent:'', dataset:{},
      classList:{toggle() {}}, setAttribute() {}, removeAttribute() {}, replaceChildren() {}});
    return nodes.get(id);
  };
  const calls = [];
  const document = {getElementById:node, querySelectorAll:() => [], body:{dataset:{}}};
  const context = vm.createContext({window:{crypto:webcrypto, TextEncoder, localStorage, clearTimeout() {}}, document, Uint8Array, console,
    setTimeout:callback => callback(), fetch:async (path, options) => {
      calls.push({path, options});
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return {ok:next.status < 400, status:next.status,
        headers:headers({'content-type':'application/json', ...next.headers,
          ...(next.resolved ? {'x-eventdesk-operation-resolved':options.headers['X-EventDesk-Operation-Id']} : {})}),
        json:async () => next.payload || {}};
    }});
  vm.runInContext(helperSource(), context);
  vm.runInContext(appSource, context);
  vm.runInContext("rewardData.prizes = [{id:1,name:'Reward',quantity:1,drawn:0}]; state.selectedPrizeId = 1; state.profile = {role:'admin'};", context);
  return {calls, node, context, localStorage, run:code => vm.runInContext(code, context)};
}

test('reward pictures load in place and ignore a replaced picture finishing late', () => {
  const f = fixture([]);
  f.context.document.createElement = () => ({
    attributes:{}, textContent:'',
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; }
  });
  const frame = f.node('selectedPrizePhoto');
  frame.replaceChildren = (...children) => { frame.children = children; frame.firstElementChild = children[0]; };
  f.run("renderRewardPicture($('selectedPrizePhoto'), '/first.png')");
  const [first, firstStatus] = frame.children;
  assert.equal(frame.hidden, false);
  assert.equal(first.hidden, true);
  assert.equal(firstStatus.textContent, '');
  assert.equal(firstStatus.attributes['aria-label'], 'Loading picture');
  f.run("renderRewardPicture($('selectedPrizePhoto'), '/second.png')");
  const [second, secondStatus] = frame.children;
  first.onload();
  assert.equal(second.hidden, true);
  assert.equal(secondStatus.textContent, '');
  assert.equal(secondStatus.attributes['aria-label'], 'Loading picture');
  second.onerror();
  assert.equal(second.hidden, true);
  assert.equal(secondStatus.textContent, 'Picture unavailable');
  assert.equal(secondStatus.attributes['aria-label'], undefined);
  f.run("renderRewardPicture($('selectedPrizePhoto'), '/third.png')");
  const [third, thirdStatus] = frame.children;
  third.onload();
  assert.equal(third.hidden, false);
  assert.equal(thirdStatus.hidden, true);
  f.run("renderRewardPicture($('selectedPrizePhoto'), '/third.png')");
  assert.equal(frame.firstElementChild, third);
  f.run("renderRewardPicture($('selectedPrizePhoto'), '')");
  assert.equal(frame.hidden, true);
  assert.equal(frame.children.length, 0);
});

test('request IDs use crypto randomUUID or secure random bytes and never Math.random', () => {
  const modern = helper();
  const first = modern.operationId(), second = modern.operationId();
  assert.match(first, uuid); assert.match(second, uuid); assert.notEqual(first, second);
  let reads = 0;
  const fallback = helper({getRandomValues(bytes) {reads += 1; bytes.fill(255); return bytes;}});
  assert.equal(fallback.operationId(), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.equal(reads, 1);
  assert.throws(() => helper({}).operationId(), /secure request ID/i);
  assert.doesNotMatch(helperSource(), /Math\.random|sessionStorage/);
});

test('POST creates one operation ID before lookup retries and a separate ID for the next command', async () => {
  const f = fixture([{status:503}, {status:200}, {status:200}]);
  await f.run("api('/api/lookup', {method:'POST', data:{employee_id:'1234567'}})");
  const first = f.calls[0].options.headers['X-EventDesk-Operation-Id'];
  assert.match(first, uuid);
  assert.equal(f.calls[1].options.headers['X-EventDesk-Operation-Id'], first);
  await f.run("api('/api/scan/checkin', {method:'POST', data:{employee_id:'1234567'}})");
  assert.match(f.calls[2].options.headers['X-EventDesk-Operation-Id'], uuid);
  assert.notEqual(f.calls[2].options.headers['X-EventDesk-Operation-Id'], first);
});

test('transport retry reuses operation ID; GET requests do not receive one', async () => {
  const f = fixture([new Error('network'), {status:200}, {status:200}]);
  await f.run("api('/api/lookup', {method:'POST', data:{code:'1234567'}})");
  assert.equal(f.calls[0].options.headers['X-EventDesk-Operation-Id'],
    f.calls[1].options.headers['X-EventDesk-Operation-Id']);
  await f.run("api('/api/stats')");
  assert.equal(f.calls[2].options.headers['X-EventDesk-Operation-Id'], undefined);
});

test('offline status remains until SQL explicitly reports fully synced', () => {
  const status = helper();
  status.update(headers({'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending'}), {});
  assert.equal(status.current().offline, true);
  status.update(headers({'x-eventdesk-storage':'sql'}), {});
  assert.equal(status.current().offline, true);
  status.update(headers({}), {});
  assert.equal(status.current().offline, true);
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'recovering'}), {});
  assert.equal(status.current().offline, true);
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'}), {});
  assert.equal(status.current().offline, false);
});

test('direct SQL connectivity restores online actions without clearing queued check-ins', () => {
  const status = helper();
  status.update(headers({'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending',
    'x-eventdesk-queue':'pending'}), {pending_sync:true});
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'online',
    'x-eventdesk-backup':'unavailable','x-eventdesk-queue':'unknown'}), {});
  assert.equal(status.current().storage, 'sql');
  assert.equal(status.current().sync, 'online');
  assert.equal(status.current().offline, false);
  assert.equal(status.current().queue, 'pending', 'unknown cannot erase a known queued check-in');
  assert.equal(status.current().backup, 'unavailable');
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced',
    'x-eventdesk-queue':'unknown'}), {});
  assert.equal(status.current().queue, 'pending');
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced',
    'x-eventdesk-queue':'invalid'}), {});
  assert.equal(status.current().queue, 'pending', 'an invalid queue header is not proof of recovery');
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced',
    'x-eventdesk-queue':'clear'}), {});
  assert.equal(status.current().queue, 'clear');
});

test('direct SQL status shows pending backup work while enabling the draw button', async () => {
  const f = fixture([
    {status:202, headers:{'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending',
      'x-eventdesk-queue':'pending'}, payload:{pending_sync:true}},
    {status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'online',
      'x-eventdesk-backup':'unavailable','x-eventdesk-queue':'unknown'}},
  ]);
  await f.run("api('/api/scan/checkin', {method:'POST', data:{employee_id:'1234567'}})");
  assert.equal(f.node('spinButton').disabled, true);
  await f.run("api('/api/stats')");
  assert.equal(f.node('spinButton').disabled, false);
  assert.equal(f.node('storageStatus').hidden, false);
  assert.match(f.node('storageStatus').textContent, /API connected.*Waiting for backup confirmation/);
  assert.equal(f.context.window.EventDeskStorage.current().queue, 'pending');
});

test('SQL online GET cannot resolve an uncertain draw or replace its UUID', async () => {
  const f = fixture([new Error('lost reply'),
    {status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'online',
      'x-eventdesk-queue':'unknown','x-eventdesk-backup':'unavailable'}},
    {status:200, resolved:true, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'online'}},
  ]);
  await assert.rejects(f.run("api('/api/draw', {method:'POST', data:{prize_id:1}})"));
  const savedId = f.calls[0].options.headers['X-EventDesk-Operation-Id'];
  await f.run("api('/api/stats')");
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  await assert.rejects(f.run("api('/api/draw', {method:'POST', data:{prize_id:2}})"), /retry the same action/i);
  assert.equal(f.calls.length, 2);
  await f.run("api('/api/draw', {method:'POST', data:{prize_id:1}})");
  assert.equal(f.calls[2].options.headers['X-EventDesk-Operation-Id'], savedId);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
});

test('an older online reply cannot override a newer SQLite fallback', () => {
  const status = helper();
  const online = status.beginRequest(), offline = status.beginRequest();
  status.update(headers({'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending',
    'x-eventdesk-queue':'pending'}), {pending_sync:true}, offline);
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'online',
    'x-eventdesk-queue':'unknown'}), {}, online);
  assert.equal(status.current().offline, true);
  assert.equal(status.current().storage, 'sqlite');
  assert.equal(status.current().queue, 'pending');
});

test('SQLite fallback stays offline and retains queue state despite an invalid online marker', () => {
  const status = helper();
  status.update(headers({'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending',
    'x-eventdesk-queue':'pending'}), {pending_sync:true});
  status.update(headers({'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'online'}), {});
  assert.equal(status.current().offline, true);
  assert.equal(status.current().sync, 'pending');
  assert.equal(status.current().queue, 'pending');
});

test('a fresh SQL online reply keeps normal actions available when the coordinator quota is exhausted', async () => {
  const f = fixture([{status:200, resolved:true, headers:{'x-eventdesk-storage':'sql',
    'x-eventdesk-sync':'online','x-eventdesk-backup':'unavailable','x-eventdesk-queue':'unknown'}}]);
  await f.run("api('/api/draw', {method:'POST', data:{prize_id:1}})");
  const status = f.context.window.EventDeskStorage.current();
  assert.equal(status.offline, false);
  assert.equal(status.uncertain, false);
  assert.equal(status.queue, 'unknown');
  assert.equal(f.node('spinButton').disabled, false);
  assert.equal(f.node('storageStatus').textContent, 'API connected · Cloudflare quota limit reached');
});

test('pending response shows accessible banner and blocks draws until sync completes', async () => {
  const f = fixture([
    {status:202, headers:{'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending'}, payload:{pending_sync:true}},
    {status:200},
    {status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'}},
  ]);
  await f.run("api('/api/scan/checkin', {method:'POST', data:{employee_id:'1234567'}})");
  assert.equal(f.node('storageStatus').hidden, false);
  assert.match(f.node('storageStatus').textContent, /Offline copy.*Check-ins will sync/);
  assert.equal(f.node('spinButton').disabled, true);
  await f.run("api('/api/stats')");
  assert.equal(f.node('storageStatus').hidden, false, 'missing headers cannot clear pending state');
  await f.run("api('/api/stats')");
  assert.equal(f.node('storageStatus').hidden, true);
  assert.equal(f.node('spinButton').disabled, false);
  const html = fs.readFileSync('static/index.html', 'utf8');
  assert.match(html, /id="storageStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.ok(html.indexOf('/static/storage-status.js') < html.indexOf('/static/app.js'));
});

test('offline check-in receipt and announcement say saved offline, without confirmed animation', () => {
  const f = fixture([]);
  f.run(`globalThis.receiptFields = new Map();
    globalThis.work = {receipt:{hidden:true,querySelector(selector){if(!receiptFields.has(selector)) receiptFields.set(selector,{textContent:''}); return receiptFields.get(selector);}},
      announcement:{textContent:''},successFeedback:{hidden:true},root:{querySelector(){return null;}}};
    resetWorkspace = () => {}; employeePopupOpen = () => false;
    finishCheckin(work, {employee_id:'1234567',name:'Example',department:'IT'}, 'pending', 'Will sync when connected.');`);
  assert.equal(f.run("receiptFields.get('.receipt-status').textContent"), 'Saved offline');
  assert.match(f.run('work.announcement.textContent'), /saved offline/i);
  assert.equal(f.run('work.successFeedback.hidden'), true);
});

test('an older SQL response cannot clear a newer offline check-in', () => {
  const status = helper();
  const oldRequest = status.beginRequest();
  const checkin = status.beginRequest();
  status.update(headers({'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending'}), {pending_sync:true}, checkin);
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'}), {}, oldRequest);
  assert.equal(status.current().offline, true);
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'}), {}, status.beginRequest());
  assert.equal(status.current().offline, false);
});

test('an uncertain mutation retains its identity and offers only a guarded draw retry', async () => {
  const f = fixture([new Error('lost reply'),
    {status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'}},
    {status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'}, payload:{state:'done'}},
  ]);
  await assert.rejects(f.run("api('/api/draw', {method:'POST', data:{prize_id:1}})"), /Cannot connect/);
  const originalId = f.calls[0].options.headers['X-EventDesk-Operation-Id'];
  assert.equal(f.node('spinButton').textContent, 'Retry same draw');
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  assert.match(f.node('storageStatus').textContent, /save.*not confirmed/i);
  await f.run("api('/api/stats')");
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true, 'a healthy GET cannot resolve a lost mutation');
  await f.run("api('/api/draw', {method:'POST', data:{prize_id:1}})");
  assert.equal(f.calls[2].options.headers['X-EventDesk-Operation-Id'], originalId);
  assert.equal(f.node('spinButton').disabled, false);
});

test('even a current coordinator clear cannot release an unrelated uncertain command', async () => {
  const f = fixture([new Error('lost reply'),
    {status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced','x-eventdesk-uncertain':'clear'}},
  ]);
  const oldRequest = f.context.window.EventDeskStorage.beginRequest();
  await assert.rejects(f.run("api('/api/draw', {method:'POST', data:{prize_id:1}})"));
  f.context.window.EventDeskStorage.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced',
    'x-eventdesk-uncertain':'clear'}), {}, oldRequest);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  await f.run("api('/api/stats')");
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  assert.equal(f.node('storageStatus').hidden, false);
});

test('unconfirmed operation survives reload, persists only digest and UUID metadata, and resolves specifically', async () => {
  const saved = memoryStorage();
  const first = fixture([new Error('lost reply')], saved);
  first.run("state.csrf = 'secret-csrf'");
  await assert.rejects(first.run("api('/api/draw', {method:'POST', data:{prize_id:1, code:'secret-qr',employee_id:'1234567'}})"));
  const originalId = first.calls[0].options.headers['X-EventDesk-Operation-Id'];
  const persisted = JSON.stringify([...saved.entries]);
  assert.doesNotMatch(persisted, /secret-csrf|secret-qr|1234567|prize_id|\/api\/draw/);
  assert.match([...saved.entries.keys()][0], /[a-f0-9]{64}$/);
  const second = fixture([{status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'}}], saved);
  second.run("state.csrf = 'secret-csrf'");
  assert.equal(second.context.window.EventDeskStorage.current().uncertain, true);
  await second.run("api('/api/draw', {method:'POST', data:{prize_id:1, code:'secret-qr',employee_id:'1234567'}})");
  assert.equal(second.calls[0].options.headers['X-EventDesk-Operation-Id'], originalId);
  assert.equal(saved.length, 0);
  assert.equal(second.node('spinButton').disabled, false);
});

test('identity is saved before dispatch without marking a healthy in-flight request uncertain', async () => {
  const f = fixture([{status:200}]);
  f.context.fetch = async (_path, options) => {
    assert.equal(f.localStorage.length, 1);
    assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
    assert.match(options.headers['X-EventDesk-Operation-Id'], uuid);
    return {ok:true,status:200,headers:headers({'content-type':'application/json'}),json:async () => ({})};
  };
  await f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})");
  assert.equal(f.localStorage.length, 0);
});

test('storage write failure retains the same in-memory retry identity', async () => {
  const saved = memoryStorage();
  saved.setItem = () => {throw new Error('QuotaExceededError');};
  const f = fixture([new Error('lost reply'), {status:200}], saved);
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  await f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})");
  assert.equal(f.calls[0].options.headers['X-EventDesk-Operation-Id'], f.calls[1].options.headers['X-EventDesk-Operation-Id']);
});

test('unavailable browser storage does not warn when the API succeeds', async () => {
  const f = fixture([{status:200}]);
  Object.defineProperty(f.context.window, 'localStorage', {get() {throw new Error('SecurityError');}});
  await f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})");
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
  assert.equal(f.node('storageStatus').hidden, true);
});

test('a browser denying stored-value reads falls back without claiming an API failure', async () => {
  const denied = {length:1,key:() => `eventdesk.pending.v1.${'a'.repeat(64)}`,
    getItem() {throw new Error('SecurityError');},setItem() {throw new Error('SecurityError');}};
  const f = fixture([{status:200}], denied);
  await f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})");
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
  assert.equal(f.node('storageStatus').hidden, true);
});

test('durable prepare and resolution use the same cross-tab browser lock', async () => {
  const f = fixture([{status:200}]);
  const locks = [];
  f.context.window.navigator = {locks:{async request(name, callback) {locks.push(name); return callback();}}};
  await f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})");
  assert.equal(locks.length, 2);
  assert.equal(locks[0], locks[1]);
});

test('pending capacity rejects a new identity without discarding existing identities', async () => {
  const f = fixture([]);
  const service = f.context.window.EventDeskStorage;
  const firstId = await service.prepareOperation('request-0');
  for (let index = 1; index < 256; index += 1) await service.prepareOperation(`request-${index}`);
  assert.equal(service.current().uncertain, false, 'preparing healthy requests must not claim a lost reply');
  await assert.rejects(service.prepareOperation('over-capacity'), /too many saves/i);
  assert.equal(f.localStorage.length, 256);
  assert.equal(await service.prepareOperation('request-0'), firstId);
});

test('specific success cannot resolve another uncertain operation', () => {
  const status = helper();
  status.markUncertain('first');
  status.markUncertain('second');
  status.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced','x-eventdesk-uncertain':'clear'}), {}, null, 'first');
  assert.equal(status.current().uncertain, true);
  status.update(headers({}), {}, null, 'second');
  assert.equal(status.current().uncertain, false);
});

test('delayed old receipt never deletes a newer same-action identity from another tab', async () => {
  const saved = memoryStorage();
  const a = fixture([], saved), b = fixture([], saved);
  const firstId = await a.context.window.EventDeskStorage.prepareOperation('same-action');
  const key = [...saved.entries.keys()][0];
  const originalRecord = saved.getItem(key);
  const shared = fixture([], saved);
  assert.equal(await shared.context.window.EventDeskStorage.prepareOperation('same-action'), firstId);
  shared.context.window.EventDeskStorage.update(headers({}), {}, null, firstId);
  const newerId = await b.context.window.EventDeskStorage.prepareOperation('same-action');
  a.context.window.EventDeskStorage.update(headers({}), {}, null, firstId);
  assert.notEqual(newerId, firstId);
  assert.equal(JSON.parse(saved.getItem(key)).id, newerId);
  assert.notEqual(saved.getItem(key), originalRecord);
});

test('cross-tab newer identity cannot orphan the local original identity', async () => {
  const saved = memoryStorage();
  const a = fixture([], saved);
  const service = a.context.window.EventDeskStorage;
  const originalId = await service.prepareOperation('same-action');
  service.markUncertain(originalId);
  const key = [...saved.entries.keys()][0];
  const newerId = webcrypto.randomUUID();
  saved.setItem(key, JSON.stringify({id:newerId,created:Date.now()}));
  assert.equal(await service.prepareOperation('same-action'), originalId);
  service.update(headers({}), {}, null, originalId);
  assert.equal(await service.prepareOperation('same-action'), newerId);
  service.update(headers({}), {}, null, newerId);
  assert.equal(service.current().uncertain, false);
});

test('observed cross-tab identity remains retryable even when its record disappears before an older reply', async () => {
  const saved = memoryStorage();
  const f = fixture([], saved);
  const service = f.context.window.EventDeskStorage;
  const originalId = await service.prepareOperation('same-action');
  const key = [...saved.entries.keys()][0], newerId = webcrypto.randomUUID();
  saved.setItem(key, JSON.stringify({id:newerId,created:Date.now()}));
  assert.equal(await service.prepareOperation('same-action'), originalId);
  saved.removeItem(key);
  await service.completeOperation(originalId);
  service.update(headers({}), {});
  assert.equal(await service.prepareOperation('same-action'), newerId);
  await service.completeOperation(newerId);
  service.update(headers({}), {});
  assert.equal(service.current().uncertain, false);
});

test('request identity and transmitted CSRF use the same snapshot across async preparation', async () => {
  const f = fixture([{status:200}]);
  f.run("state.csrf = 'original-token'");
  f.context.window.navigator = {locks:{async request(_name, callback) {
    f.run("state.csrf = 'new-token'");
    return callback();
  }}};
  await f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})");
  assert.equal(f.calls[0].options.headers['X-CSRF-Token'], 'original-token');
});

test('authoritative SQL error receipt resolves only the matching lost request', async () => {
  const f = fixture([new Error('lost reply'), {status:409, resolved:true,
    headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'},payload:{error:'No participants'}}]);
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"), /No participants/);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
  assert.equal(f.localStorage.length, 0);
});

test('matching authoritative SQL 5xx receipt is a known outcome while mismatched receipt stays uncertain', async () => {
  const f = fixture([new Error('lost reply'), {status:500,resolved:true,payload:{error:'Application rejected the save'}}]);
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"), /Application rejected/);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
  const wrong = fixture([{status:200,headers:{'x-eventdesk-operation-resolved':webcrypto.randomUUID()}}]);
  await assert.rejects(wrong.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"), /cannot confirm/i);
  assert.equal(wrong.context.window.EventDeskStorage.current().uncertain, true);
});

test('SQL error without its operation receipt cannot clear an unresolved request', async () => {
  const f = fixture([new Error('lost reply'), {status:409,
    headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'},payload:{error:'Not confirmed'}}]);
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  assert.equal(f.localStorage.length, 1);
});

test('a reward consumed by the unconfirmed draw remains selectable for exact retry after reload', async () => {
  const saved = memoryStorage();
  const first = fixture([new Error('lost reply')], saved);
  await assert.rejects(first.run("api('/api/draw', {method:'POST',data:{prize_id:'1',round_name:''}})"));
  const f = fixture([{status:200,payload:{prizes:[{id:1,name:'Final reward',active:true,remaining:0}]}}], saved);
  const select = f.node('prizeSelect');
  select.value = '1'; select.options = [];
  select.replaceChildren = () => {select.options = [];};
  select.append = option => select.options.push(option);
  f.context.document.createElement = () => ({dataset:{}});
  f.run('loadRewards = async () => {}');
  await f.run('loadPrizeList()');
  assert.notEqual(select.options[1].disabled, true);
});

test('draw form retry restores the original prize and round before sending the saved request', async () => {
  const saved = memoryStorage();
  const first = fixture([new Error('lost reply')], saved);
  await assert.rejects(first.run("api('/api/draw', {method:'POST',data:{prize_id:'1',round_name:'Original'}})"));
  const f = fixture([{status:200,payload:{winner:{winner_id:1,employee_id:'123',name:'Winner'}}}], saved);
  f.node('prizeSelect').selectedOptions = [{dataset:{prizeName:'Reward'}}];
  f.node('prizeSelect').value = '2';
  f.run("rewardData.prizes.push({id:'2',name:'Reward',quantity:1,drawn:0}); state.selectedPrizeId = '2'");
  f.node('roundInput').value = 'Changed';
  f.node('selectedPrizeWinners').replaceChildren = () => {};
  f.context.document.querySelectorAll = () => [];
  f.run('refreshStats = async () => {}; loadPrizeList = async () => {}; loadProjectorState = async () => {}; loadWinnerHistory = async () => {}');
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].path, '/api/draw');
  assert.equal(f.calls[0].options.body, first.calls[0].options.body);
  assert.equal(f.calls[0].options.headers['X-EventDesk-Operation-Id'], first.calls[0].options.headers['X-EventDesk-Operation-Id']);
  assert.equal(f.node('roundInput').value, 'Original');
  assert.equal(f.run('state.selectedPrizeId'), 1);
});

test('an older saved draw without retry details still matches its original prize', async () => {
  const saved = memoryStorage();
  const first = fixture([new Error('lost reply')], saved);
  await assert.rejects(first.run("api('/api/draw', {method:'POST',data:{prize_id:1,round_name:''}})"));
  for (const [key, value] of saved.entries) {
    const {id, created} = JSON.parse(value);
    saved.setItem(key, JSON.stringify({id, created}));
  }
  const f = fixture([{status:200,payload:{winner:{winner_id:1,employee_id:'123',name:'Winner'}}}], saved);
  f.run("rewardData.prizes.push({id:2,name:'Second',quantity:1,drawn:1}); state.selectedPrizeId = 2");
  f.node('roundInput').value = '';
  f.node('selectedPrizeWinners').replaceChildren = () => {};
  f.run('refreshStats = async () => {}; loadPrizeList = async () => {}; loadProjectorState = async () => {}; loadWinnerHistory = async () => {}');
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].options.headers['X-EventDesk-Operation-Id'], first.calls[0].options.headers['X-EventDesk-Operation-Id']);
  assert.equal(f.run('state.selectedPrizeId'), 1);
});

test('an unmatched save remains pending and blocks a replacement draw', async () => {
  const f = fixture([new Error('lost reply')]);
  await assert.rejects(f.run("api('/api/rewards/reorder', {method:'POST',data:{ids:[1,2]}})"));
  const original = [...f.localStorage.entries];
  f.node('roundInput').value = '';
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.calls.length, 1);
  assert.match(f.node('drawMessage').textContent, /retry the original action/i);
  assert.equal(f.context.window.EventDeskStorage.discardPending, undefined);
  assert.doesNotMatch(fs.readFileSync('static/index.html', 'utf8'), /clearOldPending/);
  assert.deepEqual([...f.localStorage.entries], original);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
});

test('the staff form retries the exact no-round projector draw after reload', async () => {
  const first = fixture([new Error('lost reply')]);
  await assert.rejects(first.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  const next = fixture([{status:200,payload:{winner:{employee_id:'0000123',winner_id:1}}}], first.localStorage);
  next.node('roundInput').value = 'Staff round';
  next.run('refreshStats = async () => {}; loadPrizeList = async () => {}; loadProjectorState = async () => {}; loadWinnerHistory = async () => {}');
  await next.run('drawWinner({preventDefault(){}})');
  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0].path, '/api/draw');
  assert.equal(next.calls[0].options.body, first.calls[0].options.body);
  assert.equal(next.calls[0].options.headers['X-EventDesk-Operation-Id'], first.calls[0].options.headers['X-EventDesk-Operation-Id']);
});

test('a session change preserves an unmatched draw identity', async () => {
  const first = fixture([new Error('lost reply')]);
  first.run("state.csrf = 'original-csrf'");
  await assert.rejects(first.run("api('/api/draw', {method:'POST',data:{prize_id:1,round_name:''}})"));
  const original = [...first.localStorage.entries];
  const next = fixture([], first.localStorage);
  next.run("state.csrf = 'new-csrf'");
  next.node('roundInput').value = '';
  await next.run('drawWinner({preventDefault(){}})');
  assert.equal(next.calls.length, 0);
  assert.deepEqual([...next.localStorage.entries], original);
  assert.equal(next.context.window.EventDeskStorage.current().uncertain, true);
});

test('an unconfirmed reward retry is retained after a permission error without its receipt', async () => {
  const f = fixture([new Error('lost reply'), {status:403,payload:{error:'Forbidden'}},
    {status:200,resolved:true,payload:{ids:[2,1]}}]);
  const call = "api('/api/rewards/reorder', {method:'POST',data:{ids:[2,1],expected_ids:[1,2]}})";
  await assert.rejects(f.run(call));
  await assert.rejects(f.run(call), /Forbidden/);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  assert.equal(f.localStorage.length, 1);
  await f.run(call);
  assert.equal(new Set(f.calls.map(call => call.options.headers['X-EventDesk-Operation-Id'])).size, 1);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, false);
});

const rewardOrderBody = {ids:[2,1], expected_ids:[1,2]};

function rewardOrderFixture(replies, saved) {
  const f = fixture(replies, saved);
  f.node('rewardPublishedList').querySelectorAll = () => [];
  f.run("state.csrf = 'original-session'; rewardData.prizes.push({id:2,name:'Second'});"
    + "renderPublishedRewards = () => {}; loadRewards = async () => {}; loadProjectorState = async () => {}; toast = () => {};");
  return f;
}

test('Retry prize order survives reload and sends the same body and request ID', async () => {
  const first = rewardOrderFixture([new Error('reply lost')]);
  first.run("state.rewardDragId = 2; var dropTarget = {dataset:{prizeId:'1'}, classList:{contains:() => false}};");
  await first.run('dropReward({target:{closest:() => dropTarget}, preventDefault(){}})');
  assert.equal(first.node('retryRewardOrder').hidden, false);
  assert.deepEqual(JSON.parse(first.calls[0].options.body), rewardOrderBody);

  const reopened = rewardOrderFixture([{status:200,resolved:true,payload:{ids:[2,1]}}], first.localStorage);
  reopened.run('rewardData.prizes = [...rewardData.prizes].reverse()');
  await reopened.run('refreshRewardOrderRetry()');
  assert.equal(reopened.node('retryRewardOrder').hidden, false);
  reopened.context.document.activeElement = reopened.node('retryRewardOrder');
  reopened.node('rewardTitle').focus = () => { reopened.context.document.activeElement = reopened.node('rewardTitle'); };
  await Promise.all([reopened.run('retryRewardOrder()'), reopened.run('retryRewardOrder()')]);
  assert.equal(reopened.calls.length, 1);
  assert.equal(reopened.calls[0].options.body, first.calls[0].options.body);
  assert.equal(reopened.calls[0].options.headers['X-EventDesk-Operation-Id'],
    first.calls[0].options.headers['X-EventDesk-Operation-Id']);
  assert.equal(reopened.node('retryRewardOrder').hidden, true);
  assert.equal(reopened.localStorage.length, 0);
  assert.equal(reopened.node('rewardOrderStatus').textContent, 'Prize order saved.');
  assert.equal(reopened.context.document.activeElement, reopened.node('rewardTitle'));
});

test('a lost reorder reply offers retry without waiting for a list refresh', async () => {
  const f = rewardOrderFixture([new Error('reply lost')]);
  f.run('var followUpReads = 0; loadRewards = async () => { followUpReads++; }');
  await f.run(`saveRewardOrder(${JSON.stringify(rewardOrderBody)})`);
  assert.equal(f.run('followUpReads'), 0);
  assert.equal(f.node('retryRewardOrder').hidden, false);
  assert.match(f.node('rewardOrderStatus').textContent, /Cannot connect/i);
});

test('an unconfirmed response keeps the reorder retry but another session cannot submit it', async () => {
  const f = rewardOrderFixture([new Error('reply lost'), {status:403,payload:{error:'Forbidden'}}]);
  await f.run(`saveRewardOrder(${JSON.stringify(rewardOrderBody)})`);
  await f.run('retryRewardOrder()');
  assert.equal(f.node('retryRewardOrder').hidden, false);
  assert.equal(f.calls[0].options.headers['X-EventDesk-Operation-Id'], f.calls[1].options.headers['X-EventDesk-Operation-Id']);
  f.run("state.csrf = 'different-session'");
  await f.run('retryRewardOrder()');
  assert.equal(f.calls.length, 2);
  assert.equal(f.node('retryRewardOrder').hidden, true);
  assert.equal(f.localStorage.length, 1);
});

test('a confirmed reorder rejection lets the operator refresh and try a new order', async () => {
  const f = rewardOrderFixture([new Error('reply lost'),
    {status:400,resolved:true,payload:{error:'Reward order changed. Refresh the list and try again.'}}]);
  await f.run(`saveRewardOrder(${JSON.stringify(rewardOrderBody)})`);
  await f.run('retryRewardOrder()');
  assert.equal(f.node('retryRewardOrder').hidden, true);
  assert.equal(f.localStorage.length, 0);
  assert.match(f.node('rewardOrderStatus').textContent, /Reward order changed/);
});

test('draw form retry uses the original ID without a projector write first', async () => {
  const f = fixture([new Error('lost reply'), {status:200,payload:{winner:{employee_id:'123',name:'Winner'}}}]);
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:'1',round_name:'Original'}})"));
  f.node('prizeSelect').selectedOptions = [{dataset:{prizeName:'Reward'}}];
  f.node('prizeSelect').value = '1';
  f.run("rewardData.prizes[0].id = '1'; state.selectedPrizeId = '1'");
  f.node('roundInput').value = 'Original';
  f.run('refreshStats = async () => {}; loadPrizeList = async () => {}; loadProjectorState = async () => {}; loadWinnerHistory = async () => {}');
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].path, '/api/draw');
  assert.equal(f.calls[1].options.headers['X-EventDesk-Operation-Id'], f.calls[0].options.headers['X-EventDesk-Operation-Id']);
});

test('a lost preparing reply leaves Retry enabled and reuses its operation ID', async () => {
  const f = fixture([new Error('lost reply'), {status:200,resolved:true,payload:{phase:'preparing'}},
    {status:200,payload:{winner:{winner_id:1,employee_id:'0000123'}}}]);
  f.node('roundInput').value = '';
  f.run('renderProjectorState = () => {}; refreshStats = async () => {}; loadPrizeList = async () => {}; loadProjectorState = async () => {}; loadWinnerHistory = async () => {}');
  const prepare = "setProjectorPhase('preparing', {prize:'Reward', round_name:''}, false)";
  await assert.rejects(f.run(prepare));
  f.run("staffProjectorState = {phase:'preparing'}; updateDrawAvailability()");
  assert.equal(f.node('spinButton').disabled, false);
  assert.equal(f.node('spinButton').textContent, 'Retry same draw');
  await f.run('drawWinner({preventDefault(){}})');
  assert.deepEqual(f.calls.map(call => call.path), ['/api/projector/state', '/api/projector/state', '/api/draw']);
  assert.equal(f.calls[1].options.headers['X-EventDesk-Operation-Id'], f.calls[0].options.headers['X-EventDesk-Operation-Id']);
  assert.equal(f.calls[1].options.body, f.calls[0].options.body);
});

test('a rejected draw leaves the selected prize on the projector', async () => {
  const f = fixture([{status:409,payload:{error:'No eligible employees are available.',code:'no_eligible'}}]);
  f.node('roundInput').value = 'Round A';
  f.run('var projectorPhases = []; setProjectorPhase = async (...args) => { projectorPhases.push(args); };');
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.run('projectorPhases.length'), 2);
  assert.equal(f.run('projectorPhases[0][0]'), 'preparing');
  assert.equal(f.run('projectorPhases[1][0]'), 'ready_for_next');
  assert.equal(f.run('projectorPhases[1][1].prize'), 'Reward');
  assert.equal(f.run('projectorPhases[1][1].round_name'), 'Round A');
});

test('old unresolved identities never expire silently and reject another unsafe action', async () => {
  const saved = memoryStorage();
  const first = fixture([new Error('lost reply')], saved);
  await assert.rejects(first.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  for (const [key, value] of saved.entries) saved.setItem(key, JSON.stringify({...JSON.parse(value),created:1}));
  const next = fixture([], saved);
  assert.equal(next.context.window.EventDeskStorage.current().uncertain, true);
  await assert.rejects(next.run("api('/api/admin/employees', {method:'POST',data:{name:'different'}})"), /retry the same action/i);
  assert.equal(next.calls.length, 0);
  assert.equal(saved.length, 1);
});

test('an unresolved draw still allows reward setup without clearing the draw warning', async () => {
  const f = fixture([new Error('lost reply'), {status:200, payload:{id:1}}]);
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  await f.run("api('/api/rewards/draft', {method:'POST',data:{name:'Prize',quantity:1}})");
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].path, '/api/rewards/draft');
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
  await assert.rejects(f.run("api('/api/admin/employees', {method:'POST',data:{name:'Different'}})"),
    /retry the same action/i);
  assert.equal(f.calls.length, 2);
});

test('an unconfirmed draw still allows staff to show a selected prize on the projector', async () => {
  const f = fixture([new Error('lost reply'), {status:200, payload:{phase:'ready_for_next',prize:'Tablet'}}]);
  await assert.rejects(f.run("api('/api/draw', {method:'POST',data:{prize_id:1}})"));
  await f.run("api('/api/projector/state', {method:'POST',data:{phase:'ready_for_next',prize:'Tablet'}})");
  assert.equal(f.calls[1].path, '/api/projector/state');
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
});

test('an awarded prize offers Draw again beyond its quantity', () => {
  const f = fixture([]);
  f.run("rewardData.prizes = [{id:7,name:'Prize seven',quantity:1,drawn:1}]; state.selectedPrizeId = 7; updateDrawAvailability();");
  assert.equal(f.node('spinButton').textContent, 'Draw again');
  assert.equal(f.node('spinButton').disabled, false);
  f.context.window.EventDeskStorage.markUncertain('pending-draw');
  assert.equal(f.node('spinButton').textContent, 'Retry same draw');
});

test('opening Draw as staff prompts for admin login and remembers Draw as the destination', () => {
  const f = fixture([]);
  const routes = [];
  f.context.history = {replaceState:(_state, _title, hash) => routes.push(hash)};
  f.run("state.profile = {role:'staff'}; var loginPrompt = null; showLogin = (...args) => {loginPrompt = args}; goView('draw');");
  assert.deepEqual(routes, ['#/draw']);
  assert.equal(f.run('JSON.stringify(loginPrompt)'), '["",true,"draw"]');
  assert.equal(f.calls.length, 0);
});

test('the draw console can preview another reward during the current reveal', async () => {
  const f = fixture([]);
  f.node('selectedPrize').scrollIntoView = () => {};
  f.run("rewardData.prizes.push({id:2,name:'Tablet',drawn:0}); toast = () => {};");
  f.run("renderProjectorState({sequence:5, phase:'spinning', prize:'Reward'});");
  assert.equal(f.node('spinButton').disabled, true);
  await f.run('selectReward(rewardData.prizes[1])');
  assert.equal(f.run('state.selectedPrizeId'), 2);
  assert.equal(f.node('spinButton').disabled, true);
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.calls.length, 0);
  f.run("renderProjectorState({sequence:6, phase:'winner_announced', prize:'Reward'});");
  assert.equal(f.run('state.selectedPrizeId'), 2);
  assert.equal(f.node('spinButton').disabled, false);
});

test('staff opens Lucky Spin only for the assigned motorcycle, including during a saved roll', async () => {
  const f = fixture([]);
  f.run("rewardData.prizes.push({id:23,name:'Grand Filano 2026',drawn:0});");
  f.run("var opened = []; openProjectorWindow = (id, game) => opened.push([id,game]);");
  f.run("renderProjectorState({sequence:5,phase:'preparing',dice_prize_id:23,dice_active:true,prize:'Grand Filano 2026'});");
  assert.equal(f.node('spinButton').textContent, 'Open Lucky Spin');
  assert.equal(f.node('spinButton').disabled, false);
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.run('JSON.stringify(opened)'), '[[23,"dice"]]');
  f.run('state.selectedPrizeId = 1; updateDrawAvailability();');
  assert.equal(f.node('spinButton').disabled, true);
  assert.equal(f.calls.length, 0);
});

test('staff can reopen active MD Plinko and preview another reward without advancing the draw', async () => {
  const f = fixture([]);
  const card = f.node('rewardCard');
  f.context.document.querySelectorAll = () => [card];
  f.node('selectedPrize').scrollIntoView = () => {};
  f.run("rewardData.prizes.push({id:2,name:'Special Gift from MD',drawn:0});");
  f.run("var opened = []; openProjectorWindow = id => opened.push(id); toast = () => {};");
  const active = {sequence:5, phase:'preparing', plinko_prize_id:2, plinko_active:true, prize:'Special Gift from MD'};
  f.run('renderProjectorState(' + JSON.stringify(active) + ')');
  assert.equal(f.node('spinButton').textContent, 'Open Quick Plinko');
  assert.equal(f.node('spinButton').disabled, false);
  await f.run('drawWinner({preventDefault(){}})');
  assert.deepEqual([...f.run('opened')], [2]);
  assert.equal(card.disabled, false);
  assert.equal(f.node('readyNextDraw').disabled, true);
  await f.run('selectReward(rewardData.prizes[0])');
  assert.equal(f.run('state.selectedPrizeId'), 1);
  assert.equal(f.node('spinButton').textContent, 'Draw');
  assert.equal(f.node('spinButton').disabled, true);
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.calls.length, 0);
  f.run('renderProjectorState(' + JSON.stringify(active) + ')');
  assert.equal(f.run('state.selectedPrizeId'), 1);
  f.run('renderProjectorState(' + JSON.stringify({...active, sequence:6, phase:'winner_announced',plinko_active:false}) + ')');
  assert.equal(f.run('state.selectedPrizeId'), 1);
  assert.equal(f.node('spinButton').disabled, false);
});

test('preparing locks a new draw and rapid submissions record one winner after the projector is ready', async () => {
  const f = fixture([{status:200,payload:{winner:{winner_id:22,employee_id:'0100002',name:'Synthetic two'}}}]);
  f.node('roundInput').value = '';
  f.run(`rewardData.prizes[0].drawn = 1; winnerData = [{winner_id:21,prize_id:1,status:'active'}];
    renderSelectedPrizeWinners = () => {}; loadWinnerHistory = loadProjectorState = loadPrizeList = refreshStats = async () => {};
    setProjectorPhase = async () => {};
    renderProjectorState({phase:'preparing', prize:'Reward', sequence:8, plinko_active:false});`);
  assert.equal(f.node('spinButton').textContent, 'Draw again');
  assert.equal(f.node('spinButton').disabled, true);
  await f.run('drawWinner({preventDefault(){}})');
  assert.equal(f.calls.length, 0);
  f.run("renderProjectorState({phase:'ready_for_next', prize:'Reward', sequence:9, plinko_active:false});");
  assert.equal(f.node('spinButton').disabled, false);
  await f.run('Promise.all([drawWinner({preventDefault(){}}), drawWinner({preventDefault(){}})])');
  assert.deepEqual(f.calls.map(call => call.path), ['/api/draw']);
  assert.deepEqual([...f.run('winnerData.map(w => w.winner_id)')], [22,21]);
});

test('clicking the published prize card sends it directly to the projector', async () => {
  const f = fixture([]);
  f.node('selectedPrize').scrollIntoView = () => {};
  f.context.document.createElement = tag => ({
    tag, dataset:{}, children:[], classList:{add() {}},
    append(...children) { this.children.push(...children); },
    addEventListener(type, callback) { this[type] = callback; }
  });
  f.run('var projectorSelections = []; renderSelectedPrize = () => {}; setProjectorPhase = async (...args) => { projectorSelections.push(args); };');
  const card = f.run("rewardRow({id:3,name:'Tablet',quantity:1}, false, 1)");
  assert.equal(card.tag, 'button');
  assert.equal(card.type, 'button');
  assert.ok(card.children.every(child => child.tag !== 'button'));
  card.click();
  assert.equal(f.run('state.selectedPrizeId'), 3);
  assert.equal(f.run('JSON.stringify(projectorSelections)'),
    '[["ready_for_next",{"prize":"Tablet"},false]]');
});

test('only a confirmed prize selection signals other windows to refresh', async () => {
  const f = fixture([{status:200, payload:{phase:'ready_for_next', sequence:7}}, {status:409, payload:{error:'Busy'}}]);
  const messages = [];
  f.context.location = {origin:'https://event.example'};
  f.context.window.testProjector = {closed:false, postMessage:(message, origin) => messages.push([message, origin])};
  f.run('projectorPopup = window.testProjector');
  f.run('renderProjectorState = () => {}');
  await f.run("setProjectorPhase('ready_for_next', {prize:'Tablet'}, false)");
  assert.equal(f.localStorage.getItem('eventdesk-projector-selection'), '7');
  assert.equal(JSON.stringify(messages), JSON.stringify([[{type:'eventdesk-projector-selection',
    state:{phase:'ready_for_next',sequence:7}}, 'https://event.example']]));
  f.localStorage.removeItem('eventdesk-projector-selection');
  await assert.rejects(f.run("setProjectorPhase('ready_for_next', {prize:'Watch'}, false)"));
  assert.equal(f.localStorage.getItem('eventdesk-projector-selection'), null);
  assert.equal(messages.length, 1);
});

test('staff restores the saved prize on refresh and publishes a cleared selection', async () => {
  const f = fixture([{status:200, payload:{phase:'ready_for_next', sequence:7, prize:'Tablet'}},
    {status:200, payload:{phase:'ready_for_next', sequence:8, prize:null}}]);
  f.run("rewardData.prizes = [{id:3,name:'Tablet',drawn:0}];");
  await f.run('loadProjectorState()');
  assert.equal(f.node('selectedPrizeName').textContent, 'Tablet');
  await f.run('selectReward(null)');
  assert.equal(f.node('selectedPrizeName').textContent, 'Select a prize below');
  assert.deepEqual(JSON.parse(f.calls[1].options.body), {phase:'ready_for_next', prize:null});
  assert.equal(f.localStorage.getItem('eventdesk-projector-selection'), '8');
  f.run("renderProjectorState({phase:'ready_for_next',sequence:7,prize:'Tablet'});");
  assert.equal(f.node('selectedPrizeName').textContent, 'Select a prize below');
});

test('staff can delete one selected prize winner', async () => {
  const f = fixture([{status:200, payload:{removed:1}}]);
  f.context.window.confirm = () => true;
  f.run("winnerData = [{winner_id:21,prize_id:1,name:'Guest',status:'active'}]; renderSelectedPrizeWinners = () => {}; updateDrawAvailability = () => {}; loadWinnerHistory = async () => {}; loadPrizeList = async () => {}; refreshStats = async () => {}; loadProjectorState = async () => {}");
  await f.run("deleteSelectedWinner(winnerData[0])");
  assert.equal(f.calls[0].path, '/api/winners/remove');
  assert.deepEqual(JSON.parse(f.calls[0].options.body), {winner_id:21});
});

test('projector button reports opening and open states', () => {
  const f = fixture([]);
  f.run("setProjectorButtonState('opening')");
  assert.equal(f.node('openProjector').textContent, 'Opening projector…');
  f.run("setProjectorButtonState('open')");
  assert.equal(f.node('openProjector').textContent, 'Projector open');
});

test('staff audio keeps the saved effects volume without starting an audio context', () => {
  const f = fixture([]);
  let created = 0;
  f.context.window.AudioContext = class { constructor() { created++; } };
  f.context.window.addEventListener = () => {};
  const effects = f.node('projectorEffectsVolume');
  effects.addEventListener = (_event, callback) => { effects.input = callback; };
  f.localStorage.setItem('eventdesk-projector-volumes', JSON.stringify({music:.45, effects:.61}));
  f.run(fs.readFileSync('static/projector-audio.js', 'utf8'));
  f.run('bindProjectorVolumes()');
  assert.equal(effects.value, 61);
  effects.value = 83; effects.input();
  assert.deepEqual(JSON.parse(f.localStorage.getItem('eventdesk-projector-volumes')), {effects:.83});
  assert.equal(created, 0);
});

test('opening projector does not start a new save while a previous save is unconfirmed', () => {
  const f = fixture([]);
  f.context.window.open = () => ({closed:false, focus() {}});
  f.context.setInterval = () => 1;
  f.run("window.EventDeskStorage.markUncertain('pending-save'); openProjectorWindow()");
  assert.equal(f.node('openProjector').textContent, 'Projector open');
  assert.equal(f.calls.length, 0);
  assert.equal(f.context.window.EventDeskStorage.current().uncertain, true);
});

test('optional offline backup failure keeps SQL online actions available', async () => {
  const f = fixture([{status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced','x-eventdesk-backup':'unavailable'}},
    {status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced','x-eventdesk-backup':'stale'}},
    {status:200, headers:{'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced','x-eventdesk-backup':'current'}}]);
  await f.run("api('/api/stats')");
  assert.equal(f.node('storageStatus').textContent, 'API connected · Cloudflare quota limit reached');
  assert.equal(f.node('spinButton').disabled, false);
  assert.equal(f.context.window.EventDeskStorage.current().backup, 'unavailable');
  await f.run("api('/api/stats')");
  assert.equal(f.node('storageStatus').textContent, 'API connected · Cloudflare backup updating');
  await f.run("api('/api/stats')");
  assert.equal(f.node('storageStatus').hidden, true);
});

test('the confirmation flow treats a queued duplicate as pending rather than a confirmed check-in', async () => {
  const f = fixture([{status:202, headers:{'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending'},
    payload:{pending_sync:true, state:'already_done', person:{employee_id:'1234567',name:'Example',department:'IT'}}}]);
  f.run(`globalThis.receiptFields = new Map();
    globalThis.work = {mode:'checkin',person:{employee_id:'1234567'},lookup:{code:'example-qr'},
      scanSequence:1,lookupRequestId:1,confirm:{},mobileSubmit:{},mobileClear:{},
      receipt:{hidden:true,querySelector(selector){if(!receiptFields.has(selector)) receiptFields.set(selector,{textContent:''}); return receiptFields.get(selector);}},
      announcement:{textContent:''},successFeedback:{hidden:true}};
    resetWorkspace = () => {}; employeePopupOpen = () => false; setCheckinSaving = () => {};`);
  await f.run('confirmAction(work)');
  assert.equal(f.run("receiptFields.get('.receipt-status').textContent"), 'Saved offline');
  assert.match(f.run('work.announcement.textContent'), /will sync when connected/i);
  assert.equal(f.run('work.successFeedback.hidden'), true);
  assert.equal(f.calls.length, 1);
});

test('sync completion preserves an active draw or image-upload lock', () => {
  const f = fixture([]);
  const service = f.context.window.EventDeskStorage;
  service.update(headers({'x-eventdesk-storage':'sqlite','x-eventdesk-sync':'pending'}), {});
  f.run('state.drawing = true');
  service.update(headers({'x-eventdesk-storage':'sql','x-eventdesk-sync':'synced'}), {});
  assert.equal(f.node('spinButton').disabled, true);
  f.run('state.drawing = false; state.prizeImageUploading = true; updateDrawAvailability()');
  assert.equal(f.node('spinButton').disabled, true);
  f.run('state.prizeImageUploading = false; updateDrawAvailability()');
  assert.equal(f.node('spinButton').disabled, false);
});
