// Pretend pages for the automatic tests.
//
// IMPORTANT: these are hand-made stand-ins, written from memory of how a Chess.com
// finished-game page is put together. No real Chess.com or Lichess page is ever
// loaded by the tests (their terms do not allow automated visits), so the tests
// prove the logic, not that the real page still looks like this.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePgn } from '../../extension/src/pgn.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const archive = JSON.parse(readFileSync(path.join(here, '..', 'fixtures', 'chesscom-archive-sample.json'), 'utf8'));
export const lichessFinished = JSON.parse(readFileSync(path.join(here, '..', 'fixtures', 'lichess-export-finished.json'), 'utf8'));
export const lichessInProgress = JSON.parse(readFileSync(path.join(here, '..', 'fixtures', 'lichess-export-in-progress.json'), 'utf8'));

const PIECES = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };

/** A move the way the page shows it: the piece as a little picture, the rest as text. */
function nodeHtml(san, color) {
  const piece = /^[NBRQK]/.test(san) ? san[0] : null;
  const rest = piece ? san.slice(1) : san;
  const figurine = piece ? `<span class="icon-font-chess ${PIECES[piece]}-${color}" data-figurine="${piece}"></span>` : '';
  return `<div class="node ${color}-move main-line-ply" data-node="0-0"><span class="node-highlight-content offset-for-annotation-icon">${figurine}${rest}</span></div>`;
}

function playerHtml(position, name, rating, color) {
  return `<div id="board-layout-player-${position}" class="player-component player-${position}">
    <div class="player-tagline"><div class="user-tagline-component">
      <a class="user-username-component user-username-${color} user-username-link user-tagline-username" data-test-element="user-tagline-username">${name}</a>
      <span class="user-tagline-rating user-tagline-${color}">(${rating})</span>
    </div></div>
    <div class="clock-component clock-${position} clock-${color}"><span data-cy="clock-time">2:13.5</span></div>
  </div>`;
}

/**
 * options: { game (public API object), bottom: 'w'|'b', finished, upTo (number of moves shown),
 *            withTimes, names (false to leave them out), listTag }
 */
export function chessComGamePage(options) {
  const { game, bottom = 'w', finished = true, withTimes = false, names = true, listTag = 'wc-simple-move-list' } = options;
  const parsed = parsePgn(game.pgn);
  const moves = parsed.moves.slice(0, options.upTo ?? parsed.moves.length);
  const rows = [];
  for (let i = 0; i < moves.length; i += 2) {
    const white = moves[i];
    const black = moves[i + 1];
    const times = withTimes
      ? `<div class="move-times-component"><div class="time-white">${(0.4 + (i % 7) * 0.9).toFixed(1)}s</div>${black ? `<div class="time-black">${(0.2 + (i % 5) * 1.3).toFixed(1)}s</div>` : ''}</div>`
      : '';
    rows.push(`<div class="main-line-row move-list-row ${i % 4 ? 'dark-row' : 'light-row'}" data-whole-move-number="${i / 2 + 1}">${i / 2 + 1}.
      ${nodeHtml(white.san, 'white')}${black ? nodeHtml(black.san, 'black') : ''}${times}</div>`);
  }
  const result = finished ? `<div class="main-line-row game-result-row"><span class="game-result">${parsed.result}</span></div>` : '';
  const white = { name: game.white.username, rating: game.white.rating };
  const black = { name: game.black.username, rating: game.black.rating };
  const top = bottom === 'w' ? ['top', black, 'black'] : ['top', white, 'white'];
  const low = bottom === 'w' ? ['bottom', white, 'white'] : ['bottom', black, 'black'];
  const controls = finished
    ? '<div class="game-over-buttons-component"><button>New 3 min</button><button>Rematch</button></div>'
    : '<div class="live-game-buttons-component"><button>Draw</button><button>Resign</button></div>';
  return `<!doctype html><html><head><meta charset="utf-8">
<title>${names ? `Chess: ${white.name} vs ${black.name}` : 'Chess'} - Chess.com</title></head>
<body class="pretend-chesscom">
  <div id="board-layout-main">
    ${names ? playerHtml(top[0], top[1].name, top[1].rating, top[2]) : ''}
    <wc-chess-board class="board${bottom === 'b' ? ' flipped' : ''}" id="board-single"></wc-chess-board>
    ${names ? playerHtml(low[0], low[1].name, low[1].rating, low[2]) : ''}
  </div>
  <div id="board-layout-sidebar" class="sidebar-component">
    <${listTag} class="move-list-component">${rows.join('\n')}${result}</${listTag}>
    ${controls}
  </div>
  <p>Pretend page for tests. Not a real Chess.com page.</p>
</body></html>`;
}

export function lichessGamePage({ user = null, orientation = 'white', clockRunning = false } = {}) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Pretend game • lichess.org</title></head>
<body class="pretend-lichess"${user ? ` data-user="${user}"` : ''}>
  <main class="round"><div class="round__app"><div class="cg-wrap orientation-${orientation} manipulable"></div>
    <div class="rclock rclock-top${clockRunning ? ' running' : ''}"><div class="time">2:13</div></div>
    <div class="rclock rclock-bottom"><div class="time">1:58</div></div></div></main>
  <p>Pretend page for tests. Not a real Lichess page.</p>
</body></html>`;
}

export const plainPage = '<!doctype html><html><head><meta charset="utf-8"><title>Somewhere else</title></head><body><p>Not a chess page.</p></body></html>';
