'use strict';

const byId = id => document.getElementById(id);
if (new URLSearchParams(location.search).get('visual') === 'childhood') document.body.dataset.visual = 'childhood';
let openingWelcome = new URLSearchParams(location.search).get('intro') === '1';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let digitSequence = -1, localDrawWinner = null, initialSequence = null;
let soundStatus = 'blocked';
const projectorAudio = window.EventDeskProjectorAudio?.create(status => {
  soundStatus = status;
  const button = byId('soundToggle');
  button.hidden = status === 'enabled';
  button.textContent = status === 'muted' ? 'Unmute sound' : 'Enable sound';
});
let boardPrizes = [], boardPage = 0, boardWinnerIndex = 0, boardSelected = '';
let refreshInFlight = false, lastRenderedSequence = -1, lastRenderedPhase = -1;
let queuedSelectionSequence = -1;
let requestedPrize = null, displayedPrize = null, prizeAnimation = null;
let deferredProjectorState = null, pendingReelState = null;
const WINNER_HOLD_MS = 5000;
let winnerHoldTimer = null;
let boardSignature = '', boardCards = [], lastRenderedSignature = '';
let posterSelection = null;
let posterMotion = null;
const POSTER_ENTRY_MS = 500;
let projectorCsrf = '', projectorDrawing = false, currentPhase = 'waiting', pendingPrize = null;
let currentView = 'overview', latestState = null, selectedPrizeId = null, localPrizePreviewId = null;
let dismissedPrizeSequence = null;
let projectorActivity = null, projectorReady = false, statePollTimer = null;
const arcadePresentation = window.EventDeskArcade?.create(byId('arcadeCabinet'), reducedMotion);
const projectorDigits = window.EventDeskDigitDraw?.create(byId('projectorDigits'), {
  reducedMotion:reducedMotion.matches, onTick:projectorAudio?.reelTick,
  onStep(step) {
    if (!byId('presentation').dataset.cabinet) return;
    arcadePresentation?.step(step);
    text('arcadeProgress', 'Digit ' + (step.index + 1) + ' of 7');
  }
});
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
  audio:projectorAudio, reducedMotion, getCsrf:() => projectorCsrf,
  onChange:() => renderView(),
  onWinner:celebrateWinner
});

const plinkoDismissalKey = 'eventdesk-dismissed-plinko';
const initialPrizeRequest = new URLSearchParams(location.search).get('plinko');
let staffPlinkoRequest = initialPrizeRequest;
let dismissedPlinkoDraw = null;
try { dismissedPlinkoDraw = sessionStorage.getItem(plinkoDismissalKey); } catch (_) {}

function isPlinko(id) {
  const assigned = latestState?.arcade_game_assignments?.plinko ?? latestState?.plinko_prize_id;
  return id != null && assigned != null && String(id) === String(assigned);
}

function assignedPlinkoDraw() {
  const draw = plinkoStage?.draw();
  return isPlinko(draw?.prize_id) ? draw : null;
}

function visiblePlinkoDraw() {
  const draw = assignedPlinkoDraw();
  if (draw?.status === 'active' || (draw?.status === 'completed' && String(draw.id) !== dismissedPlinkoDraw
      && boardPrizes.some(prize => isPlinko(prize.id) && latestState?.prize === prize.name))) return draw;
  return null;
}

function projectorBackgroundAllowed() { return projectorReady && projectorActivity?.isActive() === true; }

// The audience display can be visible on another monitor while staff use the draw window.
function projectorStatePollingAllowed() { return projectorReady && statePollTimer !== null && !document.hidden; }

function pauseProjectorBackground() {
  clearInterval(statePollTimer); statePollTimer = null;
  if (projectorReady) setConnection('offline', 'Paused');
}

async function refreshProjectorState() {
  if (!projectorStatePollingAllowed() || refreshInFlight) return;
  if (projectorBackgroundAllowed()) void window.EventDeskStorage?.confirmBackup?.(true);
  refreshInFlight = true;
  try { await loadState(); }
  catch (_) { if (projectorStatePollingAllowed()) setConnection('offline', 'Reconnecting'); }
  finally {
    refreshInFlight = false;
    const needsRefresh = queuedSelectionSequence > lastRenderedSequence;
    queuedSelectionSequence = -1;
    if (needsRefresh) void refreshProjectorState();
  }
}

