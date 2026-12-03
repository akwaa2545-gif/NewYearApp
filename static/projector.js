'use strict';

const byId = id => document.getElementById(id);
if (new URLSearchParams(location.search).get('visual') === 'childhood') document.body.dataset.visual = 'childhood';
let openingWelcome = new URLSearchParams(location.search).get('intro') === '1';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let digitSequence = -1, localDrawWinner = null, initialSequence = null;
let slotLeverPull = null, lastSlotDraw = null;
let lastRevealedDraw = null;
let soundStatus = 'blocked';
const projectorAudio = window.EventDeskProjectorAudio?.create(status => {
  soundStatus = status;
  const button = byId('soundToggle');
  button.hidden = status === 'enabled';
  button.textContent = status === 'muted' ? 'Unmute sound' : 'Enable sound';
});
let boardPrizes = [], boardPage = 0, boardSelected = '';
let refreshInFlight = false, lastRenderedSequence = -1, lastRenderedPhase = -1;
let queuedSelectionSequence = -1, queuedStateRefresh = false;
let requestedPrize = null, displayedPrize = null, prizeAnimation = null;
let preparedPrizePhoto = null;
let deferredProjectorState = null, pendingReelState = null;
const WINNER_HOLD_MS = 5000;
const REEL_FOCUS_HOLD_MS = 3000;
let winnerHoldTimer = null;
let reelFocusTimer = null, reelFocusPrizeId = null, activeArcadeReveal = null;
let boardSignature = '', posterSignature = '', boardCards = [], posterCards = [], lastRenderedSignature = '';
let posterSelection = null;
let posterMotion = null;
const POSTER_ENTRY_MS = 500;
let projectorCsrf = '', projectorDrawing = false, currentPhase = 'waiting', pendingPrize = null;
let projectorCanDraw = false;
let currentView = 'overview', latestState = null, selectedPrizeId = null, localPrizePreviewId = null;
let dismissedPrizeSequence = null;
let projectorActivity = null, projectorReady = false, statePollTimer = null;
let statePollingEnabled = false, statePollFailures = 0, stateRead = null;
const projectorDigits = window.EventDeskDigitDraw?.create(byId('projectorDigits'),
  {led:Boolean(byId('plinko-led-glyph-0')), reducedMotion:reducedMotion.matches, onTick:projectorAudio?.reelTick});
const projectorWinnerDigits = window.EventDeskDigitDraw?.create(byId('projectorWinnerId'), {reducedMotion:true});
const energy = window.EventDeskEnergy.create({
  audio:projectorAudio, reducedMotion, onChange:() => renderView(),
  onDraw:id => {
    if (!document.hidden && !byId('confirmProjectorDraw').disabled && id === selectedPrizeId)
      void drawProjectorPrize(boardPrizes.find(prize => prize.id === id));
    else { energy.select(null); renderView(); }
  }
});
const standardResumeKey = 'eventdesk-projector-standard-draw';
let standardResume = null;
try { standardResume = JSON.parse(sessionStorage.getItem(standardResumeKey)); } catch (_) {}
function rememberStandardDraw(value) {
  standardResume = value;
  try {
    if (value) sessionStorage.setItem(standardResumeKey, JSON.stringify(value));
    else sessionStorage.removeItem(standardResumeKey);
  } catch (_) {}
}
function awaitingStandardResult() {
  return Boolean(standardResume?.confirmed && lastRenderedSequence <= standardResume.after);
}
const plinkoStage = window.EventDeskPlinkoStage?.create({
  quick:true,
  audio:projectorAudio, reducedMotion, getCsrf:() => projectorCsrf, canDraw:() => projectorCanDraw,
  onChange:() => renderView(),
  onWinner:celebrateWinner
});

const wheelDial = byId('wheelDial');
const wheelBoard = wheelDial && window.EventDeskWeightedWheel?.create(wheelDial, reducedMotion);
const wheelStage = wheelBoard && window.EventDeskPlinkoStage?.create({
  quick:true, wheel:wheelBoard,
  audio:projectorAudio, reducedMotion, getCsrf:() => projectorCsrf, canDraw:() => projectorCanDraw,
  onChange:() => renderView(),
  onWinner:celebrateWinner
});

const spinBoard = window.EventDeskLuckySpinBoard?.create(byId('luckySpinReels'), reducedMotion);
const spinStage = spinBoard && window.EventDeskPlinkoStage?.create({
  quick:true, reels:spinBoard,
  audio:projectorAudio, reducedMotion, getCsrf:() => projectorCsrf, canDraw:() => projectorCanDraw,
  onChange:() => renderView(), onWinner:celebrateWinner
});

const arcadeGames = [
  {key:'plinko', stage:plinkoStage}, {key:'wheel', stage:wheelStage}, {key:'dice', stage:spinStage}
];
for (const game of arcadeGames) {
  game.dismissalKey = 'eventdesk-dismissed-quick-' + game.key;
  game.dismissed = null;
  try { game.dismissed = sessionStorage.getItem(game.dismissalKey); } catch (_) {}
}
const prizeRequestParams = new URLSearchParams(location.search);
let staffArcadeRequest = arcadeGames.map(game => prizeRequestParams.get(game.key)).find(Boolean);
let earlyArcadeRequest = null;

function arcadeForPrize(id) {
  if (id == null) return null;
  return arcadeGames.find(game => String(latestState?.[game.key + '_prize_id']) === String(id));
}

function isArcadePrize(id) {
  return Boolean(arcadeForPrize(id));
}

function assignedArcadeDraw(game) {
  const draw = game?.stage?.draw();
  return draw && arcadeForPrize(draw.prize_id) === game ? draw : null;
}

function visibleArcadeDraw() {
  let completed = null;
  for (const game of arcadeGames) {
    const draw = assignedArcadeDraw(game);
    if (draw?.status === 'active') return draw;
    if (draw?.status === 'completed' && String(draw.id) !== game.dismissed
        && boardPrizes.some(prize => arcadeForPrize(prize.id) === game && latestState?.prize === prize.name)) completed = draw;
  }
  return completed;
}

function arcadeDrawBusy() {
  return arcadeGames.some(game => game.stage?.busy() || assignedArcadeDraw(game)?.status === 'active');
}

function projectorBackgroundAllowed() { return projectorReady && projectorActivity?.isActive() === true; }

// The audience display can be visible on another monitor while staff use the draw window.
function projectorStatePollingAllowed() { return projectorReady && statePollingEnabled && !document.hidden; }

function pauseProjectorBackground() {
  statePollingEnabled = false;
  clearTimeout(statePollTimer); statePollTimer = null;
  queuedSelectionSequence = -1;
  queuedStateRefresh = false;
  if (projectorReady) setConnection('offline', 'Paused');
}

function projectorPollDelay(state) {
  if (statePollFailures) return statePollFailures === 1 ? 30000 : 60000;
  const phase = state?.phase;
  const active = ['preparing','spinning','winner_selected'].includes(phase)
    || (phase === 'ready_for_next' && state.prize)
    || projectorDigits?.isSpinning() || winnerHoldTimer !== null;
  return active ? 3000 : 15000;
}

function scheduleProjectorPoll(state) {
  clearTimeout(statePollTimer);
  statePollTimer = setTimeout(refreshProjectorState, projectorPollDelay(state));
}

async function refreshProjectorState() {
  if (!projectorStatePollingAllowed() || refreshInFlight) return;
  clearTimeout(statePollTimer); statePollTimer = null;
  if (projectorBackgroundAllowed()) void window.EventDeskStorage?.confirmBackup?.(true);
  let state;
  refreshInFlight = true;
  try { state = await loadState(); statePollFailures = 0; }
  catch (_) {
    statePollFailures = Math.min(statePollFailures + 1, 2);
    if (projectorStatePollingAllowed()) setConnection('offline', 'Reconnecting');
  }
  finally {
    refreshInFlight = false;
    const needsRefresh = queuedStateRefresh || queuedSelectionSequence > lastRenderedSequence;
    queuedSelectionSequence = -1;
    queuedStateRefresh = false;
    if (projectorStatePollingAllowed()) {
      if (needsRefresh) void refreshProjectorState();
      else scheduleProjectorPoll(latestState ?? state);
    }
  }
}

