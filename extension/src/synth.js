// Two simple synth sounds, one for White and one for Black.
//
// White: a light, glassy bell.   Black: a darker, warmer reed.
// The very same code plays the song live in the player and renders it for the MP3,
// so both always have the same sound and the same timing.
//
// Better sounds (or your own) can replace playWhite / playBlack later.

import { midiToFrequency } from './notes.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Shortest time a voice needs to speak, even for a very quick move (seconds). */
const SHORTEST_NOTE = 0.06;

/**
 * The gentle limiter at the end of the stage looks 6 ms ahead, so everything comes out
 * 6 ms late. Notes are placed 6 ms early to make up for it: what you hear is on time.
 */
export const STAGE_DELAY = 0.006;

/** The exact octaves reach from C1 to B8. High notes are turned down so they do not pierce. */
function loudness(midi) {
  return clamp(0.8 * Math.pow(2, (-(midi - 60) / 12) * 0.38), 0.2, 1);
}

const waveCache = new WeakMap();

/**
 * A wave shape for one voice and one note.
 * Low notes get more overtones (so small speakers can still carry them),
 * high notes get fewer (so they stay soft).
 */
function waveFor(ctx, voice, midi) {
  let cache = waveCache.get(ctx);
  if (!cache) { cache = new Map(); waveCache.set(ctx, cache); }
  const key = `${voice}:${midi}`;
  if (cache.has(key)) return cache.get(key);

  const frequency = midiToFrequency(midi);
  const count = clamp(Math.floor(9000 / frequency), 1, 24);
  const tilt = voice === 'w'
    ? clamp(0.9 + (midi - 36) / 24, 0.9, 4)
    : clamp(1.1 + (midi - 36) / 30, 1.1, 4);
  const real = new Float32Array(count + 1);
  const imag = new Float32Array(count + 1);
  for (let n = 1; n <= count; n++) {
    let amp = 1 / Math.pow(n, tilt);
    if (voice === 'b' && n % 2 === 0) amp *= 0.25; // hollow, like a reed
    imag[n] = amp;
  }
  const wave = ctx.createPeriodicWave(real, imag);
  cache.set(key, wave);
  return wave;
}

/** White: a light bell. Quick to speak, then a long soft ring until White's next move. */
function playWhite(ctx, out, note, t) {
  const f = note.frequency;
  const off = t + Math.max(note.duration, SHORTEST_NOTE);
  const level = loudness(note.midi);
  const nodes = [];

  const env = ctx.createGain();
  env.gain.value = 0;
  const osc = ctx.createOscillator();
  osc.setPeriodicWave(waveFor(ctx, 'w', note.midi));
  osc.frequency.value = f;
  osc.connect(env);
  env.connect(out);
  const ring = clamp(0.42 * Math.pow(261.63 / f, 0.35), 0.1, 0.8);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(level, t + 0.004);
  env.gain.setTargetAtTime(level * 0.1, t + 0.004, ring);
  env.gain.setTargetAtTime(0, off, 0.09);
  osc.start(t);
  osc.stop(off + 0.9);
  nodes.push(osc, env);

  // The small "ting" on top: two octaves up, gone in a moment.
  const tingFrequency = f * 4;
  if (tingFrequency < 9000) {
    const tingEnv = ctx.createGain();
    tingEnv.gain.value = 0;
    const ting = ctx.createOscillator();
    ting.type = 'sine';
    ting.frequency.value = tingFrequency;
    ting.connect(tingEnv);
    tingEnv.connect(out);
    tingEnv.gain.setValueAtTime(0, t);
    tingEnv.gain.linearRampToValueAtTime(level * 0.16, t + 0.003);
    tingEnv.gain.setTargetAtTime(0, t + 0.003, 0.05);
    ting.start(t);
    ting.stop(t + 0.5);
    nodes.push(ting, tingEnv);
  }
  return nodes;
}

