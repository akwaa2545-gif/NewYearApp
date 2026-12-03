(function (global) {
'use strict';

// The stage presents server decisions. It does not choose digits or candidates.
global.EventDeskPlinkoStage = Object.freeze({create});

function bindSpinLever(lever, spin, reducedMotion) {
  let drag = null, skipClick = false, returnTimer;
  function depth(y) {
    return Math.max(0, Math.min(1, (y - drag.start) / drag.travel));
  }
  lever.addEventListener('pointerdown', event => {
    if (lever.disabled || drag || event.button !== 0 || event.isPrimary === false) return;
    skipClick = false;
    drag = {id:event.pointerId, start:event.clientY, travel:Math.max(28, lever.getBoundingClientRect().height * .46), moved:false};
    lever.setPointerCapture(event.pointerId);
    lever.classList.add('is-dragging');
  });
  lever.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    drag.moved ||= Math.abs(event.clientY - drag.start) > 6;
    lever.style.setProperty('--lever-pull', depth(event.clientY));
  });
  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    const pulled = event.type === 'pointerup' ? depth(event.clientY) : 0;
    skipClick = drag.moved || pulled >= .45 || event.type !== 'pointerup';
    drag = null;
    lever.classList.remove('is-dragging');
    lever.style.setProperty('--lever-pull', 0);
    if (pulled >= .45 && !lever.disabled) void spin(pulled);
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) lever.addEventListener(type, endDrag);
  lever.addEventListener('click', event => {
    if (skipClick && event.detail !== 0) { skipClick = false; return; }
    if (!lever.disabled) void spin();
  });
  return start => {
    if (reducedMotion.matches) return;
    clearTimeout(returnTimer);
    lever.style.setProperty('--lever-start', start);
    lever.classList.add('is-pulling');
    returnTimer = setTimeout(() => lever.classList.remove('is-pulling'), 600);
  };
}

