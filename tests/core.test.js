import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { squareToMidi, squareToNoteName, midiToFrequency, landingSquare, FILE_NOTES } from '../extension/src/notes.js';
import { parsePgn, clockToSeconds, parseTimeControl } from '../extension/src/pgn.js';
import { moveDurations, realMoveTimes, squeeze } from '../extension/src/timing.js';
import { buildSong, formatClock, LEAD_IN, LONGEST_HOLD } from '../extension/src/song.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(path.join(here, 'fixtures', name), 'utf8');
const archive = JSON.parse(fixture('chesscom-archive-sample.json'));
const byId = (id) => archive.games.find((g) => g.url.endsWith(`/${id}`));

test('files give German note names: A, B-flat, C, D, E, F, G, B', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((f) => FILE_NOTES[f].name);
  assert.deepEqual(names, ['A', 'B♭', 'C', 'D', 'E', 'F', 'G', 'B']);
});

test('rank is the octave: d4 plays D4, a4 is 440 Hz', () => {
  assert.equal(squareToMidi('d4'), 62);
  assert.equal(squareToNoteName('d4'), 'D4');
  assert.equal(squareToMidi('a4'), 69);
  assert.ok(Math.abs(midiToFrequency(squareToMidi('a4')) - 440) < 1e-9);
  assert.equal(squareToMidi('c4'), 60); // middle C
  assert.equal(squareToMidi('b4'), 70); // B-flat
  assert.equal(squareToMidi('h4'), 71); // B natural
  assert.equal(squareToNoteName('b7'), 'B♭7');
  assert.equal(squareToNoteName('h1'), 'B1');
  assert.equal(squareToMidi('c1'), 24);
  assert.equal(squareToMidi('h8'), 119);
});

test('every square is a valid MIDI note', () => {
  for (const f of 'abcdefgh') {
    for (let r = 1; r <= 8; r++) {
      const m = squareToMidi(`${f}${r}`);
      assert.ok(m >= 0 && m <= 127);
    }
  }
});

test('the note is the square the piece lands on', () => {
  assert.equal(landingSquare('e4', 'w'), 'e4');
  assert.equal(landingSquare('Nf3', 'w'), 'f3');
  assert.equal(landingSquare('exd5', 'w'), 'd5');
  assert.equal(landingSquare('Rad1+', 'w'), 'd1');
  assert.equal(landingSquare('R1a3', 'w'), 'a3');
  assert.equal(landingSquare('Qh4xe1#', 'b'), 'e1');
  assert.equal(landingSquare('e8=Q', 'w'), 'e8');
  assert.equal(landingSquare('exd8=N+', 'w'), 'd8');
  assert.equal(landingSquare('a1=R!?', 'b'), 'a1');
  assert.equal(landingSquare('N@f3', 'w'), 'f3'); // a drop in crazyhouse
  assert.equal(landingSquare('Sf3', 'w'), 'f3'); // German piece letter
});

test('castling plays the king\'s square', () => {
  assert.equal(landingSquare('O-O', 'w'), 'g1');
  assert.equal(landingSquare('O-O', 'b'), 'g8');
  assert.equal(landingSquare('O-O-O', 'w'), 'c1');
  assert.equal(landingSquare('O-O-O+', 'b'), 'c8');
  assert.equal(landingSquare('0-0', 'w'), 'g1');
  assert.equal(landingSquare('0-0-0', 'b'), 'c8');
  assert.equal(landingSquare('--', 'w'), null);
});

test('clock texts and time controls', () => {
  assert.equal(clockToSeconds('0:03:00'), 180);
  assert.equal(clockToSeconds('0:02:59.9'), 179.9);
  assert.equal(clockToSeconds('1:00:00'), 3600);
  assert.equal(clockToSeconds('2:59'), 179);
  assert.equal(clockToSeconds('abc'), null);
  assert.deepEqual(parseTimeControl('180'), { base: 180, increment: 0 });
  assert.deepEqual(parseTimeControl('180+2'), { base: 180, increment: 2 });
  assert.deepEqual(parseTimeControl('10+0.1'), { base: 10, increment: 0.1 });
  assert.equal(parseTimeControl('1/86400'), null);
  assert.equal(parseTimeControl('-'), null);
});