function startProjectorBackground() {
  if (projectorActivity || !window.EventDeskActivity) return;
  projectorActivity = window.EventDeskActivity.create();
  window.addEventListener('message', event => {
    if (!projectorStatePollingAllowed() || !window.opener || event.source !== window.opener ||
        event.origin !== location.origin || event.data?.type !== 'eventdesk-projector-selection') return;
    const selection = event.data.state;
    if (!Number.isSafeInteger(selection?.sequence) || selection.sequence <= lastRenderedSequence ||
        !['ready_for_next', 'preparing'].includes(selection.phase)) return;
    render(selection);
    if (!refreshInFlight) scheduleProjectorPoll(latestState);
  });
  window.addEventListener('storage', event => {
    if (!event.newValue || !projectorStatePollingAllowed()) return;
    if (event.key === 'eventdesk-projector-draw') {
      if (refreshInFlight) queuedStateRefresh = true;
      else void refreshProjectorState();
      return;
    }
    if (event.key !== 'eventdesk-projector-selection') return;
    const sequence = Number(event.newValue);
    if (!Number.isSafeInteger(sequence) || sequence <= lastRenderedSequence) return;
    if (refreshInFlight) queuedSelectionSequence = Math.max(queuedSelectionSequence, sequence);
    else void refreshProjectorState();
  });
  const syncVisibility = () => {
    if (document.hidden) return pauseProjectorBackground();
    if (statePollingEnabled) return;
    statePollingEnabled = true;
    prepareUpcomingPrizePhoto();
    if (refreshInFlight) queuedStateRefresh = true;
    else void refreshProjectorState();
  };
  document.addEventListener('visibilitychange', syncVisibility);
  window.addEventListener('pagehide', pauseProjectorBackground);
  window.addEventListener('pageshow', syncVisibility);
  syncVisibility();
}
const phaseOrder = {waiting:0, preparing:1, spinning:2, winner_selected:3, winner_announced:4, ready_for_next:5};
const shortRewardNames = [
  [/Special Gift (?:from|form) MD/i, 'Special Gift from MD'],
  [/Yamaha Grand Filano/i, 'Grand Filano 2026'],
  [/iPhone 18 Pro Max/i, 'iPhone 18 Pro Max'],
  [/iPad Pro/i, 'iPad Pro 11 inch'],
  [/Samsung Galaxy S26 Ultra/i, 'Galaxy S26 Ultra'],
  [/Bosch.*9 kg.*Dryer/i, 'Bosch 9 kg Dryer'],
  [/Bosch.*Dryer/i, 'Bosch Dryer'],
  [/Bosch.*Washing Machine/i, 'Bosch 10 kg Washer'],
  [/Gold Necklace 1 salueng/i, 'Gold Necklace 1 salueng'],
  [/Gold Necklace/i, 'Gold Necklace ¼ Baht'],
  [/TOSHIBA.*Refrigerator/i, 'TOSHIBA 16.2Q Refrigerator'],
  [/LG.*Refrigerator/i, 'LG Refrigerator'],
  [/Samsung.*Mini LED.*Smart TV/i, 'Samsung Mini LED 55-inch TV'],
  [/Samsung.*Smart TV/i, 'Samsung 55-inch TV'],
  [/Apple Watch Series 12 GPS/i, 'Apple Watch Series 12 GPS'],
  [/Apple Watch Series 12/i, 'Apple Watch Series 12'],
];
const showPrizeNames = [
  /Special Gift (?:from|form) MD/i, /Yamaha Grand Filano/i,
  /iPhone 18 Pro Max/i, /iPad Pro/i, /Samsung Galaxy S26 Ultra/i,
  /Bosch.*Dryer/i, /Bosch.*Washing Machine/i, /Gold Necklace/i,
  /TOSHIBA.*Refrigerator/i, /Samsung.*Mini LED.*Smart TV/i,
  /Apple Watch Series 12/i,
];
// Match showPrizeNames. The offsets account for transparent padding in the showcase photos.
const posterPhotoOffsets = [0, 1.3, .7, .25, 1.5, .65, .25, .3, .6, 3.4, 2];
const boardPageSize = 11;
function prizeNumber(prize) {
  const savedNumber = Number(prize.number);
  if (Number.isInteger(savedNumber) && savedNumber > 0) return savedNumber;
  const index = showPrizeNames.findIndex(pattern => pattern.test(prize.name || ''));
  return index < 0 ? 0 : index + 1;
}
function nextUnfinishedPrize() {
  const index = boardPrizes.findIndex(prize => prize.id === selectedPrizeId);
  return boardPrizes[index + 1] || boardPrizes[0];
}
function projectorRewardName(name) {
  return shortRewardNames.find(([pattern]) => pattern.test(name || ''))?.[1] || name;
}

function showcasePrizeRanks(prizes) {
  const featured = prizes.find(prize => showPrizeNames[0].test(prize.name));
  return new Map(prizes.filter(prize => prize !== featured).map((prize, index) => [prize.id, index + 1]));
}

function makePrizeBadge(rank, overview = false) {
  const badge = document.createElement('span');
  badge.className = 'poster-prize-rank';
  if (rank === undefined) {
    badge.classList.add('poster-prize-rank--award');
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', 'Secret Prize');
    return badge;
  }
  const suffix = rank % 100 >= 11 && rank % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][rank % 10] || 'th';
  badge.textContent = `${rank}${suffix}`;
  if (overview) {
    const ordinal = document.createElement('span'), ending = document.createElement('sup');
    ordinal.className = 'medal-ordinal';
    ordinal.textContent = String(rank);
    ending.textContent = suffix;
    ordinal.append(ending);
    badge.replaceChildren(ordinal);
    badge.setAttribute('aria-label', `${rank}${suffix} Prize`);
  }
  return badge;
}

function text(id, value) { const node = byId(id); if (node) node.textContent = value ?? ''; }
function phaseCopy(phase) {
  return ({
    waiting: ['Waiting', ''],
    preparing: ['Get ready', ''],
    spinning: ['Revealing employee ID', 'Digits stop one at a time'],
    winner_selected: ['Final digits', ''],
    winner_announced: ['Congratulations', ''],
    ready_for_next: ['Ready', ''],
  }[phase] || ['Waiting', '']);
}
function setConnection(mode, label) {
  const badge = byId('connectionBadge');
  badge.className = `connection-badge is-${mode}`;
  badge.querySelector('span').textContent = label;
}
function createConfetti() {
  const host = byId('celebration');
  if (reducedMotion.matches) return;
  host.replaceChildren();
  for (let index = 0; index < 26; index += 1) {
    const item = document.createElement('i');
    item.className = 'confetti';
    item.style.left = `${2 + Math.random() * 96}%`;
    item.style.setProperty('--delay', `${Math.random() * .4}s`);
    item.style.setProperty('--fall', `${1.8 + Math.random() * .9}s`);
    item.style.setProperty('--drift', `${-8 + Math.random() * 16}vw`);
    host.append(item);
  }
}
function applyDeferredProjectorState() {
  if (winnerHoldTimer !== null || !deferredProjectorState) return;
  const next = deferredProjectorState;
  deferredProjectorState = null;
  render(next);
}

function winnerFromNextSnapshot(state, id, next) {
  if (next.show_employee_id === false) return null;
  // The server may move on between polls. New saved winners for this prize
  // still carry the exact employee ID that the current reels landed on.
  const winnersFor = snapshot => snapshot.prizes?.find(prize => prize.name === state.prize)?.winners || [];
  const matchId = winner => winner.employee_id === id;
  const latest = winnersFor(next).filter(matchId);
  return latest.length > winnersFor(state).filter(matchId).length ? latest.at(-1) : null;
}

function resetSlotLever() {
  slotLeverPull?.cancel();
  slotLeverPull = null;
}

function spinIdentity(state) {
  return state.spin_started_at ? JSON.stringify([state.spin_started_at, state.prize, state.round_name]) : null;
}

function pullSlotLever(state) {
  const draw = spinIdentity(state) ?? state.sequence;
  if (draw === lastSlotDraw) return;
  lastSlotDraw = draw;
  resetSlotLever();
  if (reducedMotion.matches) return;
  slotLeverPull = byId('slotLeverArm')?.animate?.([
    {transform:'rotate(18deg)', offset:0},
    {transform:'rotate(105deg)', offset:.42},
    {transform:'rotate(105deg)', offset:.52},
    {transform:'rotate(12deg)', offset:.88},
    {transform:'rotate(18deg)', offset:1},
  ], {duration:640, easing:'ease-in-out'});
}

