// A tiny writer for Standard MIDI Files.
//
// Timing: 120 beats per minute, 960 ticks per beat, so one tick is about half a
// millisecond. Notes sit exactly where the moves were played; nothing is snapped
// to a grid. In a project set to 120 BPM the MIDI lines up with the MP3.

export const MIDI_BPM = 120;
export const MIDI_PPQ = 960;

/** General MIDI programs (0-based), only as a friendly default for plain MIDI players. */
export const PROGRAM_WHITE = 10; // Music Box
export const PROGRAM_BLACK = 4; // Electric Piano 1

const VELOCITY = 96;

function variableLength(value) {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  v = Math.floor(v / 128);
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  return bytes;
}

function asciiBytes(text) {
  return Array.from(new TextEncoder().encode(String(text)));
}

function uint32(value) {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function uint16(value) {
  return [(value >>> 8) & 0xff, value & 0xff];
}

export function secondsToTicks(seconds, bpm = MIDI_BPM, ppq = MIDI_PPQ) {
  return Math.max(0, Math.round((seconds * bpm * ppq) / 60));
}

/**
 * One track chunk.
 * track: { name, channel, program, notes: [{ time, duration, midi }] }
 */
function trackChunk(track, { withTempo, endTick, bpm, ppq }) {
  const channel = track.channel & 0x0f;
  const events = []; // { tick, order, bytes }

  if (track.name) {
    const name = asciiBytes(track.name);
    events.push({ tick: 0, order: 0, bytes: [0xff, 0x03, ...variableLength(name.length), ...name] });
  }
  if (withTempo) {
    const microsPerBeat = Math.round(60000000 / bpm);
    events.push({ tick: 0, order: 1, bytes: [0xff, 0x51, 0x03, (microsPerBeat >> 16) & 0xff, (microsPerBeat >> 8) & 0xff, microsPerBeat & 0xff] });
    events.push({ tick: 0, order: 2, bytes: [0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08] }); // 4/4
  }
  if (Number.isInteger(track.program)) {
    events.push({ tick: 0, order: 3, bytes: [0xc0 | channel, track.program & 0x7f] });
  }

  for (const note of track.notes) {
    const on = secondsToTicks(note.time, bpm, ppq);
    let off = secondsToTicks(note.time + note.duration, bpm, ppq);
    if (off <= on) off = on + 1;
    const key = Math.max(0, Math.min(127, note.midi));
    // At the same tick, a note ends (order 4) before the next one begins (order 5).
    events.push({ tick: on, order: 5, bytes: [0x90 | channel, key, VELOCITY] });
    events.push({ tick: off, order: 4, bytes: [0x80 | channel, key, 0x40] });
  }

  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const data = [];
  let now = 0;
  for (const event of events) {
    data.push(...variableLength(event.tick - now), ...event.bytes);
    now = event.tick;
  }
  const last = Math.max(now, endTick || 0);
  data.push(...variableLength(last - now), 0xff, 0x2f, 0x00);

  return [0x4d, 0x54, 0x72, 0x6b, ...uint32(data.length), ...data]; // "MTrk"
}

/**
 * Build a MIDI file.
 * tracks: [{ name, channel, program, notes }]
 * One track gives a "format 0" file. Two or more give "format 1", one track each.
 * endSeconds: every track ends at this same moment, so separate files line up.
 */
export function buildMidiFile(tracks, options = {}) {
  const bpm = options.bpm || MIDI_BPM;
  const ppq = options.ppq || MIDI_PPQ;
  const endTick = secondsToTicks(options.endSeconds || 0, bpm, ppq);
  const format = tracks.length > 1 ? 1 : 0;
  const bytes = [
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    ...uint32(6),
    ...uint16(format),
    ...uint16(tracks.length),
    ...uint16(ppq),
  ];
  tracks.forEach((track, i) => {
    bytes.push(...trackChunk(track, { withTempo: i === 0, endTick, bpm, ppq }));
  });
  return new Uint8Array(bytes);
}

/**
 * The three files: my moves, my opponent's moves, and both together.
 * song: from buildSong(). game: { white: {name}, black: {name} }. me: 'w' | 'b'.
 * Returns { mine, opponent, both } as Uint8Array.
 */
export function buildMidiSet(song, game, me) {
  const whiteName = (game.white && game.white.name) || 'White';
  const blackName = (game.black && game.black.name) || 'Black';
  const white = {
    name: `White - ${whiteName}`,
    channel: 0,
    program: PROGRAM_WHITE,
    notes: song.notes.filter((n) => n.color === 'w'),
  };
  const black = {
    name: `Black - ${blackName}`,
    channel: 1,
    program: PROGRAM_BLACK,
    notes: song.notes.filter((n) => n.color === 'b'),
  };
  const endSeconds = song.notes.reduce((max, n) => Math.max(max, n.time + n.duration), 0);
  const mine = me === 'b' ? black : white;
  const theirs = me === 'b' ? white : black;
  return {
    mine: buildMidiFile([mine], { endSeconds }),
    opponent: buildMidiFile([theirs], { endSeconds }),
    both: buildMidiFile([white, black], { endSeconds }),
  };
}
