'use strict';

window.EventDeskWeightedWheel = (() => {
  const hues = [219,169,39,271,344,194,147,19,242,313];
  function point(angle, radius = 99) {
    const radians = angle * Math.PI / 180;
    return [Math.sin(radians) * radius, -Math.cos(radians) * radius];
  }
  function sectors(slots) {
    const total = slots.reduce((sum, slot) => sum + slot.count, 0);
    let count = 0;
    return slots.map(slot => {
      const start = 360 * count / total;
      count += slot.count;
      const end = 360 * count / total;
      return {...slot, start, end, middle:(start + end) / 2};
    });
  }
  function create(dial, reducedMotion) {
    const svg = (tag, attrs) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key,value] of Object.entries(attrs)) node.setAttribute(key, value);
      return node;
    };
    const defs = svg('defs', {});
    hues.forEach((hue, digit) => {
      const gradient = svg('radialGradient', {id:'wheel-color-' + digit, gradientUnits:'userSpaceOnUse',cx:0,cy:0,r:100});
      for (const [offset, light] of [[0,14],[.33,30],[.60,42],[.78,37],[.94,24],[1,14]])
        gradient.append(svg('stop', {offset,'stop-color':`hsl(${hue} 74% ${light}%)`}));
      defs.append(gradient);
    });
    const rotor = svg('g', {class:'wheel-rotor'});
    const engraving = svg('g', {fill:'none',stroke:'#ffe5af','pointer-events':'none'});
    for (const [r, width, opacity] of [[97,.65,.9],[94,.35,.8],[90,.22,.5],[28,.4,.65],[26,.25,.6]]) {
      engraving.append(svg('circle', {r,'stroke-width':width,opacity}));
    }
    engraving.append(svg('circle', {r:92,'stroke-width':1,'stroke-dasharray':'.6 4.2',opacity:.63}));
    dial.replaceChildren(defs,rotor,engraving);
    const key = document.getElementById('wheelKey');
    let angle = 0, movement = null, segments = [];
    const labels = new Map();
    function reset() {
      movement?.cancel(); movement = null;
      angle = 0; segments = []; labels.clear();
      rotor.style.transform = ''; rotor.replaceChildren(); key.replaceChildren(); key.hidden = true;
    }
    function render(slots) {
      reset();
      segments = sectors(slots);
      key.hidden = segments.every(s => s.end - s.start >= 14);
      for (const {digit,count,start,end,middle} of segments) {
        const span = end - start;
        const fill = 'url(#wheel-color-' + digit + ')';
        const group = svg('g', {'data-wheel-digit':digit});
        const surface = span === 360 ? svg('circle', {r:99,fill}) : svg('path', {
          d:'M0 0 L' + point(start) + ' A99 99 0 ' + (span > 180 ? 1 : 0) + ' 1 ' + point(end) + ' Z',fill
        });
        group.append(surface);
        const position = point(span === 360 ? 0 : middle, 71);
        const label = svg('text', {x:position[0],y:position[1],class:'wheel-number','text-anchor':'middle',
          'dominant-baseline':'central'});
        label.textContent = digit;
        if (span >= 14) group.append(label);
        if (!key.hidden) {
          const chip = document.createElement('span');
          chip.textContent = digit; chip.style.setProperty('--sector-color',`hsl(${hues[Number(digit)]} 74% 32%)`);
          chip.title = count + ' eligible'; key.append(chip);
          if (span < 14) labels.set(digit, chip);
        }
        if (span >= 14) labels.set(digit,label);
        rotor.append(group);
      }
      dial.setAttribute('aria-label','Possible digits: ' + segments.map(s => s.digit + ' (' + s.count + ' eligible)').join(', '));
    }
    async function play(digit, {forced}) {
      const sector = segments.find(s => s.digit === digit);
      if (!sector) throw new Error('The wheel has changed. Refresh to recover the recorded result.');
      if (!forced) {
        const next = angle + 1080 + ((360 - sector.middle - angle % 360) % 360 + 360) % 360;
        const target = 'rotate(' + next + 'deg)';
        if (!reducedMotion.matches) {
          const timing = {duration:3300,easing:'cubic-bezier(.38,0,.14,1)'};
          movement = rotor.animate([{transform:'rotate(' + angle + 'deg)'}, {transform:target}], timing);
          for (const label of rotor.querySelectorAll('text')) {
            label.animate([{transform:'rotate(' + -angle + 'deg)'}, {transform:'rotate(' + -next + 'deg)'}], timing);
          }
          await movement.finished.catch(() => {});
        }
        angle = next; rotor.style.transform = target; movement = null;
        for (const label of rotor.querySelectorAll('text')) label.style.transform = 'rotate(' + -angle + 'deg)';
      }
      rotor.querySelector('[data-wheel-digit="' + digit + '"]').classList.add('is-landed');
      const label = labels.get(digit);
      label.dataset.plinkoDigit = digit;
      return label;
    }
    return {reset, render, play};
  }
  return {create, sectors};
})();
