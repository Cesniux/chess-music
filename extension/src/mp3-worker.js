// Runs beside the player, so the window stays smooth while the MP3 is being made.
// It only ever receives sound (numbers) and returns MP3 bytes. No network, no page access.
/* global lamejs, importScripts */

importScripts('../lib/lamejs/lame.min.js');

self.onmessage = (event) => {
  const { left, right, sampleRate, kbps } = event.data;
  try {
    const toInt16 = (floats) => {
      const out = new Int16Array(floats.length);
      for (let i = 0; i < floats.length; i++) {
        const v = Math.max(-1, Math.min(1, floats[i]));
        out[i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
      }
      return out;
    };
    const l = toInt16(left);
    const r = toInt16(right);
    const encoder = new lamejs.Mp3Encoder(2, sampleRate, kbps);
    const block = 1152 * 16;
    const parts = [];
    let bytes = 0;
    let lastReport = 0;
    for (let i = 0; i < l.length; i += block) {
      const chunk = encoder.encodeBuffer(l.subarray(i, i + block), r.subarray(i, i + block));
      if (chunk.length) { parts.push(new Uint8Array(chunk)); bytes += chunk.length; }
      const progress = Math.min(1, (i + block) / l.length);
      if (progress - lastReport >= 0.02) { lastReport = progress; self.postMessage({ type: 'progress', progress }); }
    }
    const end = encoder.flush();
    if (end.length) { parts.push(new Uint8Array(end)); bytes += end.length; }
    const data = new Uint8Array(bytes);
    let at = 0;
    for (const part of parts) { data.set(part, at); at += part.length; }
    self.postMessage({ type: 'done', data }, [data.buffer]);
  } catch (error) {
    self.postMessage({ type: 'error', message: String((error && error.message) || error) });
  }
};
