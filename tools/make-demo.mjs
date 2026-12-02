// Builds a small web page where the player can be heard without installing anything.
// It is the real player (the very files in ./extension), given example games instead of a chess site.
//
//   node tools/make-demo.mjs
//
// Output: dist/demo/page.html   the page body (for publishing as a Claude artifact)
//         dist/demo/index.html  the same, wrapped as a whole page, for looking at it locally
//         dist/demo/popup/*, dist/demo/src/*   copies of the extension files it loads

import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'demo');
mkdirSync(out, { recursive: true });
cpSync(path.join(root, 'extension', 'popup'), path.join(out, 'popup'), { recursive: true });
cpSync(path.join(root, 'extension', 'src'), path.join(out, 'src'), { recursive: true });

const version = JSON.parse(readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8')).version;
const popup = readFileSync(path.join(root, 'extension', 'popup', 'popup.html'), 'utf8');
const player = popup.slice(popup.indexOf('<body>') + 6, popup.indexOf('<script type="module"')).trim();

// Example games: real public game records with made-up player names (the test fixtures).
const archive = JSON.parse(readFileSync(path.join(root, 'tests', 'fixtures', 'chesscom-archive-sample.json'), 'utf8'));
const lichess = JSON.parse(readFileSync(path.join(root, 'tests', 'fixtures', 'lichess-export-finished.json'), 'utf8'));
const samples = {
  blitz: { label: 'A quick blitz game', address: archive.games[0].url, bottom: 'Ben', top: 'Anna', flipped: true },
  slow: { label: 'A blitz game with long thinks', address: `https://lichess.org/${lichess.id}/black`, user: 'jonas' },
  rapid: { label: 'A 15-minute game', address: archive.games[2].url, bottom: 'Eve', top: 'Farid', flipped: false },
};

const page = `<title>Chess Music Player</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="popup/popup.css">
<style>
  /* One look on purpose: this is the extension's own night-blue player, shown as it is. */
  :root { color-scheme: dark; }
  html { background: var(--ground); }
  body {
    width: auto; min-height: 100%; background: var(--ground); color: var(--text);
    padding-block: 28px 40px;
    padding-left: max(16px, env(safe-area-inset-left, 0px));
    padding-right: max(16px, env(safe-area-inset-right, 0px));
  }
  .intro { max-width: 360px; margin: 0 auto 16px; }
  .intro h1 { font-size: 22px; line-height: 1.2; font-weight: 650; text-wrap: balance; }
  .intro p { color: var(--muted); margin-top: 8px; font-size: 14px; line-height: 1.5; }
  .samples { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
  .samples button { font-size: 13px; }
  .samples button[aria-pressed="true"] { border-color: var(--gold); color: var(--gold); }
  .frame { width: 360px; margin: 0 auto; transform-origin: top left; }
  .device {
    width: 360px; border-radius: 16px; overflow: hidden; border: 1px solid var(--line);
    background: linear-gradient(180deg, var(--ground-2), var(--ground) 220px);
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.45);
  }
  .device .keep { display: none; }
  .after { max-width: 360px; margin: 16px auto 0; color: var(--muted); font-size: 13px; line-height: 1.5; }
</style>

<div class="intro">
  <h1>Hear a finished chess game</h1>
  <p>This is the Chess Music player, exactly as it opens in the extension, with three example games. Press play. One note for each move: the file is the note name, the rank is the octave.</p>
  <div class="samples" role="group" aria-label="Example games">
    ${Object.entries(samples).map(([key, s]) => `<button type="button" class="soft" id="sample-${key}" data-sample="${key}" aria-pressed="false">${s.label}</button>`).join('\n    ')}
  </div>
</div>

<div class="frame" id="frame"><div class="device">
${player}
</div></div>

<p class="after">The example games are real game records with made-up names. Saving the song as MP3 or MIDI works in the extension itself, not on this page.</p>

<script>
  // The player expects a browser extension around it. Here we hand it an example game instead.
  (function () {
    var SAMPLES = ${JSON.stringify(samples)};
    var ARCHIVE = ${JSON.stringify({ games: archive.games.slice(0, 4) })};
    var LICHESS = ${JSON.stringify(lichess)};
    var key = (location.hash || '').replace('#', '');
    if (!SAMPLES[key]) key = 'blitz';
    function mark() {
      Array.prototype.forEach.call(document.querySelectorAll('.samples button'), function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.sample === key));
      });
    }
    mark();
    Array.prototype.forEach.call(document.querySelectorAll('.samples button'), function (button) {
      button.addEventListener('click', function () {
        if (button.dataset.sample === key) return;
        key = button.dataset.sample;
        mark();
        try { location.hash = key; } catch (e) { /* the address may be fixed */ }
        window.dispatchEvent(new Event('chess-music-reload'));
      });
    });

    function facts() {
      var sample = SAMPLES[key];
      return sample.address.indexOf('lichess.org') >= 0
        ? { site: 'lichess.org', href: sample.address, user: sample.user, orientation: 'b', diag: {} }
        : { site: 'chess.com', href: sample.address, bottom: sample.bottom, top: sample.top, flipped: sample.flipped, finished: false, candidates: [], diag: {} };
    }
    window.chrome = {
      runtime: { getManifest: function () { return { version: '${version}' }; } },
      tabs: { query: function () { return Promise.resolve([{ id: 1, url: SAMPLES[key].address }]); } },
      scripting: { executeScript: function () { return Promise.resolve([{ result: facts() }]); } },
    };
    var realFetch = window.fetch.bind(window);
    window.fetch = function (url, init) {
      var address = String(url);
      var body = address.indexOf('https://api.chess.com/pub/player/') === 0 ? ARCHIVE
        : address.indexOf('https://lichess.org/game/export/') === 0 ? LICHESS : null;
      if (!body) return realFetch(url, init);
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    };

    // On a narrow phone the 360-pixel player is made a little smaller, as a whole.
    var frame = document.getElementById('frame');
    function fit() {
      var room = document.documentElement.clientWidth - 32;
      var scale = Math.min(1, room / 360);
      frame.style.transform = scale < 1 ? 'scale(' + scale + ')' : '';
      frame.style.width = 360 * scale + 'px';
      frame.style.height = scale < 1 ? frame.firstElementChild.offsetHeight * scale + 'px' : '';
    }
    fit();
    window.addEventListener('resize', fit);
    new ResizeObserver(fit).observe(frame.firstElementChild);
  })();
</script>
<script type="module" src="popup/popup.js"></script>
`;

writeFileSync(path.join(out, 'page.html'), page);
writeFileSync(path.join(out, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style></head><body>\n${page}</body></html>\n`);
console.log('dist/demo/page.html (and index.html for a local look)');
