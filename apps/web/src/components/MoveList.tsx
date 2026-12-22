import type { RevealEvent } from '@hidden-queen/engine';
import { Fragment, useEffect, useRef } from 'react';
import { useGame } from '../game/GameContext.js';
import { describeRevealReason } from '../game/gameReducer.js';

export function MoveList() {
  const { snapshot } = useGame();
  const { history } = snapshot.view;
  const { revealEvents } = snapshot;
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [history.length]);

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
    <section className="panel-card" aria-labelledby="move-list-heading">
      <h2 id="move-list-heading" className="panel-title">
        Moves
      </h2>
      <div className="move-list-scroll">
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
        <div ref={endRef} />
      </div>
    </section>
  );
}
