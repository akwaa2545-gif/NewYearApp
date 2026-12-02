// Only the selected prize ID crosses the presentation/draw boundary.
window.EventDeskEnergy = (() => {
  function create({reducedMotion, onChange, onDraw, audio}) {
    const introduced = new Set();
    let prize = null, phase = 'idle', timer = null, duration = 0, held = false;
    let charged = false;

    function select(id) {
      if (id === prize) return;
      clearTimeout(timer);
      audio?.stopCharge?.();
      prize = id;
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

    function press() {
      if (phase !== 'ready') return;
      held = true;
      charged = false;
      phase = 'charging';
      duration = reducedMotion.matches ? 0 : 1530;
      if (duration) audio?.startCharge?.();
      onChange();
      timer = setTimeout(() => {
        charged = true;
        onChange();
        if (!held) pulse();
      }, duration);
    }
    function pulse() {
      phase = 'pulse';
      onChange();
      timer = setTimeout(() => {
        phase = 'submitted';
        audio?.stopCharge?.();
        onDraw(prize);
      }, reducedMotion.matches ? 0 : 170);
    }
    function release() {
      if (!held) return;
      held = false;
      if (charged) pulse();
      else onChange();
    }
    function cancel() {
      if (!['charging', 'pulse'].includes(phase)) return;
      clearTimeout(timer);
      audio?.stopCharge?.();
      phase = 'ready';
      held = false;
      onChange();
    }
    return {select, press, release, cancel, get phase() { return phase; },
      get duration() { return duration; }, get held() { return held; }, get charged() { return charged; }};
  }
  return {create};
})();
