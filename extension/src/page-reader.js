// The one function that looks at the page.
//
// It runs only after you click the extension icon (Chrome's "activeTab" permission),
// once, and it only reads what the page already shows. It changes nothing on the page,
// calls no hidden address, and it leaves the moves alone unless the page itself
// shows that the game is over.
//
// It must stay self-contained: Chrome copies this function into the page as text,
// so it cannot use anything from outside its own body.

export function readGamePage() {
  const out = { href: location.href, host: location.hostname, title: document.title, site: null, diag: {} };
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const textOf = (el) => (el ? clean(el.textContent) : '');
  const describe = (el) => {
    if (!el) return null;
    const cls = typeof el.className === 'string' ? el.className : '';
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls.trim().split(/\s+/).join('.') : ''}`.slice(0, 160);
  };

  try {
    const host = location.hostname.toLowerCase();

    // ---------- Lichess: the address is enough. We only note who is looking. ----------
    if (host === 'lichess.org' || host.endsWith('.lichess.org')) {
      out.site = 'lichess.org';
      out.user = (document.body && document.body.getAttribute('data-user')) || null;
      const wrap = document.querySelector('.cg-wrap');
      out.orientation = !wrap ? null
        : wrap.classList.contains('orientation-black') ? 'b'
        : wrap.classList.contains('orientation-white') ? 'w' : null;
      // A clock that is ticking means the game is being played: then we do not even ask for its record.
      out.clockRunning = Boolean(document.querySelector('.rclock.running'));
      return out;
    }

    if (!(host === 'chess.com' || host.endsWith('.chess.com'))) return out;

    // ---------- Chess.com ----------
    out.site = 'chess.com';
    const diag = out.diag;

    // The board: is it turned, so that Black sits at the bottom?
    const board = document.querySelector('wc-chess-board, chess-board, #board-single, .board');
    diag.board = describe(board);
    out.flipped = board ? board.classList.contains('flipped') : null;

    // The two players, as written next to the board.
    const NAME = [
      '[data-test-element="user-tagline-username"]',
      '[data-cy="user-tagline-username"]',
      '.user-username-component',
      '.user-tagline-username',
      '.cc-user-username-component',
      '[class*="user-username"]',
    ].join(', ');
    const validName = (s) => /^[A-Za-z0-9_-]{2,30}$/.test(s);
    const nameIn = (selectors, key) => {
      for (const selector of selectors) {
        const box = document.querySelector(selector);
        if (!box) continue;
        const el = box.querySelector(NAME);
        const name = textOf(el);
        if (validName(name)) { diag[key] = `${selector} -> ${describe(el)}`; return name; }
      }
      return null;
    };
    out.top = nameIn(['#board-layout-player-top', '.player-component.player-top', '.player-top', '[class*="player-top"]'], 'topFrom');
    out.bottom = nameIn(['#board-layout-player-bottom', '.player-component.player-bottom', '.player-bottom', '[class*="player-bottom"]'], 'bottomFrom');

    // Other places a name may show, kept only as candidates.
    const candidates = [];
    for (const el of document.querySelectorAll(NAME)) {
      const name = textOf(el);
      if (validName(name) && !candidates.includes(name)) candidates.push(name);
      if (candidates.length >= 4) break;
    }
    const inTitle = document.title.match(/([A-Za-z0-9_-]{2,30})\s+vs\.?\s+([A-Za-z0-9_-]{2,30})/i);
    if (inTitle) {
      out.titleNames = [inTitle[1], inTitle[2]];
      for (const name of out.titleNames) if (!candidates.includes(name)) candidates.push(name);
    }
    out.candidates = candidates.slice(0, 4);

    // The move list, and whether the page shows a final result at its end.
    const LISTS = ['wc-simple-move-list', 'wc-move-list', 'vertical-move-list', 'wc-horizontal-move-list',
      '.move-list-wrapper-component', '.move-list-component', '[class*="move-list"]'];
    let list = null;
    for (const selector of LISTS) {
      const el = document.querySelector(selector);
      if (el && el.querySelector('.node, [data-node], [data-ply]')) { list = el; diag.list = `${selector} -> ${describe(el)}`; break; }
    }
    if (!list) { diag.list = null; out.finished = false; return out; }

    const RESULT = /^(1\s?[-–]\s?0|0\s?[-–]\s?1|½\s?[-–]\s?½|1\/2\s?[-–]\s?1\/2)$/;
    const scope = list.closest('[class*="sidebar"]') || list.parentElement || list;
    let resultEl = null;
    for (const el of scope.querySelectorAll('.game-result, [class*="game-result"], [class*="result"]')) {
      if (RESULT.test(textOf(el))) { resultEl = el; break; }
    }
    out.finished = Boolean(resultEl);
    diag.result = resultEl ? `${describe(resultEl)} "${textOf(resultEl)}"` : null;
    diag.gameOverMarks = document.querySelectorAll('[class*="game-over"]').length;

    // While a game is being played we stop here and read no moves at all.
    if (!out.finished) return out;

    out.resultText = textOf(resultEl).replace(/\s/g, '').replace('–', '-').replace('½-½', '1/2-1/2');

    let nodes = Array.from(list.querySelectorAll('.main-line-ply'));
    if (!nodes.length) {
      nodes = Array.from(list.querySelectorAll('.node, [data-node], [data-ply]'))
        .filter((n) => !n.closest('[class*="subline"], [class*="sub-line"], [class*="variation"]'));
    }
    // Piece pictures carry their letter in "data-figurine"; put it back into the text.
    const moveText = (el) => {
      let s = '';
      const walk = (n) => {
        if (n.nodeType === 3) s += n.nodeValue;
        else if (n.nodeType === 1) {
          const figurine = n.getAttribute('data-figurine');
          if (figurine) s += figurine;
          n.childNodes.forEach(walk);
        }
      };
      walk(el);
      return s.replace(/\s+/g, '');
    };
    const MOVE = /(O-O-O|O-O|0-0-0|0-0|[A-Za-z]{0,2}[a-h]?[1-8]?x?[a-h][1-8](?:=?[A-Za-z])?[+#]?)/;
    const moves = [];
    for (const node of nodes) {
      const m = moveText(node).match(MOVE);
      if (!m) continue;
      const cls = typeof node.className === 'string' ? node.className : '';
      moves.push({ san: m[1], color: /\bwhite/.test(cls) ? 'w' : /\bblack/.test(cls) ? 'b' : null });
    }
    out.moves = moves;
    diag.moveCount = moves.length;
    diag.firstNode = nodes[0] ? nodes[0].outerHTML.slice(0, 400) : null;
    const firstRow = nodes[0] ? nodes[0].parentElement : null;
    diag.firstRow = firstRow && firstRow !== list ? firstRow.outerHTML.slice(0, 900) : null;

    // Move times, if the list shows them ("0.9", "1.2s", "1:05").
    const toSeconds = (s) => {
      const t = s.replace(/s$/i, '');
      if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
      const parts = t.split(':');
      if (parts.length >= 2 && parts.length <= 3 && parts.every((p) => /^\d+(\.\d+)?$/.test(p))) {
        return parts.reduce((sum, p) => sum * 60 + Number(p), 0);
      }
      return null;
    };
    const timed = [];
    for (const el of list.querySelectorAll('[class*="time"]')) {
      if (el.querySelector('[class*="time"]')) continue; // keep the innermost only
      const seconds = toSeconds(textOf(el));
      if (seconds === null) continue;
      const cls = typeof el.className === 'string' ? el.className : '';
      timed.push({ seconds, color: /white/.test(cls) ? 'w' : /black/.test(cls) ? 'b' : null });
    }
    diag.timeCount = timed.length;
    diag.timeSample = timed.slice(0, 4);
    if (timed.length === moves.length && moves.length > 0) {
      const perColor = { w: timed.filter((t) => t.color === 'w'), b: timed.filter((t) => t.color === 'b') };
      const colored = timed.every((t) => t.color);
      const seen = { w: 0, b: 0 };
      out.times = moves.map((move, i) => {
        const color = move.color || (i % 2 === 0 ? 'w' : 'b');
        if (colored && perColor[color].length > seen[color]) return perColor[color][seen[color]++].seconds;
        return timed[i].seconds;
      });
    }
  } catch (error) {
    out.error = String((error && error.message) || error);
  }
  return out;
}
