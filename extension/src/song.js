// From a finished game to a list of notes.
// The player, the MP3 and the MIDI files are all made from this one list,
// so they always share the same timing.

import { landingSquare, squareToMidi, squareToNoteName, midiToFrequency } from './notes.js';
import { realMoveTimes, squeeze, DEFAULT_SECONDS_PER_40_MOVES } from './timing.js';

/** A note is held until the same player's next note, but never longer than this (seconds). */
export const LONGEST_HOLD = 4;
/** How long the last note of each player is held (seconds). */
export const LAST_NOTE_HOLD = 2.5;
/** Silence before the first note, and room for the last note to fade (seconds). */
export const LEAD_IN = 0.08;
export const TAIL = 2.2;

/**
 * game.moves: [{ san, color: 'w'|'b', clock: seconds|null }]
 * game.timeControl: { base, increment } | null
 * game.firstMoveFree: boolean (Lichess)
 *
 * Returns {
 *   notes: [{ index, ply, moveNumber, color, san, square, name, midi, frequency, time, duration }],
 *   duration,      // whole song in seconds, with lead-in and tail
 *   even,          // true when the game had no clock times
 *   realSpan,      // real seconds from first to last move (0 if unknown)
 *   speedup,       // how many times faster than the real game (null if even)
 * }
 */
export function buildSong(game, options = {}) {
  const secondsPer40Moves = options.secondsPer40Moves || DEFAULT_SECONDS_PER_40_MOVES;
  const moves = game.moves || [];
  const tc = game.timeControl || {};
  const realTimes = realMoveTimes(moves, {
    base: tc.base,
    increment: tc.increment,
    firstMoveFree: game.firstMoveFree,
  });
  const squeezed = squeeze(realTimes, moves.length, secondsPer40Moves);

  // Move numbers: count full moves, starting from the first mover.
  const notes = [];
  const blackStarts = moves.length > 0 && moves[0].color === 'b';
  moves.forEach((move, ply) => {
    const moveNumber = Math.floor((ply + (blackStarts ? 1 : 0)) / 2) + 1;
    const square = landingSquare(move.san, move.color);
    if (!square) return; // a move without a square makes no sound
    const midi = squareToMidi(square);
    notes.push({
      index: notes.length,
      ply,
      moveNumber,
      color: move.color,
      san: move.san,
      square,
      name: squareToNoteName(square),
      midi,
      frequency: midiToFrequency(midi),
      time: LEAD_IN + squeezed.onsets[ply],
      duration: LAST_NOTE_HOLD,
    });
  });

  // Each note is held until the same player's next note.
  const lastOf = { w: null, b: null };
  for (const note of notes) {
    const previous = lastOf[note.color];
    if (previous) {
      // Two notes of one player never start at the very same instant (a 1 ms nudge at most).
      if (note.time - previous.time < 0.001) note.time = previous.time + 0.001;
      previous.duration = Math.min(LONGEST_HOLD, note.time - previous.time);
    }
    lastOf[note.color] = note;
  }

  const end = notes.reduce((max, n) => Math.max(max, n.time + n.duration), 0);
  return {
    notes,
    duration: notes.length ? end + TAIL : 0,
    even: squeezed.even,
    realSpan: squeezed.realSpan,
    speedup: squeezed.speedup,
    secondsPer40Moves,
  };
}

/** "1:04" */
export function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const whole = Math.round(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const two = (v) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
