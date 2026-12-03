'use strict';

// Keep extra decoding off the UI thread and independent of the camera's preview size.
(function (global) {
  const MIN_FRAME_GAP = 125;

  function guideCrop(reader, video) {
    const preview = video.getBoundingClientRect?.();
    const guide = reader.parentElement?.querySelector('.qr-guide')?.getBoundingClientRect();
    if (!(preview?.width > 0 && preview.height > 0 && guide?.width > 0 && guide.height > 0)) return null;

    // The centered, object-fit: cover preview can hide part of the camera frame.
    const scale = Math.max(preview.width / video.videoWidth, preview.height / video.videoHeight);
    const width = Math.max(1, Math.min(video.videoWidth, video.videoHeight, 1024,
      Math.round(Math.max(guide.width, guide.height) * 1.1 / scale)));
    const centerX = video.videoWidth / 2 + (guide.left + guide.width / 2 - preview.left - preview.width / 2) / scale;
    const centerY = video.videoHeight / 2 + (guide.top + guide.height / 2 - preview.top - preview.height / 2) / scale;
    const left = Math.max(0, Math.min(video.videoWidth - width, Math.floor(centerX - width / 2)));
    const top = Math.max(0, Math.min(video.videoHeight - width, Math.floor(centerY - width / 2)));
    return {width, left, top};
  }

  function start(workspace, onCode, generation) {
    if (!global.Worker || typeof document === 'undefined') return () => {};
    let canvas, context, worker;
    try {
      canvas = document.createElement('canvas');
      context = canvas.getContext('2d', {willReadFrequently:true});
      if (!context) return () => {};
      worker = new global.Worker('/static/qr-detail-worker.js');
    } catch (_) {
      return () => {};
    }
    let stopped = false, timer = null, timeout = null, pending = false, frame = 0, job = 0, frameSequence = 0;
    let cadence = MIN_FRAME_GAP, frameStartedAt = 0;
    const current = () => !stopped && workspace.cameraGeneration === generation && workspace.scanner?.isScanning;
    const available = () => current() && !document.hidden && !workspace.scanBusy &&
      !workspace.lookupPending && !workspace.actionPending && Date.now() - (workspace.lastScanAt || 0) >= 1500;
    function stop() {
      if (stopped) return;
      stopped = true;
      global.clearTimeout(timer);
      global.clearTimeout(timeout);
      worker.terminate();
      canvas.width = canvas.height = 0;
    }
    function unavailable() {
      if (current() && workspace.cameraHint) {
        workspace.cameraHint.textContent = 'Using normal scan.';
      }
      stop();
    }
    function schedule(delay = cadence) {
      if (current()) timer = global.setTimeout(scan, delay);
      else stop();
    }
    function scan() {
      timer = null;
      if (!current()) return stop();
      if (!available() || pending) return schedule();
      const video = workspace.reader.querySelector?.('video');
      if (!video || video.readyState < 2 || video.paused || video.ended ||
          !video.videoWidth || !video.videoHeight) return schedule();
      const phase = frame % 3;
      const full = phase === 2;
      const guide = phase === 0 ? guideCrop(workspace.reader, video) : null;
      // Keep tiny modules at their native size; the overview still covers codes near the edges.
      const width = guide?.width ?? (full ? video.videoWidth :
        Math.min(video.videoWidth, video.videoHeight, phase === 0 ? 640 : 1024));
      const height = full ? video.videoHeight : width;
      const left = guide?.left ?? Math.floor((video.videoWidth - width) / 2);
      const top = guide?.top ?? Math.floor((video.videoHeight - height) / 2);
      const scale = Math.min(1, (full ? 1280 : 1024) / Math.max(width, height),
        Math.sqrt((1280 * 1024) / (width * height)));
      canvas.width = Math.max(1, Math.floor(width * scale));
      canvas.height = Math.max(1, Math.floor(height * scale));
      try {
        frameStartedAt = Date.now();
        context.drawImage(video, left, top, width, height, 0, 0, canvas.width, canvas.height);
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
        pending = true;
        frameSequence = workspace.scanSequence || 0;
        worker.postMessage({id:++job, data:image.data, width:canvas.width, height:canvas.height,
          enhance:phase === 0 ? 'dark' : phase === 1}, [image.data.buffer]);
        frame += 1;
        timeout = global.setTimeout(unavailable, 5000);
      } catch (_) {
        unavailable();
      }
    }
    worker.onmessage = async event => {
      if (stopped || !pending || event.data?.id !== job) return;
      global.clearTimeout(timeout);
      if (!current()) return stop();
      if (event.data.error) return unavailable();
      // Measure capture/transfer/decode time, excluding any employee lookup awaited below.
      cadence = Math.min(1000, Math.max(MIN_FRAME_GAP, Math.ceil((Date.now() - frameStartedAt) * 1.5)));
      try {
        const code = event.data.code;
        if (available() && (workspace.scanSequence || 0) === frameSequence &&
            typeof code === 'string' && code.trim() && code.length <= 4096) await onCode(code);
      } catch (_) {
        return unavailable();
      }
      pending = false;
      schedule();
    };
    worker.onerror = unavailable;
    schedule(0);
    return stop;
  }
  global.EventDeskDetailScanner = {start};
})(window);
