'use strict';

// The draw service supplies the selected digit. The cabinet only presents it.
window.EventDeskPlinkoBoard = (() => {
  const WIDTH = 480;
  const HEIGHT = 216;
  const PEG_ROWS = [38, 62, 86, 110, 134, 158, 182];
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function create(root) {
    root.classList.add('plinko-cabinet');
    root.innerHTML = `
      <div class="plinko-marquee" aria-hidden="true"><span>PLINKO</span></div>
      <div class="plinko-cabinet-inset">
        <svg class="plinko-playfield" viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true">
          <defs>
            <radialGradient id="plinko-peg-metal" cx="30%" cy="22%" r="86%">
              <stop stop-color="#fffada"/><stop offset=".36" stop-color="#e2f5ff"/>
              <stop offset=".72" stop-color="#6c99ba"/><stop offset="1" stop-color="#123658"/>
            </radialGradient>
            <radialGradient id="plinko-ball-metal" cx="32%" cy="22%" r="82%">
              <stop stop-color="#fff9d2"/><stop offset=".26" stop-color="#ffe16d"/>
              <stop offset=".66" stop-color="#e89b09"/><stop offset="1" stop-color="#914605"/>
            </radialGradient>
          </defs>
          <g class="plinko-pegs"></g>
          <circle class="plinko-ball" r="7.5" visibility="hidden" fill="url(#plinko-ball-metal)"/>
        </svg>
        <div class="plinko-slots" role="list" aria-label="Available digits"></div>
      </div>`;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pegLayer = root.querySelector('.plinko-pegs');
    const slotLayer = root.querySelector('.plinko-slots');
    const ball = root.querySelector('.plinko-ball');
    const pegRows = PEG_ROWS.map((y, rowIndex) => {
      const count = rowIndex % 2 === 0 ? 11 : 10;
      return Array.from({length: count}, (_, index) => {
        const x = WIDTH / 2 + (index - (count - 1) / 2) * 41;
        const element = document.createElementNS(SVG_NS, 'circle');
        element.setAttribute('cx', x);
        element.setAttribute('cy', y);
        element.setAttribute('r', 3.3);
        element.setAttribute('fill', 'url(#plinko-peg-metal)');
        pegLayer.append(element);
        return {x, y, element};
      });
    });

    let slotElements = new Map();
    let frame = 0;
    let settle = null;
    let highlightedPeg = null;

    function reset() {
      cancelAnimationFrame(frame);
      if (settle) settle(null);
      frame = 0;
      settle = null;
      highlightedPeg?.classList.remove('is-hit');
      highlightedPeg = null;
      slotElements.forEach(slot => slot.classList.remove('is-landed'));
      ball.setAttribute('visibility', 'hidden');
    }

    function render(slots) {
      reset();
      const prior = slotElements;
      const digitOrder = slots.map(slot => String(slot.digit));
      if (digitOrder.join('') === [...prior.keys()].join('')) return;

      const before = new Map([...prior].map(([digit, element]) => [digit, element.getBoundingClientRect()]));
      slotElements = new Map(digitOrder.map(digit => {
        const element = prior.get(digit) || document.createElement('span');
        element.className = 'plinko-result-slot';
        element.dataset.plinkoDigit = digit;
        element.setAttribute('role', 'listitem');
        element.textContent = digit;
        return [digit, element];
      }));
      slotLayer.replaceChildren(...slotElements.values());
      if (reducedMotion.matches) return;

      slotElements.forEach((element, digit) => {
        element.getAnimations().forEach(animation => animation.cancel());
        const old = before.get(digit);
        const next = element.getBoundingClientRect();
        if (!next.width) return;
        const first = old?.width
          ? {transform: `translateX(${old.left - next.left}px) scaleX(${old.width / next.width})`, transformOrigin: 'left center'}
          : {opacity: 0, transform: 'translateY(5px)'};
        element.animate([first, {opacity: 1, transform: 'none'}], {duration: 260, easing: 'ease-out'});
      });
    }

    function play(digit, {forced = false} = {}) {
      reset();
      const selected = slotElements.get(String(digit));
      if (!selected) return Promise.resolve(null);
      if (forced || reducedMotion.matches) {
        selected.classList.add('is-landed');
        return Promise.resolve(selected);
      }

      const slotIndex = [...slotElements.keys()].indexOf(String(digit));
      const destination = (slotIndex + 0.5) * WIDTH / slotElements.size;
      const path = [{x: WIDTH / 2, y: 8, duration: 0}];
      const maxTravel = 60;
      for (const [index, row] of pegRows.entries()) {
        const previous = path.at(-1);
        const progress = (index + 1) / (pegRows.length + 1);
        const drift = index % 2 ? 25 : -25;
        const target = WIDTH / 2 + (destination - WIDTH / 2) * progress + drift;
        const reachable = row.filter(peg => Math.abs(peg.x - previous.x) <= maxTravel);
        const peg = reachable.reduce((nearest, candidate) =>
          Math.abs(candidate.x - target) < Math.abs(nearest.x - target) ? candidate : nearest);
        path.push({x: peg.x, y: peg.y - 10.8, duration: index === 0 ? 248 : 165, peg: peg.element});
      }
      const landingHeight = HEIGHT - 1;
      path.push({x: destination, y: landingHeight, duration: 290});

      const moveBall = (x, y) => {
        ball.setAttribute('cx', x);
        ball.setAttribute('cy', y);
      };
      moveBall(path[0].x, path[0].y);
      ball.setAttribute('visibility', 'visible');
      const started = performance.now();
      let segment = 1;
      let elapsed = 0;
      return new Promise(resolve => {
        settle = resolve;
        function step(stamp) {
          const position = stamp - started;
          while (segment < path.length && position >= elapsed + path[segment].duration) {
            elapsed += path[segment].duration;
            highlightedPeg?.classList.remove('is-hit');
            highlightedPeg = path[segment].peg;
            highlightedPeg?.classList.add('is-hit');
            segment++;
          }
          if (segment === path.length) {
            moveBall(destination, landingHeight);
            selected.classList.add('is-landed');
            settle = null;
            frame = 0;
            resolve(selected);
            return;
          }
          const from = path[segment - 1];
          const to = path[segment];
          const t = Math.max(0, (position - elapsed) / to.duration);
          // Keep positions continuous at each peg, with a small upward rebound
          // before gravity pulls the ball toward the following contact point.
          const rebound = from.peg ? 35 * t * (1 - t) : 0;
          moveBall(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t * t - rebound);
          frame = requestAnimationFrame(step);
        }
        frame = requestAnimationFrame(step);
      });
    }

    return {render, play, reset};
  }

  return {create};
})();