test('reads a real chess.com game record: moves, colours and clocks', () => {
  const game = byId('100000000001');
  const parsed = parsePgn(game.pgn);
  assert.equal(parsed.headers.White, 'Anna');
  assert.equal(parsed.headers.Black, 'Ben');
  assert.equal(parsed.result, '0-1');
  assert.equal(parsed.moves.length, 76);
  assert.deepEqual(parsed.moves.slice(0, 4).map((m) => m.san), ['e4', 'g6', 'Nc3', 'Bg7']);
  assert.deepEqual(parsed.moves.slice(0, 4).map((m) => m.color), ['w', 'b', 'w', 'b']);
  assert.equal(parsed.moves[0].clock, 180);
  assert.equal(parsed.moves[2].clock, 179.9);
  assert.ok(parsed.moves.every((m) => Number.isFinite(m.clock)));
  assert.equal(parsed.moves.at(-1).san, 'Rh1');
});

test('reads a Lichess record and ignores engine evaluations', () => {
  const parsed = parsePgn(fixture('lichess-export-finished.pgn'));
  assert.equal(parsed.moves.length, 80);
  assert.equal(parsed.result, '0-1');
  assert.equal(parsed.moves[0].san, 'b4');
  assert.equal(parsed.moves[0].clock, 180);
  assert.equal(parsed.moves[3].clock, 178);
  // Nothing about evaluations is kept.
  assert.deepEqual(Object.keys(parsed.moves[0]).sort(), ['clock', 'color', 'san']);
});