function startDigitDraw(state) {
  if (digitSequence !== state.sequence) {
    digitSequence = state.sequence;
    projectorDigits?.reset();
    projectorAudio?.startDraw();
    pullSlotLever(state);
  }
  const id = state.show_employee_id === false ? '' : state.draw_employee_id || state.winner?.employee_id
    || (localDrawWinner?.prizeId === selectedPrizeId && localDrawWinner.sequence === state.sequence
      ? localDrawWinner.employeeId : '');
  if (!id) { projectorDigits?.pending(); return; }
  const hasSavedDuration = Object.hasOwn(state, 'spin_duration_ms');
  const duration = hasSavedDuration ? state.spin_duration_ms : Date.parse(state.reveal_at) - Date.parse(state.spin_started_at);
  // Older draws used seven seconds server-side even with the default reel animation.
  const minimum = hasSavedDuration ? 3000 : 8000;
  const configuredDuration = Number.isInteger(duration) && duration >= minimum && duration <= 30000 ? duration : undefined;
  projectorDigits?.play(id, () => {
    projectorAudio?.finishDraw();
    if (latestState?.sequence === state.sequence) {
      const next = deferredProjectorState;
      if (latestState.phase === 'winner_announced') {
        if (next?.show_employee_id === false && latestState.show_employee_id !== false) {
          render({...latestState, show_employee_id:false});
        } else renderView();
      } else if (next) {
        const winner = latestState.winner || winnerFromNextSnapshot(latestState, id, next);
        if (winner) render({...latestState, phase:'winner_announced', winner,
          show_employee_id:latestState.show_employee_id !== false && next.show_employee_id !== false});
      } else if (configuredDuration && !reducedMotion.matches && projectorStatePollingAllowed()) {
        // The last reel can stop between two server polls.
        if (refreshInFlight) queuedStateRefresh = true;
        else void refreshProjectorState();
      }
    }
    applyDeferredProjectorState();
  }, configuredDuration);
}
function winnerIdentity(state) {
  return spinIdentity(state) ?? (state.winner.winner_id == null ? String(state.sequence) : 'winner:' + state.winner.winner_id);
}

function cancelReelFocusReset() {
  if (reelFocusTimer === null) return;
  clearTimeout(reelFocusTimer);
  reelFocusTimer = reelFocusPrizeId = null;
  byId('drawStage').classList.remove('is-reel-focus');
}

function focusWinner() {
  cancelReelFocusReset();
  reelFocusPrizeId = selectedPrizeId;
  byId('drawStage').classList.add('is-reel-focus');
  reelFocusTimer = setTimeout(() => {
    const arcade = arcadeForPrize(reelFocusPrizeId);
    cancelReelFocusReset();
    if (arcade) renderView();
  }, REEL_FOCUS_HOLD_MS);
}

function celebrateWinner() {
  createConfetti();
  projectorAudio?.celebrate();
}

function displayWinnerDetails(state) {
  const winner = state.winner;
  const id = state.show_employee_id === false ? '' : winner.employee_id || '';
  const boxesShown = projectorDigits?.show(id) === true;
  projectorWinnerDigits?.reset();
  text('projectorDrawIdFallback', boxesShown ? '' : id);
  byId('projectorDrawIdFallback').hidden = boxesShown || !id;
  const winnerName = byId('projectorDrawWinnerName');
  const name = winner.name || 'Winner';
  if (winnerName.textContent !== name) winnerName.textContent = name;
  winnerName.hidden = false;
  text('winnerPrize', projectorRewardName(winner.prize || state.prize) || 'Prize');
  text('projectorWinnerName', name);
  text('projectorWinnerMeta', winner.department || '');
  byId('projectorWinnerMeta').hidden = !winner.department;
  byId('drawStage').classList.add('is-revealed');
  text('winnerRound', winner.round_name || state.round_name || '');
  byId('winnerStage').hidden = true; byId('drawStage').hidden = false;
  byId('projectorDigits').hidden = byId('slotCabinet').hidden = !boxesShown;
}
function showWinner(state) {
  if (!state.winner || (state.show_employee_id !== false && digitSequence === state.sequence && projectorDigits?.isSpinning())) return;
  displayWinnerDetails(state);
  const draw = winnerIdentity(state);
  if (lastRevealedDraw !== draw) {
    lastRevealedDraw = draw;
    const liveReveal = digitSequence === state.sequence || Number(state.sequence) !== initialSequence;
    cancelReelFocusReset();
    if (!liveReveal) byId('drawStage').classList.remove('is-reel-focus');
    createConfetti();
    if (liveReveal) {
      projectorAudio?.celebrate();
      focusWinner();
    }
    if (digitSequence === state.sequence && !reducedMotion.matches) {
      // Give the reveal and the five-second victory cue time before moving on.
      winnerHoldTimer = setTimeout(() => {
        winnerHoldTimer = null;
        if (deferredProjectorState) applyDeferredProjectorState();
        else renderView();
      }, WINNER_HOLD_MS);
    }
  }
}
function showDraw(state) {
  const stage = byId('drawStage');
  const drawing = state.phase === 'spinning' || state.phase === 'winner_selected';
  cancelReelFocusReset();
  byId('winnerStage').hidden = true; stage.hidden = false;
  byId('projectorDigits').hidden = byId('slotCabinet').hidden = false;
  stage.classList.remove('is-revealed');
  stage.classList.toggle('is-reel-focus', drawing);
  byId('projectorWinnerMeta').hidden = true;
  byId('projectorDrawWinnerName').hidden = true;
  byId('projectorDrawIdFallback').hidden = true;
  const copy = phaseCopy(state.phase); text('phaseTitle', copy[0]); text('phaseDetail', copy[1]);
  if (drawing) startDigitDraw(state);
  else {
    resetSlotLever();
    if (energy.phase !== 'charging' && energy.phase !== 'pulse') projectorAudio?.reset();
    projectorDigits?.reset();
    projectorWinnerDigits?.reset();
  }
}
function fitPrizeNameplate(label) {
  if (!label.clientWidth || !label.firstChild) return;
  label.classList.remove('can-wrap');
  label.style.removeProperty('--letter-scale');
  const range = document.createRange();
  range.selectNodeContents(label);
  const fits = () => {
    const ink = range.getBoundingClientRect();
    return ink.width <= label.clientWidth * .83 + 1 && ink.height <= label.clientHeight * .72;
  };
  if (fits()) return;
  // Try one line down to a projector-readable size before allowing a second line.
  let small = .044, large = .06;
  label.style.setProperty('--letter-scale', small);
  if (!fits()) {
    label.classList.add('can-wrap');
    label.style.removeProperty('--letter-scale');
    if (fits()) return;
    small = .016;
  }
  for (let i = 0; i < 7; i++) {
    const middle = (small + large) / 2;
    label.style.setProperty('--letter-scale', middle);
    if (fits()) small = middle;
    else large = middle;
  }
  label.style.setProperty('--letter-scale', small);
}