function create({audio, reducedMotion, getCsrf, onChange, onWinner, wheel, reels, quick = false}) {
  const element = id => document.getElementById(id);
  const stage = element('plinkoStage'), machine = element('plinkoMachine');
  const drop = element(reels ? 'luckySpinLever' : 'plinkoDrop'), retry = element('plinkoRetry');
  const progress = element('plinkoId'), message = element('plinkoMessage');
  const resultDigit = quick ? element('plinkoResultDigit') : null;
  const stats = element('plinkoStats'), remaining = element('plinkoRemaining'), drawProgress = element('plinkoDrawProgress');
  const board = reels || wheel || window.EventDeskPlinkoBoard.create(element('plinkoBoard'), {quick});
  const gameName = reels ? 'Lucky Spin' : wheel ? 'Lucky Wheel' : quick ? 'Quick Plinko' : 'Plinko';
  // Keep the motorcycle's stored game ID and pending requests compatible with existing draws.
  const game = reels ? 'lucky_dice' : wheel ? 'lucky_wheel' : '';
  const api = '/api/plinko';
  const storage = window.EventDeskStorage;
  const commandKey = reels ? 'eventdesk-dice-pending-command' : wheel ? 'eventdesk-quick-wheel-pending-command' : quick ? 'eventdesk-quick-plinko-pending-command'
    : 'eventdesk-plinko-pending-command';
  const revealKey = wheel ? 'eventdesk-quick-wheel-reveal' : 'eventdesk-quick-plinko-reveal';
  let draw = null, canStart = false, startMessage = '', prizeId = null, selected = false, settled = false;
  let showId = true, working = false, syncing = false, hasPlayed = false, slotKey = '', mutation = 0;
  let pending = readPending();
  let selectedId = null, entranceTimer = null, entered = false, startAttempted = false;
  let fixedAttempt = '', presentingRound = false;
  let submittingDrop = false, savedReveal = null;
  let readySlots = [], displayedSlots = [];
  let boardReady;
  if (quick) {
    if (!reels) try { savedReveal = JSON.parse(sessionStorage.getItem(revealKey)); } catch (_) {}
    if (!reels && drop.parentElement !== machine) machine.append(drop);
  }

  function rememberReveal(value) {
    savedReveal = value;
    try {
      if (value) sessionStorage.setItem(revealKey, JSON.stringify(value));
      else sessionStorage.removeItem(revealKey);
    } catch (_) { /* The current presentation still works without session storage. */ }
  }

  // The server records a unique winner as soon as only fixed digits remain.
  // Present those recorded digits in order before unveiling the winner.
  function shownDraw() {
    if (!quick || draw?.status !== 'completed' || savedReveal?.id !== draw.id) return draw;
    const round = savedReveal.round;
    const step = draw.rounds[round];
    if (!step) return draw;
    return {...draw, status:'active', winner:null, round, prefix:draw.prefix.slice(0, round),
      slots:step.slots, remaining_count:round ? draw.rounds[round - 1].remaining_count : draw.eligible_count};
  }

  function spinKey() {
    const visibleDraw = shownDraw();
    if (!selected || !settled || working || visibleDraw?.status !== 'active' ||
        String(prizeId) !== String(selectedId) || !storage || storage.current().offline) return null;
    return visibleDraw.id + ':' + visibleDraw.round;
  }

  function canBeginQuick() {
    return quick && selected && settled && entered && !working && draw?.status !== 'active' &&
      draw?.status !== 'completed' && String(prizeId) === String(selectedId) &&
      (canStart || pending?.action === 'start') && storage && !storage.current().offline;
  }

  function readPending() {
    try {
      const command = JSON.parse(sessionStorage.getItem(commandKey));
      if (['start', 'drop'].includes(command?.action) && command.body) return command;
    } catch (_) { /* Requests remain idempotent without session storage. */ }
    return null;
  }

  function savePending(command) {
    pending = command;
    try {
      if (command) sessionStorage.setItem(commandKey, JSON.stringify(command));
      else sessionStorage.removeItem(commandKey);
    } catch (_) { /* In-memory retries still work. */ }
  }

  function pause(ms) {
    return reducedMotion.matches ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, ms));
  }

  function setScoreboardDigit(element, value) {
    element.textContent = value;
    if (!value) return;
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const glyph = document.createElementNS(svgNamespace, 'svg');
    glyph.setAttribute('viewBox', '0 0 6 8');
    glyph.setAttribute('class', 'plinko-led-glyph');
    glyph.setAttribute('aria-hidden', 'true');
    const pixels = document.createElementNS(svgNamespace, 'use');
    pixels.setAttribute('href', `#plinko-led-glyph-${value === '–' ? 'dash' : value}`);
    glyph.append(pixels);
    element.append(glyph);
  }

  function renderDigits(prefix, length, active = false) {
    if (progress.children.length !== length) {
      progress.replaceChildren(...Array.from({length}, () => {
        const digit = document.createElement('span');
        digit.className = quick ? 'plinko-id-digit plinko-scoreboard-digit' : 'plinko-id-digit';
        return digit;
      }));
    }
    Array.from(progress.children).forEach((digit, index) => {
      const value = prefix[index] ?? '–';
      if (digit.textContent !== value) {
        if (quick) setScoreboardDigit(digit, value);
        else digit.textContent = value;
      }
      digit.classList.toggle('is-filled', index < prefix.length);
      digit.classList.toggle('is-current', active && index === prefix.length);
    });
    if (progress.hidden) progress.removeAttribute('aria-label');
    else progress.setAttribute('aria-label', prefix ? `Employee ID ${prefix}` : 'Employee ID');
  }

  function showLandedReels(digits) {
    resultDigit.replaceChildren();
    resultDigit.dataset.landed = digits;
    resultDigit.setAttribute('aria-label', digits.split('').join(' '));
    for (const digit of digits) {
      const face = document.createElement('span');
      face.className = 'saikoro-result-face plinko-scoreboard-digit';
      face.dataset.plinkoDigit = digit;
      setScoreboardDigit(face, digit);
      resultDigit.append(face);
    }
  }

  async function revealReelSpin(next, offset) {
    const digits = next.prefix.slice(offset, window.EventDeskDigitDraw.arcadeTurnEnd(offset));
    presentingRound = true;
    audio?.startReels?.();
    await reels.play([...digits], {onTick:() => audio?.reelMechanism?.('tick'), onStop:() => audio?.reelMechanism?.('brake')});
    audio?.finishDraw();
    showLandedReels(digits);
    await pause(240);
    await Promise.all(Array.from(resultDigit.children, (face, i) => transfer(face, offset + i)));
    renderDigits(next.prefix, next.id_length);
    audio?.lockDigit(Math.min(6, offset + digits.length - 1));
  }

  function renderBoard(round, digits) {
    displayedSlots = digits.map(digit => ({digit}));
    boardReady = board.render(displayedSlots, {round});
    return boardReady;
  }

  function display() {
    if (!selected) return;
    const draw = shownDraw();
    const visible = selected && settled;
    const active = draw?.status === 'active';
    const completed = draw?.status === 'completed' && Boolean(draw.winner);
    const playing = visible && (active || (entered && !completed));
    if (visible && active) hasPlayed = true;
    document.getElementById('presentation').classList.toggle('is-digit-game-playing', playing);
    stage.hidden = !visible;
    stage.classList.toggle('is-plinko-playing', playing);
    machine.hidden = !visible || (!playing && !hasPlayed);
    const quickReady = quick && playing && !completed;
    drop.hidden = !visible || (!active && !quickReady);
    retry.hidden = quick || !visible || working || active || completed || !(startAttempted && (canStart || pending));
    drop.disabled = !active || working || !storage;
    const forced = draw?.slots?.length === 1;
    if (!reels) drop.textContent = forced ? `Confirm ${draw.slots[0].digit}` : wheel ? 'SPIN' : 'DROP BALL';
    drop.title = forced ? 'Only one digit is possible in this round' : wheel ? 'Spin wheel (Spacebar)' : 'Drop ball (Spacebar)';
    if (wheel) drop.disabled = spinKey() === null;
    if (quick) {
      drop.disabled = submittingDrop || (spinKey() === null && !canBeginQuick());
      if (!reels) drop.textContent = wheel ? 'SPIN NOW' : 'DROP BALL';
      drop.title = reels ? 'Pull down, click, or press Spacebar to spin' : wheel ? 'Start this turn’s spins (Spacebar)' : pending ? 'Retry the current drop (Spacebar)' : 'Start this turn’s ball drops (Spacebar)';
    }
    const length = draw?.id_length || (quickReady ? 7 : 0);
    stats.hidden = quick || !active;
    if (!stats.hidden) {
      const round = draw.prefix.length + 1;
      drawProgress.textContent = `${round} / ${length}`;
      drawProgress.setAttribute('aria-label', `Digit ${round} of ${length}`);
      remaining.textContent = draw.remaining_count.toLocaleString();
    }
    if (!working && !active && !completed && !pending) {
      if (!message.textContent || message.dataset.availability === 'true') {
        message.textContent = draw?.failure || startMessage;
        message.dataset.availability = 'true';
      }
    } else if (message.dataset.availability === 'true') {
      message.textContent = '';
      delete message.dataset.availability;
    }
    progress.hidden = (!active && !quickReady) || !showId;
    element('plinkoIdLabel').hidden = progress.hidden;
    if (!presentingRound) renderDigits(active ? draw.prefix : '', length, active);
    if (reels && playing && !working && !presentingRound) {
      const prefix = draw?.prefix || '';
      const lastRoll = window.EventDeskDigitDraw.lastArcadeDigits(prefix);
      if (resultDigit.dataset.landed !== lastRoll) {
        showLandedReels(lastRoll);
        if (lastRoll) reels.setRestingDigits([...lastRoll]);
      }
      reels.prepareRoll(window.EventDeskDigitDraw.arcadeTurnEnd(prefix.length) - prefix.length);
    } else if (!reels && quick && active && !working && draw.prefix && resultDigit.textContent !== draw.prefix.at(-1)) {
      setScoreboardDigit(resultDigit, draw.prefix.at(-1));
    }
    if (!reels && (active || quickReady)) {
      const round = active ? (draw.round ?? 0) : 0;
      const candidates = (active ? draw.slots : readySlots).map(slot => slot.digit);
      const previewKey = 'preview:' + selectedId + ':' + candidates.join('');
      const key = active ? draw.id + ':' + round : previewKey;
      if (!presentingRound && slotKey !== key) {
        // Late check-ins can turn every decorative preview digit into a real candidate.
        const reusePreview = active && round === 0 && slotKey === previewKey;
        if (!reusePreview) {
          renderBoard(round, active || candidates.length ? window.EventDeskDigitDraw.displayDigits(candidates) : []);
        }
        slotKey = key;
      }
    } else slotKey = '';
  }

  function show({visible, ready, selectedId:nextId, showEmployeeId}) {
    if (!visible && !selected) return;
    if (!visible || selectedId !== nextId || !ready) {
      clearTimeout(entranceTimer);
      entranceTimer = null;
      entered = false;
    }
    if (selected && (!visible || selectedId !== nextId)) {
      hasPlayed = false;
      startAttempted = false;
      slotKey = '';
      board.reset();
      if (resultDigit) resultDigit.textContent = '';
      if (reels) {
        delete resultDigit.dataset.landed;
        drop.hidden = true;
      }
      message.textContent = '';
    }
    selected = visible;
    selectedId = nextId;
    settled = ready;
    showId = showEmployeeId;
    if (!visible) {
      document.getElementById('presentation').classList.remove('is-digit-game-playing');
      stage.hidden = machine.hidden = true;
      stage.classList.remove('is-plinko-playing');
      return;
    }
    stage.setAttribute('aria-label', gameName + ' draw');
    display();
    if (wheel && !quick && visible && ready && !working && !document.hidden && !pending && !storage?.current().offline &&
        draw?.status === 'active' && draw.slots.length === 1 && fixedAttempt !== slotKey) {
      fixedAttempt = slotKey;
      dropBall();
      return;
    }
    if (!visible || !ready || working || document.hidden || draw?.status === 'active' || draw?.status === 'completed') return;
    if (!entered && entranceTimer === null) {
      entranceTimer = setTimeout(() => {
        entranceTimer = null;
        if (!selected || !settled || document.hidden) return;
        entered = true;
        display();
        if (!quick) startIfAvailable();
      }, reducedMotion.matches ? 0 : 420);
    } else if (entered && !quick) startIfAvailable();
  }

  function startIfAvailable() {
    if (!selected || !settled || String(prizeId) !== String(selectedId) || !canStart || working ||
        pending || startAttempted || draw?.status === 'active' || draw?.status === 'completed' || !storage || storage.current().offline) return;
    startAttempted = true;
    void act('start', {prize_id:prizeId});
  }

  function accept(result) {
    prizeId = result.prize_id;
    canStart = result.can_start;
    startMessage = result.start_message || '';
    readySlots = result.slots || [];
    if (result.draw) {
      if (!draw || result.draw.id !== draw.id || result.draw.round >= draw.round) draw = result.draw;
    } else draw = null;
  }

  async function request(action, data) {
    const path = api + '/' + action, csrf = getCsrf();
    const body = JSON.stringify(game ? {...data, game} : data);
    const key = JSON.stringify([path, 'POST', body, csrf]);
    if (!storage?.prepareOperation) throw new Error('Refresh this page before drawing.');
    if (storage.current().offline) throw new Error('Reconnect to the server to continue this draw.');
    const operationId = await storage.prepareOperation(key), observation = storage.beginRequest();
    const wasUncertain = storage.current().uncertain;
    savePending({action, body:data});
    let response, result;
    try {
      response = await fetch(path, {method:'POST', credentials:'same-origin', body,
        headers:{'Content-Type':'application/json', 'X-CSRF-Token':csrf, 'X-EventDesk-Operation-Id':operationId}});
      result = await response.json();
      const receipt = response.headers.get('X-EventDesk-Operation-Resolved');
      if (!result || typeof result !== 'object' || (receipt && receipt !== operationId)
          || (response.ok && (!result.draw || result.prize_id == null))
          || (!response.ok && typeof result.error !== 'string' && typeof result.message !== 'string')) {
        throw new Error('Invalid response');
      }
      if (response.ok || receipt === operationId || (response.status < 500 && !wasUncertain)) {
        if (await storage.completeOperation(operationId) !== false) savePending(null);
      } else storage.markUncertain(operationId, observation);
      storage.update(response.headers, result, observation);
    } catch (_) {
      storage.markUncertain(operationId, observation);
      throw new Error('Connection lost. Retry to confirm the same ' + gameName + ' action.');
    }
    if (!response.ok) throw new Error(result.error || result.message);
    return result;
  }

  function transfer(slot, index) {
    const target = progress.children[index];
    if (reducedMotion.matches || !slot?.animate || !target) return Promise.resolve();
    const source = (slot.querySelector('.plinko-slot-digit') || slot).getBoundingClientRect();
    const destination = target.getBoundingClientRect();
    const x = destination.left + destination.width / 2 - source.left - source.width / 2;
    const y = destination.top + destination.height / 2 - source.top - source.height / 2;
    const digit = document.createElement('span');
    digit.className = 'plinko-flying-digit';
    const value = slot.dataset.plinkoDigit ?? slot.textContent;
    if (quick) {
      digit.classList.add('plinko-scoreboard-digit');
      digit.style.setProperty('--plinko-transfer-width', `${source.width}px`);
      setScoreboardDigit(digit, value);
    } else digit.textContent = value;
    const finishScale = quick ? Math.min(.75 * destination.width / source.width, .82 * destination.height / source.height) : .83;
    digit.style.setProperty('--digit-left', `${source.left + source.width / 2}px`);
    digit.style.setProperty('--digit-top', `${source.top + source.height / 2}px`);
    document.body.append(digit);
    target.classList.add('is-receiving');
    const movement = digit.animate([
      {transform:'translate(-50%, -50%) scale(1)'},
      {transform:`translate(calc(-50% + ${x * .52}px), calc(-50% + ${y * .62 - 22}px)) scale(${quick ? .72 : 1.1})`, offset:.56},
      {transform:`translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${finishScale})`}
    ], {duration:quick ? 310 : 460, easing:'cubic-bezier(.38,.06,.21,1)'});
    return movement.finished.catch(() => {}).finally(() => {
      digit.remove();
      target.classList.remove('is-receiving');
    });
  }

  async function act(action, body, replay = false) {
    if (working || (!replay && !settled)) return;
    mutation += 1;
    working = true;
    const before = shownDraw();
    if (selected) {
      message.textContent = '';
      delete message.dataset.availability;
    }
    display();
    onChange();
    try {
      if (!reels && quick && action === 'drop' && !replay) rememberReveal({id:body.draw_id, round:body.round});
      if (!reels && quick && action !== 'start' && !replay) {
        await boardReady;
        if (resultDigit.textContent) await pause(180);
      }
      const result = action === 'reveal' ? null : await request(action, body);
      const next = result?.draw ?? draw;
      const round = action !== 'start' && before?.id === next.id && before.round === body.round && next.round > body.round
        ? next.rounds[body.round] : null;
      if (reels && round && selected && !replay) {
        // The server has already persisted the roll even if the presentation is interrupted.
        try { await revealReelSpin(next, body.round); }
        finally { accept(result); }
      } else if (round && selected && !replay) {
        presentingRound = true;
        const forced = before.slots.length === 1;
        // If the preview lacks the saved digit, finish a fresh shuffle before release.
        if (!displayedSlots.some(slot => slot.digit === round.selected_digit)) {
          await renderBoard(body.round, window.EventDeskDigitDraw.displayDigits(round.selected_digit));
        }
        if (forced) message.textContent = 'Confirming the saved digit.';
        if (resultDigit) resultDigit.textContent = '';
        if (!forced) audio?.startDraw();
        const slot = await board.play(round.selected_digit, {forced, onPegHit:audio?.pegHit, round:before.round});
        if (resultDigit) setScoreboardDigit(resultDigit, round.selected_digit);
        audio?.finishDraw();
        audio?.lockDigit(Math.min(before.prefix.length, 6));
        await pause(quick ? 520 : (forced ? 420 : 680));
        await transfer(resultDigit ?? slot, before.prefix.length);
        if (quick) {
          const count = before.round + 1;
          renderDigits(next.prefix.slice(0, count), next.id_length, count < next.id_length);
          rememberReveal(next.status === 'completed' && count < next.round ? {id:next.id, round:count} : null);
        } else if (wheel) {
          renderDigits(next.prefix.slice(0, before.round + 1), next.id_length, true);
          for (const step of next.rounds.slice(before.round + 1)) {
            message.textContent = step.forced ? 'Confirming the saved digit.' : '';
            await renderBoard(step.index, window.EventDeskDigitDraw.displayDigits(step.selected_digit));
            remaining.textContent = String(step.remaining_count);
            drawProgress.textContent = (step.index + 1) + ' / ' + next.id_length;
            const label = await board.play(step.selected_digit, {forced:step.forced});
            audio?.lockDigit(step.index);
            await pause(230);
            await transfer(label, step.index);
            renderDigits(next.prefix.slice(0, step.index + 1), next.id_length, true);
          }
        } else if (next.remaining_count === 1 && next.prefix.length > before.prefix.length + 1) {
          message.textContent = 'One employee remains. Confirming the remaining fixed digits.';
          for (let length = before.prefix.length + 1; length <= next.prefix.length; length += 1) {
            renderDigits(next.prefix.slice(0, length), next.id_length);
            await pause(85);
          }
        }
      }
      presentingRound = false;
      if (result) accept(result);
      const visibleDraw = shownDraw();
      if (visibleDraw?.status === 'active') {
        hasPlayed = true;
        display();
        if (!quick) await pause(action === 'start' ? 560 : 270);
      } else if (visibleDraw?.status === 'completed' && round && selected && !replay) {
        if (!quick) display();
        await pause(quick ? 540 : 680);
      }
      if (visibleDraw?.status !== 'completed' || !round || replay) {
        if (round && !replay) await pause(quick ? 85 : 150);
        audio?.reset();
      }
      if (selected) message.textContent = '';
      return true;
    } catch (error) {
      audio?.reset();
      if (selected) message.textContent = error.message || 'Unable to continue the draw.';
      return false;
    } finally {
      presentingRound = false;
      working = false;
      display();
      onChange();
      if (!replay && selected && before?.status === 'active' && shownDraw()?.status === 'completed') onWinner();
    }
  }

  async function sync() {
    if (syncing || working) return;
    syncing = true;
    try {
      if (pending && !storage?.current().offline) await act(pending.action, pending.body, true);
      if (pending || working) return;
      const version = mutation;
      const response = await fetch(api + (game ? '?game=' + game : ''), {credentials:'same-origin', cache:'no-store'});
      if (!response.ok) throw new Error('unavailable');
      if (working) return;
      const result = await response.json();
      if (!working && !pending && version === mutation) {
        accept(result);
        display();
        onChange();
      }
    } catch (_) {
      if (prizeId == null) {
        startMessage = 'Reconnecting to ' + gameName + '…';
        display();
      }
    }
    finally { syncing = false; }
  }

  retry.addEventListener('click', () => {
    if (!selected || !settled || retry.hidden || String(prizeId) !== String(selectedId)) return;
    const command = pending || {action:'start', body:{prize_id:prizeId}};
    void act(command.action, command.body);
  });
  function dropBall() {
    if (!selected || drop.disabled || draw?.status !== 'active') return;
    const command = pending || {action:'drop', body:{draw_id:draw.id, round:draw.round}};
    void act(command.action, command.body);
  }

  async function dropQuickBall(pullDepth = 0) {
    const start = canBeginQuick();
    if (submittingDrop || (!start && spinKey() === null)) return;
    submittingDrop = true;
    animateLever?.(pullDepth);
    display();
    try {
      if (start && (!await act('start', pending?.body || {prize_id:prizeId}) || draw?.status !== 'active')) return;
      let visibleDraw = shownDraw();
      if (!visibleDraw) return;
      const roundEnd = Math.min(visibleDraw.id_length, window.EventDeskDigitDraw.arcadeTurnEnd(visibleDraw.round));
      while (visibleDraw.round < roundEnd && spinKey() !== null) {
        const action = draw.status === 'completed' ? 'reveal' : 'drop';
        const command = pending || {action, body:{draw_id:visibleDraw.id, round:visibleDraw.round}};
        if (!await act(command.action, command.body)) break;
        const next = shownDraw();
        if (!next || next.id !== visibleDraw.id || next.round <= visibleDraw.round) break;
        visibleDraw = next;
      }
    } finally {
      submittingDrop = false;
      display();
      onChange();
    }
  }

  const dropInput = quick ? dropQuickBall : dropBall;
  const animateLever = reels ? bindSpinLever(drop, dropQuickBall, reducedMotion) : null;
  if (!reels) drop.addEventListener('click', dropInput);
  document.addEventListener('keydown', event => {
    if (!selected || (shownDraw()?.status !== 'active' && !canBeginQuick()) || event.code !== 'Space' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || (reels && drop.classList.contains('is-dragging'))
        || event.target.closest?.('input, select, textarea, [contenteditable], a, button:not(#' + drop.id + ')')) return;
    event.preventDefault();
    if (!event.repeat) void dropInput();
  });
  return {show, sync, busy:() => working || submittingDrop, draw:shownDraw};
}
})(window);