test('skips side lines, comments and move marks', () => {
  const pgn = '[Result "1-0"]\n\n1. e4 $1 {best by test (really)} e5 (1... c5 {the (Sicilian)} 2. Nf3 (2. c3)) 2.Nf3 ; rest of line\nNc6 3. Bb5!? a6 1-0';
  const parsed = parsePgn(pgn);
  assert.deepEqual(parsed.moves.map((m) => m.san), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5!?', 'a6']);
  assert.equal(parsed.result, '1-0');
});

test('a set position with Black to move starts with Black', () => {
  const pgn = '[SetUp "1"]\n[FEN "8/8/8/8/8/5k2/8/5K2 b - - 0 1"]\n\n1... Kg3 2. Kg1 Kh3 *';
  const parsed = parsePgn(pgn);
  assert.deepEqual(parsed.moves.map((m) => m.color), ['b', 'w', 'b']);
});

test('move times from clocks: no increment', () => {
  const moves = [
    { color: 'w', clock: 180 }, { color: 'b', clock: 180 },
    { color: 'w', clock: 179.9 }, { color: 'b', clock: 179.4 },
    { color: 'w', clock: 177.6 },
  ];
  const { spent, hasClocks } = moveDurations(moves, { base: 180, increment: 0 });
  assert.ok(hasClocks);
  assert.deepEqual(spent.map((s) => Math.round(s * 10) / 10), [0, 0, 0.1, 0.6, 2.3]);
  const times = realMoveTimes(moves, { base: 180, increment: 0 });
  assert.deepEqual(times.map((s) => Math.round(s * 10) / 10), [0, 0, 0.1, 0.7, 3.0]);
});

test('move times from clocks: the increment is given back', () => {
  // Real 3+2 game: the clock reads 3:02 after an instant first move.
  const game = byId('100000000002');
  const parsed = parsePgn(game.pgn);
  const tc = parseTimeControl(parsed.headers.TimeControl);
  const { spent } = moveDurations(parsed.moves, tc);
  assert.equal(spent[0], 0);
  assert.equal(spent[1], 0);
  assert.ok(Math.abs(spent[2] - 0.6) < 1e-6); // 3:02 -> 3:03.4 with +2 means 0.6 s used
  assert.ok(spent.every((s) => s >= 0));
});

test('a long first think on chess.com is counted', () => {
  const game = byId('100000000003'); // 15+3: White's clock reads 14:07.8 after move one
  const parsed = parsePgn(game.pgn);
  const { spent } = moveDurations(parsed.moves, parseTimeControl(parsed.headers.TimeControl));
  assert.ok(Math.abs(spent[0] - 55.2) < 1e-6);
});

test('on Lichess the first move of each side is free', () => {
  const moves = [
    { color: 'w', clock: 182 }, { color: 'b', clock: 182 },
    { color: 'w', clock: 183 }, { color: 'b', clock: 180 },
  ];
  const { spent } = moveDurations(moves, { base: 180, increment: 2, firstMoveFree: true });
  assert.deepEqual(spent, [0, 0, 1, 4]);
});

test('no clock times means no real times', () => {
  const moves = [{ color: 'w', clock: null }, { color: 'b', clock: null }, { color: 'w', clock: null }];
  assert.equal(realMoveTimes(moves, {}), null);
  assert.equal(moveDurations(moves, {}).hasClocks, false);
});

test('squeezing is even: every gap shrinks by the same factor', () => {
  const real = [0, 1, 3, 10, 10.5, 40];
  const { onsets, speedup, even } = squeeze(real, real.length, 60);
  assert.equal(even, false);
  assert.equal(onsets[0], 0);
  // 6 notes -> 5 gaps of 0.75 s on average
  assert.ok(Math.abs(onsets.at(-1) - 5 * 0.75) < 1e-9);
  for (let i = 1; i < real.length; i++) {
    const ratio = (real[i] - real[i - 1]) / (onsets[i] - onsets[i - 1]);
    assert.ok(Math.abs(ratio - speedup) < 1e-9);
  }
});

test('a 40-move game lasts about one minute', () => {
  const { onsets, even } = squeeze(null, 80, 60);
  assert.ok(even);
  assert.ok(Math.abs(onsets.at(-1) - 59.25) < 1e-9);
  assert.ok(Math.abs(onsets[1] - onsets[0] - 0.75) < 1e-9);
});

test('building a song from a real game', () => {
  const g = byId('100000000001');
  const parsed = parsePgn(g.pgn);
  const song = buildSong({ moves: parsed.moves, timeControl: parseTimeControl(parsed.headers.TimeControl) });
  assert.equal(song.notes.length, 76);
  assert.equal(song.even, false);
  assert.equal(song.notes[0].square, 'e4');
  assert.equal(song.notes[0].name, 'E4');
  assert.equal(song.notes[0].midi, 64);
  assert.equal(song.notes[0].time, LEAD_IN);
  // 7... O-O by Black lands on g8
  const castle = song.notes.find((n) => n.san === 'O-O');
  assert.equal(castle.square, 'g8');
  assert.equal(castle.color, 'b');
  assert.equal(castle.moveNumber, 7);
  // times never go backwards, and each player's notes do not overlap
  for (let i = 1; i < song.notes.length; i++) assert.ok(song.notes[i].time >= song.notes[i - 1].time);
  for (const color of ['w', 'b']) {
    const mine = song.notes.filter((n) => n.color === color);
    for (let i = 1; i < mine.length; i++) {
      assert.ok(mine[i - 1].time + mine[i - 1].duration <= mine[i].time + 1e-9);
      assert.ok(mine[i - 1].duration <= LONGEST_HOLD);
    }
  }
  // 76 notes -> the last one starts 75 * 0.75 s after the first
  assert.ok(Math.abs(song.notes.at(-1).time - song.notes[0].time - 56.25) < 1e-6);
  assert.ok(song.speedup > 1);
});

test('a game without clocks walks in even steps', () => {
  const g = byId('200000001');
  const parsed = parsePgn(g.pgn);
  assert.ok(parsed.moves.every((m) => m.clock === null));
  const song = buildSong({ moves: parsed.moves, timeControl: parseTimeControl(parsed.headers.TimeControl) });
  assert.equal(song.even, true);
  assert.equal(song.speedup, null);
  assert.ok(Math.abs(song.notes[1].time - song.notes[0].time - 0.75) < 1e-9);
});

test('the length setting stretches everything evenly', () => {
  const g = byId('100000000001');
  const parsed = parsePgn(g.pgn);
  const game = { moves: parsed.moves, timeControl: parseTimeControl(parsed.headers.TimeControl) };
  const normal = buildSong(game, { secondsPer40Moves: 60 });
  const long = buildSong(game, { secondsPer40Moves: 120 });
  for (let i = 0; i < normal.notes.length; i++) {
    const a = normal.notes[i].time - LEAD_IN;
    const b = long.notes[i].time - LEAD_IN;
    assert.ok(Math.abs(b - 2 * a) < 1e-6);
  }
});

test('clock formatting', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(64.4), '1:04');
  assert.equal(formatClock(3725), '1:02:05');
});
