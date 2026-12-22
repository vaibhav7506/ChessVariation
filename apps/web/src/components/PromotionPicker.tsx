import type { Color, PromotionRole } from '@hidden-queen/engine';
import { useEffect, useRef } from 'react';
import { useGame } from '../game/GameContext.js';
import { ROLE_NAME } from '../game/pieceLabels.js';
import { ChessPiece } from './PieceSprite.js';

const CHOICES: readonly PromotionRole[] = ['q', 'r', 'b', 'n'];

export function PromotionPicker({ color }: { readonly color: Color }) {
  const { dispatch } = useGame();
  const firstBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    firstBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dispatch({ type: 'cancel-promotion' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [dispatch]);

  return (
    <div className="promotion-backdrop">
      <div
        className="promotion-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="promotion-dialog-title"
      >
        <p id="promotion-dialog-title" className="promotion-title">
          Choose promotion piece
        </p>
        <div className="promotion-choices">
          {CHOICES.map((role, index) => (
            <button
              key={role}
              ref={index === 0 ? firstBtnRef : undefined}
              type="button"
              className="promotion-btn"
              onClick={() => {
                dispatch({
                  type: 'choose-promotion',
                  role,
                  now: Date.now(),
                });
              }}
            >
              <ChessPiece color={color} role={role} />
              <span className="promotion-label">{ROLE_NAME[role]}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({ type: 'cancel-promotion' });
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