// Fit the visible product; the original image, including soft shadows, stays intact.
function alignPrizePhoto(visual, image) {
  const {naturalWidth:width, naturalHeight:height} = image;
  if (!width || !height) return;
  visual.style.setProperty('--photo-ratio', String(width / height));
  const sample = document.createElement('canvas');
  const scale = Math.min(1, 256 / Math.max(width, height));
  sample.width = Math.max(1, Math.round(width * scale));
  sample.height = Math.max(1, Math.round(height * scale));
  const context = sample.getContext('2d');
  if (!context) return;
  context.drawImage(image, 0, 0, sample.width, sample.height);
  const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
  let left = sample.width, top = sample.height, right = 0, bottom = 0;
  for (let y = 0; y < sample.height; y++) {
    for (let x = 0; x < sample.width; x++) {
      if (pixels[(y * sample.width + x) * 4 + 3] < 96) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  if (right <= left) return;
  visual.style.setProperty('--ink-width', String((right - left) / sample.width));
  visual.style.setProperty('--ink-height', String((bottom - top) / sample.height));
  visual.style.setProperty('--photo-center-shift', (50 - 50 * (left + right) / sample.width) + '%');
  visual.style.setProperty('--photo-bottom-gap', (100 * (1 - bottom / sample.height)) + '%');
}

function makePrizeGroup(request) {
  const group = document.createElement('div');
  group.className = 'prize-block';
  if (request.id === null) {
    group.setAttribute('role', 'img');
    group.setAttribute('aria-label', 'Mystery prize. Waiting for staff to select a prize.');
    group.append(byId('mysteryPrizeLayer').content.cloneNode(true));
    return {group};
  }
  const visual = document.createElement('div');
  const label = document.createElement('strong'), number = document.createElement('span');
  const round = document.createElement('small');
  const image = request.image || document.createElement('img');
  visual.className = 'prize-visual';
  if (request.image) alignPrizePhoto(visual, image);
  visual.hidden = !request.image;
  label.className = 'prize-nameplate';
  label.lang = /[\u0e00-\u0e7f]/u.test(request.label) ? 'th' : 'en';
  label.textContent = request.label;
  number.hidden = round.hidden = true;
  number.textContent = request.number;
  round.textContent = request.round;
  visual.append(image);
  group.append(visual, number, label, round, byId('prizePlaqueLayer').content.cloneNode(true));
  if (request.id !== undefined) group.append(makePrizeBadge(request.rank));
  return {group, visual, image, label, number, round};
}

function presentPrize(request) {
  if (request !== requestedPrize || !request.ready || prizeAnimation || posterMotion || displayedPrize === request) return;
  const track = byId('prizeTrack'), parts = makePrizeGroup(request);
  const outgoing = track.firstElementChild;
  const slide = outgoing && displayedPrize.id !== request.id && !reducedMotion.matches && track.animate;
  const commit = () => {
    outgoing?.remove();
    parts.group.classList.remove('is-incoming');
    parts.group.removeAttribute('aria-hidden');
    if (parts.label) {
      parts.visual.id = 'projectorPrizeVisual';
      parts.image.id = 'projectorPrizeImage';
      parts.label.id = 'projectorPrize';
      parts.number.id = 'projectorPrizeNumber';
      parts.round.id = 'projectorRound';
      selectedPrizeId = request.id;
    }
    displayedPrize = request;
    const winnerImage = byId('winnerPrizeImage');
    if (request.image) { winnerImage.src = request.url; winnerImage.alt = parts.image.alt; }
    else winnerImage.removeAttribute('src');
    winnerImage.hidden = !request.image;
    byId('drawStage').classList.toggle('has-prize-image', Boolean(request.image));
    byId('winnerStage').classList.toggle('has-prize-image', Boolean(request.image));
  };
  if (slide) {
    parts.group.classList.add('is-incoming');
    parts.group.setAttribute('aria-hidden', 'true');
  }
  track.append(parts.group);
  if (parts.label) fitPrizeNameplate(parts.label);
  if (!slide) { commit(); return; }
  track.classList.add('is-sliding');
  // The track fills the viewport. Percentage translations follow its live width,
  // including if the operator enters fullscreen halfway through a slide.
  const animation = track.animate([{transform:'translateX(0%)'}, {transform:'translateX(100%)'}],
    {duration:750, easing:'cubic-bezier(0.65, 0, 0.35, 1)', fill:'forwards'});
  prizeAnimation = animation;
  animation.onfinish = () => {
    if (prizeAnimation !== animation) return;
    commit();
    animation.cancel();
    prizeAnimation = null;
    track.classList.remove('is-sliding');
    renderView();
  };
}

function prizePhotoUrl(prize, sequence=lastRenderedSequence) {
  return `/api/rewards/image?id=${encodeURIComponent(prize.id)}&v=${encodeURIComponent(prize.updated_at || sequence)}&variant=display`;
}

function preparePrizePhoto(prize, sequence) {
  if (!prize?.has_image) return;
  const url = prizePhotoUrl(prize, sequence);
  if (url === requestedPrize?.url || url === preparedPrizePhoto?.url) return;
  const image = document.createElement('img');
  if (!image.decode) return;
  image.fetchPriority = 'low';
  image.src = url;
  preparedPrizePhoto = {url, image, decoded:image.decode().then(() => image, () => null)};
}

function prepareDeferredPrizePhoto(state) {
  if (!['ready_for_next', 'preparing'].includes(state.phase)) return;
  const prize = Array.isArray(state.prizes) && state.prizes.find(item => item.name === state.prize);
  preparePrizePhoto(prize, state.sequence);
}

function prepareUpcomingPrizePhoto() {
  if (document.hidden || deferredProjectorState || displayedPrize !== requestedPrize) return;
  const currentIndex = boardPrizes.findIndex(prize => prize.id === displayedPrize?.id);
  const upcoming = boardPrizes[currentIndex + 1];
  if (upcoming?.updated_at) preparePrizePhoto(upcoming);
}

function renderPrizeGroup(id, state, number, rank) {
  const url = state.prize_image_url || '', round = state.round_name || '';
  const label = projectorRewardName(state.prize) || 'Prize';
  if (requestedPrize?.id === id && requestedPrize.url === url && requestedPrize.label === label &&
      requestedPrize.number === number && requestedPrize.round === round && requestedPrize.rank === rank) {
    presentPrize(requestedPrize);
    return;
  }
  const request = {id, url, label, number, round, rank, ready:false, image:null};
  requestedPrize = request;
  if (url) {
    const loaded = decoded => {
      if (requestedPrize !== request) return;
      if (decoded) decoded.alt = `Prize: ${label}`;
      request.image = decoded;
      request.ready = true;
      presentPrize(request);
      renderView();
    };
    const loadVisiblePhoto = () => {
      if (requestedPrize !== request) return;
      const image = document.createElement('img');
      image.alt = `Prize: ${label}`;
      image.fetchPriority = 'high';
      if (image.decode) {
        image.src = url;
        image.decode().then(() => loaded(image), () => loaded(null));
        return;
      }
      image.onload = () => loaded(image);
      image.onerror = () => loaded(null);
      image.src = url;
      if (!image.complete || !image.naturalWidth) return;
      image.onload = image.onerror = null;
      request.image = image;
      request.ready = true;
      presentPrize(request);
    };
    if (preparedPrizePhoto?.url === url) {
      const {image, decoded} = preparedPrizePhoto;
      image.fetchPriority = 'high';
      preparedPrizePhoto = null;
      void decoded.then(image => { if (image) loaded(image); else loadVisiblePhoto(); });
    } else {
      loadVisiblePhoto();
    }
    return;
  }
  request.ready = true;
  presentPrize(request);
}

function renderLatestWinner(label, prize, caption = 'Winner') {
  const name = prize?.winners?.at(-1)?.name;
  const copy = name ? caption + ' · ' + name : '';
  label.hidden = !copy;
  if (label.textContent !== copy) label.textContent = copy;
}

function createRewardCard(prize, index) {
    const row = document.createElement('button'); row.type = 'button'; row.className = 'reward-card';
    row.title = prize.name;
    if (/Yamaha Grand Filano/i.test(prize.name)) row.classList.add('reward-card--scooter');
    if (/(?:LG|TOSHIBA).*Refrigerator/i.test(prize.name)) row.classList.add('reward-card--fridge');
    row.disabled = projectorDrawing || Boolean(pendingPrize) || ['spinning','winner_selected'].includes(currentPhase);
    row.addEventListener('click', () => openPrize(prize.id));
    const reward = document.createElement('div'); reward.className = 'reward-card-name';
    const name = document.createElement('strong'); name.textContent = projectorRewardName(prize.name);
    const progress = document.createElement('small'); progress.textContent = `${prize.winners.length} winner${prize.winners.length === 1 ? '' : 's'}`;
    const number = document.createElement('span'); number.className = 'reward-card-number'; number.textContent = `#${String(prizeNumber(prize) || boardPrizes.length - boardPage * boardPageSize - index).padStart(2, '0')}`;
    row.style.setProperty('--card-index', String(index));
    const visual = document.createElement('div'); visual.className = 'reward-card-visual';
    if (prize.has_image) { const picture = document.createElement('img'); picture.loading = 'lazy'; picture.src = prizePhotoUrl(prize); picture.alt = ''; visual.append(picture); row.classList.add('has-image'); }
    else row.classList.add('text-only');
    reward.append(name, progress);
    const winner = document.createElement('div'); winner.className = 'reward-card-winner';
    row.append(number);
    if (prize.has_image) row.append(visual);
    row.append(reward);
    row.append(winner);
    return {row, winner};
}

function renderPosterPrizes(prizes) {
  const host = byId('posterPrizes');
  const columns = Math.min(6, Math.max(Math.min(prizes.length, 4), Math.ceil(prizes.length / 2)));
  host.style.setProperty('--prize-columns', columns);
  host.style.setProperty('--prize-rows', Math.max(2, Math.ceil(prizes.length / columns)));
  const ranks = showcasePrizeRanks(prizes);
  const showcase = prizes.length === 11 && ranks.size === 10;
  host.classList.toggle('poster-prizes--showcase', showcase);
  // Sixty tracks accommodate both the featured five and the six lower podiums.
  const upperColumns = [11, 39, 1, 51];
  posterCards = prizes.map((prize, index) => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'poster-prize';
    node.title = prize.name;
    node.style.setProperty('--prize-float-delay', (index * -570) + 'ms');
    node.addEventListener('click', () => selectPosterPrize(prize.id, node));
    const rank = ranks.get(prize.id);
    const featured = rank === undefined;
    node.classList.toggle('poster-prize--featured', featured);
    if (!featured && showcase) {
      node.style.setProperty('--prize-column', rank <= 4 ? upperColumns[rank - 1] : (rank - 5) * 10 + 1);
      node.style.setProperty('--prize-span', rank <= 2 ? 12 : 10);
      node.style.setProperty('--prize-row', rank <= 4 ? 1 : 2);
      node.classList.toggle('is-major', rank <= 2);
      node.dataset.row = rank <= 4 ? 'rear' : 'front';
    }
    const visual = document.createElement('div');
    visual.className = 'poster-prize-visual';
    if (prize.has_image) {
      if (/Grand Filano/i.test(prize.name)) visual.classList.add('poster-photo--motorcycle');
      if (/Samsung.*Mini LED/i.test(prize.name)) visual.classList.add('poster-photo--tv');
      const offset = posterPhotoOffsets[showPrizeNames.findIndex(pattern => pattern.test(prize.name))];
      if (offset) visual.style.setProperty('--poster-photo-offset', `${offset}cqh`);
      const image = document.createElement('img');
      image.loading = 'lazy';
      image.alt = '';
      image.src = prizePhotoUrl(prize);
      visual.append(image);
    }
    if (!featured || !showcase) visual.append(byId('posterPrizeBase').content.cloneNode(true));
    const label = document.createElement('span');
    label.className = 'poster-prize-label';
    const name = document.createElement('span');
    name.className = 'poster-prize-name';
    name.textContent = projectorRewardName(prize.name);
    name.lang = /[\u0e00-\u0e7f]/u.test(name.textContent) ? 'th' : 'en';
    label.append(byId('posterPrizePlaque').content.cloneNode(true), name);
    if (featured) label.append(byId('posterGiftLaurels').content.cloneNode(true));
    const winner = document.createElement('span');
    winner.className = 'poster-prize-winner';
    node.append(visual, label, makePrizeBadge(rank, true), winner);
    return {node, winner};
  });
  host.replaceChildren(...posterCards.map(card => card.node));
}

function renderPrizeBoard() {
  const board = byId('prizeBoard'), host = byId('prizeBoardRows');
  board.hidden = currentView !== 'overview' && !posterSelection;
  byId('presentation').classList.remove('has-prize-board');
  if (!boardPrizes.length) {
    host.replaceChildren(); boardCards = []; posterCards = []; boardSignature = posterSignature = '';
    const poster = byId('posterPrizes');
    poster.classList.remove('poster-prizes--showcase');
    poster.replaceChildren();
    byId('startShowDraw').disabled = true;
    text('overviewMessage', 'No rewards yet'); return;
  }
  const next = nextUnfinishedPrize();
  byId('startShowDraw').disabled = !next || projectorDrawing || Boolean(pendingPrize);
  text('startShowDraw', next ? `Start draw · Prize #${prizeNumber(next) || boardPrizes.length}` : 'No prizes yet');
  text('overviewMessage', '');
  const pages = Math.max(1, Math.ceil(boardPrizes.length / boardPageSize));
  boardPage %= pages;
  text('prizeBoardPage', pages > 1 ? `${boardPage + 1} / ${pages}` : '');
  const pagePrizes = boardPrizes.slice(boardPage * boardPageSize, boardPage * boardPageSize + boardPageSize);
  const signature = JSON.stringify({page:boardPage, sequence:lastRenderedSequence, prizes:pagePrizes});
  if (signature !== boardSignature) {
    boardCards = pagePrizes.map(createRewardCard);
    host.replaceChildren(...boardCards.map(card => card.row));
    boardSignature = signature;
  }
  const posterPrizes = latestState.prizes;
  const nextPosterSignature = JSON.stringify(posterPrizes.map(prize => [
    prize.id, prize.name, prize.has_image ? prizePhotoUrl(prize) : null,
  ]));
  if (nextPosterSignature !== posterSignature) {
    renderPosterPrizes(posterPrizes);
    posterSignature = nextPosterSignature;
  }
  const drawLocked = projectorDrawing || Boolean(pendingPrize) || ['spinning','winner_selected'].includes(currentPhase);
  posterCards.forEach(({node, winner}, index) => {
    node.disabled = drawLocked;
    renderLatestWinner(winner, posterPrizes[index]);
  });
  pagePrizes.forEach((prize, index) => {
    const card = boardCards[index];
    card.row.disabled = drawLocked;
    renderLatestWinner(card.winner, prize);
  });
  byId('boardPrevious').hidden = pages <= 1; byId('boardNext').hidden = pages <= 1;
}
function clearPosterSelection() {
  const motion = posterMotion;
  posterMotion = null;
  motion?.animations.forEach(animation => animation.cancel());
  posterSelection?.classList.remove('is-selected');
  posterSelection = null;
  byId('posterPrizes').classList.remove('is-selecting');
  byId('presentation').classList.remove('is-entering-prize');
}

function selectPosterPrize(id, button) {
  if (posterSelection || currentView !== 'overview' || button.disabled) return;
  if (reducedMotion.matches || !button.animate) { openPrize(id); return; }
  posterSelection = button;
  if (!openPrize(id, true)) clearPosterSelection();
}

function posterPhotoRect(image) {
  const rect = image.getBoundingClientRect();
  const ratio = image.naturalWidth / image.naturalHeight;
  const width = Math.min(rect.width, rect.height * ratio), height = width / ratio;
  return {left:rect.left + (rect.width - width) / 2, top:rect.bottom - height, width, height};
}

function animatePosterEntry(button) {
  const track = byId('prizeTrack'), group = track.firstElementChild;
  const presentation = byId('presentation');
  const standard = presentation.classList.contains('is-standard-draw');
  presentation.classList.add('is-entering-prize');
  const timing = {duration:standard ? 650 : POSTER_ENTRY_MS, easing:'cubic-bezier(.45, 0, .25, 1)', fill:'both'};
  const animations = [];
  const move = (source, target, photo = false) => {
    if (!target || (photo && !target.naturalWidth)) return;
    if (!source || (photo && !source.naturalWidth)) {
      animations.push(target.animate([{opacity:0}, {opacity:1}], timing));
      return;
    }
    const from = photo ? posterPhotoRect(source) : source.getBoundingClientRect();
    const to = photo ? posterPhotoRect(target) : target.getBoundingClientRect();
    if (!from.width || !from.height || !to.width || !to.height) return;
    const box = target.getBoundingClientRect(), style = getComputedStyle(target);
    const scale = parseFloat(style.scale) || 1;
    const [originX, originY] = style.transformOrigin.split(' ').map(parseFloat);
    const sx = from.width / to.width, sy = from.height / to.height;
    // Account for each layer's existing scale and origin, including the draw badge.
    const x = (from.left - to.left - (sx - 1) * (to.left - box.left - originX * scale)) / scale;
    const y = (from.top - to.top - (sy - 1) * (to.top - box.top - originY * scale)) / scale;
    animations.push(target.animate([
      {transform:`translate(${x}px, ${y}px) scale(${sx}, ${sy})`},
      {transform:'none'},
    ], timing));
  };
  move(button.querySelector('img'), byId('projectorPrizeImage'), true);
  move(button.querySelector('.poster-prize-label'), byId('projectorPrize'));
  move(button.querySelector('.poster-prize-label .prize-plaque'), group.querySelector('.prize-plaque'));
  move(button.querySelector('.poster-prize-rank'), group.querySelector('.poster-prize-rank'));
  if (!standard) {
    const base = button.querySelector('.poster-prize-base') || byId('centralPodium').firstElementChild;
    move(base, presentation.querySelector('.draw-platform'));
  }
  button.classList.add('is-selected');
  byId('posterPrizes').classList.add('is-selecting');
  const motion = {animations};
  posterMotion = motion;
  void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
    if (posterMotion !== motion) return;
    clearPosterSelection();
    renderView();
  });
}

