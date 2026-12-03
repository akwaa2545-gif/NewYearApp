'use strict';

window.EventDeskWeightedWheel = (() => {
  const hues = [276,194,228,148,40,16,345,177,280,313];
  function point(angle, radius = 99) {
    const radians = angle * Math.PI / 180;
    return [Math.sin(radians) * radius, -Math.cos(radians) * radius];
  }

  // Each displayed digit gets an equal sector. The server supplies the result.
  function sectors(slots) {
    return slots.map((slot, index) => {
      const start = 360 * index / slots.length;
      const end = 360 * (index + 1) / slots.length;
      return {...slot, start, end, middle:(start + end) / 2};
    });
  }

  function create(dial, reducedMotion) {
    const pointer = document.getElementById('quickWheelPointer');
    const svg = (tag, attrs) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key,value] of Object.entries(attrs)) node.setAttribute(key, value);
      return node;
    };
    const defs = svg('defs', {});
    hues.forEach((hue, digit) => {
      const gradient = svg('radialGradient', {id:'wheel-color-' + digit, gradientUnits:'userSpaceOnUse',cx:0,cy:0,r:100});
      for (const [offset, light] of [[0,16],[.33,34],[.64,51],[.84,43],[.96,32],[1,20]]) {
        gradient.append(svg('stop', {offset,'stop-color':'hsl(' + hue + ' 88% ' + light + '%)'}));
      }
      defs.append(gradient);
    });
    const rotor = svg('g', {class:'wheel-rotor'});
    const engraving = svg('g', {fill:'none',stroke:'#ffe5af','pointer-events':'none'});
    for (const [r, width, opacity] of [[97,.65,.9],[94,.35,.8],[90,.22,.5],[28,.4,.65],[26,.25,.6]]) {
      engraving.append(svg('circle', {r,'stroke-width':width,opacity}));
    }
    engraving.append(svg('circle', {r:92,'stroke-width':1,'stroke-dasharray':'.6 4.2',opacity:.63}));
    dial.replaceChildren(defs,rotor,engraving);

    const normalize = angle => ((angle % 360) + 360) % 360;
    let angle = 0, movement = null, pointerMovement = null, segments = [];
    let animationFrame = 0;
    const labels = new Map();

    function setAngle(next) {
      angle = next;
      rotor.style.transform = 'rotate(' + angle + 'deg)';
      for (const label of labels.values()) label.style.transform = 'rotate(' + -angle + 'deg)';
    }

    function reset() {
      movement?.cancel();
      pointerMovement?.cancel();
      cancelAnimationFrame(animationFrame);
      movement = pointerMovement = null;
      segments = [];
      labels.clear();
      rotor.classList.remove('is-spinning');
      rotor.replaceChildren();
      setAngle(0);
    }

    function render(slots) {
      const previous = segments.length;
      segments = sectors(slots);
      labels.clear();
      const wedges = segments.map(({digit,start,end,middle}) => {
        const span = end - start;
        const fill = 'url(#wheel-color-' + digit + ')';
        const group = svg('g', {'data-wheel-digit':digit});
        const surface = span === 360 ? svg('circle', {r:99,fill}) : svg('path', {
          d:'M0 0 L' + point(start) + ' A99 99 0 ' + (span > 180 ? 1 : 0) + ' 1 ' + point(end) + ' Z',fill
        });
        const position = point(span === 360 ? 0 : middle, span <= 60 ? 72 : 67);
        const label = svg('text', {x:position[0], y:position[1], class:'wheel-number',
          'aria-hidden':'true', 'text-anchor':'middle', 'dominant-baseline':'central'});
        label.textContent = digit;
        group.append(surface, label);
        labels.set(digit,label);
        return group;
      });
      rotor.replaceChildren(...wedges);
      setAngle(previous ? normalize(angle) : - (segments[0]?.middle || 0));
      dial.setAttribute('aria-label', 'Wheel display digits: ' + segments.map(s => s.digit).join(', '));
      if (previous && !reducedMotion.matches) {
        return rotor.animate([{opacity:.45}, {opacity:1}],
          {duration:235, easing:'ease-out'}).finished.catch(() => {});
      }
    }

    async function play(digit, {forced, onPegHit}) {
      const sector = segments.find(s => s.digit === digit);
      if (!sector) throw new Error('The wheel has changed. Refresh to recover the recorded result.');
      const targetAngle = sector.end - sector.start === 360 ? 0 : 360 - sector.middle;
      const animate = segments.length > 1 && !reducedMotion.matches;
      const turns = animate ? (forced ? 2 : 3) : 0;
      const next = angle + 360 * turns + normalize(targetAngle - angle);
      if (animate) {
        const timing = {duration:forced ? 1950 : 3650, easing:'cubic-bezier(.31,0,.25,1)'};
        rotor.classList.add('is-spinning');
        const spin = rotor.animate([{transform:'rotate(' + angle + 'deg)'}, {transform:'rotate(' + next + 'deg)'}], timing);
        movement = spin;
        const counterSpins = Array.from(labels.values(), label => label.animate(
          [{transform:'rotate(' + -angle + 'deg)'}, {transform:'rotate(' + -next + 'deg)'}], timing));
        let previousIndex = -1;
        function tick() {
          if (movement !== spin || spin.playState !== 'running') return;
          const matrix = new DOMMatrix(getComputedStyle(rotor).transform);
          const bearing = normalize(-Math.atan2(matrix.b, matrix.a) * 180 / Math.PI);
          const index = Math.floor(bearing * segments.length / 360);
          if (previousIndex >= 0 && previousIndex !== index) {
            onPegHit?.(index);
            pointerMovement?.cancel();
            pointerMovement = pointer?.animate([
              {transform:'rotate(-9deg)'}, {transform:'rotate(3deg)', offset:.48}, {transform:'rotate(0deg)'}
            ], {duration:115, easing:'ease-out'});
          }
          previousIndex = index;
          animationFrame = requestAnimationFrame(tick);
        }
        animationFrame = requestAnimationFrame(tick);
        await spin.finished.catch(() => {});
        cancelAnimationFrame(animationFrame);
        for (const counterSpin of counterSpins) counterSpin.cancel();
        if (movement !== spin) return null;
        rotor.classList.remove('is-spinning');
        movement = null;
      }
      setAngle(normalize(next));
      rotor.querySelector('[data-wheel-digit="' + digit + '"]').classList.add('is-landed');
      const label = labels.get(digit);
      label.dataset.plinkoDigit = digit;
      return label;
    }
    return {reset, render, play};
  }
  return {create, sectors};
})();
