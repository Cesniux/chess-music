// Making the MP3. Only called when you press download.
//
// 1. The song is rendered with the same synth the player uses (see synth.js).
// 2. A helper thread turns the sound into MP3 with lamejs (see lib/lamejs/README.md).
// 3. A small name tag (ID3) is written in front, so music apps show who played.

import { renderSong } from './synth.js';

export const MP3_KBPS = 192;

/**
 * Every MP3 comes out of a player 1105 samples late (576 from the encoder, 529 from the decoder).
 * We cut that much silence from the very start before encoding, so the notes in the MP3
 * sit at the same moments as the notes in the MIDI files.
 */
export const MP3_DELAY_SAMPLES = 1105;

/** One ID3v2.3 text frame, stored as UTF-16 so any name survives. */
function textFrame(id, text) {
  const value = String(text);
  const body = new Uint8Array(1 + 2 + value.length * 2);
  body[0] = 1; // UTF-16 with a byte-order mark
  body[1] = 0xff;
  body[2] = 0xfe;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    body[3 + i * 2] = code & 0xff;
    body[4 + i * 2] = code >> 8;
  }
  const frame = new Uint8Array(10 + body.length);
  for (let i = 0; i < 4; i++) frame[i] = id.charCodeAt(i);
  frame[4] = (body.length >>> 24) & 0xff;
  frame[5] = (body.length >>> 16) & 0xff;
  frame[6] = (body.length >>> 8) & 0xff;
  frame[7] = body.length & 0xff;
  frame.set(body, 10);
  return frame;
}

/** A whole ID3v2.3 tag. tags: { title, artist, album, year, comment } */
export function buildId3(tags) {
  const frames = [];
  if (tags.title) frames.push(textFrame('TIT2', tags.title));
  if (tags.artist) frames.push(textFrame('TPE1', tags.artist));
  if (tags.album) frames.push(textFrame('TALB', tags.album));
  if (tags.year) frames.push(textFrame('TYER', tags.year));
  if (tags.comment) frames.push(textFrame('TIT3', tags.comment)); // shown as "subtitle"
  const size = frames.reduce((sum, f) => sum + f.length, 0);
  const tag = new Uint8Array(10 + size);
  tag.set([0x49, 0x44, 0x33, 3, 0, 0]); // "ID3", version 2.3.0, no flags
  // The size is written 7 bits at a time.
  tag[6] = (size >>> 21) & 0x7f;
  tag[7] = (size >>> 14) & 0x7f;
  tag[8] = (size >>> 7) & 0x7f;
  tag[9] = size & 0x7f;
  let at = 10;
  for (const frame of frames) { tag.set(frame, at); at += frame.length; }
  return tag;
}

function encodeInWorker(sound, kbps, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./mp3-worker.js', import.meta.url));
    worker.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === 'progress') { if (onProgress) onProgress(msg.progress); return; }
      worker.terminate();
      if (msg.type === 'done') resolve(msg.data);
      else reject(new Error(msg.message || 'The MP3 could not be made.'));
    };
    worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || 'The MP3 helper could not start.')); };
    worker.postMessage(
      { left: sound.left, right: sound.right, sampleRate: sound.sampleRate, kbps },
      [sound.left.buffer, sound.right.buffer],
    );
  });
}

/**
 * song -> MP3 file as a Blob.
 * onProgress(0..1) is called while working.
 */
export async function makeMp3(song, tags = {}, onProgress = null) {
  if (onProgress) onProgress(0.02);
  const sound = await renderSong(song, 44100);
  if (sound.left.length > MP3_DELAY_SAMPLES * 2) {
    sound.left = sound.left.subarray(MP3_DELAY_SAMPLES);
    sound.right = sound.right.subarray(MP3_DELAY_SAMPLES);
  }
  if (onProgress) onProgress(0.15);
  const data = await encodeInWorker(sound, MP3_KBPS, (p) => onProgress && onProgress(0.15 + 0.85 * p));
  return new Blob([buildId3(tags), data], { type: 'audio/mpeg' });
}