function openPrize(id, animateEntry = false) {
  if (projectorDrawing || pendingPrize || arcadeDrawBusy()
      || winnerHoldTimer !== null || projectorDigits?.isSpinning() || ['spinning','winner_selected'].includes(currentPhase)) return;
  byId('presentation').classList.toggle('has-poster-entry', animateEntry);
  rememberStandardDraw(null);
  staffArcadeRequest = null;
  localPrizePreviewId = id; currentView = 'draw'; text('projectorMessage', '');
  renderView();
  void arcadeForPrize(id)?.stage?.sync();
  return true;
}
function startShow() {
  const next = nextUnfinishedPrize();
  if (next) openPrize(next.id);
}
function returnToPrizeBoard() {
  if (arcadeDrawBusy()) return;
  const game = arcadeForPrize(selectedPrizeId);
  const completed = assignedArcadeDraw(game);
  if (completed?.status === 'completed') {
    game.dismissed = String(completed.id);
    try { sessionStorage.setItem(game.dismissalKey, game.dismissed); } catch (_) {}
  }
  staffArcadeRequest = null;
  rememberStandardDraw(null);
  dismissedPrizeSequence = lastRenderedSequence;
  localPrizePreviewId = null;
  renderView();
}
function advancePrize() {
  const index = boardPrizes.findIndex(prize => prize.id === selectedPrizeId);
  if (index < 0 || projectorDrawing || pendingPrize || arcadeDrawBusy()
      || winnerHoldTimer !== null || projectorDigits?.isSpinning()
      || ['spinning','winner_selected'].includes(currentPhase)) return;
  const next = boardPrizes[index + 1];
  if (next) {
    if (isArcadePrize(selectedPrizeId)) returnToPrizeBoard();
    openPrize(next.id);
  }
  else returnToPrizeBoard();
}

