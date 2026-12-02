// End-to-end tests: the real extension, loaded into a real Chromium.
//
//   node tests/e2e/run.mjs            everything, with a pretend network
//   node tests/e2e/run.mjs --shots    also save screenshots into tests/e2e/.out
//
// What is real here: Chromium, the extension code, sound rendering, MP3 and MIDI files.
// What is pretend: the chess pages and the network answers (see mock-pages.mjs).
// One thing cannot be automated: clicking the toolbar icon. So the test copy of the
// extension gets extra site permissions, and the player is opened as a tab with "?tab=".
// The folder you load into Chrome (./extension) keeps only "activeTab".

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { archive, lichessFinished, lichessInProgress, chessComGamePage, lichessGamePage, plainPage } from './mock-pages.mjs';
import { lichessExportUrl } from '../../extension/src/sources.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { parseMidi } = require('midi-file');

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const out = path.join(here, '.out');
const shots = process.argv.includes('--shots');
mkdirSync(out, { recursive: true });

// ---- a test copy of the extension, with site permissions instead of a toolbar click
const ext = path.join(out, 'extension-under-test');
cpSync(path.join(root, 'extension'), ext, { recursive: true });
const manifest = JSON.parse(readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
assert.deepEqual(manifest.permissions, ['activeTab', 'scripting'], 'the real manifest asks for nothing more than activeTab + scripting');
assert.equal(manifest.host_permissions, undefined, 'the real manifest has no site permissions');
assert.equal(manifest.content_scripts, undefined, 'the real manifest has no content scripts');
assert.equal(manifest.background, undefined, 'the real manifest has no background worker');
manifest.host_permissions = ['https://www.chess.com/*', 'https://lichess.org/*', 'https://example.org/*'];
writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2));

// Chrome names an unpacked extension after its folder path.
const extensionId = createHash('sha256').update(ext).digest('hex').slice(0, 32)
  .split('').map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16))).join('');
const popupUrl = (tabId) => `chrome-extension://${extensionId}/popup/popup.html${tabId === undefined ? '' : `?tab=${tabId}&patience=150`}`;

const results = [];
let context;
const requests = []; // every network address the browser asked for

async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`ok   ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`FAIL ${name}\n     ${String(error && error.stack ? error.stack : error).split('\n').slice(0, 6).join('\n     ')}`);
  }
}

const pages = new Map(); // address -> html
const api = new Map(); // address -> { status, json }
const json = (value, status = 200) => ({ status, json: value });

async function setup() {
  const profile = path.join(os.tmpdir(), `chess-music-e2e-${process.pid}`);
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 360, height: 600 }, // the size of Chrome's small extension window
    deviceScaleFactor: shots ? 2 : 1,
    acceptDownloads: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  // Nothing in these tests may reach the real sites.
  await context.route(/^https?:\/\//, async (route) => {
    const url = route.request().url();
    requests.push(url);
    if (pages.has(url.split('#')[0])) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: pages.get(url.split('#')[0]) });
    if (api.has(url)) {
      const hit = api.get(url);
      return route.fulfill({ status: hit.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(hit.json) });
    }
    if (/^https:\/\/(api\.chess\.com|lichess\.org\/game\/export)/.test(url)) {
      return route.fulfill({ status: 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":"Not found"}' });
    }
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not part of the test' });
  });
}

/** Open a pretend page in a tab, then open the player for that tab. Returns { tab, popup }. */
async function openPlayerFor(address, html, prepare = null) {
  pages.set(address.split('#')[0], html);
  const tab = await context.newPage();
  await tab.goto(address);
  const popup = await context.newPage();
  await popup.goto(popupUrl());
  if (prepare) await popup.evaluate(prepare);
  const tabId = await popup.evaluate(async (wanted) => {
    const tabs = await chrome.tabs.query({});
    const hit = tabs.find((t) => t.url === wanted);
    return hit ? hit.id : null;
  }, address);
  assert.ok(tabId !== null, 'the pretend tab was found');
  await popup.goto(popupUrl(tabId));
  await popup.waitForFunction(() => document.getElementById('view-loading').hidden, null, { timeout: 15000 });
  return { tab, popup };
}

const text = (page, id) => page.locator(`#${id}`).innerText();
const visible = (page, id) => page.locator(`#${id}`).isVisible();
const closeAll = async (...list) => { for (const p of list) await p.close(); };

