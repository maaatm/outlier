/**
 * Who has banked the most points.
 *
 * Two tabs, weekly first. Points never stop being available — the archive stays
 * playable forever — so an all-time board rewards grinding it more than reading
 * the room, and it carries a lead nobody joining late can close. The week is
 * the board that greets you; all time is still there for anyone who wants it.
 *
 * Which tab you are on is said with depth rather than with colour: the one you
 * are reading is a block standing on the table and the other is pressed into
 * it. That is the same rule every selected thing in the app follows, and it is
 * why neither tab needs a word explaining which is which.
 *
 * Rows stay terse on purpose. **Your record** is the room next door and it owns
 * the prose about streaks and rates; if the rows here start explaining
 * themselves the two rooms are competing.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { BoardRange, PlayerBoardEntry, PlayerBoardResponse } from '../../shared/types.js';
import { fetchPlayerBoard } from '../api.js';
import { COUNTER_SIZE, rowTint } from '../counterArt.js';
import { Blob } from './Blob.js';
import { Chevron } from './Chevron.js';

const TABS: { id: BoardRange; label: string }[] = [
  { id: 'week', label: 'This week' },
  { id: 'all', label: 'All time' },
];

/**
 * The three fills a row's counter can take, keyed by what `rowTint` picked.
 *
 * Handed to the drawing rather than inherited into it. The board used to set
 * `--counter` per row and let the `fill` inside the SVG pick it up, which is a
 * custom property whose value differs between one copy of a drawing and the
 * next — the one case Chromium is liable not to repaint. A board of counters
 * would arrive wrong and correct itself the moment the pointer crossed one.
 * These three are defined once on `:root` and never redefined, so what a row
 * asks for is what a row gets on the first paint.
 */
const ROW_FILL: Record<'cream' | 'orange' | 'yellow', string> = {
  cream: 'var(--counter)',
  orange: 'var(--counter-mine)',
  yellow: 'var(--yellow)',
};

export function PlayerBoard(): React.JSX.Element {
  const [range, setRange] = useState<BoardRange>('week');
  const [board, setBoard] = useState<PlayerBoardResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    // Cleared on the way out so a slow second tab cannot show the first tab's
    // rows under the second tab's heading.
    setBoard(null);
    setFailed(false);

    fetchPlayerBoard(range)
      .then((response) => live && setBoard(response))
      .catch(() => live && setFailed(true));

    return () => {
      live = false;
    };
  }, [range]);

  return (
    <>
      <div className="tabs">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`button block block--yellow block--md tab${
              range === tab.id ? '' : ' tab--off'
            }`}
            aria-pressed={range === tab.id}
            onClick={() => setRange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <Rows board={board} failed={failed} range={range} />
    </>
  );
}

function Rows({
  board,
  failed,
  range,
}: {
  board: PlayerBoardResponse | null;
  failed: boolean;
  range: BoardRange;
}): React.JSX.Element {
  if (failed) {
    return <p className="notice notice--quiet notice--spaced">The board did not load.</p>;
  }
  if (board === null) {
    return <p className="notice notice--quiet notice--spaced">Loading...</p>;
  }

  // A fresh week is empty every Monday and a fresh install is empty outright.
  // Neither is an error, and neither should read like one.
  if (board.rows.length === 0) {
    return (
      <p className="notice notice--spaced">
        {range === 'week'
          ? 'Nobody on the board this week yet. Answer a question to get on it.'
          : 'Nobody on the board yet. Answer a question to get on it.'}
      </p>
    );
  }

  return <Board board={board} />;
}

/**
 * The well, holding as many players as it has room for and paging through the
 * rest.
 *
 * Nothing here scrolls, and nothing in the room around it has to. A scroll
 * surface is the one thing this app cannot count on: inside a Devvit post on a
 * phone the host feed is liable to take a vertical drag for itself, which is
 * why the reveal fits on one screen and the wardrobe steps rather than scrolls.
 * The board tried scrolling twice — the list inside the well, then the room
 * around it — and both times the players under the fold were unreachable.
 *
 * So the well takes whatever height the room has left and the list measures
 * it: as many rows as fit are shown, and two arrows step to the next lot. On a
 * tall screen that is the whole board and the arrows never appear.
 */