let leavingStage = false;
async function navigateStage(action) {
  if (leavingStage || energy.held) return;
  const sequence = lastRenderedSequence, prize = selectedPrizeId;
  leavingStage = true;
  if (isArcadePrize(prize)) renderView();
  const layers = [byId('drawStage'), byId('plinkoStage')];
  if (action === returnToPrizeBoard) layers.push(byId('prizeTrack'));
  const animations = reducedMotion.matches ? [] : layers.filter(layer => !layer.hidden && layer.animate)
    .map(layer => layer.animate([{opacity:1}, {opacity:0, transform:'translateY(5px)'}],
      {duration:220, easing:'ease-in', fill:'forwards'}));
  try {
    if (animations.length) await Promise.allSettled(animations.map(item => item.finished));
    if (sequence === lastRenderedSequence && selectedPrizeId === prize && !projectorDrawing) action();
  } finally {
    animations.forEach(item => item.cancel());
    leavingStage = false;
    if (isArcadePrize(selectedPrizeId)) renderView();
  }
}
function renderView() {
  if (!latestState) return;
  byId('presentation').scrollTop = 0;
  if (latestState.phase === 'waiting' || latestState.prize) openingWelcome = false;
  const preview = boardPrizes.find(prize => prize.id === localPrizePreviewId);
  const restoredDraw = visibleArcadeDraw();
  const restored = restoredDraw && boardPrizes.find(prize => String(prize.id) === String(restoredDraw.prize_id));
  const requested = isArcadePrize(staffArcadeRequest)
    && boardPrizes.find(prize => String(prize.id) === String(staffArcadeRequest));
  const matchingRound = standardResume && lastRenderedSequence === standardResume.after + 1
    && ['spinning','winner_selected','winner_announced'].includes(latestState.phase);
  const resumed = standardResume && boardPrizes.find(prize => prize.id === standardResume.id
    && ((matchingRound && prize.name === latestState.prize) || awaitingStandardResult()
      || window.EventDeskStorage?.current().uncertain));
  const livePrize = restoredDraw?.status === 'active' && restored;
  const selected = livePrize || requested || preview || restored || resumed || (dismissedPrizeSequence !== lastRenderedSequence
    && latestState.phase !== 'waiting'
    && boardPrizes.find(prize => prize.name === latestState.prize));
  if (posterSelection && !preview) {
    clearPosterSelection();
    byId('presentation').classList.remove('has-poster-entry');
  }
  currentView = selected ? 'draw' : boardPrizes.length ? 'overview' : 'welcome';
  byId('presentation').classList.toggle('is-welcome', currentView === 'welcome');
  byId('presentation').classList.toggle('is-overview', currentView === 'overview');
  byId('presentation').classList.toggle('is-draw-view', currentView === 'draw');
  const arcade = arcadeForPrize(selected?.id);
  const digitStage = arcade?.stage;
  const plinkoView = Boolean(digitStage);
  if (reelFocusTimer !== null && selected?.id !== reelFocusPrizeId) cancelReelFocusReset();
  if (!plinkoView) activeArcadeReveal = null;
  const standardDraw = Boolean(selected && !plinkoView);
  byId('presentation').classList.toggle('is-standard-draw', standardDraw);
  byId('presentation').classList.toggle('has-led-spinner', standardDraw || ['plinko', 'wheel'].includes(arcade?.key));
  byId('presentation').classList.toggle('is-quick-plinko-view', plinkoView);
  byId('presentation').classList.toggle('is-quick-wheel-view', plinkoView && arcade.key === 'wheel');
  byId('presentation').classList.toggle('is-saikoro-view', plinkoView && arcade.key === 'dice');
  byId('confirmProjectorDraw').hidden = plinkoView;
  if (!selected || plinkoView) {
    byId('repeatProjectorDraw').hidden = true;
    energy.select(null);
    byId('drawStage').dataset.energy = 'idle';
    byId('energyControls').hidden = true;
  }
  for (const game of arcadeGames) {
    if (game.stage !== digitStage) game.stage?.show({visible:false, ready:false});
  }
  renderPrizeBoard();
  if (!selected) {
    byId('drawNavigation').hidden = true;
    if (currentView !== 'overview' || byId('presentation').classList.contains('has-poster-entry')) clearPosterSelection();
    byId('presentation').classList.remove('has-poster-entry');
    const track = byId('prizeTrack');
    if (currentView === 'overview') {
      prizeAnimation?.cancel();
      prizeAnimation = requestedPrize = displayedPrize = null;
      track.classList.remove('is-sliding');
      track.replaceChildren();
    } else if (prizeAnimation && requestedPrize?.id !== null) {
      prizeAnimation.cancel();
      prizeAnimation = null;
      track.children[1].remove();
      track.classList.remove('is-sliding');
    }
    pendingReelState = null;
    cancelReelFocusReset();
    byId('drawStage').hidden = true;
    byId('drawStage').classList.remove('is-revealed', 'is-reel-focus');
    byId('winnerStage').hidden = true;
    resetSlotLever();
    projectorDigits?.reset();
    projectorAudio?.reset();
    if (currentView === 'welcome') renderPrizeGroup(null, {});
    else prepareUpcomingPrizePhoto();
    return;
  }
  const active = !preview && selected.name === latestState.prize;
  const selectionState = active ? latestState : {...latestState, prize:selected.name, round_name:'', phase:'waiting', winner:null};
  const displayState = {...selectionState, prize_image_url:selected.has_image ? prizePhotoUrl(selected) : null};
  const number = prizeNumber(selected) || boardPrizes.length - boardPrizes.indexOf(selected);
  const rank = showcasePrizeRanks(latestState.prizes || []).get(selected.id);
  renderPrizeGroup(selected.id, displayState, `PRIZE #${number}`, rank);
  if (posterSelection && !posterMotion && displayedPrize?.id === selected.id) animatePosterEntry(posterSelection);
  const entering = Boolean(posterSelection);
  byId('prizeBoard').hidden = displayedPrize !== null && !entering;
  byId('drawStage').hidden = displayedPrize === null || entering;
  byId('drawNavigation').hidden = displayedPrize === null || entering;
  const switching = Boolean(prizeAnimation) || displayedPrize?.id !== selected.id;
  if (switching) byId('drawStage').hidden = true;
  if (plinkoView) {
    const ready = !switching && !entering && !leavingStage;
    if (ready) projectorAudio?.prepareArcade?.(arcade.key);
    const result = assignedArcadeDraw(arcade);
    const revealKey = result ? arcade.key + ':' + result.id : null;
    if (ready && result?.status === 'active') activeArcadeReveal = revealKey;
    else if (revealKey !== activeArcadeReveal) activeArcadeReveal = null;
    if (reelFocusTimer === null) byId('drawStage').classList.remove('is-reel-focus');
    byId('drawStage').hidden = byId('winnerStage').hidden = true;
    byId('showRewards').textContent = 'All Prizes';
    byId('prizeNext').textContent = 'Next Prize';
    digitStage.show({visible:true, ready, selectedId:selected.id, showEmployeeId:latestState.show_employee_id !== false});
    if (ready && result?.status === 'completed' && result.winner && !digitStage.busy()) {
      displayWinnerDetails({...latestState, winner:result.winner, prize:selected.name});
      if (activeArcadeReveal === revealKey) {
        activeArcadeReveal = null;
        focusWinner();
      }
    }
    byId('showRewards').disabled = byId('prizeNext').disabled = !ready || digitStage.busy()
      || result?.status === 'active' || reelFocusTimer !== null;
    return;
  }
  byId('showRewards').textContent = 'Back to All Prizes';
  if (switching || entering) {
    if (['spinning','winner_selected'].includes(displayState.phase)) pendingReelState = displayState;
  } else {
    prepareUpcomingPrizePhoto();
    const pending = pendingReelState;
    pendingReelState = null;
    if (displayState.phase === 'winner_announced' && displayState.winner) {
      if (pending?.sequence === displayState.sequence && pending.prize === selected.name) showDraw(pending);
      else if (displayState.spin_started_at && Number(displayState.sequence) !== initialSequence
          && digitSequence !== displayState.sequence && !reducedMotion.matches
          && winnerIdentity(displayState) !== lastRevealedDraw
          && displayState.show_employee_id !== false
          && window.EventDeskDigitDraw?.normalize(displayState.winner.employee_id)) {
        // A projector that was polling slowly can receive the confirmed result first.
        showDraw({...displayState, phase:'winner_selected'});
      }
      showWinner(displayState);
    } else showDraw(displayState);
  }
  const status = window.EventDeskStorage?.current(), retry = Boolean(pendingPrize) || status?.uncertain === true;
  const reelBusy = winnerHoldTimer !== null || projectorDigits?.isSpinning() || ['spinning','winner_selected'].includes(currentPhase);
  const busy = switching || entering || reelBusy || projectorDrawing || Boolean(pendingPrize)
    || Boolean(standardResume && status?.uncertain) || awaitingStandardResult();
  const helperReady = typeof window.EventDeskStorage?.prepareOperation === 'function';
  const revealed = displayState.phase === 'winner_announced' && !!displayState.winner;
  renderLatestWinner(byId('projectorLatestWinner'),
    !switching && !entering && !revealed && !reelBusy && !projectorDrawing ? selected : null, 'Latest winner');
  const blocked = !projectorCanDraw || !helperReady || switching || entering || reelBusy || projectorDrawing || awaitingStandardResult() || status?.offline === true
    || Boolean(pendingPrize && pendingPrize.id !== selected.id) || (!retry && (!Number(latestState.eligible) || revealed));
  energy.select(blocked || retry ? null : selected.id);
  const charging = ['charging', 'pulse', 'submitted'].includes(energy.phase);
  const stage = byId('drawStage'), button = byId('confirmProjectorDraw');
  stage.dataset.energy = energy.phase;
  prepareEnergyParticles();
  stage.style.setProperty('--energy-time', energy.duration + 'ms');
  byId('energyControls').hidden = switching || entering || (revealed && !retry) || (reelBusy || projectorDrawing);
  button.disabled = blocked || energy.phase === 'gathering';
  button.textContent = !projectorCanDraw ? 'Admin sign-in required'
    : !helperReady ? 'Refresh to draw' : retry ? 'Retry draw'
    : energy.held && energy.charged ? 'Release to draw' : charging ? 'Charging' : 'Hold to charge';
  button.classList.toggle('is-held', energy.held);
  const repeat = byId('repeatProjectorDraw');
  repeat.hidden = switching || entering || !revealed || retry || !stage.classList.contains('is-revealed');
  repeat.disabled = !projectorCanDraw || busy || !Number(latestState.eligible) || (!helperReady || status?.offline === true);
  byId('prizeNext').disabled = busy || charging;
  byId('prizeNext').textContent = boardPrizes.indexOf(selected) < boardPrizes.length - 1 ? 'Next Prize' : 'Finish show';
  byId('showRewards').disabled = busy || charging;
}

