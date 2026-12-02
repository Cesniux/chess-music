// From clock times to rhythm.
//
// Each note sounds when its move was played. The whole game is then squeezed evenly:
// every gap shrinks by the same factor. No quantizing, no snapping to a grid.
// Games without clock times get even steps.

/** Default: a 40-move game lasts about one minute. */
export const DEFAULT_SECONDS_PER_40_MOVES = 60;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * How long each move took, in real seconds, read from the clocks.
 *
 * moves: [{ color: 'w'|'b', clock: seconds left after the move | null }]
 * options.base / options.increment: the time control, in seconds (may be unknown).
 * options.firstMoveFree: true on Lichess, where the clocks only start after each side's first move.
 *
 * Returns { spent: number[], hasClocks: boolean }.
 */
export function moveDurations(moves, options = {}) {
  const base = Number.isFinite(options.base) ? options.base : null;
  const increment = Number.isFinite(options.increment) ? options.increment : 0;
  const firstMoveFree = Boolean(options.firstMoveFree);

  // Some sources tell directly how long each move took ("spent"), instead of a clock.
  if (moves.length > 0 && moves.every((m) => Number.isFinite(m.spent) && m.spent >= 0)) {
    const direct = moves.map((m) => m.spent);
    const sum = direct.reduce((a, b) => a + b, 0);
    return sum > 0 ? { spent: direct, hasClocks: true } : { spent: moves.map(() => null), hasClocks: false };
  }

  const withClock = moves.filter((m) => Number.isFinite(m.clock)).length;
  // We need (almost) every move to carry a clock time. A few gaps are filled in below.
  if (moves.length === 0 || withClock < Math.max(2, Math.ceil(moves.length * 0.8))) {
    return { spent: moves.map(() => null), hasClocks: false };
  }

  const previous = { w: base, b: base };
  const seen = { w: false, b: false };
  const spent = [];
  for (const move of moves) {
    const side = move.color === 'b' ? 'b' : 'w';
    if (!Number.isFinite(move.clock)) { spent.push(null); continue; }
    let seconds;
    if (!seen[side] && (firstMoveFree || previous[side] === null)) {
      seconds = 0;
    } else {
      // The clock shows what is left after the move, with the increment already added.
      seconds = previous[side] - move.clock + increment;
    }
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    spent.push(seconds);
    previous[side] = move.clock;
    seen[side] = true;
  }

  // Fill the few missing ones with a typical value, so the rhythm does not jump.
  const known = spent.filter((s) => s !== null);
  const typical = median(known);
  const filled = spent.map((s) => (s === null ? typical : s));
  const total = filled.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return { spent: moves.map(() => null), hasClocks: false };
  return { spent: filled, hasClocks: true };
}

/**
 * When each move was played, in real seconds since the first move.
 * Returns null when there are no clock times.
 */
export function realMoveTimes(moves, options = {}) {
  const { spent, hasClocks } = moveDurations(moves, options);
  if (!hasClocks) return null;
  const times = [];
  let t = 0;
  for (let i = 0; i < spent.length; i++) {
    if (i > 0) t += spent[i];
    times.push(t);
  }
  return times;
}

/**
 * Squeeze the game evenly into song time.
 *
 * realTimes: seconds since the first move for each move, or null for even steps.
 * count: number of moves (plies).
 * secondsPer40Moves: target length of a 40-move game (80 notes).
 *
 * Returns { onsets: number[], realSpan, songSpan, speedup, even }.
 */
export function squeeze(realTimes, count, secondsPer40Moves = DEFAULT_SECONDS_PER_40_MOVES) {
  const step = secondsPer40Moves / 80; // average gap between two notes
  const songSpan = Math.max(0, count - 1) * step;
  const realSpan = realTimes && realTimes.length === count && count > 1
    ? realTimes[count - 1] - realTimes[0]
    : 0;
  if (!(realSpan > 0)) {
    return {
      onsets: Array.from({ length: count }, (_, i) => i * step),
      realSpan: 0,
      songSpan,
      speedup: null,
      even: true,
    };
  }
  const factor = songSpan / realSpan;
  return {
    onsets: realTimes.map((t) => (t - realTimes[0]) * factor),
    realSpan,
    songSpan,
    speedup: realSpan / songSpan,
    even: false,
  };
}
