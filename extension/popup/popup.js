// The small player that opens when you click the Chess Music icon.

import { readGamePage } from '../src/page-reader.js';
import { identifyPage, loadChessComGame, lookAgainChessCom, loadLichessGame, GameError } from '../src/sources.js';
import { buildSong, formatClock } from '../src/song.js';
import { SongPlayer } from '../src/synth.js';
import { buildMidiSet } from '../src/midi.js';
import { makeMp3 } from '../src/mp3.js';
import { FILE_NOTES, FILES } from '../src/notes.js';
import { setupCredit } from './credit.js';

const VERSION = chrome.runtime.getManifest().version;
const $ = (id) => document.getElementById(id);

/**
 * A game that has just ended needs a few seconds to reach Chess.com's public record.
 * If the first look comes too early, we wait this long and look once more.
 * (The automatic tests shorten it with "?patience=".)
 */
const PATIENCE = Number(new URLSearchParams(location.search).get('patience') ?? 6000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const GOLD = '#ffcf6b';
const VIOLET = '#b89cff';
const colorOf = (side) => (side === 'b' ? VIOLET : GOLD);

/** Small things remembered on this computer only (never sent anywhere). */
const memory = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(`chess-music.${key}`); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`chess-music.${key}`, JSON.stringify(value)); } catch { /* storage may be full or off */ }
  },
};

const state = {
  tab: null,
  id: null,
  page: null,
  game: null,
  song: null,
  player: null,
  me: 'w',
  length: [30, 60, 120].includes(memory.get('length')) ? memory.get('length') : 60,
  details: { version: VERSION },
  raf: 0,
  loads: 0, // counts page loads of the player, so late answers for an old view are dropped
};

// ------------------------------------------------------------ views

function show(view) {
  for (const id of ['view-loading', 'view-message', 'view-player']) $(id).hidden = id !== view;
}

function showMessage({ title, body, retry = false, askName = false }) {
  $('message-title').textContent = title;
  $('message-body').textContent = body;
  $('retry').hidden = !retry;
  $('name-form').hidden = !askName;
  if (askName) $('name-input').value = memory.get('chesscom-name', '') || '';
  show('view-message');
  if (askName) $('name-input').focus();
}

const MESSAGES = {
  elsewhere: {
    title: 'No game here yet',
    body: 'Open a finished game on Chess.com or Lichess.\nThen click this icon again.',
  },
  'no-game': {
    title: 'This page is not one game',
    body: 'Open a single finished game, then click this icon again.',
  },
  'in-progress': {
    title: 'This game is still being played',
    body: 'Chess Music only listens to finished games.\nCome back when it is over.',
  },
  'not-ready': {
    title: 'Not finished, or not published yet',
    body: 'Chess Music only listens to finished games. If this one has just ended, the public record may need a moment to catch up.',
    retry: true,
  },
  'need-name': {
    title: 'Whose game is this?',
    body: 'I could not read the player names on this page. Type the Chess.com username of one of the two players, and I will look in the public record.',
    askName: true,
  },
  'no-moves': { title: 'No moves to play' },
  'not-found': { title: 'No game at this address' },
  busy: { title: 'One moment', retry: true },
  refused: { title: 'The public record did not answer', retry: true },
  network: { title: 'I could not get the game', retry: true },
  blocked: {
    title: 'I cannot read this page',
    body: 'Chrome did not let me look at this tab. Reload the page, then click this icon again.',
    retry: true,
  },
};

// ------------------------------------------------------------ getting the game

async function currentTab() {
  const wanted = new URLSearchParams(location.search).get('tab');
  if (wanted) return chrome.tabs.get(Number(wanted)); // used by the automatic tests
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function readPage(tabId) {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func: readGamePage });
  return injection ? injection.result : null;
}

/** Plain, anonymous requests: no cookies, nothing about you. */
async function fetchJson(url, init = {}) {
  const response = await fetch(url, { ...init, credentials: 'omit' });
  let json = null;
  try { json = await response.json(); } catch { /* not JSON */ }
  return { status: response.status, json };
}