async function requestProjectorDraw(prize) {
  const storage = window.EventDeskStorage;
  if (!storage?.prepareOperation) throw new Error('Refresh this page before drawing.');
  if (storage.current().offline) throw new Error('Draws are unavailable offline.');
  const retryOnly = Boolean(pendingPrize) || storage.current().uncertain;
  const data = retryOnly ? await storage.findPendingDraw([prize.id], undefined, projectorCsrf) : {prize_id:prize.id};
  if (!data) throw new Error('Last save is not confirmed. Retry the original action in the same signed-in session.');
  const body = JSON.stringify(data);
  const key = JSON.stringify(['/api/draw', 'POST', body, projectorCsrf]);
  if (pendingPrize && pendingPrize.key !== key) throw new Error('Retry the same prize before drawing another.');
  const operationId = await storage.prepareOperation(key, {retryOnly}), observation = storage.beginRequest();
  const wasUncertain = storage.operationUncertain?.(operationId) ?? storage.current().uncertain;
  pendingPrize = {id:prize.id, key};
  const uncertain = () => storage.markUncertain(operationId, observation);
  let response, result;
  try {
    response = await fetch('/api/draw', {method:'POST', credentials:'same-origin', body,
      headers:{'Content-Type':'application/json', 'X-CSRF-Token':projectorCsrf, 'X-EventDesk-Operation-Id':operationId}});
  } catch (_) { uncertain(); throw new Error('Connection lost. Retry the same prize.'); }
  try {
    if (!(response.headers.get('Content-Type') || '').includes('json')) throw new Error('Invalid reply');
    result = await response.json();
    if (!result || typeof result !== 'object' || Array.isArray(result)
        || response.ok && (!result.winner || typeof result.winner !== 'object' || Array.isArray(result.winner))
        || !response.ok && typeof result.error !== 'string' && typeof result.message !== 'string') throw new Error('Invalid reply');
  } catch (_) { uncertain(); throw new Error('Cannot read the server reply. Retry the same prize.'); }
  const receipt = response.headers.get('X-EventDesk-Operation-Resolved');
  if (receipt && receipt !== operationId) { uncertain(); throw new Error('Cannot confirm the draw. Retry the same prize.'); }
  if (response.status >= 500) uncertain();
  const resolved = response.ok || receipt === operationId || response.status >= 400 && response.status < 500 && !wasUncertain;
  if (resolved && await storage.completeOperation(operationId) !== false) pendingPrize = null;
  storage.update(response.headers, result, observation);
  if (!response.ok) throw new Error(result.error || result.message || 'Could not start draw.');
  return result;
}

async function drawProjectorPrize(prize) {
  if (!projectorCanDraw) return;
  projectorActivity?.touch();
  if (projectorDrawing || !prize || isArcadePrize(prize.id) || prizeAnimation || winnerHoldTimer !== null || awaitingStandardResult()
      || (requestedPrize && displayedPrize?.id !== requestedPrize.id)) return;
  const before = Number(latestState?.sequence ?? -1);
  const retryingSavedDraw = standardResume?.id === prize.id &&
    (pendingPrize || window.EventDeskStorage?.current().uncertain);
  if (!retryingSavedDraw) rememberStandardDraw({id:prize.id, after:before});
  projectorDrawing = true; renderView(); text('projectorMessage', 'Starting draw…');
  try {
    const result = await requestProjectorDraw(prize);
    rememberStandardDraw({id:prize.id, after:standardResume?.after ?? before, confirmed:true});
    window.EventDeskStorage.notifyProjectorDraw?.(result.winner);
    localDrawWinner = {prizeId:prize.id, employeeId:result.winner.employee_id,
      sequence:Number(latestState?.sequence ?? -1) + 1};
    text('projectorMessage', 'Draw started');
    try { await loadState({fresh:true}); } catch (_) { text('projectorMessage', 'Draw saved. Reconnecting.'); }
  } catch (error) {
    if (!pendingPrize && !window.EventDeskStorage?.current().uncertain) rememberStandardDraw(null);
    text('projectorMessage', error.message || 'Connection lost. Check the result first.');
  }
  finally { projectorDrawing = false; renderView(); }
}
function render(state) {
  const sequence = Number(state.sequence ?? 0);
  initialSequence ??= sequence;
  const phase = phaseOrder[state.phase] ?? 0;
  if (sequence < lastRenderedSequence || (sequence === lastRenderedSequence && phase < lastRenderedPhase)) return;
  // The server may advance while the audience is still watching the final reel.
  if ((projectorDigits?.isSpinning() || winnerHoldTimer !== null) && sequence > lastRenderedSequence) {
    if (!deferredProjectorState || sequence > deferredProjectorState.sequence ||
        (sequence === deferredProjectorState.sequence && phase >= phaseOrder[deferredProjectorState.phase])) {
      deferredProjectorState = state;
      prepareDeferredPrizePhoto(state);
    }
    return;
  }
  if (sequence > lastRenderedSequence && (state.prize === null || (state.prize && state.phase !== 'waiting'))) {
    localPrizePreviewId = null;
  }
  // Returning to the board dismisses the current view locally. A new draw still takes priority.
  if (sequence !== dismissedPrizeSequence || ['spinning','winner_selected'].includes(state.phase)) dismissedPrizeSequence = null;
  const {server_time, ...displayState} = state;
  const signature = JSON.stringify(displayState);
  if (signature === lastRenderedSignature) { latestState = state; return; }
  lastRenderedSignature = signature;
  lastRenderedSequence = sequence; lastRenderedPhase = phase;
  currentPhase = state.phase;
  document.body.dataset.theme = ['gold', 'indigo', 'emerald'].includes(state.theme) ? state.theme : 'gold';
  document.title = `Projector | ${state.event_name || 'EventDesk'}`;
  boardPrizes = Array.isArray(state.prizes) ? [...state.prizes].sort((left, right) => prizeNumber(right) - prizeNumber(left)) : [];
  boardSelected = state.prize || '';
  latestState = state;
  if (earlyArcadeRequest) {
    const {game, prizeId} = earlyArcadeRequest;
    earlyArcadeRequest = null;
    acceptArcadeRequest(game, prizeId);
  }
  renderView();
}
function loadState({fresh = false} = {}) {
  if (stateRead) {
    if (fresh) return stateRead.catch(() => {}).then(() => loadState());
    return stateRead;
  }
  stateRead = fetchProjectorState().finally(() => { stateRead = null; });
  return stateRead;
}

