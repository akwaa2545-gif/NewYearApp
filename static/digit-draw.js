'use strict';

// The draw service supplies the ID. These settings control only its presentation.
window.EventDeskDigitDraw = (() => {
  const WIDTH = 7;
  const arcadeTurnEnds = [2, 4, WIDTH];
  function arcadeTurnEnd(revealed) {
    return arcadeTurnEnds.find(end => end > revealed) ?? WIDTH;
  }
  function lastArcadeDigits(prefix) {
    const start = arcadeTurnEnds.findLast(end => end < prefix.length) ?? 0;
    return prefix.slice(start);
  }
  // Queue physical stops so a slow frame or simultaneous stop cannot skip a reading beat.
  function createLandedReveal({onResult, onId, onTransfer, isCurrent = () => true,
      wait = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
    let queued = Promise.resolve();
    return prefix => {
      queued = queued.then(async () => {
        if (!isCurrent()) return;
        const face = onResult(lastArcadeDigits(prefix));
        await wait(850);
        if (!isCurrent()) return;
        if (onTransfer) await onTransfer(face, prefix.length - 1);
        if (isCurrent()) onId(prefix);
      });
      return queued;
    };
  }

  function setScoreboardDigit(element, value, animate = false) {
    element.textContent = value;
    if (!value) return;
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const glyph = document.createElementNS(svgNamespace, 'svg');
    glyph.setAttribute('viewBox', '0 0 6 8');
    glyph.setAttribute('class', animate ? 'plinko-led-glyph is-newly-revealed' : 'plinko-led-glyph');
    glyph.setAttribute('aria-hidden', 'true');
    const symbol = {'–':'dash', '?':'question'}[value] ?? value;
    const pixels = document.createElementNS(svgNamespace, 'use');
    pixels.setAttribute('href', `#plinko-led-glyph-${symbol}`);
    glyph.append(pixels);
    element.append(glyph);
  }

  function renderLandedResult(host, digits, animate = false) {
    // Preserve the earlier LED faces while appending the next digit of this turn.
    const previous = host.dataset.landed || '';
    const motion = animate && host.animate;
    const lefts = motion ? Array.from(host.children, face => face.getBoundingClientRect().left) : [];
    let start = previous.length;
    if (!digits || !digits.startsWith(previous) || host.children.length !== start) {
      host.replaceChildren();
      start = 0;
    }
    for (const digit of digits.slice(start)) {
      const face = document.createElement('span');
      face.className = 'plinko-result-face plinko-scoreboard-digit';
      face.dataset.plinkoDigit = digit;
      setScoreboardDigit(face, digit, animate);
      host.append(face);
    }
    if (motion && digits !== previous) {
      const timing = {duration:230, easing:'ease-out'};
      Array.from(host.children).slice(0, start).forEach((face, index) => {
        const dx = lefts[index] - face.getBoundingClientRect().left;
        face.animate([{transform:`translateX(${dx}px)`}, {transform:'none'}], timing);
      });
    }
    host.dataset.landed = digits;
    host.setAttribute('aria-label', digits.split('').join(' '));
    return host.children[digits.length - 1];
  }

  const ROWS_PER_TURN = 10;
  const config = Object.freeze({
    firstStopMs: 5000,
    firstRotations: 2,
    accelerationMs: 500,
    firstDecelerationMs: 3000,
    cruiseRowMs: 80,
    decelerationMs: 1400,
    finalDecelerationMs: 1900
  });

  // Decorative labels only. The server picks the employee before these are used.
  function displayDigits(required = '', size = 6) {
    const digits = Array.from('0123456789');
    const requiredDigits = new Set(Array.isArray(required) ? required.map(String) : [String(required)]);
    const shown = digits.filter(digit => requiredDigits.has(digit));
    const extra = digits.filter(digit => !requiredDigits.has(digit));
    // Include every possible landing before the server discloses this round's digit.
    const count = Math.min(digits.length, Math.max(size, shown.length + 1));
    while (shown.length < count) {
      const index = Math.floor(Math.random() * extra.length);
      shown.push(extra.splice(index, 1)[0]);
    }
    for (let i = shown.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shown[i], shown[j]] = [shown[j], shown[i]];
    }
    if (shown.every((digit, i) => i === 0 || shown[i - 1] < digit)) shown.reverse();
    return shown;
  }

  function normalize(value) {
    const id = String(value ?? '').trim();
    return /^\d{1,7}$/.test(id) ? id.padStart(WIDTH, '0') : null;
  }

  // Distance is the integral of a half-cosine velocity ramp at either end
  // of a constant-speed cruise. Velocity and acceleration meet at the joins.
  function distance(t, accel, decel) {
    const area = 1 - (accel + decel) / 2;
    const ramp = (u, span) => (u - span * Math.sin(Math.PI * u / span) / Math.PI) / 2;
    if (t < accel) return ramp(t, accel) / area;
    if (t > 1 - decel) return 1 - ramp(1 - t, decel) / area;
    return (t - accel / 2) / area;
  }

  function revealOrder() {
    const order = [0, 2, 3, 4, 5];
    for (let index = order.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [order[index], order[other]] = [order[other], order[index]];
    }
    // Insert the reserved edge reels away from their partners.
    for (const [anchor, partner] of [[0, 1], [WIDTH - 2, WIDTH - 1]]) {
      const adjacent = order.indexOf(anchor);
      const slot = Math.floor(Math.random() * (order.length - 1));
      order.splice(slot < adjacent ? slot : slot + 2, 0, partner);
    }
    return order;
  }

  function planWheels(id) {
    let previousStop = 0;
    return revealOrder().map((index, stopIndex) => {
      const value = Number(id[index]);
      const decelerationMs = stopIndex === 0 ? config.firstDecelerationMs
        : stopIndex === WIDTH - 1 ? config.finalDecelerationMs : config.decelerationMs;
      let duration = config.firstStopMs;
      let target = ROWS_PER_TURN * config.firstRotations + value;
      if (stopIndex > 0) {
        // Cruise for at least one turn after the previous lock. Choose the first
        // matching row that leaves room for a full brake at the same entry speed.
        const earliestBrake = previousStop + ROWS_PER_TURN * config.cruiseRowMs;
        const earliestTarget = (earliestBrake + (decelerationMs - config.accelerationMs) / 2)
          / config.cruiseRowMs;
        const turns = Math.ceil((earliestTarget - value) / ROWS_PER_TURN);
        target = turns * ROWS_PER_TURN + value;
        duration = target * config.cruiseRowMs + (config.accelerationMs + decelerationMs) / 2;
      }
      previousStop = duration;
      return {index, duration, target, lastTick:0, acceleration:config.accelerationMs / duration,
        deceleration:decelerationMs / duration};
    });
  }

  function create(host, options = {}) {
    if (!host) return null;
    const setRow = options.led ? setScoreboardDigit : (row, digit) => { row.textContent = digit; };
    const reels = Array.from({length:WIDTH}, (_, index) => {
      const cell = document.createElement('span');
      cell.className = 'id-digit';
      cell.style.setProperty('--digit-index', index);
      const viewport = document.createElement('span');
      viewport.className = 'digit-window';
      viewport.setAttribute('aria-hidden', 'true');
      const strip = document.createElement('span');
      strip.className = 'digit-strip';
      strip.append(document.createElement('span'));
      const placeholder = document.createElement('span');
      placeholder.className = 'digit-placeholder';
      setRow(placeholder, '?');
      strip.append(placeholder);
      // The first turn rolls in below the placeholder. Subsequent turns wrap
      // between matching numeric rows with matching neighbours.
      for (let i = 0; i <= 2 * ROWS_PER_TURN + 1; i++) {
        const row = document.createElement('span');
        setRow(row, String(i % ROWS_PER_TURN));
        strip.append(row);
      }
      viewport.append(strip);
      cell.append(viewport);
      return {cell, strip};
    });
    host.replaceChildren(...reels.map(reel => reel.cell));
    let frame = null, activeId = null, highlightedCell = null;
    function position(reel, rows) {
      const visibleRow = rows < ROWS_PER_TURN ? rows : ROWS_PER_TURN + rows % ROWS_PER_TURN;
      reel.strip.style.transform = 'translateY(' + (-100 * (visibleRow + 2)) + '%)';
    }
    function settle(id) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      activeId = id;
      highlightedCell?.classList.remove('is-just-locked');
      highlightedCell = null;
      host.classList.remove('is-rolling', 'is-pending');
      host.setAttribute('aria-label', id ? 'Employee ID ' + id : 'Seven-digit employee ID');
      reels.forEach((reel, index) => {
        position(reel, id ? ROWS_PER_TURN + Number(id[index]) : -1);
        reel.cell.classList.remove('is-active');
        reel.cell.classList.toggle('is-locked', Boolean(id));
      });
    }
    function reset() { settle(null); }
    function show(value) {
      const id = normalize(value);
      // A winner render can follow the final stop in the same frame.
      if (!id || id !== activeId || frame !== null) settle(id);
      return Boolean(id);
    }
    function pending() {
      if (!activeId) host.classList.add('is-pending');
    }
    function play(value, onComplete = () => {}, durationMs) {
      const id = normalize(value);
      if (!id) return false;
      if (activeId === id) return true;
      if (frame !== null) return false;
      reset();
      activeId = id;
      if (options.reducedMotion) {
        options.onStep?.({index:WIDTH - 1, digit:Number(id[WIDTH - 1]), duration:0});
        settle(id);
        onComplete();
        return true;
      }

      host.classList.add('is-rolling');
      const startedAt = performance.now();
      const wheels = planWheels(id);
      const finalStop = wheels[WIDTH - 1].duration;
      const speed = durationMs > 0 ? finalStop / durationMs : 1;
      reels.forEach(reel => reel.cell.classList.add('is-active'));
      let locked = 0;
      let presented = -1;
      function update(now) {
        const elapsed = durationMs > 0 && now - startedAt >= durationMs
          ? finalStop : Math.max(0, now - startedAt) * speed;
        // Ease the extra placeholder row out during the existing acceleration.
        const entry = Math.min(1, elapsed / config.accelerationMs);
        const placeholderOffset = entry * entry * (3 - 2 * entry) - 1;
        const lead = locked;
        for (let stopIndex = lead; stopIndex < WIDTH; stopIndex++) {
          const wheel = wheels[stopIndex], {index} = wheel;
          const reel = reels[index];
          if (elapsed >= wheel.duration) {
            position(reel, wheel.target);
            reel.cell.classList.remove('is-active');
            reel.cell.classList.add('is-locked');
            locked++;
            if ((elapsed - wheel.duration) / speed < 100) options.onTick?.({index, stopIndex, phase:'stop', progress:1});
            continue;
          }
          const progress = elapsed / wheel.duration;
          const rows = wheel.target * distance(progress, wheel.acceleration, wheel.deceleration) + placeholderOffset;
          position(reel, rows);
          const row = Math.floor(rows);
          // Keep one audible tick stream while all of the remaining wheels move.
          if (stopIndex === lead && row > wheel.lastTick) {
            options.onTick?.({index, stopIndex, phase:row === wheel.target - 1 ? 'almost' : 'spin', progress});
          }
          wheel.lastTick = row;
        }
        if (locked !== lead) {
          highlightedCell?.classList.remove('is-just-locked');
          highlightedCell = reels[wheels[locked - 1].index].cell;
          highlightedCell.classList.add('is-just-locked');
        }
        if (locked < WIDTH) {
          if (presented !== locked) {
            presented = locked;
            const {index, duration} = wheels[locked];
            options.onStep?.({index, digit:Number(id[index]), duration:(duration - elapsed) / speed});
          }
          frame = requestAnimationFrame(update);
        } else {
          if (presented !== WIDTH - 1) {
            const {index} = wheels[WIDTH - 1];
            options.onStep?.({index, digit:Number(id[index]), duration:0});
          }
          frame = null;
          host.classList.remove('is-rolling');
          host.setAttribute('aria-label', 'Employee ID ' + id);
          onComplete();
        }
      }
      frame = requestAnimationFrame(update);
      return true;
    }
    reset();
    return {reset, pending, show, play, isSpinning:() => frame !== null};
  }
  return {create, normalize, config, displayDigits, reelTravel:distance, arcadeTurnEnd, lastArcadeDigits,
    createLandedReveal, renderLandedResult, setScoreboardDigit};
})();
