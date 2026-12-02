// A small reader for game records in PGN form.
// It keeps only what the music needs: who played, each move's text and its clock time.
// It does not know the rules of chess, and it ignores every other annotation
// (engine evaluations included), on purpose.

const RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '½-½', '*']);

/** "0:02:59.9" or "2:59" -> seconds. Returns null if it is not a time. */
export function clockToSeconds(text) {
  if (typeof text !== 'string') return null;
  const parts = text.trim().split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  let seconds = 0;
  for (const part of parts) {
    if (!/^\d+(?:\.\d+)?$/.test(part)) return null;
    seconds = seconds * 60 + Number(part);
  }
  return seconds;
}

/** "180+2" -> {base:180, increment:2}. "600" -> {600, 0}. Daily ("1/86400") or "-" -> null. */
export function parseTimeControl(text) {
  if (typeof text !== 'string') return null;
  const m = text.trim().match(/^(\d+(?:\.\d+)?)(?:\+(\d+(?:\.\d+)?))?$/);
  if (!m) return null;
  return { base: Number(m[1]), increment: m[2] ? Number(m[2]) : 0 };
}

function parseHeaders(text) {
  const headers = {};
  const re = /^\s*\[\s*([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/gm;
  let m;
  while ((m = re.exec(text))) {
    headers[m[1]] = m[2].replace(/\\(["\\])/g, '$1');
  }
  return headers;
}

/** Text of the moves, after the header lines. */
function movetextOf(pgn) {
  const lines = pgn.split(/\r?\n/);
  let k = 0;
  while (k < lines.length && (lines[k].trim() === '' || /^\s*\[\s*[A-Za-z0-9_]+\s+"/.test(lines[k]))) k++;
  return lines.slice(k).join('\n');
}

const SAN_RE = /^(?:O-O(?:-O)?|0-0(?:-0)?|[A-Z]?@[a-h][1-8]|[A-Za-z]{0,2}[a-h]?[1-8]?[x:]?[a-h][1-8](?:=?[A-Za-z])?(?:e\.p\.)?)[+#]*[!?]*$/;

/**
 * Parse one game.
 * Returns { headers, moves: [{ san, color: 'w'|'b', clock: seconds|null }], result }.
 */
export function parsePgn(pgn) {
  if (typeof pgn !== 'string') throw new Error('The game record is empty.');
  const headers = parseHeaders(pgn);
  const text = movetextOf(pgn);

  // Who moves first? White, unless the game starts from a set position with Black to move.
  let color = 'w';
  if (headers.FEN) {
    const side = headers.FEN.trim().split(/\s+/)[1];
    if (side === 'b') color = 'b';
  }

  const moves = [];
  let result = headers.Result && RESULTS.has(headers.Result) ? headers.Result : null;
  let i = 0;
  const n = text.length;
  let firstToken = true;

  while (i < n) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }

    if (ch === '{') {
      const end = text.indexOf('}', i + 1);
      const comment = text.slice(i + 1, end === -1 ? n : end);
      const clk = comment.match(/\[%clk\s+([0-9:.]+)\s*\]/);
      if (clk && moves.length) {
        const last = moves[moves.length - 1];
        if (last.clock === null) last.clock = clockToSeconds(clk[1]);
      }
      i = end === -1 ? n : end + 1;
      continue;
    }

    if (ch === ';') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? n : end + 1;
      continue;
    }

    if (ch === '(') {
      // A side line. Skip it whole, with anything nested inside.
      let depth = 0;
      while (i < n) {
        const c = text[i];
        if (c === '{') {
          const end = text.indexOf('}', i + 1);
          i = end === -1 ? n : end + 1;
          continue;
        }
        if (c === '(') depth++;
        if (c === ')') { depth--; if (depth === 0) { i++; break; } }
        i++;
      }
      continue;
    }

    if (ch === '$') {
      i++;
      while (i < n && /\d/.test(text[i])) i++;
      continue;
    }

    // An ordinary token, up to the next space or bracket.
    let j = i;
    while (j < n && !/[\s{}();]/.test(text[j])) j++;
    let token = text.slice(i, j);
    i = j;
    if (!token) { i++; continue; }

    if (RESULTS.has(token)) { result = token; continue; }

    // Move numbers: "12." or "12..." alone, or glued to the move ("12.e4").
    const num = token.match(/^(\d+)(\.+)(.*)$/);
    if (num) {
      if (firstToken && num[2].length >= 3 && !headers.FEN) color = 'b';
      firstToken = false;
      token = num[3];
      if (!token) continue;
      if (RESULTS.has(token)) { result = token; continue; }
    }
    firstToken = false;

    if (token === '--' || token === 'Z0' || token === '@@@@') {
      // A "null move": the turn passes, but no piece lands anywhere.
      moves.push({ san: token, color, clock: null });
      color = color === 'w' ? 'b' : 'w';
      continue;
    }

    if (SAN_RE.test(token)) {
      moves.push({ san: token, color, clock: null });
      color = color === 'w' ? 'b' : 'w';
    }
    // Anything else is ignored.
  }

  return { headers, moves, result };
}
