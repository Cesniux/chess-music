// Squares to notes.
//
// One note per move: the square the piece lands on.
// File = note name, rank = octave, so d4 plays D4.
// German names: h is B, and b is B-flat.
//   a  b   c  d  e  f  g  h
//   A  B♭  C  D  E  F  G  B

/** Semitones above C for each file. */
export const FILE_NOTES = Object.freeze({
  a: { name: 'A', semitone: 9 },
  b: { name: 'B♭', semitone: 10 },
  c: { name: 'C', semitone: 0 },
  d: { name: 'D', semitone: 2 },
  e: { name: 'E', semitone: 4 },
  f: { name: 'F', semitone: 5 },
  g: { name: 'G', semitone: 7 },
  h: { name: 'B', semitone: 11 },
});

export const FILES = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);

export function isSquare(square) {
  return typeof square === 'string' && /^[a-h][1-8]$/.test(square);
}

/** MIDI note number of a square. Exact octaves: d4 -> D4 = 62, a4 -> A4 = 69 (440 Hz). */
export function squareToMidi(square) {
  if (!isSquare(square)) throw new Error(`Not a square: ${square}`);
  const rank = Number(square[1]);
  return 12 * (rank + 1) + FILE_NOTES[square[0]].semitone;
}

export function midiToFrequency(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** "D4", "B♭5" … the name a musician would use for the square. */
export function squareToNoteName(square) {
  if (!isSquare(square)) throw new Error(`Not a square: ${square}`);
  return `${FILE_NOTES[square[0]].name}${square[1]}`;
}

/**
 * The square a move lands on, read from its notation alone (no chess rules needed).
 * Castling plays the king's square: g1/g8 short, c1/c8 long.
 * Works for any language's piece letters, because only the last square matters.
 * Returns null when the text holds no square (for example a "null move").
 */
export function landingSquare(san, color) {
  if (typeof san !== 'string') return null;
  const text = san.trim();
  const rank = color === 'b' ? '8' : '1';
  // Castling is written with letter O or with zeros.
  if (/^(?:O-O-O|0-0-0)/i.test(text)) return `c${rank}`;
  if (/^(?:O-O|0-0)/i.test(text)) return `g${rank}`;
  const squares = text.match(/[a-h][1-8]/g);
  return squares ? squares[squares.length - 1] : null;
}
