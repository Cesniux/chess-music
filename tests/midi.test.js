import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';

import { parsePgn, parseTimeControl } from '../extension/src/pgn.js';
import { buildSong } from '../extension/src/song.js';
import { buildMidiFile, buildMidiSet, secondsToTicks, MIDI_PPQ } from '../extension/src/midi.js';

// An independent MIDI reader, only for checking our files.
const require = createRequire(import.meta.url);
const { parseMidi } = require('midi-file');

const here = path.dirname(fileURLToPath(import.meta.url));
const archive = JSON.parse(readFileSync(path.join(here, 'fixtures', 'chesscom-archive-sample.json'), 'utf8'));
const raw = archive.games[0];
const parsed = parsePgn(raw.pgn);
const game = {
  white: { name: 'Anna' },
  black: { name: 'Ben' },
  moves: parsed.moves,
  timeControl: parseTimeControl(parsed.headers.TimeControl),
};
const song = buildSong(game);

/** Absolute-time note list of one parsed track: [{ tick, off, key, channel }] */
function notesOf(track) {
  const open = new Map();
  const notes = [];
  let tick = 0;
  for (const ev of track) {
    tick += ev.deltaTime;
    if (ev.type === 'noteOn' && ev.velocity > 0) {
      assert.ok(!open.has(ev.noteNumber), 'a note starts while the same note is still held');
      open.set(ev.noteNumber, { tick, key: ev.noteNumber, channel: ev.channel });
    } else if (ev.type === 'noteOff' || (ev.type === 'noteOn' && ev.velocity === 0)) {
      const n = open.get(ev.noteNumber);
      assert.ok(n, 'a note ends that never started');
      open.delete(ev.noteNumber);
      notes.push({ ...n, off: tick });
    }
  }
  assert.equal(open.size, 0, 'every note ends');
  return notes.sort((a, b) => a.tick - b.tick);
}

const endTickOf = (track) => track.reduce((t, ev) => t + ev.deltaTime, 0);

test('ticks: 120 BPM and 960 per beat give 1920 ticks per second', () => {
  assert.equal(secondsToTicks(1), 1920);
  assert.equal(secondsToTicks(0.0005), 1);
  assert.equal(MIDI_PPQ, 960);
});

test('"both" is a two-track file, one instrument each', () => {
  const { both } = buildMidiSet(song, game, 'w');
  const midi = parseMidi(both);
  assert.equal(midi.header.format, 1);
  assert.equal(midi.header.numTracks, 2);
  assert.equal(midi.header.ticksPerBeat, 960);
  assert.equal(midi.tracks.length, 2);

  const [white, black] = midi.tracks;
  assert.equal(white.find((e) => e.type === 'trackName').text, 'White - Anna');
  assert.equal(black.find((e) => e.type === 'trackName').text, 'Black - Ben');
  assert.equal(white.find((e) => e.type === 'setTempo').microsecondsPerBeat, 500000);
  assert.equal(white.filter((e) => e.type === 'programChange').length, 1);
  assert.equal(black.filter((e) => e.type === 'programChange').length, 1);
  assert.notEqual(white.find((e) => e.type === 'programChange').programNumber, black.find((e) => e.type === 'programChange').programNumber);
  assert.equal(white.at(-1).type, 'endOfTrack');
  assert.equal(black.at(-1).type, 'endOfTrack');

  const w = notesOf(white);
  const b = notesOf(black);
  assert.equal(w.length, song.notes.filter((n) => n.color === 'w').length);
  assert.equal(b.length, song.notes.filter((n) => n.color === 'b').length);
  assert.ok(w.every((n) => n.channel === 0));
  assert.ok(b.every((n) => n.channel === 1));
});

test('MIDI notes sit exactly where the song has them', () => {
  const { both } = buildMidiSet(song, game, 'w');
  const midi = parseMidi(both);
  const got = [...notesOf(midi.tracks[0]), ...notesOf(midi.tracks[1])].sort((a, b) => a.tick - b.tick || a.channel - b.channel);
  const want = [...song.notes].sort((a, b) => a.time - b.time || (a.color === 'w' ? -1 : 1));
  assert.equal(got.length, want.length);
  for (let i = 0; i < want.length; i++) {
    // within half a tick (about a quarter of a millisecond)
    assert.equal(got[i].tick, Math.round(want[i].time * 1920));
    assert.equal(got[i].key, want[i].midi);
    assert.ok(Math.abs(got[i].off - Math.round((want[i].time + want[i].duration) * 1920)) <= 1);
  }
  // e4 as the first note: E4 = 64
  assert.equal(got[0].key, 64);
});

test('"my moves" and "opponent" are single-track files that line up with "both"', () => {
  const set = buildMidiSet(song, game, 'b'); // I played Black
  const mine = parseMidi(set.mine);
  const opponent = parseMidi(set.opponent);
  const both = parseMidi(set.both);
  assert.equal(mine.header.format, 0);
  assert.equal(mine.tracks.length, 1);
  assert.equal(opponent.tracks.length, 1);
  assert.equal(mine.tracks[0].find((e) => e.type === 'trackName').text, 'Black - Ben');
  assert.equal(opponent.tracks[0].find((e) => e.type === 'trackName').text, 'White - Anna');
  assert.ok(mine.tracks[0].find((e) => e.type === 'setTempo'));
  assert.ok(opponent.tracks[0].find((e) => e.type === 'setTempo'));

  assert.deepEqual(notesOf(mine.tracks[0]), notesOf(both.tracks[1]));
  assert.deepEqual(notesOf(opponent.tracks[0]), notesOf(both.tracks[0]));

  // All files end at the same moment.
  const ends = [mine.tracks[0], opponent.tracks[0], both.tracks[0], both.tracks[1]].map(endTickOf);
  assert.ok(ends.every((e) => e === ends[0]));
});

test('the same note twice in a row does not cut itself off', () => {
  const file = buildMidiFile([{ name: 'x', channel: 0, program: 0, notes: [
    { time: 0, duration: 0.5, midi: 60 },
    { time: 0.5, duration: 0.5, midi: 60 },
    { time: 1.0, duration: 0, midi: 60 },
  ] }]);
  const notes = notesOf(parseMidi(file).tracks[0]);
  assert.equal(notes.length, 3);
  assert.deepEqual(notes.map((n) => [n.tick, n.off]), [[0, 960], [960, 1920], [1920, 1921]]);
});