const NOW = new Date();
const two = (v) => String(v).padStart(2, '0');
const thisMonth = `${NOW.getUTCFullYear()}/${two(NOW.getUTCMonth() + 1)}`;
const last = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() - 1, 1));
const lastMonth = `${last.getUTCFullYear()}/${two(last.getUTCMonth() + 1)}`;
const archiveUrl = (name, month = thisMonth) => `https://api.chess.com/pub/player/${name}/games/${month}`;

const blitz = archive.games[0]; // Anna (White) vs Ben (Black), 0-1, 76 moves, clocks
const GAME_URL = 'https://www.chess.com/game/live/100000000001';

async function main() {
  await setup();

  await check('the extension loads and its player page opens', async () => {
    const popup = await context.newPage();
    await popup.goto(popupUrl());
    await popup.waitForFunction(() => document.getElementById('view-loading').hidden);
    assert.equal(await text(popup, 'message-title'), 'No game here yet');
    assert.match(await popup.locator('footer').innerText(), /Made by Wheels of Doma/);
    assert.match(await popup.locator('footer').innerText(), /Not affiliated with, or endorsed by, Chess\.com or Lichess/);
    await popup.close();
  });

  await check('a page that is not a chess site: nothing is read, nothing is asked', async () => {
    const before = requests.length;
    const { tab, popup } = await openPlayerFor('https://example.org/some/page', plainPage);
    assert.equal(await text(popup, 'message-title'), 'No game here yet');
    assert.deepEqual(requests.slice(before).filter((u) => !u.startsWith('https://example.org/')), []);
    await closeAll(tab, popup);
  });

  await check('chess.com: a finished game plays, with clock times from the public API', async () => {
    api.set(archiveUrl('ben'), json(archive));
    const before = requests.length;
    const { tab, popup } = await openPlayerFor(GAME_URL, chessComGamePage({ game: blitz, bottom: 'b' }));
    assert.ok(await visible(popup, 'view-player'));
    assert.equal(await text(popup, 'white-name'), 'Anna');
    assert.equal(await text(popup, 'black-name'), 'Ben');
    assert.equal(await text(popup, 'result'), '0–1');
    assert.match(await text(popup, 'facts'), /Blitz 3\+0 · .*2026 · 38 moves/);
    assert.equal(await text(popup, 'rhythm'), 'The game took 1 min 41 s. Here it plays 1.8× faster.');
    assert.match(await text(popup, 'me-text'), /^You played Black \(Ben\)\.$/);
    assert.ok(!(await visible(popup, 'notice')));
    const asked = requests.slice(before).filter((u) => !u.startsWith('chrome-extension://') && u !== GAME_URL);
    assert.deepEqual(asked, [archiveUrl('ben')], 'only the one documented public API address was asked');
    if (shots) await popup.screenshot({ path: path.join(out, 'player-chesscom.png') });
    // Chrome shows the player in a small window, at most 600 px tall. Everything must fit without scrolling.
    const tall = await popup.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(tall <= 600, `the player is ${tall} px tall`);
    const wide = await popup.evaluate(() => document.documentElement.scrollWidth);
    assert.equal(wide, 360);
    await closeAll(tab, popup);
  });

  await check('the song plays: the clock runs, the note name changes, pause holds it', async () => {
    const { tab, popup } = await openPlayerFor(GAME_URL, chessComGamePage({ game: blitz, bottom: 'b' }));
    // Sound may need one click first (browsers decide). Either way, after a click it must play.
    const label = await popup.locator('#play').getAttribute('aria-label');
    console.log(`     (sound started by itself: ${label === 'Pause' ? 'yes' : 'no, it waits for a click'})`);
    if (label !== 'Pause') await popup.locator('#play').click();
    await popup.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Pause');
    await popup.waitForFunction(() => document.getElementById('time-now').textContent !== '0:00', null, { timeout: 8000 });
    const name = await text(popup, 'note-name');
    assert.match(name, /^[A-G]♭?[1-8]$/);
    assert.match(await text(popup, 'note-move'), /^\d+[.…] \S+\s+·\s+(Anna|Ben)$/);
    if (shots) await popup.screenshot({ path: path.join(out, 'player-playing.png') });
    await popup.locator('#play').click();
    assert.equal(await popup.locator('#play').getAttribute('aria-label'), 'Play');
    const held = await text(popup, 'time-now');
    await popup.waitForTimeout(700);
    assert.equal(await text(popup, 'time-now'), held, 'paused time does not move');
    // Jump near the end with the timeline (while paused it stays paused), then let it finish.
    const box = await popup.locator('#timeline').boundingBox();
    await popup.mouse.click(box.x + box.width * 0.97, box.y + box.height / 2);
    assert.equal(await popup.locator('#play').getAttribute('aria-label'), 'Play');
    await popup.waitForFunction((before) => document.getElementById('time-now').textContent !== before, held, { timeout: 3000 });
    await popup.locator('#play').click();
    await popup.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Play', null, { timeout: 15000 });
    assert.equal(await text(popup, 'time-now'), await text(popup, 'time-all'));
    await closeAll(tab, popup);
  });

  await check('length: Short, Normal and Long stretch the same song', async () => {
    const { tab, popup } = await openPlayerFor(GAME_URL, chessComGamePage({ game: blitz, bottom: 'b' }));
    const total = async () => { const [m, s] = (await text(popup, 'time-all')).split(':').map(Number); return m * 60 + s; };
    const normal = await total();
    await popup.locator('.length button[data-length="30"]').click();
    const short = await total();
    await popup.locator('.length button[data-length="120"]').click();
    const long = await total();
    assert.ok(Math.abs(normal - 61) <= 2, `normal ${normal}`); // 75 gaps * 0.75 s + lead-in, last note and tail
    assert.ok(short < normal && normal < long);
    assert.ok(Math.abs((long - short) - 75 * 1.125) <= 2, `short ${short}, long ${long}`);
    await popup.locator('.length button[data-length="60"]').click();
    await closeAll(tab, popup);
  });

  await check('MIDI: three files, and they hold the right notes', async () => {
    const { tab, popup } = await openPlayerFor(GAME_URL, chessComGamePage({ game: blitz, bottom: 'b' }));
    const files = {};
    for (const which of ['mine', 'opponent', 'both']) {
      const [download] = await Promise.all([popup.waitForEvent('download'), popup.locator(`#save-${which}`).click()]);
      const file = path.join(out, `test-${which}.mid`);
      await download.saveAs(file);
      files[which] = { name: download.suggestedFilename(), midi: parseMidi(readFileSync(file)) };
    }
    assert.equal(files.mine.name, 'Chess Music - Anna vs Ben - 2026-12-02 - my moves (Ben).mid');
    assert.equal(files.opponent.name, 'Chess Music - Anna vs Ben - 2026-12-02 - opponent (Anna).mid');
    assert.equal(files.both.name, 'Chess Music - Anna vs Ben - 2026-12-02 - both.mid');
    const count = (track) => track.filter((e) => e.type === 'noteOn').length;
    assert.equal(files.both.midi.tracks.length, 2);
    assert.equal(count(files.both.midi.tracks[0]), 38);
    assert.equal(count(files.both.midi.tracks[1]), 38);
    assert.equal(count(files.mine.midi.tracks[0]), 38);
    assert.equal(files.mine.midi.tracks[0].find((e) => e.type === 'trackName').text, 'Black - Ben');
    assert.equal(files.both.midi.tracks[0].find((e) => e.type === 'noteOn').noteNumber, 64); // 1. e4 -> E4
    assert.equal(files.both.midi.tracks[1].find((e) => e.type === 'noteOn').noteNumber, 91); // 1... g6 -> G6

    // "Switch" changes whose moves are "mine".
    await popup.locator('#me-switch').click();
    assert.match(await text(popup, 'me-text'), /^You played White \(Anna\)\.$/);
    const [download] = await Promise.all([popup.waitForEvent('download'), popup.locator('#save-mine').click()]);
    assert.equal(download.suggestedFilename(), 'Chess Music - Anna vs Ben - 2026-12-02 - my moves (Anna).mid');
    await popup.locator('#me-switch').click();
    await closeAll(tab, popup);
  });

  await check('MP3: a real MP3 comes out, as long as the song, with the names inside', async () => {
    const { tab, popup } = await openPlayerFor(GAME_URL, chessComGamePage({ game: blitz, bottom: 'b' }));
    const started = Date.now();
    const [download] = await Promise.all([popup.waitForEvent('download', { timeout: 120000 }), popup.locator('#save-mp3').click()]);
    const file = path.join(out, 'test-song.mp3');
    await download.saveAs(file);
    console.log(`     (MP3 made in ${((Date.now() - started) / 1000).toFixed(1)} s)`);
    assert.equal(download.suggestedFilename(), 'Chess Music - Anna vs Ben - 2026-12-02.mp3');
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { encoding: 'utf8' }));
    const stream = probe.streams[0];
    assert.equal(stream.codec_name, 'mp3');
    assert.equal(stream.sample_rate, '44100');
    assert.equal(stream.channels, 2);
    const [m, s] = (await text(popup, 'time-all')).split(':').map(Number);
    assert.ok(Math.abs(Number(probe.format.duration) - (m * 60 + s)) < 1.2, `duration ${probe.format.duration}`);
    assert.ok(Number(probe.format.bit_rate) > 150000);
    const tags = Object.fromEntries(Object.entries(probe.format.tags || {}).map(([k, v]) => [k.toLowerCase(), v]));
    assert.equal(tags.title, 'Anna vs Ben');
    assert.equal(tags.artist, 'Anna & Ben');
    assert.equal(tags.album, 'Chess Music');
    assert.match(await popup.locator('#save-mp3 .label').innerText(), /^Saved\./);

    // The MP3 lines up with the MIDI: the first note sounds 80 ms in, exactly where the MIDI has it.
    const raw = path.join(out, 'test-song.f32');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', '44100', raw]);
    const pcm = new Float32Array(readFileSync(raw).buffer.slice(0));
    let first = -1;
    for (let i = 0; i < pcm.length; i++) { if (Math.abs(pcm[i]) > 0.003) { first = Math.floor(i / 2); break; } }
    const firstMs = (first / 44100) * 1000;
    const midi = parseMidi(readFileSync(path.join(out, 'test-both.mid')));
    const firstTick = midi.tracks[0].reduce((acc, e) => (acc.found ? acc : { t: acc.t + e.deltaTime, found: e.type === 'noteOn' }), { t: 0, found: false }).t;
    const midiMs = (firstTick / 1920) * 1000;
    console.log(`     (first note: MP3 at ${firstMs.toFixed(1)} ms, MIDI at ${midiMs.toFixed(1)} ms)`);
    assert.ok(Math.abs(firstMs - midiMs) < 3, `MP3 ${firstMs} ms vs MIDI ${midiMs} ms`);
    await closeAll(tab, popup);
  });

  await check('chess.com: a game in progress is left alone', async () => {
    // Ben's public record holds only older games; the one on the page is newer and still running.
    api.set(archiveUrl('ben'), json(archive));
    api.set(archiveUrl('anna'), json({ games: [] }));
    const address = 'https://www.chess.com/game/live/100000000777';
    const before = requests.length;
    const { tab, popup } = await openPlayerFor(address, chessComGamePage({ game: blitz, bottom: 'b', finished: false, upTo: 21 }));
    assert.ok(await visible(popup, 'view-message'));
    assert.equal(await text(popup, 'message-title'), 'Not finished, or not published yet');
    assert.ok(await visible(popup, 'retry'));
    // One look at my record, then (a little later) one look at my opponent's. Nothing else.
    assert.deepEqual(requests.slice(before).filter((u) => u.startsWith('https://api.chess.com/')), [archiveUrl('ben'), archiveUrl('anna')]);
    // The page reader stopped before the moves: none of them left the page.
    await popup.locator('#about-toggle').click();
    const details = await text(popup, 'details');
    assert.match(details, /Page shows a final result: no/);
    assert.ok(!/"moves"/.test(details), 'no moves were read');
    assert.ok(!/Nc3|Bg7/.test(details), 'no move text was read');
    await closeAll(tab, popup);
    api.set(archiveUrl('ben'), json(archive));
  });

  await check('chess.com: finished but not yet in the public API -> plays from the page, then upgrades', async () => {
    const address = 'https://www.chess.com/game/live/100000000888';
    const game = { ...blitz, url: address };
    api.set(archiveUrl('ben'), json(archive));
    api.set(archiveUrl('anna'), json({ games: [] }));
    const { tab, popup } = await openPlayerFor(address, chessComGamePage({ game: blitz, bottom: 'b' }));
    assert.ok(await visible(popup, 'view-player'));
    assert.ok(await visible(popup, 'notice'));
    assert.match(await text(popup, 'notice'), /Playing from the page for now/);
    assert.match(await text(popup, 'rhythm'), /even steps/);
    assert.equal(await text(popup, 'white-name'), 'Anna');
    assert.match(await text(popup, 'facts'), /38 moves/);
    // Later the public record has it.
    api.set(archiveUrl('ben'), json({ games: [game] }));
    await popup.locator('#notice button').click();
    await popup.waitForFunction(() => document.getElementById('notice').hidden && !document.getElementById('view-player').hidden);
    assert.match(await text(popup, 'rhythm'), /^The game took/);
    await closeAll(tab, popup);
    api.set(archiveUrl('ben'), json(archive));
  });

  await check('chess.com: the exact clock times arrive a few seconds later -> offered, never swapped unasked', async () => {
    const address = 'https://www.chess.com/game/live/100000000890';
    api.set(archiveUrl('ben'), json(archive)); // my record: not there yet
    api.set(archiveUrl('anna'), json({ games: [{ ...blitz, url: address }] })); // my opponent's record: fresh, has it
    const { tab, popup } = await openPlayerFor(address, chessComGamePage({ game: blitz, bottom: 'b' }));
    assert.ok(await visible(popup, 'view-player'));
    assert.match(await text(popup, 'rhythm'), /even steps/);
    await popup.waitForFunction(() => /have arrived/.test(document.getElementById('notice').textContent), null, { timeout: 8000 });
    assert.match(await text(popup, 'rhythm'), /even steps/, 'still the page version until you say so');
    await popup.locator('#notice button').click();
    await popup.waitForFunction(() => document.getElementById('notice').hidden);
    assert.equal(await text(popup, 'rhythm'), 'The game took 1 min 41 s. Here it plays 1.8× faster.');
    await closeAll(tab, popup);
    api.set(archiveUrl('anna'), json({ games: [] }));
  });

  await check('chess.com: clicked a few seconds too early -> waits, looks once more, then plays', async () => {
    const address = 'https://www.chess.com/game/live/100000000891';
    api.set(archiveUrl('ben'), json(archive));
    api.set(archiveUrl('anna'), json({ games: [{ ...blitz, url: address }] }));
    // The page shows no final result that the reader recognises, so there is no page version to play.
    const { tab, popup } = await openPlayerFor(address, chessComGamePage({ game: blitz, bottom: 'b', finished: false }));
    assert.ok(await visible(popup, 'view-player'));
    assert.equal(await text(popup, 'rhythm'), 'The game took 1 min 41 s. Here it plays 1.8× faster.');
    assert.ok(!(await visible(popup, 'notice')));
    await closeAll(tab, popup);
    api.set(archiveUrl('anna'), json({ games: [] }));
  });

  await check('chess.com: move times shown on the page are used while the public API is behind', async () => {
    const address = 'https://www.chess.com/game/live/100000000889';
    api.set(archiveUrl('ben'), json({ games: [] }));
    const { tab, popup } = await openPlayerFor(address, chessComGamePage({ game: blitz, bottom: 'b', withTimes: true }));
    assert.ok(await visible(popup, 'view-player'));
    assert.match(await text(popup, 'rhythm'), /^The game took/);
    await closeAll(tab, popup);
    api.set(archiveUrl('ben'), json(archive));
  });

  await check('chess.com: names not readable -> asks for a username, then finds the game', async () => {
    const address = 'https://www.chess.com/game/live/100000000002';
    // (An earlier game made the player remember "Ben" as my name. Forget it, as on a fresh computer.)
    const forget = () => localStorage.removeItem('chess-music.chesscom-name');
    const { tab, popup } = await openPlayerFor(address, chessComGamePage({ game: archive.games[1], names: false, finished: false, upTo: 0, listTag: 'div' }), forget);
    assert.equal(await text(popup, 'message-title'), 'Whose game is this?');
    api.set(archiveUrl('clara'), json(archive));
    await popup.locator('#name-input').fill('Clara');
    await popup.locator('#name-form button').click();
    await popup.waitForFunction(() => !document.getElementById('view-player').hidden, null, { timeout: 15000 });
    assert.equal(await text(popup, 'white-name'), 'Clara');
    assert.match(await text(popup, 'facts'), /Blitz 3\+2/);
    assert.match(await text(popup, 'me-text'), /^You played White \(Clara\)\.$|^I guessed you played White \(Clara\)\.$/);
    await closeAll(tab, popup);
  });

  await check('chess.com: my name is remembered on this computer, for pages where it cannot be read', async () => {
    // First a normal game, where "Ben" is read beside the board ...
    const one = await openPlayerFor(GAME_URL, chessComGamePage({ game: blitz, bottom: 'b' }), () => localStorage.clear());
    assert.ok(await visible(one.popup, 'view-player'));
    await closeAll(one.tab, one.popup);
    // ... then a page without readable names: the remembered name finds the game without asking.
    const address = 'https://www.chess.com/game/live/100000000004';
    const two = await openPlayerFor(address, chessComGamePage({ game: archive.games[3], names: false, finished: false, upTo: 0, listTag: 'div' }));
    assert.ok(await visible(two.popup, 'view-player'));
    assert.equal(await text(two.popup, 'white-name'), 'Greta');
    assert.match(await text(two.popup, 'facts'), /Odds chess/);
    await closeAll(two.tab, two.popup);
  });

  await check('chess.com: opening the same game again asks nobody (kept on this computer)', async () => {
    const before = requests.length;
    const { tab, popup } = await openPlayerFor(GAME_URL, chessComGamePage({ game: blitz, bottom: 'b' }));
    assert.ok(await visible(popup, 'view-player'));
    assert.deepEqual(requests.slice(before).filter((u) => u.startsWith('https://api.chess.com/')), []);
    await closeAll(tab, popup);
  });

  await check('chess.com: a page that is not one game says so', async () => {
    const { tab, popup } = await openPlayerFor('https://www.chess.com/play/online', plainPage);
    assert.equal(await text(popup, 'message-title'), 'This page is not one game');
    await closeAll(tab, popup);
  });

  await check('lichess: a finished game plays from the official export', async () => {
    api.set(lichessExportUrl('AbCd1234'), json(lichessFinished));
    const before = requests.length;
    const { tab, popup } = await openPlayerFor('https://lichess.org/AbCd1234/black', lichessGamePage({ user: 'jonas', orientation: 'black' }));
    assert.ok(await visible(popup, 'view-player'));
    assert.equal(await text(popup, 'white-name'), 'Ines');
    assert.equal(await text(popup, 'black-name'), 'Jonas');
    assert.equal(await text(popup, 'result'), '0–1');
    assert.match(await text(popup, 'facts'), /Blitz 3\+0 · .*2026 · 40 moves/);
    assert.match(await text(popup, 'me-text'), /^You played Black \(Jonas\)\.$/);
    const asked = requests.slice(before).filter((u) => u.startsWith('https://lichess.org/') && !u.startsWith('https://lichess.org/AbCd1234'));
    assert.deepEqual(asked, [lichessExportUrl('AbCd1234')]);
    if (shots) await popup.screenshot({ path: path.join(out, 'player-lichess.png') });
    await closeAll(tab, popup);
  });

  await check('lichess: a game in progress is refused', async () => {
    api.set(lichessExportUrl('WxYz5678'), json(lichessInProgress));
    const { tab, popup } = await openPlayerFor('https://lichess.org/WxYz5678', lichessGamePage({}));
    assert.equal(await text(popup, 'message-title'), 'This game is still being played');
    await popup.locator('#about-toggle').click();
    assert.ok(!/Nf6|"moves"/.test(await text(popup, 'details')), 'nothing of the game was kept');
    if (shots) await popup.screenshot({ path: path.join(out, 'message-in-progress.png') });
    await closeAll(tab, popup);
  });

  await check('lichess: while a clock is ticking on the page, nothing is asked at all', async () => {
    api.set(lichessExportUrl('QrSt9012'), json({ ...lichessFinished, id: 'QrSt9012' }));
    const before = requests.length;
    const { tab, popup } = await openPlayerFor('https://lichess.org/QrSt9012', lichessGamePage({ clockRunning: true }));
    assert.equal(await text(popup, 'message-title'), 'This game is still being played');
    assert.deepEqual(requests.slice(before).filter((u) => u.includes('/game/export/')), []);
    await closeAll(tab, popup);
  });

  await check('lichess: other pages are not mistaken for games', async () => {
    const { tab, popup } = await openPlayerFor('https://lichess.org/training', plainPage);
    assert.equal(await text(popup, 'message-title'), 'This page is not one game');
    await closeAll(tab, popup);
  });

  await check('credit: "Check me" opens the links; so does giving check on the tiny board', async () => {
    const popup = await context.newPage();
    await popup.goto(popupUrl());
    await popup.waitForFunction(() => document.getElementById('view-loading').hidden);
    assert.ok(!(await visible(popup, 'links')));
    await popup.locator('#check-me').click();
    assert.ok(await visible(popup, 'links'));
    const hrefs = await popup.locator('#links a').evaluateAll((as) => as.map((a) => a.href));
    assert.deepEqual(hrefs, ['https://www.instagram.com/wheelsofdoma/', 'https://youtu.be/MQGZ3elUZM4', 'https://open.spotify.com/artist/66mCJQr1jpi8AKM0d5ofTF']);
    await popup.locator('#check-me').click();
    assert.ok(!(await visible(popup, 'links')));

    // On the tiny board: roll the wheel onto the king's row or column.
    assert.equal(await popup.locator('#mini button').count(), 16);
    const target = await popup.evaluate(() => {
      const cells = Array.from(document.querySelectorAll('#mini button'));
      const king = cells.findIndex((c) => c.getAttribute('aria-label') === 'The king');
      const can = cells.map((c, i) => (c.classList.contains('can') ? i : -1)).filter((i) => i >= 0);
      const checking = can.filter((i) => i % 4 === king % 4 || Math.floor(i / 4) === Math.floor(king / 4));
      const quiet = can.filter((i) => !checking.includes(i));
      return { checking, quiet };
    });
    assert.equal(target.checking.length, 2, 'there are always exactly two ways to give check');
    if (target.quiet.length) {
      await popup.locator('#mini button').nth(target.quiet[0]).click();
      assert.ok(!(await visible(popup, 'links')), 'a quiet move opens nothing');
    }
    const again = await popup.evaluate(() => {
      const cells = Array.from(document.querySelectorAll('#mini button'));
      const king = cells.findIndex((c) => (c.getAttribute('aria-label') || '').startsWith('The king'));
      return cells.map((c, i) => (c.classList.contains('can') ? i : -1)).filter((i) => i >= 0 && (i % 4 === king % 4 || Math.floor(i / 4) === Math.floor(king / 4)))[0];
    });
    await popup.locator('#mini button').nth(again).click();
    assert.ok(await visible(popup, 'links'), 'check opens the links');
    assert.equal(await popup.locator('#mini').getAttribute('title'), 'Check!');
    if (shots) await popup.screenshot({ path: path.join(out, 'credit-check.png') });
    await popup.close();
  });

  await check('nothing ever asked for an address outside the allowed ones', async () => {
    const allowed = [
      /^chrome-extension:\/\//,
      /^https:\/\/api\.chess\.com\/pub\/player\/[a-z0-9_-]+\/games\/\d{4}\/\d{2}$/,
      /^https:\/\/lichess\.org\/game\/export\/[A-Za-z0-9]{8}\?clocks=true&evals=false/,
      /^https:\/\/www\.chess\.com\/(game\/live\/\d+|play\/online)$/, // the pretend pages themselves
      /^https:\/\/lichess\.org\/(AbCd1234\/black|WxYz5678|QrSt9012|training)$/,
      /^https:\/\/example\.org\//,
    ];
    const strange = [...new Set(requests)].filter((u) => !allowed.some((re) => re.test(u)));
    assert.deepEqual(strange, []);
  });
}

try {
  await main();
} finally {
  if (context) await context.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} end-to-end checks passed.`);
if (!existsSync(out)) mkdirSync(out, { recursive: true });
process.exit(failed.length ? 1 : 0);
