// Both cabinets reveal the digits already supplied to the projector's reel display.
// The visual controller owns no network requests, timers or draw state.
window.EventDeskArcade = (() => {
  function create(host, reducedMotion) {
    const dial = host.querySelector('.wheel-dial');
    const leaves = [...host.querySelectorAll('.door-wing')];
    const number = host.querySelector('.door-number');
    let game = '', sequence = null, angle = 0, openSide = null, effects = [];
    function clear() {
      effects.forEach(effect => effect.cancel());
      effects = [];
    }
    function select(assignment, round) {
      if (assignment === game && round === sequence) return;
      clear();
      game = assignment;
      sequence = round;
      angle = 0;
      openSide = null;
      dial.style.transform = '';
      number.textContent = '';
      host.removeAttribute('data-step');
    }
    function animate(node, frames, duration) {
      if (node.animate) effects.push(node.animate(frames, {duration, fill:'both'}));
    }
    function step({index, digit, duration}) {
      if (!game || !Number.isInteger(digit) || digit < 0 || digit > 9) return;
      clear();
      host.dataset.step = String(index + 1);
      const time = reducedMotion.matches ? 0 : Math.max(0, duration - 90);
      if (game === 'lucky_wheel') {
        const start = angle;
        // Sector zero is centred under the top pointer. Advance whole turns, then
        // align the server digit there regardless of where the last spin ended.
        angle += 720 + ((360 - digit * 36 - angle % 360) % 360 + 360) % 360;
        dial.style.transform = 'rotate(' + angle + 'deg)';
        animate(dial, [
          {transform:'rotate(' + start + 'deg)', easing:'ease-in-out'},
          {transform:'rotate(' + (start - 8) + 'deg)', offset:.10, easing:'cubic-bezier(.38,0,.12,1)'},
          {transform:'rotate(' + angle + 'deg)', offset:.84},
          {transform:'rotate(' + angle + 'deg)'}
        ], time);
      } else if (game === 'lucky_doors') {
        // The digit determines which wing opens. Alternating lamps are anticipation.
        const side = digit % 2;
        number.textContent = String(digit);
        number.style.left = side ? '64%' : '36%';
        for (const [n, leaf] of leaves.entries()) {
          const rotated = n === side ? (n ? 79 : -79) : 0;
          animate(leaf, [
            {filter:'brightness(1)', transform:'perspective(700px) rotateY(' + (n === openSide ? (n ? 79 : -79) : 0) + 'deg)', easing:'ease-in-out'},
            {filter:'brightness(' + (n ? 1 : 1.5) + ')', transform:'perspective(700px) rotateY(0deg)', offset:.18},
            {filter:'brightness(' + (n ? 1.5 : 1) + ')', offset:.35},
            {filter:'brightness(1)', transform:'perspective(700px) rotateY(0deg)', offset:.49, easing:'ease-out'},
            {filter:'brightness(1.14)', transform:'perspective(700px) rotateY(' + rotated + 'deg)', offset:.78},
            {filter:'brightness(1.14)', transform:'perspective(700px) rotateY(' + rotated + 'deg)'}
          ], time);
        }
        openSide = side;
        animate(number, [{opacity:0},{opacity:0,offset:.54},{opacity:1,offset:.78},{opacity:1}], time);
      }
    }
    return {select, step};
  }
  return {create};
})();