function startProjectorBackground() {
  if (projectorActivity || !window.EventDeskActivity) return;
  projectorActivity = window.EventDeskActivity.create();
  window.addEventListener('storage', event => {
    if (event.key !== 'eventdesk-projector-selection' || !projectorStatePollingAllowed()) return;
    const sequence = Number(event.newValue);
    if (!event.newValue || !Number.isSafeInteger(sequence) || sequence <= lastRenderedSequence) return;
    if (refreshInFlight) queuedSelectionSequence = Math.max(queuedSelectionSequence, sequence);
    else void refreshProjectorState();
  });
  const syncVisibility = () => {
    if (document.hidden) return pauseProjectorBackground();
    if (statePollTimer !== null) return;
    statePollTimer = setInterval(refreshProjectorState, 3000);
    refreshProjectorState();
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
    badge.setAttribute('aria-label', 'Best Prize');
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
    spinning: ['Revealing employee ID', 'Digits stop from left to right'],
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

function startDigitDraw(state) {
  if (digitSequence !== state.sequence) {
    digitSequence = state.sequence;
    projectorDigits?.reset();
    projectorAudio?.startDraw();
  }
  const id = state.show_employee_id === false ? '' : state.draw_employee_id || state.winner?.employee_id
    || (localDrawWinner?.prizeId === selectedPrizeId && localDrawWinner.sequence === state.sequence
      ? localDrawWinner.employeeId : '');
  if (!id) { projectorDigits?.pending(); return; }
  projectorDigits?.play(id, () => {
    projectorAudio?.finishDraw();
    if (latestState?.sequence === state.sequence) {
      const next = deferredProjectorState;
      if (next) {
        const winner = latestState.winner || winnerFromNextSnapshot(latestState, id, next);
        if (winner) render({...latestState, phase:'winner_announced', winner,
          show_employee_id:latestState.show_employee_id !== false && next.show_employee_id !== false});
      } else if (latestState.phase === 'winner_announced') renderView();
    }
    applyDeferredProjectorState();
  });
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
  text('projectorDrawWinnerName', winner.name || 'Winner');
  byId('projectorDrawWinnerName').hidden = false;
  text('winnerPrize', projectorRewardName(winner.prize || state.prize) || 'Prize');
  text('projectorWinnerName', winner.name || 'Winner');
  text('projectorWinnerMeta', winner.department || '');
  byId('projectorWinnerMeta').hidden = !winner.department;
  byId('drawStage').classList.add('is-revealed');
  text('winnerRound', winner.round_name || state.round_name || '');
  byId('winnerStage').hidden = true; byId('drawStage').hidden = false;
  byId('projectorDigits').hidden = !boxesShown;
}
function showWinner(state) {
  if (!state.winner || (state.show_employee_id !== false && digitSequence === state.sequence && projectorDigits?.isSpinning())) return;
  displayWinnerDetails(state);
  if (byId('winnerStage').dataset.sequence !== String(state.sequence)) {
    byId('winnerStage').dataset.sequence = String(state.sequence);
    // Opening a saved result should not replay its fanfare.
    if (digitSequence === state.sequence || Number(state.sequence) !== initialSequence) celebrateWinner();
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
  byId('winnerStage').hidden = true; byId('drawStage').hidden = false;
  byId('projectorDigits').hidden = false;
  byId('drawStage').classList.remove('is-revealed');
  byId('projectorWinnerMeta').hidden = true;
  byId('projectorDrawWinnerName').hidden = true;
  byId('projectorDrawIdFallback').hidden = true;
  const copy = phaseCopy(state.phase); text('phaseTitle', copy[0]); text('phaseDetail', copy[1]);
  if (state.phase === 'spinning' || state.phase === 'winner_selected') startDigitDraw(state);
  else {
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

// Seat the visible product on the deck even when an uploaded PNG has clear space below it.
function alignStandardPhoto(visual, image) {
  if (!image.naturalHeight) return;
  visual.style.setProperty('--photo-ratio', String(image.naturalWidth / image.naturalHeight));
  const sample = document.createElement('canvas');
  sample.width = sample.height = 64;
  const context = sample.getContext('2d');
  if (!context) return;
  context.drawImage(image, 0, 0, sample.width, sample.height);
  const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
  for (let i = pixels.length - 1; i >= 0; i -= 4) {
    if (pixels[i] < 48) continue;
    const bottom = Math.floor(i / (4 * sample.width)) + 1;
    visual.style.setProperty('--photo-bottom-gap', (100 * (1 - bottom / sample.height)) + '%');
    return;
  }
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
  if (request.image && byId('presentation').classList.contains('is-standard-draw')) alignStandardPhoto(visual, image);
  if (/^(?:Grand Filano 2026|Motorcycle)$/i.test(request.label)) visual.classList.add('prize-visual--motorcycle');
  if (/^(?:Samsung (?:Mini LED )?55-inch TV|TV)$/i.test(request.label)) visual.classList.add('prize-visual--tv');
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
    {duration:1200, easing:'cubic-bezier(0.65, 0, 0.35, 1)', fill:'forwards'});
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
    const image = document.createElement('img');
    image.alt = `Prize: ${label}`;
    image.fetchPriority = 'high';
    const loaded = decoded => {
      if (requestedPrize !== request) return;
      request.image = decoded;
      request.ready = true;
      presentPrize(request);
      renderView();
    };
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
  }
  request.ready = true;
  presentPrize(request);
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
    if (prize.has_image) { const picture = document.createElement('img'); picture.loading = 'lazy'; picture.src = `/api/rewards/image?id=${encodeURIComponent(prize.id)}&v=${lastRenderedSequence}`; picture.alt = ''; visual.append(picture); row.classList.add('has-image'); }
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
  host.replaceChildren(...prizes.map(prize => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'poster-prize';
    node.title = prize.name;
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
      image.src = `/api/rewards/image?id=${encodeURIComponent(prize.id)}&v=${lastRenderedSequence}`;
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
    node.append(visual, label);
    node.append(makePrizeBadge(rank, true));
    return node;
  }));
}

function renderPrizeBoard() {
  const board = byId('prizeBoard'), host = byId('prizeBoardRows');
  board.hidden = currentView !== 'overview' && !posterSelection;
  byId('presentation').classList.remove('has-prize-board');
  if (!boardPrizes.length) {
    host.replaceChildren(); boardCards = []; boardSignature = '';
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
  const signature = JSON.stringify({page:boardPage, sequence:lastRenderedSequence, prizes:latestState.prizes});
  if (signature !== boardSignature) {
    boardCards = pagePrizes.map(createRewardCard);
    host.replaceChildren(...boardCards.map(card => card.row));
    renderPosterPrizes(latestState.prizes);
    boardSignature = signature;
  }
  Array.from(byId('posterPrizes').children).forEach(button => {
    button.disabled = projectorDrawing || Boolean(pendingPrize) || ['spinning','winner_selected'].includes(currentPhase);
  });
  pagePrizes.forEach((prize, index) => {
    const card = boardCards[index], person = prize.winners[boardWinnerIndex % prize.winners.length];
    card.row.disabled = projectorDrawing || Boolean(pendingPrize) || ['spinning','winner_selected'].includes(currentPhase);
    card.winner.hidden = !person;
    card.winner.style.display = person ? '' : 'none';
    card.winner.textContent = person ? [person.name, person.employee_id, person.department].filter(Boolean).join(' · ') : '';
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
  if (projectorDrawing || pendingPrize || plinkoStage?.busy() || assignedPlinkoDraw()?.status === 'active'
      || winnerHoldTimer !== null || projectorDigits?.isSpinning() || ['spinning','winner_selected'].includes(currentPhase)) return;
  byId('presentation').classList.toggle('has-poster-entry', animateEntry);
  rememberStandardDraw(null);
  staffPlinkoRequest = null;
  localPrizePreviewId = id; currentView = 'draw'; text('projectorMessage', '');
  renderView();
  if (isPlinko(id)) void plinkoStage?.sync();
  return true;
}
function startShow() {
  const next = nextUnfinishedPrize();
  if (next) openPrize(next.id);
}
function returnToPrizeBoard() {
  if (plinkoStage?.busy() || assignedPlinkoDraw()?.status === 'active') return;
  const plinko = assignedPlinkoDraw();
  if (isPlinko(selectedPrizeId) && plinko?.status === 'completed') {
    dismissedPlinkoDraw = String(plinko.id);
    try { sessionStorage.setItem(plinkoDismissalKey, dismissedPlinkoDraw); } catch (_) {}
  }
  staffPlinkoRequest = null;
  rememberStandardDraw(null);
  dismissedPrizeSequence = lastRenderedSequence;
  localPrizePreviewId = null;
  renderView();
}
function advancePrize() {
  const index = boardPrizes.findIndex(prize => prize.id === selectedPrizeId);
  if (index < 0 || projectorDrawing || pendingPrize || plinkoStage?.busy() || assignedPlinkoDraw()?.status === 'active'
      || winnerHoldTimer !== null || projectorDigits?.isSpinning()
      || ['spinning','winner_selected'].includes(currentPhase)) return;
  const next = boardPrizes[index + 1];
  if (next) {
    if (isPlinko(selectedPrizeId)) returnToPrizeBoard();
    openPrize(next.id);
  }
  else returnToPrizeBoard();
}

let leavingStage = false;
async function navigateStage(action) {
  if (leavingStage || energy.held) return;
  const sequence = lastRenderedSequence, prize = selectedPrizeId;
  leavingStage = true;
  if (isPlinko(prize)) renderView();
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
    if (isPlinko(selectedPrizeId)) renderView();
  }
}
function renderView() {
  if (!latestState) return;
  byId('presentation').scrollTop = 0;
  if (latestState.phase === 'waiting' || latestState.prize) openingWelcome = false;
  const preview = boardPrizes.find(prize => prize.id === localPrizePreviewId);
  // The first snapshot can contain a saved selection or winner. Start on the board
  // and use later sequences for live staff selections.
  const restoredDraw = visiblePlinkoDraw();
  const restored = restoredDraw && boardPrizes.find(prize => isPlinko(prize.id));
  const requested = isPlinko(staffPlinkoRequest) && boardPrizes.find(prize => isPlinko(prize.id));
  const matchingRound = standardResume && lastRenderedSequence === standardResume.after + 1
    && ['spinning','winner_selected','winner_announced'].includes(latestState.phase);
  const resumed = standardResume && boardPrizes.find(prize => prize.id === standardResume.id
    && ((matchingRound && prize.name === latestState.prize) || awaitingStandardResult()
      || window.EventDeskStorage?.current().uncertain));
  const selected = restored || requested || preview || resumed || (lastRenderedSequence > initialSequence && dismissedPrizeSequence !== lastRenderedSequence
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
  const plinkoView = Boolean(plinkoStage && isPlinko(selected?.id));
  const assignments = latestState.arcade_game_assignments || {};
  const cabinet = selected && ['lucky_wheel', 'lucky_doors'].find(game =>
    assignments[game] != null && String(assignments[game]) === String(selected.id));
  byId('presentation').classList.toggle('is-standard-draw', Boolean(selected && !isPlinko(selected.id) && !cabinet));
  byId('presentation').dataset.cabinet = cabinet || '';
  arcadePresentation?.select(cabinet || '', lastRenderedSequence);
  if (!cabinet) byId('presentation').classList.remove('is-arcade-playing');
  byId('presentation').classList.toggle('is-plinko-view', plinkoView);
  byId('confirmProjectorDraw').hidden = plinkoView;
  if (!selected || plinkoView) {
    byId('repeatProjectorDraw').hidden = true;
    energy.select(null);
    byId('drawStage').dataset.energy = 'idle';
    byId('energyControls').hidden = true;
  }
  if (!plinkoView) plinkoStage?.show({visible:false, ready:false});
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
    byId('drawStage').hidden = true;
    byId('drawStage').classList.remove('is-revealed');
    byId('winnerStage').hidden = true;
    projectorDigits?.reset();
    projectorAudio?.reset();
    if (currentView === 'welcome') renderPrizeGroup(null, {});
    return;
  }
  const active = !preview && selected.name === latestState.prize;
  const displayState = active ? latestState : {...latestState, prize:selected.name, round_name:'', phase:'waiting', winner:null};
  const number = prizeNumber(selected) || boardPrizes.length - boardPrizes.indexOf(selected);
  displayState.prize_image_url = selected.has_image ? `/api/rewards/image?id=${encodeURIComponent(selected.id)}&v=${lastRenderedSequence}` : null;
  const rank = showcasePrizeRanks(latestState.prizes).get(selected.id);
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
    const busy = !ready || plinkoStage.busy() || assignedPlinkoDraw()?.status === 'active';
    byId('drawStage').hidden = byId('winnerStage').hidden = true;
    byId('showRewards').disabled = byId('prizeNext').disabled = busy;
    byId('showRewards').textContent = 'All Prizes';
    byId('prizeNext').textContent = 'Next Prize';
    plinkoStage.show({visible:true, ready, selectedId:selected.id, showEmployeeId:latestState.show_employee_id !== false});
    const result = assignedPlinkoDraw();
    if (ready && result?.status === 'completed' && result.winner && !plinkoStage.busy()) {
      displayWinnerDetails({...latestState, winner:result.winner, prize:selected.name});
    }
    return;
  }
  byId('showRewards').textContent = 'Back to All Prizes';
  if (switching || entering) {
    if (['spinning','winner_selected'].includes(displayState.phase)) pendingReelState = displayState;
  } else {
    const pending = pendingReelState;
    pendingReelState = null;
    if (displayState.phase === 'winner_announced' && displayState.winner) {
      if (pending?.sequence === displayState.sequence && pending.prize === selected.name) showDraw(pending);
      showWinner(displayState);
    } else showDraw(displayState);
  }
  const status = window.EventDeskStorage?.current(), retry = Boolean(pendingPrize) || status?.uncertain === true;
  byId('presentation').classList.toggle('is-arcade-playing', Boolean(cabinet && !switching && !entering &&
    !byId('drawStage').classList.contains('is-revealed')));
  const reelBusy = winnerHoldTimer !== null || projectorDigits?.isSpinning() || ['spinning','winner_selected'].includes(currentPhase);
  const busy = switching || entering || reelBusy || projectorDrawing || Boolean(pendingPrize)
    || Boolean(standardResume && status?.uncertain) || awaitingStandardResult();
  const helperReady = typeof window.EventDeskStorage?.prepareOperation === 'function';
  const revealed = displayState.phase === 'winner_announced' && !!displayState.winner;
  const blocked = !helperReady || switching || entering || reelBusy || projectorDrawing || awaitingStandardResult() || status?.offline === true
    || Boolean(pendingPrize && pendingPrize.id !== selected.id) || (!retry && (!Number(latestState.eligible) || revealed));
  energy.select(blocked || retry || cabinet ? null : selected.id);
  const charging = ['charging', 'pulse', 'submitted'].includes(energy.phase);
  const stage = byId('drawStage'), button = byId('confirmProjectorDraw');
  stage.dataset.energy = energy.phase;
  if (energy.phase === 'gathering') prepareEnergyParticles();
  stage.style.setProperty('--energy-time', energy.duration + 'ms');
  const winnerVisible = cabinet ? stage.classList.contains('is-revealed') : revealed;
  byId('energyControls').hidden = switching || entering || (winnerVisible && !retry) || (!cabinet && (reelBusy || projectorDrawing));
  button.disabled = blocked || energy.phase === 'gathering';
  button.textContent = !helperReady ? 'Refresh to draw' : retry ? 'Retry draw'
    : cabinet === 'lucky_wheel' ? (reelBusy || projectorDrawing ? 'Wheel spinning' : 'Spin wheel')
    : cabinet === 'lucky_doors' ? (reelBusy || projectorDrawing ? 'Revealing doors' : 'Reveal doors')
    : energy.held && energy.charged ? 'Release to draw' : charging ? 'Charging' : 'Hold to charge';
  button.classList.toggle('is-held', energy.held);
  text('energyMessage', energy.phase === 'gathering' ? 'Gathering eligible employees'
    : charging ? (energy.held && energy.charged ? 'Energy ready' : 'Charging the reels') : !latestState.eligible ? 'Waiting for check-in' : '');
  if (cabinet && !reelBusy) text('arcadeProgress', 'Digit 1 of 7');
  const repeat = byId('repeatProjectorDraw');
  repeat.hidden = switching || entering || !revealed || retry || (!cabinet && !stage.classList.contains('is-revealed'));
  repeat.disabled = busy || !Number(latestState.eligible) || (!cabinet && (!helperReady || status?.offline === true));
  byId('prizeNext').disabled = busy || charging;
  byId('prizeNext').textContent = boardPrizes.indexOf(selected) < boardPrizes.length - 1 ? 'Next Prize' : 'Finish show';
  byId('showRewards').disabled = busy || charging;
}

async function requestProjectorDraw(prize) {
  const storage = window.EventDeskStorage;
  if (!storage?.prepareOperation) throw new Error('Refresh this page before drawing.');
  if (storage.current().offline) throw new Error('Draws are unavailable offline.');
  const body = JSON.stringify({prize_id:prize.id});
  const key = JSON.stringify(['/api/draw', 'POST', body, projectorCsrf]);
  if (pendingPrize && pendingPrize.key !== key) throw new Error('Retry the same prize before drawing another.');
  const operationId = await storage.prepareOperation(key), observation = storage.beginRequest();
  const wasUncertain = storage.current().uncertain;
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
  projectorActivity?.touch();
  if (projectorDrawing || !prize || prizeAnimation || winnerHoldTimer !== null || awaitingStandardResult()
      || (requestedPrize && displayedPrize?.id !== requestedPrize.id)) return;
  const before = Number(latestState?.sequence ?? -1);
  const retryingSavedDraw = standardResume?.id === prize.id &&
    (pendingPrize || window.EventDeskStorage?.current().uncertain);
  if (!retryingSavedDraw) rememberStandardDraw({id:prize.id, after:before});
  projectorDrawing = true; renderView(); text('projectorMessage', 'Starting draw…');
  try {
    const result = await requestProjectorDraw(prize);
    rememberStandardDraw({id:prize.id, after:standardResume?.after ?? before, confirmed:true});
    localDrawWinner = {prizeId:prize.id, employeeId:result.winner.employee_id,
      sequence:Number(latestState?.sequence ?? -1) + 1};
    text('projectorMessage', 'Draw started');
    try { await loadState(); } catch (_) { text('projectorMessage', 'Draw saved. Reconnecting.'); }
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
  const eligible = Number(state.eligible || 0);
  text('eligibleCount', `${eligible.toLocaleString()} eligible employee${eligible === 1 ? '' : 's'}`);
  document.title = `Projector | ${state.event_name || 'EventDesk'}`;
  boardPrizes = Array.isArray(state.prizes) ? [...state.prizes].sort((left, right) => prizeNumber(right) - prizeNumber(left)) : [];
  boardSelected = state.prize || '';
  latestState = state; renderView();
}
async function loadState() {
  const observation = window.EventDeskStorage?.beginRequest();
  const response = await fetch('/api/projector/state', {credentials: 'same-origin'});
  if (response.status === 401 || response.status === 403) throw Object.assign(new Error('access'), {status: response.status});
  if (!response.ok) throw new Error('state');
  const state = await response.json();
  window.EventDeskStorage?.update(response.headers, state, observation);
  if (latestState && state.plinko_prize_id !== latestState.plinko_prize_id) await plinkoStage?.sync();
  render(state);
  if (state.plinko_active || (state.plinko_prize_id != null &&
      (byId('presentation').classList.contains('is-plinko-view') ||
       (dismissedPlinkoDraw === null && boardPrizes.some(prize => isPlinko(prize.id) && prize.name === state.prize))))) {
    await plinkoStage?.sync();
  }
  if (projectorStatePollingAllowed()) setConnection('online', 'Live');
  return state;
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
      const session = await fetch('/api/staff-session', {method:'POST', credentials:'same-origin',
        headers:{'Content-Type':'application/json'}, body:'{}'});
      if (session.ok) me = await session.json();
    }
    if (!me.authenticated || !['admin', 'staff', 'lucky_draw_operator'].includes(me.role)) {
      byId('presentation').hidden = true; byId('accessScreen').hidden = false; return;
    }
    projectorCsrf = me.csrf;
    await nameplateReady;
    // Bootstrap the display once even if automatic connections cannot be started.
    projectorReady = true;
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
    spark.style.setProperty('--lead', -(i % 9) * .12 + 's');
    if (i % 4 === 0) spark.textContent = i % 8 ? '1' : '0';
    host.append(spark);
  }
}
function startChargeInput() {
  if (leavingStage || document.hidden || byId('energyControls').hidden || chargeButton.disabled || chargeButton.hidden) return;
  if (pendingPrize || window.EventDeskStorage?.current().uncertain || byId('presentation').dataset.cabinet) {
    void drawProjectorPrize(boardPrizes.find(prize => prize.id === selectedPrizeId));
  } else energy.press();
}
chargeButton.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return;
  chargeButton.setPointerCapture(event.pointerId);
  startChargeInput();
});
chargeButton.addEventListener('pointerup', () => energy.release());
chargeButton.addEventListener('pointercancel', () => energy.cancel());
// Keyboard activation, assistive technology, and programmatic clicks have no pointerdown.
chargeButton.addEventListener('click', event => { if (!event.detail) { startChargeInput(); energy.release(); } });
document.addEventListener('keydown', event => {
  if (event.code !== 'Space' || currentView !== 'draw' || isPlinko(selectedPrizeId)
      || byId('energyControls').hidden || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || event.target.closest?.('input,textarea,select,a,[contenteditable],button:not(#confirmProjectorDraw)')) return;
  event.preventDefault();
  if (!event.repeat) startChargeInput();
});
document.addEventListener('keyup', event => {
  if (event.code === 'Space' && energy.held) { event.preventDefault(); energy.release(); }
});
window.addEventListener('blur', () => energy.cancel());
window.addEventListener('pagehide', () => energy.cancel());
document.addEventListener('visibilitychange', () => { if (document.hidden) energy.cancel(); });
byId('repeatProjectorDraw').addEventListener('click', event => {
  if (event.currentTarget.hidden || event.currentTarget.disabled) return;
  const prize = boardPrizes.find(item => item.id === selectedPrizeId);
  if (!prize || !openPrize(prize.id)) return;
  if (byId('presentation').classList.contains('is-standard-draw')) return drawProjectorPrize(prize);
});
byId('startShowDraw').addEventListener('click', startShow);
byId('showRewards').addEventListener('click', () => navigateStage(returnToPrizeBoard));
byId('boardPrevious').addEventListener('click', () => { boardPage = (boardPage + Math.ceil(boardPrizes.length / boardPageSize) - 1) % Math.ceil(boardPrizes.length / boardPageSize); renderPrizeBoard(); });
byId('boardNext').addEventListener('click', () => { boardPage += 1; renderPrizeBoard(); });
byId('prizeNext').addEventListener('click', () => navigateStage(advancePrize));
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== window.opener || event.data?.type !== 'eventdesk-open-plinko'
      || !isPlinko(event.data.prizeId)) return;
  staffPlinkoRequest = event.data.prizeId;
  localPrizePreviewId = null;
  renderView();
  void plinkoStage?.sync();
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
// Rotate winner labels in existing cards; keep their images attached.
setInterval(() => { if (projectorBackgroundAllowed() && boardPrizes.length) { boardWinnerIndex += 1; renderPrizeBoard(); } }, 8000);
initialize();