/** Black: a darker, warmer voice. Two reeds a hair apart, opening bright and closing soft. */
function playBlack(ctx, out, note, t) {
  const f = note.frequency;
  const off = t + Math.max(note.duration, SHORTEST_NOTE);
  const level = loudness(note.midi) * 0.8;
  const nodes = [];

  const env = ctx.createGain();
  env.gain.value = 0;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 0.8;
  const open = Math.min(11000, f * 7);
  const rest = Math.min(9000, Math.max(f * 2.2, 350));
  filter.frequency.setValueAtTime(open, t);
  filter.frequency.setTargetAtTime(rest, t + 0.01, 0.22);
  filter.connect(env);
  env.connect(out);

  // The second reed is quieter and sits a fraction of a hertz higher: a slow, shallow
  // shimmer at every pitch, never a wobble.
  for (const [apart, share] of [[0, 1], [0.9, 0.4]]) {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(waveFor(ctx, 'b', note.midi));
    osc.frequency.value = f + apart;
    if (share === 1) {
      osc.connect(filter);
    } else {
      const quiet = ctx.createGain();
      quiet.gain.value = share;
      osc.connect(quiet);
      quiet.connect(filter);
      nodes.push(quiet);
    }
    osc.start(t);
    osc.stop(off + 1.3);
    nodes.push(osc);
  }

  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(level * 0.7, t + 0.014);
  env.gain.setTargetAtTime(level * 0.24, t + 0.014, 0.5);
  env.gain.setTargetAtTime(0, off, 0.14);
  nodes.push(filter, env);
  return nodes;
}

/** A small, always-the-same random number maker, so the room sounds the same every time. */
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A soft room: noise that fades and grows darker. */
function makeRoom(ctx, seconds = 2.2) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    const random = seededRandom(channel === 0 ? 0x51ed270b : 0x2f6e2b1);
    let low = 0;
    for (let i = 0; i < length; i++) {
      const x = i / length;
      const fade = Math.pow(1 - x, 3.2);
      const openness = 0.55 - 0.45 * x; // the tail loses its brightness
      low += openness * ((random() * 2 - 1) - low);
      data[i] = low * fade;
    }
  }
  return buffer;
}

/**
 * The shared stage: each player a little to one side, a soft room, and a gentle limiter.
 * Returns { voices: { w, b }, master, dispose() }.
 */
export function createStage(ctx) {
  const master = ctx.createGain();
  master.gain.value = 0.9;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.knee.value = 12;
  limiter.ratio.value = 3;
  limiter.attack.value = 0.01;
  limiter.release.value = 0.25;
  limiter.connect(master);
  master.connect(ctx.destination);

  const room = ctx.createConvolver();
  room.buffer = makeRoom(ctx);
  const wet = ctx.createGain();
  wet.gain.value = 0.3;
  room.connect(wet);
  wet.connect(limiter);

  const voices = {};
  const all = [master, limiter, room, wet];
  for (const [color, pan] of [['w', -0.28], ['b', 0.28]]) {
    const bus = ctx.createGain();
    bus.gain.value = 0.55;
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    bus.connect(panner);
    panner.connect(limiter);
    panner.connect(room);
    voices[color] = bus;
    all.push(bus, panner);
  }
  return {
    voices,
    master,
    dispose() { for (const node of all) { try { node.disconnect(); } catch { /* already gone */ } } },
  };
}

/** Place one note on the stage at context time t. Returns the nodes it made. */
export function scheduleNote(ctx, stage, note, t) {
  return note.color === 'b' ? playBlack(ctx, stage.voices.b, note, t) : playWhite(ctx, stage.voices.w, note, t);
}

/**
 * Render the whole song to sound, faster than real time. Used only for the MP3.
 * Returns { left, right, sampleRate } with the loudest moment just below full scale.
 */
export async function renderSong(song, sampleRate = 44100) {
  const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const length = Math.max(1, Math.ceil(song.duration * sampleRate));
  const ctx = new OfflineContext(2, length, sampleRate);
  const stage = createStage(ctx);
  for (const note of song.notes) scheduleNote(ctx, stage, note, Math.max(0, note.time - STAGE_DELAY));
  const buffer = await ctx.startRendering();
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    const a = Math.abs(left[i]);
    const b = Math.abs(right[i]);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  if (peak > 0) {
    const gain = 0.89 / peak; // about -1 dB
    for (let i = 0; i < left.length; i++) { left[i] *= gain; right[i] *= gain; }
  }
  return { left, right, sampleRate };
}