async function fetchProjectorState() {
  const observation = window.EventDeskStorage?.beginRequest();
  const response = await fetch('/api/projector/state', {credentials: 'same-origin'});
  if (response.status === 401 || response.status === 403) throw Object.assign(new Error('access'), {status: response.status});
  if (!response.ok) throw new Error('state');
  const state = await response.json();
  window.EventDeskStorage?.update(response.headers, state, observation);
  const previous = latestState;
  render(state);
  for (const game of arcadeGames) {
    const field = game.key + '_prize_id';
    if ((previous && previous[field] !== state[field]) || state[game.key + '_active'] || (state[field] != null &&
        (arcadeForPrize(selectedPrizeId) === game || arcadeForPrize(staffArcadeRequest) === game ||
         (game.dismissed === null && boardPrizes.some(prize => arcadeForPrize(prize.id) === game && prize.name === state.prize))))) {
      await game.stage?.sync();
    }
  }
  if (projectorStatePollingAllowed()) setConnection('online', 'Live');
  return state;
}
function startProjectorFireworks() {
  const video = byId('projectorFireworksVideo');
  if (typeof video?.play !== 'function') return;

  const shouldPlay = () => !document.hidden && !reducedMotion.matches;
  const showFallback = () => video.classList.remove('is-playing');
  const pause = () => {
    showFallback();
    if (!video.paused) video.pause();
  };
  const sync = () => {
    if (!shouldPlay()) return pause();
    if (!video.getAttribute('src')) video.src = '/static/assets/ceremony-fireworks.mp4';
    if (video.paused) void video.play().catch(showFallback);
  };
  video.addEventListener('playing', () => {
    if (shouldPlay() && !video.paused) video.classList.add('is-playing');
  });
  video.addEventListener('pause', showFallback);
  video.addEventListener('error', showFallback);
  reducedMotion.addEventListener?.('change', sync);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', sync);
  sync();
}

async function initialize() {
  startProjectorBackground();
  const nameplateReady = Promise.allSettled([
    document.fonts?.load('700 32px Cinzel', 'AWARD'),
    document.fonts?.load('600 32px Pridi', 'รางวัล')
  ]);
  try {
    let me = await fetch('/api/me', {credentials: 'same-origin'}).then(response => response.json());
    if (!me.authenticated) {
      const headers = {'Content-Type':'application/json'};
      const operationId = window.EventDeskStorage?.operationId();
      if (operationId) headers['X-EventDesk-Operation-Id'] = operationId;
      const session = await fetch('/api/staff-session', {method:'POST', credentials:'same-origin',
        headers, body:'{}'});
      if (session.ok) me = await session.json();
    }
    if (!me.authenticated || !['admin', 'staff', 'lucky_draw_operator'].includes(me.role)) {
      byId('presentation').hidden = true; byId('accessScreen').hidden = false; return;
    }
    projectorCsrf = me.csrf;
    projectorCanDraw = me.role === 'admin';
    await nameplateReady;
    // Bootstrap the display once even if automatic connections cannot be started.
    projectorReady = true;
    startProjectorFireworks();
    projectorAudio?.open();
    if (projectorStatePollingAllowed()) await refreshProjectorState();
    else {
      await loadState();
      if (!projectorStatePollingAllowed()) setConnection('offline', 'Paused');
    }
  } catch (_) { setConnection('offline', 'Disconnected'); }
}
// This floor highlight cycles only on an idle stage. Its light and sound share a clock.
byId('hallIdleGlint').addEventListener('animationiteration', event => {
  if (event.animationName === 'hall-glint' && !document.hidden) projectorAudio?.idleShine();
});
byId('soundToggle').addEventListener('click', () => {
  if (soundStatus === 'blocked') projectorAudio?.unlock();
  else projectorAudio?.toggle();
});
document.addEventListener('pointerdown', event => {
  if (event.target !== byId('soundToggle')) projectorAudio?.unlock();
});
document.addEventListener('keydown', event => {
  if (event.key?.toLowerCase() === 'm' && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    projectorAudio?.toggle();
  } else projectorAudio?.unlock();
});
window.addEventListener('storage', event => {
  if (event.key === window.EventDeskProjectorAudio?.volumeKey) projectorAudio.reloadVolumes();
});
window.addEventListener('pagehide', () => projectorAudio?.close());
window.addEventListener('pageshow', event => {
  if (event.persisted && projectorReady) projectorAudio?.open();
});
byId('fullscreenToggle').addEventListener('click', async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch (_) {}
});
const chargeButton = byId('confirmProjectorDraw');
function prepareEnergyParticles() {
  const host = byId('energyParticles');
  if (host.childElementCount) return;
  // Short clock pulses and binary symbols are independent of employee data.
  for (let i = 0; i < 22; i++) {
    const spark = document.createElement('i');
    const angle = Math.PI * 2 * i / 22;
    spark.style.setProperty('--from-x', (Math.cos(angle) * (28 + i % 5)) + 'cqw');
    spark.style.setProperty('--from-y', (Math.sin(angle) * (8 + i % 4)) + 'cqh');
    spark.style.setProperty('--to-x', ((i % 7 - 3) * 6.3) + 'cqw');
    spark.style.setProperty('--lead', -(i % 11) * .27 + 's');
    if (i % 4 === 0) spark.textContent = i % 8 ? '1' : '0';
    host.append(spark);
  }
}
window.EventDeskEnergy.bindInput(chargeButton, energy, () =>
  !leavingStage && currentView === 'draw' && !isArcadePrize(selectedPrizeId) && !byId('energyControls').hidden, source => {
  if (pendingPrize || window.EventDeskStorage?.current().uncertain) {
    void drawProjectorPrize(boardPrizes.find(prize => prize.id === selectedPrizeId));
  } else energy.press(source);
});
byId('repeatProjectorDraw').addEventListener('click', event => {
  if (event.currentTarget.hidden || event.currentTarget.disabled) return;
  const prize = boardPrizes.find(item => item.id === selectedPrizeId);
  if (!prize || !openPrize(prize.id)) return;
  return drawProjectorPrize(prize);
});
byId('startShowDraw').addEventListener('click', startShow);
byId('showRewards').addEventListener('click', () => navigateStage(returnToPrizeBoard));
byId('boardPrevious').addEventListener('click', () => { boardPage = (boardPage + Math.ceil(boardPrizes.length / boardPageSize) - 1) % Math.ceil(boardPrizes.length / boardPageSize); renderPrizeBoard(); });
byId('boardNext').addEventListener('click', () => { boardPage += 1; renderPrizeBoard(); });
byId('prizeNext').addEventListener('click', () => navigateStage(advancePrize));
function acceptArcadeRequest(game, prizeId) {
  if (arcadeForPrize(prizeId) !== game || arcadeDrawBusy() || projectorDrawing || pendingPrize
      || awaitingStandardResult() || projectorDigits?.isSpinning() || winnerHoldTimer !== null
      || reelFocusTimer !== null || ['spinning','winner_selected'].includes(currentPhase)) return false;
  staffArcadeRequest = prizeId;
  localPrizePreviewId = null;
  return true;
}
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== window.opener) return;
  const game = arcadeGames.find(item => event.data?.type === 'eventdesk-open-' + item.key);
  const prizeId = Number(event.data?.prizeId);
  if (!game || !Number.isSafeInteger(prizeId) || prizeId < 1) return;
  if (!latestState) {
    earlyArcadeRequest = {game, prizeId};
    return;
  }
  if (!acceptArcadeRequest(game, prizeId)) return;
  renderView();
  void game.stage?.sync();
});
document.addEventListener('fullscreenchange', () => text('fullscreenToggle', document.fullscreenElement ? 'Exit full screen' : 'Full screen'));
window.addEventListener('online', () => {
  if (projectorStatePollingAllowed()) { setConnection('connecting', 'Connecting'); refreshProjectorState(); }
});
window.addEventListener('offline', () => {
  if (projectorStatePollingAllowed()) setConnection('offline', 'Offline');
});
window.addEventListener('beforeunload', () => { projectorAudio?.close(); pauseProjectorBackground(); });
window.EventDeskStorage?.subscribe(() => { if (latestState) renderView(); });
initialize();