const cacheKey = (id) => `${id.site}:${id.kind || ''}:${id.id}`;

function cachedGame(id) {
  const all = memory.get('games', {});
  return all && all[cacheKey(id)] ? all[cacheKey(id)].game : null;
}

function rememberGame(id, game) {
  if (game.source === 'page') return; // may still get better; ask again next time
  const all = memory.get('games', {}) || {};
  all[cacheKey(id)] = { savedAt: Date.now(), game };
  const keys = Object.keys(all).sort((a, b) => all[b].savedAt - all[a].savedAt);
  for (const key of keys.slice(6)) delete all[key];
  memory.set('games', all);
}

async function load({ fresh = false } = {}) {
  const turn = ++state.loads;
  $('loading-text').textContent = 'Listening for your game…';
  show('view-loading');
  stopPlayer();
  try {
    state.tab = await currentTab();
    const href = state.tab && state.tab.url ? state.tab.url : '';
    state.id = identifyPage(href);
    state.details = { version: VERSION, site: state.id.site, kind: state.id.kind || null, gameNumber: state.id.id || null };

    if (!state.id.site) return showMessage(MESSAGES.elsewhere);
    if (!state.id.id) return showMessage(MESSAGES['no-game']);

    if (!fresh) {
      const kept = cachedGame(state.id);
      if (kept) { state.details.from = 'remembered on this computer'; return showPlayer(kept); }
    }

    try {
      state.page = await readPage(state.tab.id);
    } catch (error) {
      // Lichess needs only the address. For Chess.com we can still ask for a username.
      state.page = null;
      state.details.pageError = String((error && error.message) || error);
    }
    state.details.page = state.page;
    writeDetails();

    const env = { fetchJson, now: Date.now(), rememberedName: memory.get('chesscom-name', null) };
    let game;
    if (state.id.site === 'lichess.org') {
      game = await loadLichessGame(state.page || {}, state.id, env);
    } else {
      try {
        game = await loadChessComGame(state.page || {}, state.id, env);
      } catch (error) {
        // Too early? Wait a few seconds and look once more, in the other player's record.
        const again = error instanceof GameError && error.code === 'not-ready' && error.details && error.details.lookAgain;
        if (!again) throw error;
        $('loading-text').textContent = 'A game that has just ended needs a few seconds to reach the public record. Looking once more…';
        await sleep(PATIENCE);
        if (turn !== state.loads) return undefined;
        let second = null;
        try { second = await lookAgainChessCom(state.page || {}, state.id, again.name, env); } catch { /* keep the first answer */ }
        if (!second) throw error;
        second.info.tried = [...(error.details.tried || []), ...second.info.tried];
        game = second;
      }
    }
    if (turn !== state.loads) return undefined;
    rememberGame(state.id, game);
    return showPlayer(game);
  } catch (error) {
    if (turn !== state.loads) return undefined;
    if (error instanceof GameError) {
      state.details.problem = { code: error.code, message: error.message, ...error.details };
      writeDetails();
      const base = MESSAGES[error.code] || { title: 'Something went wrong', retry: true };
      // On Chess.com a wrong name can be the reason: let the name be typed in.
      const askName = base.askName || (error.code === 'not-found' && state.id.site === 'chess.com' && error.details.verdict !== 'older');
      return showMessage({ ...base, body: base.body || error.message, askName });
    }
    state.details.problem = { message: String((error && error.message) || error) };
    writeDetails();
    return showMessage({ title: 'Something went wrong', body: String((error && error.message) || error), retry: true });
  }
}

// ------------------------------------------------------------ the player

function stopPlayer() {
  cancelAnimationFrame(state.raf);
  if (state.player) { state.player.dispose(); state.player = null; }
}

function sideName(game, side) {
  return side === 'b' ? game.black.name : game.white.name;
}

function niceDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

const VARIANTS = {
  chess960: 'Chess960', oddschess: 'Odds chess', kingofthehill: 'King of the Hill', threecheck: 'Three-check',
  crazyhouse: 'Crazyhouse', bughouse: 'Bughouse', antichess: 'Antichess', atomic: 'Atomic', horde: 'Horde',
  racingkings: 'Racing Kings', fromposition: 'From a set position',
};
const niceVariant = (variant) => VARIANTS[String(variant).toLowerCase()] || String(variant);

function niceSpan(seconds) {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  if (s < 86400 * 2) return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
  return `${Math.round(s / 86400)} days`;
}

function showPlayer(game) {
  state.game = game;
  state.me = game.me === 'b' ? 'b' : 'w';

  $('white-name').textContent = game.white.name;
  $('black-name').textContent = game.black.name;
  $('white-name').title = game.white.name;
  $('black-name').title = game.black.name;
  $('white-rating').textContent = game.white.rating ? String(game.white.rating) : '';
  $('black-rating').textContent = game.black.rating ? String(game.black.rating) : '';
  $('result').textContent = game.result ? game.result.replace('1/2-1/2', '½–½').replace('-', '–') : '';
  const fullMoves = Math.ceil(game.moves.length / 2);
  const speed = game.timeClass && game.timeClass !== 'live' ? game.timeClass[0].toUpperCase() + game.timeClass.slice(1) : '';
  const tc = game.timeControlText && game.timeControlText.toLowerCase() !== (game.timeClass || '').toLowerCase() ? game.timeControlText : '';
  $('facts').textContent = [
    [speed, tc].filter(Boolean).join(' '),
    game.variant ? niceVariant(game.variant) : '',
    niceDate(game.date),
    `${fullMoves} move${fullMoves === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' · ');

  for (const button of document.querySelectorAll('.length button')) {
    button.setAttribute('aria-checked', String(Number(button.dataset.length) === state.length));
  }

  setSong(buildSong(game, { secondsPer40Moves: state.length }), false);
  updateMe();

  const notice = $('notice');
  if (game.waitingForPublicApi) {
    notice.hidden = false;
    notice.textContent = game.info && game.info.apiProblem
      ? 'Playing from the page for now, because I could not reach Chess.com\'s public record. '
      : 'Playing from the page for now. The exact clock times come once Chess.com\'s public record has this game. ';
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'link';
    again.textContent = 'Look again';
    again.addEventListener('click', () => load({ fresh: true }));
    notice.appendChild(again);
    if (game.lookAgain) lookAgainQuietly(game);
  } else {
    notice.hidden = true;
  }

  // Remember your Chess.com name on this computer, for pages where it cannot be read.
  if (game.site === 'chess.com' && game.source === 'public-api' && game.meKnown && state.page && state.page.bottom) {
    memory.set('chesscom-name', sideName(game, game.me));
  }

  show('view-player');
  writeDetails();
  startLoop();
  autoplay();
}

/**
 * The page version is already playing. A few seconds later, look once more in the public record.
 * If the exact clock times are there now, offer them. The music is never swapped without a click.
 */
async function lookAgainQuietly(pageGame) {
  const turn = state.loads;
  await sleep(PATIENCE);
  if (turn !== state.loads || state.game !== pageGame) return;
  let better = null;
  try {
    better = await lookAgainChessCom(state.page || {}, state.id, pageGame.lookAgain.name, { fetchJson, now: Date.now() });
  } catch { /* the notice with "Look again" stays */ }
  if (!better || turn !== state.loads || state.game !== pageGame) return;
  rememberGame(state.id, better);
  const notice = $('notice');
  notice.textContent = 'The exact clock times have arrived. ';
  const swap = document.createElement('button');
  swap.type = 'button';
  swap.className = 'link';
  swap.textContent = 'Play the real rhythm';
  swap.addEventListener('click', () => { stopPlayer(); showPlayer(better); });
  notice.appendChild(swap);
}

function setSong(song, keepPlace) {
  const first = !state.player;
  state.song = song;
  let wasPlaying = false;
  if (first) {
    state.player = new SongPlayer(song);
    state.player.onEnded = () => setPlayIcon(false);
  } else {
    wasPlaying = state.player.setSong(song, keepPlace);
  }
  $('time-all').textContent = formatClock(song.duration);
  if (song.even) {
    $('rhythm').textContent = 'No clock times here, so the notes walk in even steps.';
  } else {
    const times = song.speedup >= 10 ? Math.round(song.speedup) : Math.round(song.speedup * 10) / 10;
    $('rhythm').textContent = times >= 1
      ? `The game took ${niceSpan(song.realSpan)}. Here it plays ${times}× faster.`
      : `The game took ${niceSpan(song.realSpan)}. Here it plays ${Math.round((1 / song.speedup) * 10) / 10}× slower.`;
    $('rhythm').title = 'Each note sounds when its move was played. The whole game is squeezed evenly.';
  }
  drawTimeline(true);
  if (wasPlaying) state.player.play().then(setPlayIcon);
}

function setPlayIcon(playing) {
  $('play-shape').setAttribute('d', playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  if (playing) $('play').classList.remove('nudge');
}

async function autoplay() {
  const started = await state.player.play();
  setPlayIcon(started);
  if (!started) $('play').classList.add('nudge'); // the browser wants one click first
}

async function togglePlay() {
  if (!state.player) return;
  if (state.player.playing) { state.player.pause(); setPlayIcon(false); return; }
  setPlayIcon(await state.player.play());
}

function updateMe() {
  const game = state.game;
  const side = state.me === 'b' ? 'Black' : 'White';
  $('me-text').textContent = `${game.meKnown ? 'You played' : 'I guessed you played'} ${side} (${sideName(game, state.me)}).`;
}

// ------------------------------------------------------------ drawing

function fitCanvas(canvas, cssWidth, cssHeight) {
  const ratio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  if (canvas.width !== Math.round(cssWidth * ratio)) canvas.width = Math.round(cssWidth * ratio);
  if (canvas.height !== Math.round(cssHeight * ratio)) canvas.height = Math.round(cssHeight * ratio);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The board: 64 squares that light up as their notes play. Higher on the board is higher in pitch. */
function drawBoard(now) {
  const size = 160;
  const gutter = 13;
  const cell = (size - gutter) / 8;
  const ctx = fitCanvas($('board'), size, size);
  ctx.clearRect(0, 0, size, size);

  // What is each square doing right now?
  const lit = new Map(); // square -> { glow, color }
  const seen = new Map(); // square -> color of the last visitor
  for (const note of state.song.notes) {
    if (note.time > now) break;
    const age = now - note.time;
    seen.set(note.square, note.color);
    const held = age < note.duration ? 0.3 : 0;
    const glow = Math.max(Math.exp(-age / 0.6), held);
    if (glow > 0.02) {
      const before = lit.get(note.square);
      if (!before || glow >= before.glow) lit.set(note.square, { glow, color: note.color });
    }
  }

  for (let rank = 1; rank <= 8; rank++) {
    for (let f = 0; f < 8; f++) {
      const square = `${FILES[f]}${rank}`;
      const x = gutter + f * cell;
      const y = (8 - rank) * cell;
      const dark = (f + rank) % 2 === 1;
      roundRect(ctx, x + 1, y + 1, cell - 2, cell - 2, 3.5);
      ctx.fillStyle = dark ? '#2b2555' : '#201b41';
      ctx.fill();
      const trace = seen.get(square);
      if (trace) { ctx.globalAlpha = 0.16; ctx.fillStyle = colorOf(trace); ctx.fill(); ctx.globalAlpha = 1; }
      const on = lit.get(square);
      if (on) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, 0.12 + on.glow);
        ctx.shadowColor = colorOf(on.color);
        ctx.shadowBlur = 12 * on.glow;
        ctx.fillStyle = colorOf(on.color);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Note names under the files, octaves beside the ranks.
  ctx.font = '600 8.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#8e88b3';
  for (let f = 0; f < 8; f++) ctx.fillText(FILE_NOTES[FILES[f]].name, gutter + f * cell + cell / 2, size - gutter / 2 + 1);
  for (let rank = 1; rank <= 8; rank++) ctx.fillText(String(rank), gutter / 2 - 0.5, (8 - rank) * cell + cell / 2);
}

const TL = { width: 332, height: 44, pad: 7 };
const timelineX = (time) => TL.pad + (state.song.duration > 0 ? time / state.song.duration : 0) * (TL.width - 2 * TL.pad);

/** The whole song at a glance: left to right is time, bottom to top is pitch. */
function drawTimeline() {
  const ctx = fitCanvas($('timeline'), TL.width, TL.height);
  const now = state.player ? state.player.time : 0;
  ctx.clearRect(0, 0, TL.width, TL.height);
  roundRect(ctx, 0, 0, TL.width, TL.height, 9);
  ctx.fillStyle = '#201b41';
  ctx.fill();
  const playhead = timelineX(now);
  ctx.save();
  roundRect(ctx, 0, 0, TL.width, TL.height, 9);
  ctx.clip();
  ctx.fillStyle = 'rgba(246, 241, 231, 0.06)';
  ctx.fillRect(0, 0, playhead, TL.height);
  for (const note of state.song.notes) {
    const x = timelineX(note.time);
    const y = TL.height - TL.pad - ((note.midi - 24) / (119 - 24)) * (TL.height - 2 * TL.pad);
    ctx.globalAlpha = note.time <= now ? 1 : 0.42;
    ctx.fillStyle = colorOf(note.color);
    ctx.beginPath();
    ctx.arc(x, y, 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#f6f1e7';
  ctx.fillRect(playhead - 0.75, 3, 1.5, TL.height - 6);
  ctx.restore();
  $('timeline').setAttribute('aria-valuenow', String(Math.round(state.song.duration > 0 ? (now / state.song.duration) * 100 : 0)));
  $('timeline').setAttribute('aria-valuetext', `${formatClock(now)} of ${formatClock(state.song.duration)}`);
}

function drawNow(now) {
  // The note that sounded last.
  let current = null;
  for (const note of state.song.notes) {
    if (note.time > now) break;
    current = note;
  }
  const name = $('note-name');
  const move = $('note-move');
  if (!current) {
    name.textContent = ' ';
    name.className = 'note';
    move.textContent = `${state.song.notes.length} notes, one for each move`;
    return;
  }
  name.textContent = current.name;
  name.className = `note ${current.color}`;
  const number = current.color === 'w' ? `${current.moveNumber}.` : `${current.moveNumber}…`;
  move.textContent = `${number} ${current.san}  ·  ${sideName(state.game, current.color)}`;
}

function startLoop() {
  cancelAnimationFrame(state.raf);
  const frame = () => {
    if (!state.player || !state.song) return;
    const now = state.player.time;
    $('time-now').textContent = formatClock(now);
    drawBoard(now);
    drawTimeline();
    drawNow(now);
    state.raf = requestAnimationFrame(frame);
  };
  frame();
}

// ------------------------------------------------------------ downloads

function safeName(text) {
  return String(text).replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'player';
}

function baseFileName() {
  const g = state.game;
  return ['Chess Music', `${safeName(g.white.name)} vs ${safeName(g.black.name)}`, g.date || ''].filter(Boolean).join(' - ');
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

async function saveMp3() {
  const button = $('save-mp3');
  const label = button.querySelector('.label');
  if (button.disabled) return;
  button.disabled = true;
  button.classList.add('working');
  label.textContent = 'Making your MP3…';
  try {
    const g = state.game;
    const blob = await makeMp3(state.song, {
      title: `${g.white.name} vs ${g.black.name}`,
      artist: `${g.white.name} & ${g.black.name}`,
      album: 'Chess Music',
      year: g.date ? g.date.slice(0, 4) : '',
      comment: [g.result, niceDate(g.date), g.url].filter(Boolean).join(' · '),
    }, (p) => { $('mp3-bar').style.width = `${Math.round(p * 100)}%`; });
    saveBlob(blob, `${baseFileName()}.mp3`);
    label.textContent = 'Saved. Download again (MP3)';
  } catch (error) {
    label.textContent = 'That did not work. Try again (MP3)';
    state.details.mp3Problem = String((error && error.message) || error);
    writeDetails();
  } finally {
    button.disabled = false;
    button.classList.remove('working');
    $('mp3-bar').style.width = '0';
  }
}

function saveMidi(which) {
  const set = buildMidiSet(state.song, state.game, state.me);
  const other = state.me === 'w' ? 'b' : 'w';
  const names = {
    mine: `${baseFileName()} - my moves (${safeName(sideName(state.game, state.me))}).mid`,
    opponent: `${baseFileName()} - opponent (${safeName(sideName(state.game, other))}).mid`,
    both: `${baseFileName()} - both.mid`,
  };
  saveBlob(new Blob([set[which]], { type: 'audio/midi' }), names[which]);
}

// ------------------------------------------------------------ about / details

function writeDetails() {
  const d = state.details;
  const lines = [`Chess Music ${VERSION}`];
  if (d.site) lines.push(`Page: ${d.site}${d.kind ? ` · ${d.kind} game` : ''}${d.gameNumber ? ` · ${d.gameNumber}` : ''}`);
  const g = state.game;
  if (g) {
    const from = { 'public-api': 'Chess.com public API', page: 'the finished-game page itself', 'lichess-export': 'Lichess game export' }[g.source] || g.source;
    lines.push(`Moves from: ${from}${d.from ? ` (${d.from})` : ''}`);
    if (state.song) {
      lines.push(`Notes: ${state.song.notes.length} · clock times: ${state.song.even ? 'no (even steps)' : 'yes'}`);
      if (!state.song.even) lines.push(`Real game ${formatClock(state.song.realSpan)} -> song ${formatClock(state.song.duration)}`);
    }
  }
  const info = (g && g.info) || d.problem || {};
  for (const t of info.tried || []) lines.push(`Asked: ${t.url} -> ${t.status}${Number.isFinite(t.games) ? ` (${t.games} games)` : ''}`);
  if (info.apiProblem) lines.push(`Public API problem: ${info.apiProblem}`);
  if (d.problem) lines.push(`Problem: ${d.problem.code || ''} ${d.problem.message || ''}`.trim());
  const p = d.page;
  if (p && p.site === 'chess.com') {
    lines.push(`Names beside the board: bottom ${p.bottom ? `"${p.bottom}"` : 'not found'}, top ${p.top ? `"${p.top}"` : 'not found'}`);
    lines.push(`Board turned: ${p.flipped === null || p.flipped === undefined ? 'unknown' : p.flipped ? 'yes' : 'no'}`);
    lines.push(`Page shows a final result: ${p.finished ? `yes (${p.resultText || '?'})` : 'no'}`);
    if (p.finished) lines.push(`Moves on the page: ${p.moves ? p.moves.length : 0} · move times on the page: ${p.times ? p.times.length : 0}`);
  }
  if (p && p.error) lines.push(`Page reader problem: ${p.error}`);
  if (d.pageError) lines.push(`Chrome did not let me read the page: ${d.pageError}`);
  if (p && p.site === 'lichess.org') lines.push(`Signed in on the page: ${p.user ? 'yes' : 'no'} · board seen from: ${p.orientation || 'unknown'}`);
  lines.push('', '--- for the maker ---', JSON.stringify({ ...d, song: state.song ? { notes: state.song.notes.length, even: state.song.even, duration: state.song.duration } : null }, null, 1));
  $('details').textContent = lines.join('\n');
}

// ------------------------------------------------------------ wiring

$('play').addEventListener('click', togglePlay);
$('retry').addEventListener('click', () => load({ fresh: true }));
$('name-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = $('name-input').value.trim();
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(name)) { $('name-input').focus(); return; }
  memory.set('chesscom-name', name);
  load({ fresh: true });
});

for (const button of document.querySelectorAll('.length button')) {
  button.addEventListener('click', () => {
    state.length = Number(button.dataset.length);
    memory.set('length', state.length);
    for (const b of document.querySelectorAll('.length button')) b.setAttribute('aria-checked', String(b === button));
    if (state.game) setSong(buildSong(state.game, { secondsPer40Moves: state.length }), true);
    writeDetails();
  });
}

const timeline = $('timeline');
let drag = null; // while the finger is down: was the song playing?
const seekFromPointer = (event) => {
  const box = timeline.getBoundingClientRect();
  const x = ((event.clientX - box.left) / box.width) * TL.width;
  const fraction = Math.min(1, Math.max(0, (x - TL.pad) / (TL.width - 2 * TL.pad)));
  return state.player.seek(fraction * state.song.duration);
};
timeline.addEventListener('pointerdown', (event) => {
  if (!state.player) return;
  timeline.setPointerCapture(event.pointerId);
  drag = { wasPlaying: state.player.playing };
  state.player.pause(); // quiet while you slide; it picks up again when you let go
  seekFromPointer(event);
});
timeline.addEventListener('pointermove', (event) => { if (drag && state.player) seekFromPointer(event); });
const endDrag = async () => {
  if (!drag || !state.player) { drag = null; return; }
  const resume = drag.wasPlaying;
  drag = null;
  if (resume) setPlayIcon(await state.player.play());
  else setPlayIcon(false);
};
timeline.addEventListener('pointerup', endDrag);
timeline.addEventListener('pointercancel', endDrag);
timeline.addEventListener('keydown', (event) => {
  if (!state.player) return;
  const step = event.key === 'ArrowRight' ? 2 : event.key === 'ArrowLeft' ? -2 : 0;
  if (event.key === 'Home') state.player.seek(0);
  else if (step) state.player.seek(state.player.time + step);
  else return;
  event.preventDefault();
});

document.addEventListener('keydown', (event) => {
  const tag = event.target && event.target.tagName;
  if (event.key === ' ' && tag !== 'BUTTON' && tag !== 'INPUT' && !$('view-player').hidden) { event.preventDefault(); togglePlay(); }
});

$('save-mp3').addEventListener('click', saveMp3);
$('save-mine').addEventListener('click', () => saveMidi('mine'));
$('save-opponent').addEventListener('click', () => saveMidi('opponent'));
$('save-both').addEventListener('click', () => saveMidi('both'));
$('me-switch').addEventListener('click', () => {
  state.me = state.me === 'w' ? 'b' : 'w';
  state.game.me = state.me;
  state.game.meKnown = true;
  if (state.id) rememberGame(state.id, state.game);
  updateMe();
});

$('about-toggle').addEventListener('click', () => {
  const open = $('about').hidden;
  $('about').hidden = !open;
  $('about-toggle').setAttribute('aria-expanded', String(open));
  if (open) writeDetails();
});
$('copy-details').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('details').textContent);
    $('copy-details').textContent = 'Copied';
  } catch {
    $('copy-details').textContent = 'Select the text and copy it by hand';
  }
  setTimeout(() => { $('copy-details').textContent = 'Copy these details'; }, 2500);
});

setupCredit({ mini: $('mini'), button: $('check-me'), links: $('links') });
window.addEventListener('pagehide', stopPlayer);
// The listen-now demo page (tools/make-demo.mjs) switches between example games with this.
window.addEventListener('chess-music-reload', () => load({ fresh: true }));

load();
