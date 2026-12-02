// Where the game record comes from.
//
// Chess.com:  the finished-game page gives the game number and the two names
//             (and, as a fallback, the moves it shows). The moves and clock times
//             come from the public API:
//             https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}
// Lichess:    the official export for one game:
//             https://lichess.org/game/export/{gameId}?clocks=true
//
// Nothing else is contacted. No hidden addresses, no engine data.

import { parsePgn, parseTimeControl } from './pgn.js';

export class GameError extends Error {
  /** code: 'no-game' | 'in-progress' | 'not-ready' | 'need-name' | 'no-moves' | 'not-found' | 'network' | 'busy' | 'refused' */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'GameError';
    this.code = code;
    this.details = details;
  }
}

const LICHESS_WORDS = new Set([
  'analysis', 'training', 'practice', 'features', 'insights', 'opening', 'variant', 'streamer',
  'coordinate', 'learn', 'study', 'tournament', 'swiss', 'simul', 'broadcast', 'team', 'forum',
  'inbox', 'player', 'patron', 'contact', 'about', 'editor', 'storm', 'racer', 'puzzle', 'games',
  'account', 'settings', 'paste', 'import', 'mobile', 'source', 'thanks', 'lobby', 'setup',
]);

/** What kind of page is this address? */
export function identifyPage(href) {
  let url;
  try { url = new URL(href); } catch { return { site: null }; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { site: null };
  const host = url.hostname.toLowerCase();

  if (host === 'chess.com' || host.endsWith('.chess.com')) {
    const path = url.pathname;
    let m = path.match(/\/(?:analysis\/)?game\/(live|daily|computer)\/([0-9a-fA-F-]{4,40})(?:\/|$)/);
    if (m) return { site: 'chess.com', kind: m[1], id: m[2] };
    m = path.match(/\/(live|daily)\/game\/(\d{4,})(?:\/|$)/);
    if (m) return { site: 'chess.com', kind: m[1], id: m[2] };
    m = path.match(/\/game\/(\d{4,})(?:\/|$)/);
    if (m) return { site: 'chess.com', kind: null, id: m[1] };
    return { site: 'chess.com', kind: null, id: null };
  }

  if (host === 'lichess.org') {
    const m = url.pathname.match(/^\/([A-Za-z0-9]{8})([A-Za-z0-9]{4})?(?:\/(white|black))?\/?$/);
    if (m && !LICHESS_WORDS.has(m[1].toLowerCase())) {
      return { site: 'lichess.org', id: m[1], side: m[3] ? m[3][0] : null, ownGame: Boolean(m[2]) };
    }
    return { site: 'lichess.org', id: null };
  }
  return { site: null };
}

const sameName = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

function isoDate(pgnDate) {
  const m = typeof pgnDate === 'string' && pgnDate.match(/^(\d{4})\.(\d{2})\.(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function describeTimeControl(text, timeClass) {
  const tc = parseTimeControl(text);
  if (tc) {
    const minutes = tc.base / 60;
    const base = Number.isInteger(minutes) ? `${minutes}` : tc.base < 60 ? `${tc.base}s` : `${Math.round(minutes * 10) / 10}`;
    return `${base}+${tc.increment}`;
  }
  const daily = typeof text === 'string' && text.match(/^1\/(\d+)$/);
  if (daily) {
    const days = Number(daily[1]) / 86400;
    return days >= 1 ? `${days} day${days === 1 ? '' : 's'} per move` : 'daily';
  }
  return timeClass || '';
}

// ------------------------------------------------------------------ Chess.com

/** One game object from the public API -> our plain game. */
export function gameFromChessComApi(apiGame) {
  if (!apiGame || typeof apiGame.pgn !== 'string' || !apiGame.pgn.trim()) {
    throw new GameError('no-moves', 'The public record of this game has no move list (some variants do not).');
  }
  const parsed = parsePgn(apiGame.pgn);
  if (!parsed.moves.length) throw new GameError('no-moves', 'This game has no moves.');
  const h = parsed.headers;
  const timeControlText = apiGame.time_control || h.TimeControl || '';
  return {
    site: 'chess.com',
    source: 'public-api',
    url: apiGame.url || h.Link || null,
    white: { name: (apiGame.white && apiGame.white.username) || h.White || 'White', rating: (apiGame.white && apiGame.white.rating) || Number(h.WhiteElo) || null },
    black: { name: (apiGame.black && apiGame.black.username) || h.Black || 'Black', rating: (apiGame.black && apiGame.black.rating) || Number(h.BlackElo) || null },
    result: parsed.result && parsed.result !== '*' ? parsed.result : null,
    resultText: h.Termination || null,
    date: isoDate(h.EndDate) || isoDate(h.UTCDate) || isoDate(h.Date),
    timeControl: parseTimeControl(timeControlText),
    timeControlText: describeTimeControl(timeControlText, apiGame.time_class),
    timeClass: apiGame.time_class || null,
    variant: apiGame.rules && apiGame.rules !== 'chess' ? apiGame.rules : null,
    firstMoveFree: false,
    moves: parsed.moves,
  };
}

/** The moves the finished-game page shows -> our plain game (used while the public API is behind). */
export function gameFromChessComPage(page, id) {
  const raw = Array.isArray(page.moves) ? page.moves : [];
  if (!page.finished || !raw.length) return null;
  const bottomIsBlack = page.flipped === true;
  const whiteName = (bottomIsBlack ? page.top : page.bottom) || 'White';
  const blackName = (bottomIsBlack ? page.bottom : page.top) || 'Black';
  const times = Array.isArray(page.times) && page.times.length === raw.length ? page.times : null;
  let color = raw[0].color === 'b' ? 'b' : 'w';
  const moves = raw.map((m, i) => {
    const c = m.color || color;
    color = c === 'w' ? 'b' : 'w';
    const move = { san: m.san, color: c, clock: null };
    if (times) move.spent = i === 0 ? 0 : times[i];
    return move;
  });
  return {
    site: 'chess.com',
    source: 'page',
    url: page.href || null,
    white: { name: whiteName, rating: null },
    black: { name: blackName, rating: null },
    result: page.resultText || null,
    resultText: null,
    date: null,
    timeControl: null,
    timeControlText: '',
    timeClass: id && id.kind ? id.kind : null,
    variant: null,
    firstMoveFree: false,
    moves,
  };
}

function monthsToTry(now) {
  const d = new Date(now);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth(); // 0-based
  const prev = new Date(Date.UTC(y, m - 1, 1));
  const two = (v) => String(v).padStart(2, '0');
  return [
    { year: y, month: two(m + 1) },
    { year: prev.getUTCFullYear(), month: two(prev.getUTCMonth() + 1) },
  ];
}

function matchesGame(apiGame, id) {
  if (!apiGame || typeof apiGame.url !== 'string') return false;
  if (apiGame.uuid && sameName(apiGame.uuid, id.id)) return true;
  if (id.kind) return apiGame.url.endsWith(`/game/${id.kind}/${id.id}`);
  return apiGame.url.endsWith(`/${id.id}`);
}

export function publicApiUrl(username, year, month) {
  return `https://api.chess.com/pub/player/${encodeURIComponent(String(username).toLowerCase())}/games/${year}/${month}`;
}

/**
 * Look for one finished game in the public API.
 * Requests go one after another, never side by side (the API asks for that).
 * Returns { game: apiGame | null, tried: [{ url, status, games }] }.
 */
export async function findInPublicApi(id, usernames, env) {
  const { fetchJson, now = Date.now() } = env;
  const [thisMonth, lastMonth] = monthsToTry(now);
  const tried = [];
  const names = usernames.filter(Boolean).filter((n, i, all) => all.findIndex((x) => sameName(x, n)) === i);
  // The freshest month for each player first (each address is cached on its own), last month at the end.
  const plan = [
    ...names.map((name) => ({ name, when: thisMonth })),
    ...names.slice(0, 1).map((name) => ({ name, when: lastMonth })),
  ];
  const unknown = new Set();
  for (const step of plan) {
    if (unknown.has(step.name.toLowerCase())) continue;
    const url = publicApiUrl(step.name, step.when.year, step.when.month);
    let res;
    try {
      res = await fetchJson(url);
    } catch (error) {
      tried.push({ url, status: 'network error' });
      throw new GameError('network', 'I could not reach Chess.com\'s public API.', { tried, cause: String(error) });
    }
    const games = res.json && Array.isArray(res.json.games) ? res.json.games : [];
    tried.push({ url, status: res.status, games: games.length });
    if (res.status === 429) throw new GameError('busy', 'Chess.com\'s public API asks us to slow down. Please try again in a minute.', { tried });
    if (res.status === 404 || res.status === 410) { unknown.add(step.name.toLowerCase()); continue; }
    if (res.status !== 200 || !res.json) {
      // For example a 403 from a security wall, or a server error. Never mistake this for "no such game".
      throw new GameError('refused', `Chess.com's public API did not answer properly (error ${res.status}). Please try again in a little while.`, { tried });
    }
    const game = games.find((g) => matchesGame(g, id));
    if (game) return { game, tried };
  }
  return { game: null, tried };
}

/**
 * Chess.com: page facts in, game out.
 * page: what readGamePage() returned. id: from identifyPage(). env: { fetchJson, now, rememberedName }.
 */
export async function loadChessComGame(page, id, env) {
  if (!id || !id.id) {
    throw new GameError('no-game', 'Open a finished game on Chess.com, then click the icon again.');
  }
  const fromPage = gameFromChessComPage(page, id);
  const info = { tried: [], names: [] };

  if (id.kind === 'computer') {
    // Games against the computer are not in the public API. The page is all there is.
    if (fromPage) return finishChessCom(fromPage, page, info);
    throw new GameError('not-ready', 'I can only hear games against the computer once the page shows the final result.', info);
  }

  // The players beside the board first; then a name you typed in; then other names seen on the page.
  const names = [page.bottom, page.top, env.rememberedName, ...(page.candidates || [])]
    .filter((n) => typeof n === 'string' && /^[A-Za-z0-9_-]{2,30}$/.test(n))
    .filter((n, i, all) => all.findIndex((x) => sameName(x, n)) === i)
    .slice(0, 3);
  info.names = names;

  if (!names.length) {
    if (fromPage) return finishChessCom(fromPage, page, info);
    throw new GameError('need-name', 'I could not read the player names from this page.', info);
  }

  let found;
  try {
    found = await findInPublicApi(id, names, env);
  } catch (error) {
    // The public API could not be reached. If the page itself shows the finished game, play that for now.
    if (!(error instanceof GameError) || !fromPage) throw error;
    info.tried = (error.details && error.details.tried) || [];
    info.apiProblem = error.message;
    const game = finishChessCom(fromPage, page, info);
    game.waitingForPublicApi = true;
    return game;
  }
  info.tried = found.tried;
  if (found.game) return finishChessCom(gameFromChessComApi(found.game), page, info);

  if (fromPage) {
    const game = finishChessCom(fromPage, page, info);
    game.waitingForPublicApi = true;
    return game;
  }
  throw new GameError(
    'not-ready',
    page.finished === false && page.diag && page.diag.list
      ? 'This game is not finished yet, or its record has not reached Chess.com\'s public API.'
      : 'This game is not in Chess.com\'s public API yet.',
    info,
  );
}

function finishChessCom(game, page, info) {
  // "Me" is the player at the bottom of the board.
  let me = null;
  if (page.bottom && sameName(page.bottom, game.white.name)) me = 'w';
  else if (page.bottom && sameName(page.bottom, game.black.name)) me = 'b';
  else if (page.flipped === true) me = 'b';
  else if (page.flipped === false) me = 'w';
  game.me = me || 'w';
  game.meKnown = Boolean(me);
  game.info = info;
  return game;
}

// ------------------------------------------------------------------ Lichess

export function lichessExportUrl(gameId) {
  // evals=false: we never ask for engine data.
  return `https://lichess.org/game/export/${encodeURIComponent(gameId)}?clocks=true&evals=false&accuracy=false&division=false&opening=false&literate=false`;
}

function lichessPlayer(p) {
  if (p && p.user && p.user.name) return { name: p.user.name, id: p.user.id || p.user.name.toLowerCase(), rating: p.rating || null };
  if (p && Number.isFinite(p.aiLevel)) return { name: `Lichess AI level ${p.aiLevel}`, id: null, rating: null };
  if (p && p.name) return { name: p.name, id: null, rating: p.rating || null };
  return { name: 'Anonymous', id: null, rating: p && p.rating ? p.rating : null };
}

/** The JSON answer of the Lichess export -> our plain game. Throws 'in-progress' while it is being played. */
export function gameFromLichessExport(json) {
  if (!json || typeof json !== 'object' || !json.id) throw new GameError('not-found', 'Lichess has no game at this address.');
  if (json.status === 'created' || json.status === 'started') {
    // The game is still being played: we stop here and keep nothing.
    throw new GameError('in-progress', 'This game is still being played.');
  }
  const sans = typeof json.moves === 'string' ? json.moves.split(/\s+/).filter(Boolean) : [];
  if (!sans.length) throw new GameError('no-moves', 'This game ended before any move was played.');

  let color = 'w';
  if (typeof json.initialFen === 'string' && json.initialFen.trim().split(/\s+/)[1] === 'b') color = 'b';
  const clocks = Array.isArray(json.clocks) ? json.clocks : [];
  const moves = sans.map((san, i) => {
    const move = { san, color, clock: Number.isFinite(clocks[i]) ? clocks[i] / 100 : null };
    color = color === 'w' ? 'b' : 'w';
    return move;
  });

  const white = lichessPlayer(json.players && json.players.white);
  const black = lichessPlayer(json.players && json.players.black);
  const unfinished = ['aborted', 'noStart', 'unknownFinish', 'cheat'].includes(json.status);
  const result = json.winner === 'white' ? '1-0' : json.winner === 'black' ? '0-1' : unfinished ? null : '1/2-1/2';
  const clock = json.clock && Number.isFinite(json.clock.initial) ? { base: json.clock.initial, increment: json.clock.increment || 0 } : null;
  const statusWords = {
    mate: 'checkmate', resign: 'resignation', stalemate: 'stalemate', timeout: 'a player left',
    draw: 'draw', outoftime: 'time ran out', cheat: 'ended by Lichess', variantEnd: 'variant ending',
    noStart: 'a player did not start', aborted: 'aborted', unknownFinish: 'finished',
  };
  return {
    site: 'lichess.org',
    source: 'lichess-export',
    url: `https://lichess.org/${json.id}`,
    white,
    black,
    result,
    resultText: statusWords[json.status] || null,
    date: Number.isFinite(json.createdAt) ? new Date(json.createdAt).toISOString().slice(0, 10) : null,
    timeControl: clock,
    timeControlText: clock ? describeTimeControl(`${clock.base}+${clock.increment}`, json.speed)
      : json.daysPerTurn ? `${json.daysPerTurn} day${json.daysPerTurn === 1 ? '' : 's'} per move` : (json.speed || ''),
    timeClass: json.speed || null,
    variant: json.variant && json.variant !== 'standard' ? json.variant : null,
    firstMoveFree: true,
    moves,
  };
}

/** Lichess: page facts in, game out. env: { fetchJson } */
export async function loadLichessGame(page, id, env) {
  if (!id || !id.id) throw new GameError('no-game', 'Open a finished game on Lichess, then click the icon again.');
  const url = lichessExportUrl(id.id);
  let res;
  try {
    res = await env.fetchJson(url, { headers: { Accept: 'application/json' } });
  } catch (error) {
    throw new GameError('network', 'I could not reach Lichess.', { tried: [{ url, status: 'network error' }], cause: String(error) });
  }
  const info = { tried: [{ url, status: res.status }], names: [] };
  if (res.status === 404) throw new GameError('not-found', 'Lichess has no game at this address.', info);
  if (res.status === 429) throw new GameError('busy', 'Lichess asks us to slow down. Please try again in a minute.', info);
  if (res.status !== 200 || !res.json) throw new GameError('network', `Lichess answered with an error (${res.status}).`, info);

  let game;
  try {
    game = gameFromLichessExport(res.json);
  } catch (error) {
    if (error instanceof GameError) error.details = info;
    throw error;
  }

  // Who am I? The signed-in name, else the side in the address, else how the board is turned.
  let me = null;
  const user = page && page.user;
  if (user && game.white.id && sameName(user, game.white.id)) me = 'w';
  else if (user && game.black.id && sameName(user, game.black.id)) me = 'b';
  else if (id.side) me = id.side;
  else if (page && (page.orientation === 'w' || page.orientation === 'b')) me = page.orientation;
  game.me = me || 'w';
  game.meKnown = Boolean(me);
  game.info = info;
  return game;
}
