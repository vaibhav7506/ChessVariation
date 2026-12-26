import type { RevealEvent } from '@hidden-queen/engine';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useGame } from '../game/GameContext.js';
import { describeRevealReason } from '../game/gameReducer.js';

export interface MoveListProps {
  readonly history?: readonly { readonly san: string }[];
  readonly revealEvents?: readonly RevealEvent[];
  readonly reviewOpen?: boolean;
}

export function MoveList({
  history: historyProp,
  revealEvents: revealEventsProp,
  reviewOpen: reviewOpenProp,
}: MoveListProps = {}) {
  const { snapshot } = useGame();
  const history = historyProp ?? snapshot.view.history;
  const revealEvents = revealEventsProp ?? snapshot.revealEvents;
  const isReviewOpen = reviewOpenProp ?? snapshot.review.open;
  const [sheetOpen, setSheetOpen] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const listEl = scrollContainerRef.current;
    if (listEl !== null) {
      listEl.scrollTop = listEl.scrollHeight;
    }
    const stripEl = stripRef.current;
    if (stripEl !== null) {
      stripEl.scrollLeft = stripEl.scrollWidth;
    }
  }, [history.length, revealEvents.length, sheetOpen]);

  useEffect(() => {
    if (!sheetOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSheetOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [sheetOpen]);

  // During review, ReviewPanel hosts the single unified clickable move list.
  if (isReviewOpen) {
    return null;
  }

  const revealsByPly = new Map<number, RevealEvent[]>();
  for (const ev of revealEvents) {
    const existing = revealsByPly.get(ev.ply) ?? [];
    existing.push(ev);
    revealsByPly.set(ev.ply, existing);
  }

  const rows: {
    num: number;
    white?: string;
    black?: string;
    wIdx: number;
    bIdx: number;
    reveals: RevealEvent[];
  }[] = [];

  for (let i = 0; i < history.length; i += 2) {
    const w = history[i];
    const b = history[i + 1];
    const wReveals = revealsByPly.get(i + 1) ?? [];
    const bReveals = revealsByPly.get(i + 2) ?? [];
    rows.push({
      num: Math.floor(i / 2) + 1,
      ...(w !== undefined ? { white: w.san } : {}),
      ...(b !== undefined ? { black: b.san } : {}),
      wIdx: i,
      bIdx: i + 1,
      reveals: [...wReveals, ...bReveals],
    });
  }

  const lastIdx = history.length - 1;

  return (
    <>
      {/* Mobile-only compact single-line horizontal move strip */}
      <div className="mobile-move-strip-bar" aria-label="Recent moves">
        <div
          ref={stripRef}
          className="mobile-move-strip"
          role="region"
          aria-label="Move strip"
        >
          {rows.length === 0 ? (
            <span className="mobile-move-strip-empty">No moves yet</span>
          ) : (
            rows.map((row) => (
              <span key={row.num} className="move-strip-pair">
                <span className="move-strip-num">{row.num}.</span>
                {row.white !== undefined && (
                  <span
                    className={`move-strip-ply${row.wIdx === lastIdx ? ' move-strip-ply--latest' : ''}`}
                  >
                    {row.white}
                  </span>
                )}
                {row.black !== undefined && (
                  <span
                    className={`move-strip-ply${row.bIdx === lastIdx ? ' move-strip-ply--latest' : ''}`}
                  >
                    {row.black}
                  </span>
                )}
                {row.reveals.length > 0 && (
                  <span
                    className="move-strip-reveal"
                    title="Queen revealed"
                    aria-label="Queen revealed"
                  >
                    Q!
                  </span>
                )}
              </span>
            ))
          )}
        </div>
        <button
          type="button"
          className="btn btn-sm move-strip-toggle"
          aria-expanded={sheetOpen}
          aria-controls="move-sheet-panel"
          onClick={() => {
            setSheetOpen((prev) => !prev);
          }}
        >
          Moves
        </button>
      </div>

      {sheetOpen && (
        <div
          className="move-sheet-backdrop"
          aria-hidden="true"
          onClick={() => {
            setSheetOpen(false);
          }}
        />
      )}

      <section
        id="move-sheet-panel"
        className={`panel-card move-list-panel${sheetOpen ? ' move-list-panel--sheet-open' : ''}`}
        aria-labelledby="move-list-heading"
      >
        <div className="move-list-header">
          <h2 id="move-list-heading" className="panel-title">
            Moves
          </h2>
          <button
            type="button"
            className="btn btn-sm move-sheet-close"
            onClick={() => {
              setSheetOpen(false);
            }}
          >
            Done
          </button>
        </div>
        <div ref={scrollContainerRef} className="move-list-scroll">
          {rows.length === 0 ? (
            <p className="move-list-empty">No moves yet. White to play.</p>
          ) : (
            <table className="move-table">
              <caption className="sr-only">Game move history</caption>
              <tbody>
                {rows.map((row) => (
                  <Fragment key={row.num}>
                    <tr className="move-row-zebra">
                      <td className="move-num">{row.num}.</td>
                      <td
                        className={row.wIdx === lastIdx ? 'move-cell--latest' : undefined}
                      >
                        {row.white ?? ''}
                      </td>
                      <td
                        className={row.bIdx === lastIdx ? 'move-cell--latest' : undefined}
                      >
                        {row.black ?? ''}
                      </td>
                    </tr>
                    {row.reveals.map((ev) => (
                      <tr
                        key={`${ev.ply}-${ev.color}-${ev.pieceId}`}
                        className="reveal-row"
                      >
                        <td colSpan={3}>
                          <span className="reveal-entry">
                            Queen revealed · {ev.color === 'w' ? 'White' : 'Black'} (
                            {describeRevealReason(ev.reason)})
                          </span>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </>
  );
}
