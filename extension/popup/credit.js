// The credit: "Made by Wheels of Doma · Check me".
//
// Two ways to open the links, side by side for now:
//  1. the plain "Check me" link, and
//  2. a tiny board: roll the wheel (it moves like a rook) so that it gives check.
// The pieces are drawn here, in Chess Music's own style.

const SIZE = 4;

const KING = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6v3.2M6.5 3.1h3" stroke="#b89cff" stroke-width="1.4" stroke-linecap="round" fill="none"/><path d="M4 13.4c-.9-2.6-.6-6 4-6s4.9 3.4 4 6z" fill="#b89cff"/></svg>';
const WHEEL = '<svg class="wheel" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.7" fill="none" stroke="#ffcf6b" stroke-width="1.8"/><path d="M8 2.3v11.4M2.3 8h11.4M4 4l8 8M12 4l-8 8" stroke="#ffcf6b" stroke-width="1" fill="none"/><circle cx="8" cy="8" r="1.6" fill="#ffcf6b"/></svg>';

const sameLine = (a, b) => a.col === b.col || a.row === b.row;

/** A fresh little position: the wheel never starts on the king's row or column. */
export function newPosition(random = Math.random) {
  const pick = () => ({ col: Math.floor(random() * SIZE), row: Math.floor(random() * SIZE) });
  const king = pick();
  let wheel = pick();
  while (sameLine(wheel, king)) wheel = pick();
  return { king, wheel };
}

/** Squares the wheel can roll to: along its row or column, never through or onto the king. */
export function wheelMoves(position) {
  const { king, wheel } = position;
  const moves = [];
  for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let col = wheel.col + dc;
    let row = wheel.row + dr;
    while (col >= 0 && col < SIZE && row >= 0 && row < SIZE && !(col === king.col && row === king.row)) {
      moves.push({ col, row });
      col += dc;
      row += dr;
    }
  }
  return moves;
}

/** Is the king in check from the wheel? (Same row or column, with nothing between: there is nothing else.) */
export function givesCheck(position) {
  return sameLine(position.wheel, position.king);
}

export function setupCredit({ mini, button, links, random }) {
  let position = newPosition(random);
  let opened = false;

  const open = (how) => {
    opened = true;
    links.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    links.dataset.openedBy = how;
  };

  button.addEventListener('click', () => {
    if (links.hidden) open('link');
    else { links.hidden = true; opened = false; button.setAttribute('aria-expanded', 'false'); }
  });

  const draw = (rolled = false) => {
    const moves = wheelMoves(position);
    const check = givesCheck(position);
    mini.textContent = '';
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        if ((row + col) % 2) cell.classList.add('alt');
        const isKing = position.king.col === col && position.king.row === row;
        const isWheel = position.wheel.col === col && position.wheel.row === row;
        const can = moves.some((m) => m.col === col && m.row === row);
        if (isKing) {
          cell.innerHTML = KING;
          cell.setAttribute('aria-label', check ? 'The king, in check' : 'The king');
          cell.tabIndex = -1;
          if (check) cell.classList.add('checked');
        } else if (isWheel) {
          cell.innerHTML = WHEEL;
          cell.setAttribute('aria-label', 'The wheel. It rolls in straight lines, like a rook.');
          cell.tabIndex = -1;
          if (rolled) requestAnimationFrame(() => { const w = cell.querySelector('.wheel'); if (w) w.classList.add('roll'); });
        } else if (can) {
          cell.classList.add('can');
          cell.setAttribute('aria-label', 'Roll the wheel here');
          cell.addEventListener('click', () => {
            position = { king: position.king, wheel: { col, row } };
            draw(true);
            if (givesCheck(position)) open('check');
          });
        } else {
          cell.tabIndex = -1;
          cell.setAttribute('aria-hidden', 'true');
        }
        mini.appendChild(cell);
      }
    }
    mini.title = check ? 'Check!' : 'Give check to open my links';
  };

  draw();
  return { get opened() { return opened; }, get position() { return position; } };
}
