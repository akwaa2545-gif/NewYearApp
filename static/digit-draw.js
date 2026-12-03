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
      setScoreboardDigit(face, digit);
      host.append(face);
    }
    if (motion && digits !== previous) {
      const timing = {duration:230, easing:'ease-out'};
      Array.from(host.children).forEach((face, index) => {
        if (index < start) {
          const dx = lefts[index] - face.getBoundingClientRect().left;
          face.animate([{transform:`translateX(${dx}px)`}, {transform:'none'}], timing);
        } else {
          face.animate([{opacity:.3, transform:'translateY(.35cqh)'}, {opacity:1, transform:'none'}], timing);
        }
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

  function planWheels(id) {
    let previousStop = 0;
    return Array.from(id, (digit, index) => {
      const value = Number(digit);
      const decelerationMs = index === 0 ? config.firstDecelerationMs
        : index === WIDTH - 1 ? config.finalDecelerationMs : config.decelerationMs;
      let duration = config.firstStopMs;
      let target = ROWS_PER_TURN * config.firstRotations + value;
      if (index > 0) {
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
      return {duration, target, lastTick:0, acceleration:config.accelerationMs / duration,
        deceleration:decelerationMs / duration};
    });
  }

  function shuffleReel(reel, eligibleDigits) {
    reel.order = displayDigits(eligibleDigits, ROWS_PER_TURN);
    for (let row = 0; row < reel.strip.children.length; row++) {
      reel.strip.children[row].textContent = reel.order[(row + ROWS_PER_TURN - 1) % ROWS_PER_TURN];
    }
  }

  function create(host, options = {}) {
    if (!host) return null;
    const reels = Array.from({length:WIDTH}, (_, index) => {
      const cell = document.createElement('span');
      cell.className = 'id-digit';
      cell.style.setProperty('--digit-index', index);
      const viewport = document.createElement('span');
      viewport.className = 'digit-window';
      viewport.setAttribute('aria-hidden', 'true');
      const strip = document.createElement('span');
      strip.className = 'digit-strip';
      // Three edge rows repeat labels from the strip to keep the wrap seamless.
      for (let i = -1; i <= ROWS_PER_TURN + 1; i++) strip.append(document.createElement('span'));
      viewport.append(strip);
      cell.append(viewport);
      const reel = {cell, strip};
      shuffleReel(reel);
      return reel;
    });
    host.replaceChildren(...reels.map(reel => reel.cell));
    let frame = null, activeId = null;
    function position(reel, rows) {
      reel.strip.style.transform = 'translateY(' + (-100 * (rows % ROWS_PER_TURN + 1)) + '%)';
    }
    function settle(id) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      activeId = id;
      host.classList.remove('is-rolling', 'is-pending');
      host.setAttribute('aria-label', id ? 'Employee ID ' + id : 'Seven-digit employee ID');
      reels.forEach((reel, index) => {
        position(reel, reel.order.indexOf(id ? id[index] : '0'));
        reel.cell.classList.remove('is-active');
        reel.cell.classList.toggle('is-locked', Boolean(id));
      });
    }
    function reset() { settle(null); }
    function show(value) {
      const id = normalize(value);
      settle(id);
      return Boolean(id);
    }
    function pending() {
      if (!activeId) host.classList.add('is-pending');
    }
    function play(value, onComplete = () => {}, digitOptions) {
      const id = normalize(value);
      if (!id) return false;
      if (activeId === id) return true;
      if (frame !== null) return false;
      reset();
      activeId = id;
      reels.forEach((reel, index) => shuffleReel(reel, digitOptions?.[index]));
      if (options.reducedMotion) {
        options.onStep?.({index:WIDTH - 1, digit:Number(id[WIDTH - 1]), duration:0});
        show(id);
        for (let index = 0; index < WIDTH; index++) options.onLand?.(id.slice(0, index + 1));
        onComplete();
        return true;
      }

      host.classList.add('is-rolling');
      const startedAt = performance.now();
      const wheels = planWheels(id);
      reels.forEach((reel, index) => {
        // Offset the starting row so the existing travel distance and lock times
        // land precisely on the winner's position on this shuffled strip.
        const wheel = wheels[index];
        wheel.start = (reel.order.indexOf(id[index]) + ROWS_PER_TURN - Number(id[index])) % ROWS_PER_TURN;
        position(reel, wheel.start);
        reel.cell.classList.add('is-active');
      });
      let locked = 0;
      let presented = -1;
      function update(now) {
        const elapsed = Math.max(0, now - startedAt);
        const lead = locked;
        for (let index = lead; index < WIDTH; index++) {
          const reel = reels[index], wheel = wheels[index];
          if (elapsed >= wheel.duration) {
            position(reel, wheel.start + wheel.target);
            reel.cell.classList.remove('is-active');
            reel.cell.classList.add('is-locked');
            locked++;
            options.onLand?.(id.slice(0, locked));
            if (elapsed - wheel.duration < 100) options.onTick?.({index, phase:'stop', progress:1});
            continue;
          }
          const progress = elapsed / wheel.duration;
          const rows = wheel.target * distance(progress, wheel.acceleration, wheel.deceleration);
          position(reel, wheel.start + rows);
          const row = Math.floor(rows);
          // Keep one audible tick stream while all of the remaining wheels move.
          if (index === lead && row > wheel.lastTick) {
            options.onTick?.({index, phase:row === wheel.target - 1 ? 'almost' : 'spin', progress});
          }
          wheel.lastTick = row;
        }
        if (locked < WIDTH) {
          if (presented !== locked) {
            presented = locked;
            options.onStep?.({index:locked, digit:Number(id[locked]), duration:wheels[locked].duration - elapsed});
          }
          frame = requestAnimationFrame(update);
        } else {
          if (presented !== WIDTH - 1) options.onStep?.({index:WIDTH - 1, digit:Number(id[WIDTH - 1]), duration:0});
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
