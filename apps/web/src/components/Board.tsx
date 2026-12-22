import {
  FILES,
  fileOf,
  isLightSquare,
  makeSquare,
  parseFen,
  rankOf,
  RANKS,
  squareToAlgebraic,
  type Piece,
  type Square,
} from '@hidden-queen/engine';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useGame } from '../game/GameContext.js';
import { ROLE_NAME } from '../game/pieceLabels.js';
import { ChessPiece } from './PieceSprite.js';
import { PromotionPicker } from './PromotionPicker.js';

interface DragState {
  readonly from: Square;
  readonly piece: Piece;
  readonly x: number;
  readonly y: number;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly moved: boolean;
}

const DRAG_THRESHOLD_PX = 6;

export function Board() {
  const { snapshot, dispatch } = useGame();
  const {
    view,
    setupPhase,
    selectedSetupPawn,
    remindMeEnabled,
    peeking,
    latestRevealEvent,
    legalMoves,
    selectedSquare,
    focusedSquare,
    flipped,
    pendingPromotion,
    timeoutWinner,
    review,
  } = snapshot;

  const gridRef = useRef<HTMLDivElement>(null);
  const squareRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [drag, setDrag] = useState<DragState | null>(null);

  const reviewMove = useMemo(() => {
    if (!review.open || review.selectedPly === null || review.report === null) {
      return null;
    }
    return review.report.moves.find((m) => m.ply === review.selectedPly) ?? null;
  }, [review]);

  const displayedBoard = useMemo(() => {
    if (reviewMove !== null) {
      return parseFen(reviewMove.fenAfter).board;
    }
    return view.board;
  }, [reviewMove, view.board]);

  const isPicking = setupPhase === 'pick-white' || setupPhase === 'pick-black';
  const pickerColor = setupPhase === 'pick-white' ? 'w' : 'b';
  const isFinished = timeoutWinner !== null || view.status.status !== 'ongoing';
  const isActivePlay = setupPhase === 'active' && !isFinished && !review.open;

  // Peek highlight shows ONLY the active viewer's own unrevealed secret pawn while held.
  const peekPieceId =
    isActivePlay &&
    remindMeEnabled &&
    peeking &&
    view.viewerSecret !== null &&
    view.viewerSecret !== undefined &&
    !view.viewerSecret.revealed
      ? view.viewerSecret.ownSecretPieceId
      : null;

  // Reveal pulse animation target square (non-capture reveals on the board).
  const revealSquare =
    latestRevealEvent !== null && latestRevealEvent.reason !== 'captured'
      ? latestRevealEvent.square
      : null;

  // Effective board orientation: flip for Black during Black's secret selection.
  const effectiveFlipped =
    setupPhase === 'pick-black'
      ? true
      : setupPhase === 'pick-white'
        ? false
        : flipped;

  // Target squares for currently selected piece (or dragged piece).
  const activeOrigin = drag?.moved === true ? drag.from : selectedSquare;
  const targets = useMemo(() => {
    const map = new Map<Square, boolean>();
    if (activeOrigin === null || !isActivePlay) {
      return map;
    }
    for (const move of legalMoves) {
      if (move.from === activeOrigin) {
        map.set(move.to, move.capturedPieceId !== undefined);
      }
    }
    return map;
  }, [activeOrigin, isActivePlay, legalMoves]);

  const checkKingSquare = useMemo<Square | null>(() => {
    if (!view.inCheck) {
      return null;
    }
    for (let sq = 0; sq < 64; sq++) {
      const piece = view.board[sq];
      if (piece?.color === view.turn && piece.role === 'k') {
        return sq;
      }
    }
    return null;
  }, [view.board, view.inCheck, view.turn]);

  const displaySquares = useMemo<Square[]>(() => {
    const squares: Square[] = [];
    for (let row = 0; row < 8; row++) {
      const rank = effectiveFlipped ? row : 7 - row;
      for (let col = 0; col < 8; col++) {
        const file = effectiveFlipped ? 7 - col : col;
        squares.push(makeSquare(file, rank));
      }
    }
    return squares;
  }, [effectiveFlipped]);

  useEffect(() => {
    if (drag === null) {
      return;
    }

    const handleMove = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== drag.pointerId) {
        return;
      }
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const moved = drag.moved || Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX;
      setDrag((prev) =>
        prev === null
          ? null
          : { ...prev, x: event.clientX, y: event.clientY, moved },
      );
    };

    const handleUp = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== drag.pointerId) {
        return;
      }
      if (drag.moved && gridRef.current !== null) {
        const rect = gridRef.current.getBoundingClientRect();
        if (
          rect.width > 0 &&
          rect.height > 0 &&
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        ) {
          const col = Math.min(
            7,
            Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * 8)),
          );
          const row = Math.min(
            7,
            Math.max(0, Math.floor(((event.clientY - rect.top) / rect.height) * 8)),
          );
          const file = effectiveFlipped ? 7 - col : col;
          const rank = effectiveFlipped ? row : 7 - row;
          const to = makeSquare(file, rank);
          if (to !== drag.from) {
            dispatch({ type: 'attempt-move', from: drag.from, to, now: Date.now() });
          }
        }
      }
      setDrag(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dispatch, drag, effectiveFlipped]);

  const handlePointerDown = (
    event: PointerEvent<HTMLButtonElement>,
    sq: Square,
  ) => {
    if (event.button !== 0 || !isActivePlay || pendingPromotion !== null) {
      return;
    }
    const piece = view.board[sq];
    if (piece === null || piece === undefined || piece.color !== view.turn) {
      return;
    }
    setDrag({
      from: sq,
      piece,
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, sq: Square) => {
    const f = fileOf(sq);
    const r = rankOf(sq);
    const fileStep = effectiveFlipped ? -1 : 1;
    const rankStep = effectiveFlipped ? -1 : 1;
    let nextSq: Square | null = null;

    switch (event.key) {
      case 'ArrowRight':
        if (f + fileStep >= 0 && f + fileStep < 8) {
          nextSq = makeSquare(f + fileStep, r);
        }
        break;
      case 'ArrowLeft':
        if (f - fileStep >= 0 && f - fileStep < 8) {
          nextSq = makeSquare(f - fileStep, r);
        }
        break;
      case 'ArrowUp':
        if (r + rankStep >= 0 && r + rankStep < 8) {
          nextSq = makeSquare(f, r + rankStep);
        }
        break;
      case 'ArrowDown':
        if (r - rankStep >= 0 && r - rankStep < 8) {
          nextSq = makeSquare(f, r - rankStep);
        }
        break;
      case 'Escape':
        event.preventDefault();
        dispatch({ type: 'clear-selection' });
        return;
      default:
        return;
    }

    if (nextSq !== null) {
      event.preventDefault();
      dispatch({ type: 'set-focus-square', square: nextSq });
      squareRefs.current[nextSq]?.focus();
    }
  };

  return (
    <div className="board-wrapper">
      <div
        ref={gridRef}
        className="board-grid"
        role="grid"
        aria-label={
          isPicking
            ? `Chess board, ${pickerColor === 'w' ? 'White' : 'Black'} secret pawn selection`
            : `Chess board, ${view.turn === 'w' ? 'White' : 'Black'} to move`
        }
      >
        {displaySquares.map((sq, idx) => {
          const piece = displayedBoard[sq] ?? null;
          const isDark = !isLightSquare(sq);
          const isSelected = isPicking
            ? selectedSetupPawn === sq
            : selectedSquare === sq;
          const isSelectablePawn =
            isPicking && piece?.color === pickerColor && piece.role === 'p';
          const isPeekHighlight =
            peekPieceId !== null && piece?.id === peekPieceId;
          const isRevealedHere =
            revealSquare === sq && latestRevealEvent !== null;
          const isLastMove =
            !isPicking &&
            view.lastMove !== null &&
            (view.lastMove.move.from === sq || view.lastMove.move.to === sq);
          const isCheck = !isPicking && reviewMove === null && checkKingSquare === sq;
          const isTarget = targets.has(sq);
          const isCaptureTarget = targets.get(sq) === true;
          const isDraggedOrigin = drag?.moved === true && drag.from === sq;

          const row = Math.floor(idx / 8);
          const col = idx % 8;
          const showRank = col === 0;
          const showFile = row === 7;
          const alg = squareToAlgebraic(sq);

          const classes = ['square'];
          if (isDark) classes.push('square--dark');
          if (isLastMove) classes.push('square--last');
          if (isSelected) classes.push('square--selected');
          if (isSelectablePawn) classes.push('square--pickable');
          if (isPeekHighlight) classes.push('square--peek');
          if (isCheck) classes.push('square--check');

          const pieceDesc =
            piece !== null
              ? `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}`
              : 'empty';
          const statusDesc = isSelected
            ? ', selected'
            : isCaptureTarget
              ? ', legal capture'
              : isTarget
                ? ', legal move'
                : isPeekHighlight
                  ? ', your secret queen'
                  : isSelectablePawn
                    ? ', selectable pawn'
                    : '';

          return (
            <button
              key={sq}
              ref={(el) => {
                squareRefs.current[sq] = el;
              }}
              type="button"
              role="gridcell"
              data-square={alg}
              className={classes.join(' ')}
              tabIndex={focusedSquare === sq ? 0 : -1}
              aria-label={`${alg}, ${pieceDesc}${statusDesc}`}
              aria-pressed={isSelected}
              onPointerDown={(e) => {
                handlePointerDown(e, sq);
              }}
              onClick={() => {
                dispatch({ type: 'square-click', square: sq, now: Date.now() });
              }}
              onKeyDown={(e) => {
                handleKeyDown(e, sq);
              }}
            >
              {showRank && (
                <span className="square-coord square-coord--rank" aria-hidden="true">
                  {RANKS[rankOf(sq)]}
                </span>
              )}
              {showFile && (
                <span className="square-coord square-coord--file" aria-hidden="true">
                  {FILES[fileOf(sq)]}
                </span>
              )}
              {piece !== null && !isDraggedOrigin && (
                <span
                  key={isRevealedHere ? `reveal-${latestRevealEvent.ply}` : 'std'}
                  className={`piece-slot${isRevealedHere ? ' piece-slot--reveal' : ''}`}
                >
                  <ChessPiece color={piece.color} role={piece.role} />
                </span>
              )}
              {isRevealedHere && (
                <span className="reveal-ring" aria-hidden="true" />
              )}
              {isTarget && !isCaptureTarget && (
                <span className="legal-dot" aria-hidden="true" />
              )}
              {isCaptureTarget && <span className="legal-ring" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      {drag?.moved === true && (
        <div
          className="drag-ghost"
          style={{ left: drag.x, top: drag.y }}
          aria-hidden="true"
        >
          <ChessPiece color={drag.piece.color} role={drag.piece.role} />
        </div>
      )}

      {pendingPromotion !== null && <PromotionPicker color={view.turn} />}
    </div>
  );
}
