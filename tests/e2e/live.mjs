// A check against the REAL public sources, from inside a real Chromium:
//   - Chess.com public API  https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}
//   - Lichess game export   https://lichess.org/game/export/{gameId}?clocks=true
// Both are documented and meant for programs. The chess PAGES are still pretend pages:
// no real Chess.com or Lichess page is loaded (their terms do not allow automated visits).
//
//   node tests/e2e/live.mjs --chesscom <game address> <bottom name> <top name> --lichess <gameId>

import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { lichessGamePage } from './mock-pages.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const out = path.join(here, '.out');
mkdirSync(out, { recursive: true });

const args = process.argv.slice(2);
const at = (flag) => args.indexOf(flag);
const chesscom = at('--chesscom') >= 0 ? { address: args[at('--chesscom') + 1], bottom: args[at('--chesscom') + 2], top: args[at('--chesscom') + 3] } : null;
const lichess = at('--lichess') >= 0 ? { id: args[at('--lichess') + 1] } : null;

const ext = path.join(out, 'extension-live');
cpSync(path.join(root, 'extension'), ext, { recursive: true });
const manifest = JSON.parse(readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['https://www.chess.com/*', 'https://lichess.org/*'];
writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2));
const extensionId = createHash('sha256').update(ext).digest('hex').slice(0, 32)
  .split('').map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16))).join('');
const popupUrl = (tabId) => `chrome-extension://${extensionId}/popup/popup.html${tabId === undefined ? '' : `?tab=${tabId}`}`;

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const context = await chromium.launchPersistentContext(path.join(os.tmpdir(), `chess-music-live-${process.pid}`), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 360, height: 600 },
  deviceScaleFactor: 2,
  ...(proxy ? { proxy: { server: proxy } } : {}),
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});

const pretend = new Map();
const seen = [];
await context.route(/^https?:\/\//, async (route) => {
  const url = route.request().url();
  if (pretend.has(url)) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: pretend.get(url) });
  const real = /^https:\/\/api\.chess\.com\/pub\/player\/[a-z0-9_-]+\/games\/\d{4}\/\d{2}$/.test(url)
    || /^https:\/\/lichess\.org\/game\/export\/[A-Za-z0-9]{8}\?/.test(url);
  if (!real) return route.abort();
  return route.continue(); // the browser itself asks, exactly as it would on your computer
});
context.on('response', async (response) => {
  const url = response.url();
  if (!/^https:\/\/(api\.chess\.com|lichess\.org\/game\/export)/.test(url)) return;
  const headers = response.headers();
  seen.push({ url, status: response.status(), cors: headers['access-control-allow-origin'], mitigated: headers['cf-mitigated'] || '-', agent: await response.request().headerValue('user-agent') });
});

async function open(address, html) {
  pretend.set(address, html);
  const tab = await context.newPage();
  await tab.goto(address);
  const popup = await context.newPage();
  popup.on('console', (m) => { if (m.type() === 'error') console.log('   [player console]', m.text()); });
  await popup.goto(popupUrl());
  const tabId = await popup.evaluate(async (wanted) => (await chrome.tabs.query({})).find((t) => t.url === wanted)?.id ?? null, address);
  const started = Date.now();
  await popup.goto(popupUrl(tabId));
  await popup.waitForFunction(() => document.getElementById('view-loading').hidden, null, { timeout: 60000 });
  return { tab, popup, ms: Date.now() - started };
}

const read = (page, id) => page.locator(`#${id}`).innerText();
let failed = false;

if (chesscom) {
  const page = `<!doctype html><title>Chess: pretend page</title>
    <div id="board-layout-player-top" class="player-component player-top"><a class="user-username-component" data-test-element="user-tagline-username">${chesscom.top}</a></div>
    <wc-chess-board class="board" id="board-single"></wc-chess-board>
    <div id="board-layout-player-bottom" class="player-component player-bottom"><a class="user-username-component" data-test-element="user-tagline-username">${chesscom.bottom}</a></div>`;
  const { popup, ms } = await open(chesscom.address, page);
  const shown = !(await popup.locator('#view-player').isHidden());
  console.log(`chess.com public API: player ${shown ? 'opened' : 'did NOT open'} after ${ms} ms`);
  if (shown) {
    console.log(`   ${await read(popup, 'white-name')} vs ${await read(popup, 'black-name')}  ${await read(popup, 'result')}  |  ${await read(popup, 'facts')}`);
    console.log(`   ${await read(popup, 'rhythm')}  |  ${await read(popup, 'me-text')}`);
    await popup.waitForTimeout(1500);
    await popup.screenshot({ path: path.join(out, 'live-chesscom.png') });
  } else {
    failed = true;
    console.log(`   message: ${await read(popup, 'message-title')} / ${await read(popup, 'message-body')}`);
    await popup.locator('#about-toggle').click();
    console.log((await read(popup, 'details')).split('--- for the maker ---')[0]);
  }
  await popup.close();
}

if (lichess) {
  const { popup, ms } = await open(`https://lichess.org/${lichess.id}`, lichessGamePage({}));
  const shown = !(await popup.locator('#view-player').isHidden());
  console.log(`lichess export: player ${shown ? 'opened' : 'did NOT open'} after ${ms} ms`);
  if (shown) {
    console.log(`   ${await read(popup, 'white-name')} vs ${await read(popup, 'black-name')}  ${await read(popup, 'result')}  |  ${await read(popup, 'facts')}`);
    console.log(`   ${await read(popup, 'rhythm')}`);
    await popup.waitForTimeout(1500);
    await popup.screenshot({ path: path.join(out, 'live-lichess.png') });
  } else {
    failed = true;
    console.log(`   message: ${await read(popup, 'message-title')} / ${await read(popup, 'message-body')}`);
  }
  await popup.close();
}

for (const s of seen) console.log(`asked ${s.url.replace(/\?.*/, '?…')} -> ${s.status}, cross-origin header: ${s.cors}, cloudflare: ${s.mitigated}\n      as: ${s.agent}`);
await context.close();
process.exit(failed ? 1 : 0);