/** Plays a song live. Notes are scheduled on the audio clock, so the timing is exact. */
export class SongPlayer {
  constructor(song) {
    this.song = song;
    this.ctx = null;
    this.stage = null;
    this.nodes = [];
    this.offset = 0; // where we are in the song when not playing
    this.startedAt = 0; // context time that matches song time 0
    this.playing = false;
    this.onEnded = null;
    this.endTimer = null;
  }

  /** Current position in the song, in seconds. */
  get time() {
    if (!this.playing || !this.ctx) return this.offset;
    return clamp(this.ctx.currentTime - this.startedAt, 0, this.song.duration);
  }

  setSong(song, keepFraction = true) {
    const fraction = this.song.duration > 0 ? this.time / this.song.duration : 0;
    const wasPlaying = this.playing;
    this.halt();
    this.song = song;
    this.offset = keepFraction ? clamp(fraction * song.duration, 0, song.duration) : 0;
    return wasPlaying;
  }

  /**
   * Start or resume. Returns false if the browser wants a click first
   * (some browsers keep sound silent until the page has been touched).
   */
  async play() {
    if (this.playing) return true;
    if (!this.ctx) {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'playback' });
    }
    if (this.ctx.state !== 'running') {
      const resumed = this.ctx.resume().catch(() => {});
      await Promise.race([resumed, new Promise((r) => setTimeout(r, 400))]);
      if (this.ctx.state !== 'running') return false;
    }
    if (this.offset >= this.song.duration - 0.05) this.offset = 0;

    const ctx = this.ctx;
    this.stage = createStage(ctx);
    const now = ctx.currentTime;
    this.stage.master.gain.setValueAtTime(0, now);
    this.stage.master.gain.linearRampToValueAtTime(0.9, now + 0.03);
    this.startedAt = now + 0.06 - this.offset;
    this.nodes = [];
    for (const note of this.song.notes) {
      if (note.time < this.offset - 0.001) continue; // already passed
      this.nodes.push(...scheduleNote(ctx, this.stage, note, this.startedAt + note.time - STAGE_DELAY));
    }
    this.playing = true;
    const remaining = this.song.duration - this.offset;
    this.endTimer = setTimeout(() => {
      this.halt();
      this.offset = this.song.duration;
      if (this.onEnded) this.onEnded();
    }, Math.max(0, remaining * 1000 + 80));
    return true;
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.time;
    this.halt();
  }

  /** Jump to a moment in the song. Keeps playing if it was playing. */
  async seek(seconds) {
    const wasPlaying = this.playing;
    this.halt();
    this.offset = clamp(seconds, 0, this.song.duration);
    if (wasPlaying) await this.play();
  }

  /** Stop the sound now, with a tiny fade so nothing clicks. */
  halt() {
    clearTimeout(this.endTimer);
    this.endTimer = null;
    if (!this.playing) return;
    if (this.ctx) this.offset = this.time;
    this.playing = false;
    const ctx = this.ctx;
    const stage = this.stage;
    const nodes = this.nodes;
    this.stage = null;
    this.nodes = [];
    if (!ctx || !stage) return;
    const now = ctx.currentTime;
    try {
      stage.master.gain.cancelScheduledValues(now);
      stage.master.gain.setValueAtTime(stage.master.gain.value, now);
      stage.master.gain.linearRampToValueAtTime(0, now + 0.04);
    } catch { /* the context may be closing */ }
    setTimeout(() => {
      for (const node of nodes) {
        try { if (typeof node.stop === 'function') node.stop(); } catch { /* not started or already stopped */ }
        try { node.disconnect(); } catch { /* already gone */ }
      }
      stage.dispose();
    }, 90);
  }

  dispose() {
    this.halt();
    if (this.ctx) { this.ctx.close().catch(() => {}); this.ctx = null; }
  }
}