function Board({ board }: { board: PlayerBoardResponse }): React.JSX.Element {
  const list = useRef<HTMLOListElement>(null);
  // Every row, until the list has been measured once. Measured before paint,
  // so the full list is never seen — it is only laid out to be counted.
  const [fit, setFit] = useState(board.rows.length);
  const [page, setPage] = useState(0);

  useLayoutEffect(() => {
    const ol = list.current;
    if (!ol) return;

    const measure = (): void => {
      const row = ol.firstElementChild as HTMLElement | null;
      if (!row) return;
      const style = getComputedStyle(ol);
      const gap = parseFloat(style.rowGap) || 0;
      // Two columns on a wide table, one everywhere else. Read off the grid
      // rather than off the width, so the stylesheet stays the one place that
      // decides it.
      const columns =
        style.display === 'grid' ? style.gridTemplateColumns.split(' ').length : 1;
      const height = ol.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const perColumn = Math.max(1, Math.floor((height + gap) / (row.offsetHeight + gap)));
      setFit(Math.min(board.rows.length, perColumn * columns));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(ol);
    return () => observer.disconnect();
  }, [board.rows.length]);

  const pages = Math.max(1, Math.ceil(board.rows.length / fit));
  // A resize can leave fewer pages than the one you were on.
  const current = Math.min(page, pages - 1);
  const shown = board.rows.slice(current * fit, current * fit + fit);
  const first = current * fit + 1;
  const last = current * fit + shown.length;

  return (
    <div className="board">
      {/* On a wide table the list reads across in two columns — which is the
          one thing about this list the stylesheet cannot work out for itself,
          so the column's length is handed to it here. */}
      <ol
        ref={list}
        className="board__rows"
        style={{ '--board-rows': Math.ceil(shown.length / 2) } as React.CSSProperties}
      >
        {shown.map((row) => (
          <Row key={row.userId} row={row} />
        ))}
      </ol>

      {pages > 1 && (
        <div className="board__pager">
          <button
            type="button"
            className="button block block--yellow stepper__arrow board__step"
            aria-label="Higher on the board"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            <Chevron back />
          </button>
          <span className="board__range" aria-live="polite">
            {first === last ? first : `${first}\u2013${last}`} of {board.rows.length}
          </span>
          <button
            type="button"
            className="button block block--yellow stepper__arrow board__step"
            aria-label="Lower on the board"
            disabled={current === pages - 1}
            onClick={() => setPage(current + 1)}
          >
            <Chevron back={false} />
          </button>
        </div>
      )}

      {/* Returned even when the viewer is already in the list above: a board you
          are absent from is a board you stop opening, and the second glance
          costs a line. On the floor of the well, so it is the one row that never
          moves when the tab or the page changes. */}
      {board.you && (
        <div className="board__row board__you">
          <span className="board__rank">{board.you.rank}</span>
          <span className="board__counter" aria-hidden="true" />
          <span className="board__name">you</span>
          <span className="board__points">{board.you.points}</span>
        </div>
      )}
    </div>
  );
}

/**
 * One player, wearing what they are actually wearing.
 *
 * The counter is their own — the board pays one extra `hMGet` for the whole
 * page of them — and its fill is drawn from the id, so the pieces read as a
 * handful of different people rather than a column of identical discs. The
 * colour carries no meaning: it is stable for a given player and mixed down
 * the board, and that is all it is for.
 *
 * A counter's drawing is half again as tall as the piece in it, because the
 * accessory lives above the disc. The cell here is the disc's size and the
 * drawing hangs out of the top of it, which is what puts the ears above the
 * row instead of stretching every row to fit them.
 */
function Row({ row }: { row: PlayerBoardEntry }): React.JSX.Element {
  return (
    <li className="board__row">
      <span className="board__rank">{row.rank}</span>
      <span className="board__avatar">
        <Blob
          face={row.avatar.face}
          accessory={row.avatar.accessory}
          size={COUNTER_SIZE.row}
          fill={ROW_FILL[rowTint(row.userId)]}
        />
      </span>
      <span className="board__name">{row.name}</span>
      <span className="board__points">{row.points}</span>
    </li>
  );
}
