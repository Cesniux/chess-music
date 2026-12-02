# Chess Music

A free Chrome extension that turns a finished chess game into music.
Made by Wheels of Doma.

Compatible with Chess.com and Lichess. Not affiliated with, or endorsed by, Chess.com or Lichess.

This is version 0.1.0, the first one. It works on a computer.

## What it does

1. You finish a game on Chess.com or Lichess (or open any finished game).
2. You click the Chess Music icon. A small player opens and the game plays as music.
3. If you like it, you download it:
   - the song as **MP3**
   - **MIDI** as three files: your moves, your opponent's moves, and both together
     (two tracks, one instrument each).

It does nothing while a game is being played.

## Load it into Chrome from a folder

1. Get this project onto your computer (download the ZIP from GitHub and unpack it, or `git clone`).
2. Open `chrome://extensions` in Chrome.
3. Switch on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder named **`extension`** inside this project.
5. Pin the icon: click the puzzle piece in the toolbar, then the pin next to "Chess Music".

After you change a file, press the round arrow on the Chess Music card in `chrome://extensions`.

## The notes

- One note per move: the square the piece lands on.
- The file is the note name, the rank is the octave. So d4 plays D4.
- German names: h is B, and b is B-flat. The files a to h give A, B♭, C, D, E, F, G, B.
- Castling plays the king's square (g1, c1, g8 or c8).
- Exact octaves for now: rank 1 is octave 1 (very low), rank 8 is octave 8 (very high).
- Two simple synth sounds: a light bell for White, a warmer reed for Black.

## The timing

- Each note sounds when its move was played. The times come from the clock times in the game record.
- The whole game is squeezed evenly: every gap shrinks by the same factor. Nothing is snapped to a grid.
- Default: a 40-move game lasts about one minute (so 20 moves last half a minute, 80 moves two minutes).
  "Short" and "Long" in the player make it half or twice as long.
- Games without clock times (daily games, for example) get even steps.
- The player, the MP3 and the MIDI files are all made from the same list of notes, so they share the same timing.
- MIDI files use 120 BPM and 960 ticks per beat. In a project set to 120 BPM they line up with the MP3.
- A note is held until the same player's next move (4 seconds at most).

## Where the game record comes from

| Site | What the extension reads | Where the moves and clock times come from |
| --- | --- | --- |
| Chess.com | After your click: the game number in the address, the two names beside the board, and which way the board is turned. | The public API: `https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}` |
| Lichess | After your click: the game ID in the address (and who is signed in, to know which side is yours). | The official export: `https://lichess.org/game/export/{gameId}?clocks=true` (asked with `evals=false`, so no engine data is ever fetched) |

A game that has only just ended needs a few seconds to reach Chess.com's public API. If the first look comes
too early, the extension waits a few seconds and looks once more (in the other player's record, which is a
different address). If the page itself shows the final result, the extension plays the moves that the page shows
in the meantime, tells you so, and offers the exact clock times when they arrive.

Game numbers grow with time, so the extension can tell whether a game is newer or older than the published ones.
An older game is followed back month by month, six months at most.

## Rules this project keeps

Read again on 2 December 2026. Please re-check them from time to time.

- Chess.com's rules for extensions (page last updated 27 October 2026):
  https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it
- Chess.com Fair Play Policy (last updated 25 March 2026): https://www.chess.com/legal/fair-play

What follows from them, and how the code keeps it:

- **No scraping, no undocumented endpoints.** Only the two addresses in the table above are ever asked.
  The address `/callback/live/game` is not used. An automatic test checks every address the extension asks for.
- **No engine analysis, no move hints, no automation.** There is no chess engine in the code,
  not even the rules of chess: the note is read from the move's own text.
- **Nothing while a game is being played.** The only permission is `activeTab`: Chrome gives access to the
  page only when you click the icon. There is no background part and no script that sits in the page.
  On Lichess a game that is still running is refused; when a clock is ticking on the page, its record is not
  even asked for. On Chess.com the public API only lists finished games, and the page's moves are read only
  when the page shows a final result.
- **Clearly different from Chess.com.** Own name, own colours (night blue, gold, violet), own little pieces,
  no Chess.com board colours, pieces, sounds or feature names. The player says it is not affiliated.
- **Free.** Nothing is sold inside it.
- **Be gentle with the public API.** Requests go one after another, never side by side.
  A game that was found is remembered on your computer, so opening it again asks nobody.

Nothing about you is sent anywhere. Requests carry no cookies. A few small things are remembered on your own
computer only: the length setting, the last few games, and a Chess.com username if you ever had to type one.

## Testing on a real game

The automatic tests cannot visit Chess.com or Lichess pages: their terms do not allow automated visits.
So the real pages are tested by hand, in your own Chrome:

1. Finish a game (or open a finished one) and click the icon.
2. Click **About** in the player. Under "Where this game came from" you see what the extension found:
   where the moves came from, which addresses were asked, whether the names were found on the page.
3. **Copy these details** puts that text on your clipboard, to pass on if something is wrong.

## For people who change the code

No build step. The folder `extension` is the extension.

```
extension/
  manifest.json          permissions: activeTab + scripting, nothing else
  popup/                 the small player (popup.html, popup.css, popup.js) and the credit (credit.js)
  src/notes.js           square -> note
  src/pgn.js             reads a game record (moves and clock times only)
  src/timing.js          clock times -> when each move was played -> even squeeze
  src/song.js            the list of notes that everything else is made from
  src/synth.js           the two sounds; plays live, and renders for the MP3
  src/mp3.js             MP3 file with a name tag; src/mp3-worker.js does the encoding
  src/midi.js            the three MIDI files
  src/page-reader.js     the one function that looks at the page, after your click
  src/sources.js         Chess.com public API and Lichess export
  lib/lamejs/            the MP3 encoder (LGPL), unchanged, with its licence
tests/                   unit tests, and end-to-end tests in a real Chromium
tools/                   make the icons, copy lamejs, make a ZIP, build a listen-now demo page
```

```bash
npm install
```

```bash
npm test
```

```bash
npm run test:e2e
```

`npm test` runs the unit tests. `npm run test:e2e` loads the extension into Chromium (through Playwright, which
must be installed on the machine) with pretend pages and a pretend network, and checks playing, MP3 and MIDI.
The MP3 check uses `ffprobe`.

## Credits and licences

- MP3 encoding by [lamejs](https://github.com/zhuker/lamejs), a JavaScript port of [LAME](https://lame.sourceforge.net),
  used under the LGPL-3.0. It lives unchanged in `extension/lib/lamejs/`, with its licence texts.
- Everything else here was written for Chess Music.
