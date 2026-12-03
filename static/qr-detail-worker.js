'use strict';

importScripts('/static/vendor/jsQR.js');

function luminance(data, index) {
  return (77 * data[index] + 150 * data[index + 1] + 29 * data[index + 2]) >>> 8;
}

function isDarkFrame(data, width, height) {
  const columns = Math.min(width, 16), rows = Math.min(height, 16);
  let brightness = 0;
  for (let y = 0; y < rows; y += 1) {
    const row = Math.floor((y + .5) * height / rows) * width;
    for (let x = 0; x < columns; x += 1) {
      const column = Math.floor((x + .5) * width / columns);
      brightness += luminance(data, (row + column) * 4);
    }
  }
  return brightness < rows * columns * 96;
}

function decodeFrame(data, width, height, enhance) {
  let result = jsQR(data, width, height, {inversionAttempts:'dontInvert'});
  if (!result && (enhance === true || (enhance === 'dark' && isDarkFrame(data, width, height)))) {
    const adjusted = contrastFrame(data, width * height);
    if (adjusted) result = jsQR(adjusted, width, height, {inversionAttempts:'attemptBoth'});
  }
  return result?.data || null;
}

function contrastFrame(data, pixels) {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    histogram[luminance(data, i)] += 1;
  }
  // Ignore sparse sensor-noise outliers, but retain small QR modules in a full frame.
  const tail = Math.max(1, Math.floor(pixels * 0.001));
  let low = 0, high = 255, count = 0;
  while (low < 255 && (count += histogram[low]) < tail) low += 1;
  count = 0;
  while (high > low && (count += histogram[high]) < tail) high -= 1;
  const range = high - low;
  if (range < 12 || range >= 180) return null;
  const gain = Math.min(3, 180 / range);
  const midpoint = (low + high) / 2;
  const output = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const adjusted = Math.round(128 + (luminance(data, i) - midpoint) * gain);
    output[i] = output[i + 1] = output[i + 2] = adjusted;
    output[i + 3] = 255;
  }
  return output;
}

self.onmessage = event => {
  const id = event.data?.id;
  try {
    const {data, width, height, enhance} = event.data || {};
    const pixels = width * height;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
        width < 1 || height < 1 || width > 1280 || height > 1280 ||
        pixels > 1280 * 1024 || !(data instanceof Uint8ClampedArray) ||
        data.length !== pixels * 4) {
      throw new Error('Invalid frame.');
    }
    const result = decodeFrame(data, width, height, enhance);
    const code = typeof result === 'string' && result.trim() && result.length <= 4096 ? result : null;
    self.postMessage({id, code});
  } catch (_) {
    self.postMessage({id, code: null, error: 'Unable to decode frame.'});
  }
};
