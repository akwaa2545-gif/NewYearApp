// Only the selected prize ID crosses the presentation/draw boundary.
window.EventDeskEnergy = (() => {
  function create({reducedMotion, onChange, onDraw, audio}) {
    const introduced = new Set();
    let prize = null, phase = 'idle', timer = null, duration = 0, held = false;
    let charged = false, owner = null;

    function select(id) {
      if (id === prize) return;
      clearTimeout(timer);
      audio?.stopCharge?.();
      prize = id;
      charged = false;
      owner = null;
      held = false;
      phase = id == null ? 'idle' : 'ready';
      if (id == null) return;
      duration = reducedMotion.matches ? 0 : introduced.has(id) ? 480 : 1900;
      if (!duration) { introduced.add(id); return; }
      phase = 'gathering';
      timer = setTimeout(() => {
        introduced.add(id);
        phase = 'ready';
        onChange();
      }, duration);
    }

    function press(source = 'activation') {
      if (phase !== 'ready') return;
      owner = source;
      held = true;
      charged = false;
      phase = 'charging';
      duration = reducedMotion.matches ? 0 : 1530;
      if (!reducedMotion.matches) audio?.startCharge?.();
      onChange();
      timer = setTimeout(() => {
        charged = true;
        if (!held) pulse();
        else onChange();
      }, duration);
    }
    function pulse() {
      held = false;
      owner = null;
      phase = 'pulse';
      onChange();
      timer = setTimeout(() => {
        phase = 'submitted';
        audio?.stopCharge?.();
        onDraw(prize);
      }, reducedMotion.matches ? 0 : 170);
    }
    function release(source = 'activation') {
      if (!held || source !== owner) return;
      held = false;
      if (charged) pulse();
      else onChange();
    }
    function cancel(source) {
      if (source !== undefined && source !== owner) return;
      if (!['charging', 'pulse'].includes(phase)) return;
      clearTimeout(timer);
      audio?.stopCharge?.();
      phase = 'ready';
      held = false;
      charged = false;
      owner = null;
      onChange();
    }
    return {select, press, release, cancel, get phase() { return phase; },
      get duration() { return duration; }, get held() { return held; }, get charged() { return charged; }};
  }
  function bindInput(button, energy, available, start = source => energy.press(source)) {
    const enabled = () => !document.hidden && !button.disabled && !button.hidden && available();
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || !enabled()) return;
      button.setPointerCapture(event.pointerId);
      start(event.pointerId);
    });
    button.addEventListener('pointerup', event => energy.release(event.pointerId));
    button.addEventListener('pointercancel', event => energy.cancel(event.pointerId));
    button.addEventListener('lostpointercapture', event => { if (energy.held) energy.cancel(event.pointerId); });
    button.addEventListener('click', event => {
      if (!event.detail && enabled()) { start(); energy.release(); }
    });
    document.addEventListener('keydown', event => {
      if (event.code !== 'Space' || !enabled() || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target !== button && event.target.closest?.('input,textarea,select,a,[contenteditable],button')) return;
      event.preventDefault();
      if (!event.repeat) start(event.code);
    });
    document.addEventListener('keyup', event => {
      if (event.code === 'Space' && energy.held) { event.preventDefault(); energy.release(event.code); }
    });
    window.addEventListener('blur', () => energy.cancel());
    window.addEventListener('pagehide', () => energy.cancel());
    document.addEventListener('visibilitychange', () => { if (document.hidden) energy.cancel(); });
  }
  return {create, bindInput};
})();
