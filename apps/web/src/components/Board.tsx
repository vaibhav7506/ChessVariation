import {
  algebraicToSquare,
  FILES,
  fileOf,
  isLightSquare,
  makeSquare,
  parseFen,
  rankOf,
  RANKS,
  squareToAlgebraic,
  type Piece,
  type PieceId,
  type Square,
} from '@hidden-queen/engine';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useGame } from '../game/GameContext.js';
import { getPostGameSecretSquaresAtPly } from '../game/hqReviewNotes.js';
import { ROLE_NAME } from '../game/pieceLabels.js';
import {
  buildVirtualPremoveView,
  getPremoveTargets,
  isPremoveAvailable,
  isPromotionPremove,
  isPseudoLegalPremove,
  MAX_PREMOVE_CHAIN,
} from '../game/premove.js';
import { CLASS_BADGE_SYMBOL, CLASS_COLOR } from '../game/reviewMeta.js';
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
  readonly ply: number;
  readonly isPremoveDrag: boolean;
}

const DRAG_THRESHOLD_PX = 6;

export function Board() {
  const {
    snapshot,
    dispatch,
    askPremovePromo,
    showPremoveArrow,
    sandbox,
    playSandboxMove,
  } = useGame();
  const {
    view,
    opponentType,
    humanColor,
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
    premove,
    premoveQueue,
    timeoutWinner,
    review,
  } = snapshot;

  const gridRef = useRef<HTMLDivElement>(null);
  const squareRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const justDraggedRef = useRef<{ readonly from: Square; readonly to: Square | null } | null>(null);
  const justDraggedTimerRef = useRef<number | null>(null);
  const dragContextRef = useRef<{
    view: typeof view;
    virtualView: typeof view;
    premoveQueue: typeof premoveQueue;
    canPremove: boolean;
    humanColor: typeof humanColor;
    effectiveFlipped: boolean;
  } | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [premovePick, setPremovePick] = useState<{
    readonly square: Square;
    readonly ply: number;
  } | null>(null);
  const [premovePromo, setPremovePromo] = useState<{
    readonly from: Square;
    readonly to: Square;
    readonly ply: number;
  } | null>(null);
  const [sandboxPick, setSandboxPick] = useState<Square | null>(null);
  const [sandboxPromo, setSandboxPromo] = useState<{
    readonly from: Square;
    readonly to: Square;
  } | null>(null);
  const [droppedMove, setDroppedMove] = useState<{
    readonly from: Square;
    readonly to: Square;
    readonly ply: number;
  } | null>(null);

  const reviewMove = useMemo(() => {
    if (!review.open || review.selectedPly === null) {
      return null;
    }
    const moves = review.report?.moves ?? review.streamedMoves;
    return moves.find((m) => m.ply === review.selectedPly) ?? null;
  }, [review]);

  const showPreMoveBoard =
    reviewMove !== null &&
    review.showBestMove &&
    reviewMove.fenBefore !== undefined;

  const displayedBoard = useMemo(() => {
    if (sandbox !== null) {
      return sandbox.board;
    }
    if (reviewMove !== null) {
      const fen =
        review.showBestMove && reviewMove.fenBefore !== undefined
          ? reviewMove.fenBefore
          : reviewMove.fenAfter;
      return parseFen(fen).board;
    }
    return view.board;
  }, [review.showBestMove, reviewMove, sandbox, view.board]);

  const isPicking = setupPhase === 'pick-white' || setupPhase === 'pick-black';
  const pickerColor = setupPhase === 'pick-white' ? 'w' : 'b';
  const isFinished = timeoutWinner !== null || view.status.status !== 'ongoing';
  const isActivePlay = setupPhase === 'active' && !isFinished && !review.open;
  const canPremove = isPremoveAvailable({
    opponentType,
    isOnline: false,
    setupPhase,
    reviewOpen: review.open,
    isFinished,
    isViewingLive: !review.open,
    yourColor: humanColor,
    turn: view.turn,
  });
  const activePremoveOrigin =
    canPremove && premovePick !== null && premovePick.ply === view.moveCount
      ? premovePick.square
      : null;
  const activePremovePromo =
    canPremove && premovePromo !== null && premovePromo.ply === view.moveCount
      ? premovePromo
      : null;

  // Virtual position with earlier queued own premoves applied (zero opponent hidden info).
  const virtualView = useMemo(
    () =>
      canPremove && premoveQueue.length > 0
        ? buildVirtualPremoveView(view, premoveQueue, humanColor)
        : view,
    [canPremove, humanColor, premoveQueue, view],
  );

  // Post-game review ONLY: subtly outline both known secret pawns/queens at the displayed ply.
  const secretPlyLimit =
    reviewMove !== null
      ? showPreMoveBoard
        ? reviewMove.ply - 1
        : reviewMove.ply
      : view.history.length;
  const postGameSecretSquares = useMemo(
    () =>
      sandbox !== null
        ? new Set<Square>(sandbox.secretSquares)
        : getPostGameSecretSquaresAtPly({
            isReviewOpen: review.open,
            isGameFinished: isFinished,
            rulesetId: review.report?.rulesetId ?? 'standard',
            secretNotes: review.report?.secretNotes,
            history: view.history,
            ply: secretPlyLimit,
          }),
    [
      isFinished,
      review.open,
      review.report?.rulesetId,
      review.report?.secretNotes,
      sandbox,
      secretPlyLimit,
      view.history,
    ],
  );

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

  // Publicly revealed secret queen IDs ONLY (never unrevealed hidden pawns).
  const revealedQueenIds = useMemo(() => {
    const ids = new Set<PieceId>();
    const pub = view.publicVariantState;
    if (pub !== undefined) {
      for (const ev of pub.revealEvents) {
        ids.add(ev.pieceId);
      }
      if (pub.gameOverSecrets !== undefined) {
        ids.add(pub.gameOverSecrets.w.pieceId);
        ids.add(pub.gameOverSecrets.b.pieceId);
      }
    }
    if (review.open && review.report?.secretNotes !== undefined) {
      for (const sn of review.report.secretNotes) {
        if (sn.revealedAtPly !== null && (review.selectedPly === null || sn.revealedAtPly <= review.selectedPly)) {
          ids.add(sn.pieceId);
        }
      }
    }
    return ids;
  }, [review.open, review.report, review.selectedPly, view.publicVariantState]);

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

  const parseUciArrow = useMemo(() => {
    return (uci: string | null | undefined) => {
      if (uci === null || uci === undefined || uci.length < 4) {
        return null;
      }
      try {
        const fromSq = algebraicToSquare(uci.slice(0, 2));
        const toSq = algebraicToSquare(uci.slice(2, 4));
        return {
          fromSq,
          toSq,
          from: {
            col: effectiveFlipped ? 7 - fileOf(fromSq) : fileOf(fromSq),
            row: effectiveFlipped ? rankOf(fromSq) : 7 - rankOf(fromSq),
          },
          to: {
            col: effectiveFlipped ? 7 - fileOf(toSq) : fileOf(toSq),
            row: effectiveFlipped ? rankOf(toSq) : 7 - rankOf(toSq),
          },
          uci,
        };
      } catch {
        return null;
      }
    };
  }, [effectiveFlipped]);

  // Compute slide vector for the most recently moved piece (when not stepping in review).
  // Skip the slide animation when the user dragged and dropped the piece directly onto the square.
  const lastSlide = useMemo(() => {
    if (reviewMove !== null || isPicking || view.lastMove === null) {
      return null;
    }
    const { from, to } = view.lastMove.move;
    if (
      droppedMove !== null &&
      droppedMove.ply === view.moveCount &&
      droppedMove.from === from &&
      droppedMove.to === to
    ) {
      return null;
    }
    const fromPos = {
      col: effectiveFlipped ? 7 - fileOf(from) : fileOf(from),
      row: effectiveFlipped ? rankOf(from) : 7 - rankOf(from),
    };
    const toPos = {
      col: effectiveFlipped ? 7 - fileOf(to) : fileOf(to),
      row: effectiveFlipped ? rankOf(to) : 7 - rankOf(to),
    };
    return {
      to,
      ply: view.moveCount,
      dx: (fromPos.col - toPos.col) * 100,
      dy: (fromPos.row - toPos.row) * 100,
    };
  }, [droppedMove, effectiveFlipped, isPicking, reviewMove, view.lastMove, view.moveCount]);

  // Review arrows:
  // - Default (post-move): played-move arrow (classification color) + destination badge.
  // - "Show best move" (pre-move): played arrow + green best-move arrow, both from valid squares.
  const playedArrow = useMemo(
    () => (reviewMove !== null ? parseUciArrow(reviewMove.uci) : null),
    [parseUciArrow, reviewMove],
  );
  const bestMoveArrow = useMemo(
    () => (showPreMoveBoard ? parseUciArrow(reviewMove.bestMoveUci) : null),
    [parseUciArrow, reviewMove, showPreMoveBoard],
  );

  // Target squares for currently selected piece (or dragged piece).
  const activeOrigin =
    sandbox !== null
      ? sandboxPick
      : drag?.moved === true
        ? drag.from
        : selectedSquare;
  const targets = useMemo(() => {
    const map = new Map<Square, boolean>();
    if (sandbox !== null) {
      if (activeOrigin === null) return map;
      for (const move of sandbox.legalMoves) {
        if (move.from === activeOrigin) {
          map.set(move.to, move.capturedPieceId !== undefined);
        }
      }
      return map;
    }
    if (canPremove) {
      if (activeOrigin === null || premoveQueue.length >= MAX_PREMOVE_CHAIN) return map;
      const pmTargets = getPremoveTargets(virtualView, humanColor, activeOrigin);
      for (const sq of pmTargets) {
        map.set(sq, false);
      }
      return map;
    }
    if (activeOrigin === null || !isActivePlay) {
      return map;
    }
    for (const move of legalMoves) {
      if (move.from === activeOrigin) {
        map.set(move.to, move.capturedPieceId !== undefined);
      }
    }
    return map;
  }, [activeOrigin, canPremove, humanColor, isActivePlay, legalMoves, premoveQueue.length, sandbox, virtualView]);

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

  // Keep latest values in a ref so the drag effect never re-binds every 100ms clock tick.
  useEffect(() => {
    dragContextRef.current = {
      view,
      virtualView,
      premoveQueue,
      canPremove,
      humanColor,
      effectiveFlipped,
    };
  });

  // Global right-click cancels any queued premove from anywhere on screen.
  useEffect(() => {
    if (!canPremove || premove === null) {
      return;
    }
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      setPremovePick(null);
      setPremovePromo(null);
      dispatch({ type: 'cancel-premove' });
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, [canPremove, dispatch, premove]);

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
      const ctx = dragContextRef.current;
      // Drag SURVIVES turn boundaries: if the opponent moved mid-drag, play
      // the drop as a live move if it's now our turn, otherwise queue as premove!
      if (drag.moved && ctx !== null && gridRef.current !== null) {
        const rect = gridRef.current.getBoundingClientRect();
        let dropSquare: Square | null = null;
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
          const file = ctx.effectiveFlipped ? 7 - col : col;
          const rank = ctx.effectiveFlipped ? row : 7 - row;
          const to = makeSquare(file, rank);
          dropSquare = to;
          if (to !== drag.from) {
            if (ctx.canPremove) {
              if (
                ctx.premoveQueue.length < MAX_PREMOVE_CHAIN &&
                isPseudoLegalPremove(ctx.virtualView, ctx.humanColor, drag.from, to, {
                  allowOwnTarget: true,
                })
              ) {
                setPremovePick(null);
                if (isPromotionPremove(ctx.virtualView, ctx.humanColor, drag.from, to)) {
                  if (askPremovePromo) {
                    setPremovePromo({ from: drag.from, to, ply: ctx.view.moveCount });
                  } else {
                    dispatch({
                      type: 'set-premove',
                      premove: { from: drag.from, to, promotion: 'q' },
                    });
                  }
                } else {
                  dispatch({ type: 'set-premove', premove: { from: drag.from, to } });
                }
              }
            } else if (ctx.view.turn === ctx.humanColor || !drag.isPremoveDrag) {
              setDroppedMove({ from: drag.from, to, ply: ctx.view.moveCount + 1 });
              dispatch({ type: 'attempt-move', from: drag.from, to, now: Date.now() });
            }
          }
        }
        // Suppress only the immediate synthetic click on the drag origin/drop square
        // so dragging a premove cannot cancel itself without blocking clicks elsewhere.
        justDraggedRef.current = { from: drag.from, to: dropSquare };
        if (justDraggedTimerRef.current !== null) {
          window.clearTimeout(justDraggedTimerRef.current);
        }
        justDraggedTimerRef.current = window.setTimeout(() => {
          justDraggedRef.current = null;
          justDraggedTimerRef.current = null;
        }, 0);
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
  }, [askPremovePromo, dispatch, drag]);

  const handlePointerDown = (
    event: PointerEvent<HTMLButtonElement>,
    sq: Square,
  ) => {
    if (event.button !== 0 || !isActivePlay || pendingPromotion !== null || activePremovePromo !== null) {
      return;
    }
    const piece = virtualView.board[sq];
    if (piece === null || piece === undefined) {
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore in jsdom / unsupported environments.
    }
    if (canPremove && piece.color === humanColor) {
      setDrag({
        from: sq,
        piece,
        x: event.clientX,
        y: event.clientY,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        ply: view.moveCount,
        isPremoveDrag: true,
      });
      return;
    }
    if (piece.color !== view.turn) {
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
      ply: view.moveCount,
      isPremoveDrag: false,
    });
  };

  const handlePremoveClick = (sq: Square) => {
    if (!canPremove || activePremovePromo !== null) {
      return;
    }
    const piece = virtualView.board[sq];
    if (activePremoveOrigin === null) {
      if (piece?.color === humanColor) {
        if (premoveQueue.some((p) => p.from === sq)) {
          dispatch({ type: 'cancel-premove' });
        } else if (premoveQueue.length < MAX_PREMOVE_CHAIN) {
          setPremovePick({ square: sq, ply: view.moveCount });
        }
      } else if (premoveQueue.length > 0) {
        dispatch({ type: 'cancel-premove' });
      }
      return;
    }
    if (activePremoveOrigin === sq) {
      setPremovePick(null);
      if (premoveQueue.some((p) => p.from === sq)) {
        dispatch({ type: 'cancel-premove' });
      }
      return;
    }
    if (piece?.color === humanColor && !isPseudoLegalPremove(virtualView, humanColor, activePremoveOrigin, sq)) {
      if (premoveQueue.length < MAX_PREMOVE_CHAIN) {
        setPremovePick({ square: sq, ply: view.moveCount });
      }
      return;
    }
    if (
      premoveQueue.length < MAX_PREMOVE_CHAIN &&
      isPseudoLegalPremove(virtualView, humanColor, activePremoveOrigin, sq)
    ) {
      setPremovePick(null);
      if (isPromotionPremove(virtualView, humanColor, activePremoveOrigin, sq)) {
        if (askPremovePromo) {
          setPremovePromo({ from: activePremoveOrigin, to: sq, ply: view.moveCount });
        } else {
          dispatch({
            type: 'set-premove',
            premove: { from: activePremoveOrigin, to: sq, promotion: 'q' },
          });
        }
      } else {
        dispatch({ type: 'set-premove', premove: { from: activePremoveOrigin, to: sq } });
      }
    } else {
      setPremovePick(null);
      if (premoveQueue.length > 0) {
        dispatch({ type: 'cancel-premove' });
      }
    }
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
        setPremovePick(null);
        setPremovePromo(null);
        if (canPremove && premove !== null) {
          dispatch({ type: 'cancel-premove' });
        }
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
    <div className="board-bezel">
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
        onContextMenu={(e) => {
          if (canPremove && (premove !== null || activePremoveOrigin !== null)) {
            e.preventDefault();
            setPremovePick(null);
            setPremovePromo(null);
            dispatch({ type: 'cancel-premove' });
          }
        }}
      >
        {displaySquares.map((sq, idx) => {
          const piece = displayedBoard[sq] ?? null;
          const isDark = !isLightSquare(sq);
          const isSelected = isPicking
            ? selectedSetupPawn === sq
            : sandbox !== null
              ? sandboxPick === sq
              : canPremove
                ? activePremoveOrigin === sq
                : selectedSquare === sq;
          let premoveStep = 0;
          let premoveDestStep = 0;
          if (canPremove && premoveQueue.length > 0) {
            for (let pi = 0; pi < premoveQueue.length; pi++) {
              const qm = premoveQueue[pi];
              if (qm === undefined) continue;
              if (qm.from === sq || qm.to === sq) {
                premoveStep = pi + 1;
              }
              if (qm.to === sq) {
                premoveDestStep = pi + 1;
              }
            }
          }
          const isPremoveSq = premoveStep > 0;
          const isSelectablePawn =
            isPicking && piece?.color === pickerColor && piece.role === 'p';
          const isPeekHighlight =
            peekPieceId !== null && piece?.id === peekPieceId;
          const isPostGameSecret = postGameSecretSquares.has(sq);
          const isRevealedHere =
            revealSquare === sq && latestRevealEvent !== null;
          const isLastMove =
            !isPicking &&
            (sandbox !== null
              ? sandbox.lastFrom === sq || sandbox.lastTo === sq
              : reviewMove !== null
                ? !showPreMoveBoard &&
                  playedArrow !== null &&
                  (playedArrow.fromSq === sq || playedArrow.toSq === sq)
                : view.lastMove !== null &&
                  (view.lastMove.move.from === sq || view.lastMove.move.to === sq));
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
          if (isPremoveSq) {
            classes.push('square--premove');
            if (premoveStep >= 2) {
              classes.push(`square--premove-${Math.min(3, premoveStep)}`);
            }
          }
          if (isSelected) classes.push('square--selected');
          if (isSelectablePawn) classes.push('square--pickable');
          if (isPeekHighlight) classes.push('square--peek');
          if (isPostGameSecret) classes.push('square--secret-review');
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
                  : isPostGameSecret
                    ? ', secret queen (post-game)'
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
                const suppressed = justDraggedRef.current;
                if (suppressed !== null) {
                  justDraggedRef.current = null;
                  if (suppressed.from === sq || suppressed.to === sq) {
                    return;
                  }
                }
                if (sandbox !== null) {
                  if (sandbox.isFinished || sandboxPromo !== null) return;
                  const p = sandbox.board[sq];
                  if (sandboxPick === null) {
                    if (p?.color === sandbox.turn) {
                      setSandboxPick(sq);
                    }
                    return;
                  }
                  if (sandboxPick === sq) {
                    setSandboxPick(null);
                    return;
                  }
                  const matching = sandbox.legalMoves.filter(
                    (m) => m.from === sandboxPick && m.to === sq,
                  );
                  if (matching.length === 0) {
                    setSandboxPick(p?.color === sandbox.turn ? sq : null);
                    return;
                  }
                  if (matching.length > 1 && matching.some((m) => m.kind === 'promotion')) {
                    setSandboxPromo({ from: sandboxPick, to: sq });
                    return;
                  }
                  playSandboxMove(sandboxPick, sq);
                  setSandboxPick(null);
                  return;
                }
                if (canPremove) {
                  handlePremoveClick(sq);
                } else {
                  dispatch({ type: 'square-click', square: sq, now: Date.now() });
                }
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
              {piece !== null && !isDraggedOrigin && (() => {
                const isSliding = lastSlide !== null && lastSlide.to === sq;
                const slotStyle: CSSProperties | undefined = isSliding
                  ? ({
                      '--hq-slide-x': `${lastSlide.dx}%`,
                      '--hq-slide-y': `${lastSlide.dy}%`,
                    } as CSSProperties)
                  : undefined;
                const slotKey = isRevealedHere
                  ? `reveal-${latestRevealEvent.ply}`
                  : isSliding
                    ? `slide-${lastSlide.ply}`
                    : 'std';
                const slotClass = `piece-slot${
                  isRevealedHere
                    ? ' piece-slot--reveal'
                    : isSliding
                      ? ' piece-slot--slide'
                      : ''
                }`;
                return (
                  <span key={slotKey} className={slotClass} style={slotStyle}>
                    <ChessPiece
                      color={piece.color}
                      role={piece.role}
                      revealedSecretQueen={
                        piece.role === 'q' && revealedQueenIds.has(piece.id)
                      }
                    />
                  </span>
                );
              })()}
              {isRevealedHere && (
                <span className="reveal-ring" aria-hidden="true" />
              )}
              {isTarget && !isCaptureTarget && (
                <span
                  className={canPremove ? 'target-dot--premove' : 'legal-dot'}
                  aria-hidden="true"
                />
              )}
              {isCaptureTarget && <span className="legal-ring" aria-hidden="true" />}
              {premoveDestStep > 0 && premoveQueue.length > 1 && (
                <span
                  className="premove-step-badge"
                  aria-hidden="true"
                  data-testid={`premove-step-${premoveDestStep}`}
                >
                  {premoveDestStep}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {showPremoveArrow && canPremove && premoveQueue.length > 0 && (
        <svg
          className="premove-arrow-layer"
          viewBox="0 0 8 8"
          aria-hidden="true"
          data-testid="premove-arrow"
        >
          <defs>
            <marker
              id="hq-premove-arrow-head"
              markerWidth="3"
              markerHeight="3"
              refX="2.1"
              refY="1.5"
              orient="auto"
            >
              <polygon points="0 0, 3 1.5, 0 3" fill="var(--premove)" />
            </marker>
          </defs>
          {premoveQueue.map((pm, idx) => {
            const fCol = effectiveFlipped ? 7 - fileOf(pm.from) : fileOf(pm.from);
            const fRow = effectiveFlipped ? rankOf(pm.from) : 7 - rankOf(pm.from);
            const tCol = effectiveFlipped ? 7 - fileOf(pm.to) : fileOf(pm.to);
            const tRow = effectiveFlipped ? rankOf(pm.to) : 7 - rankOf(pm.to);
            return (
              <line
                key={`${idx}-${pm.from}-${pm.to}`}
                x1={fCol + 0.5}
                y1={fRow + 0.5}
                x2={tCol + 0.5}
                y2={tRow + 0.5}
                stroke="var(--premove)"
                strokeOpacity={Math.max(0.45, 0.85 - idx * 0.16)}
                strokeWidth="0.16"
                strokeLinecap="round"
                markerEnd="url(#hq-premove-arrow-head)"
              />
            );
          })}
        </svg>
      )}

      {sandbox === null && reviewMove !== null && (playedArrow !== null || bestMoveArrow !== null) && (() => {
        const playedColor = CLASS_COLOR[reviewMove.classification];
        const showDifferentBest =
          bestMoveArrow !== null && bestMoveArrow.uci !== playedArrow?.uci;
        const badgeSymbol = CLASS_BADGE_SYMBOL[reviewMove.classification];
        const badgeCx =
          playedArrow !== null
            ? Math.min(7.78, Math.max(0.22, playedArrow.to.col + 0.78))
            : 0;
        const badgeCy =
          playedArrow !== null
            ? Math.min(7.78, Math.max(0.22, playedArrow.to.row + 0.22))
            : 0;
        return (
          <svg
            className="board-arrow-layer"
            viewBox="0 0 8 8"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="hq-played-arrow-head"
                markerWidth="3"
                markerHeight="3"
                refX="2.1"
                refY="1.5"
                orient="auto"
              >
                <polygon points="0 0, 3 1.5, 0 3" fill={playedColor} />
              </marker>
              <marker
                id="hq-best-arrow-head"
                markerWidth="3"
                markerHeight="3"
                refX="2.1"
                refY="1.5"
                orient="auto"
              >
                <polygon points="0 0, 3 1.5, 0 3" fill="#1f6f3b" />
              </marker>
            </defs>
            {playedArrow !== null && (
              <line
                x1={playedArrow.from.col + 0.5}
                y1={playedArrow.from.row + 0.5}
                x2={playedArrow.to.col + 0.5}
                y2={playedArrow.to.row + 0.5}
                data-arrow-kind="played"
                stroke={playedColor}
                strokeOpacity={showDifferentBest ? 0.58 : 0.78}
                strokeWidth="0.14"
                strokeLinecap="round"
                markerEnd="url(#hq-played-arrow-head)"
              />
            )}
            {showDifferentBest && (
              <line
                x1={bestMoveArrow.from.col + 0.5}
                y1={bestMoveArrow.from.row + 0.5}
                x2={bestMoveArrow.to.col + 0.5}
                y2={bestMoveArrow.to.row + 0.5}
                data-arrow-kind="best"
                stroke="#1f6f3b"
                strokeOpacity="0.88"
                strokeWidth="0.14"
                strokeLinecap="round"
                markerEnd="url(#hq-best-arrow-head)"
              />
            )}
            {!showPreMoveBoard && playedArrow !== null && (
              <g data-testid="review-dest-badge">
                <circle
                  cx={badgeCx}
                  cy={badgeCy}
                  r="0.21"
                  fill={playedColor}
                  stroke="#ffffff"
                  strokeWidth="0.045"
                />
                <text
                  x={badgeCx}
                  y={badgeCy + 0.08}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize={badgeSymbol.length > 1 ? '0.2' : '0.24'}
                  fontWeight="800"
                  fontFamily="ui-sans-serif, system-ui, sans-serif"
                >
                  {badgeSymbol}
                </text>
              </g>
            )}
          </svg>
        );
      })()}

      {drag?.moved === true && (
        <div
          className="drag-ghost"
          style={{ left: drag.x, top: drag.y }}
          aria-hidden="true"
        >
          <ChessPiece
            color={drag.piece.color}
            role={drag.piece.role}
            revealedSecretQueen={
              drag.piece.role === 'q' && revealedQueenIds.has(drag.piece.id)
            }
          />
        </div>
      )}

      {pendingPromotion !== null && <PromotionPicker color={view.turn} />}

      {sandbox !== null && sandboxPromo !== null && (
        <div className="promotion-backdrop">
          <div className="promotion-dialog" role="dialog" aria-modal="true" aria-label="Choose sandbox promotion piece">
            <p className="promotion-title">Sandbox promotion</p>
            <div className="promotion-choices">
              {(['q', 'r', 'b', 'n'] as const).map((role) => (
                <button
                  key={role}
                  type="button"
                  className="promotion-btn"
                  onClick={() => {
                    playSandboxMove(sandboxPromo.from, sandboxPromo.to, role);
                    setSandboxPromo(null);
                    setSandboxPick(null);
                  }}
                >
                  <ChessPiece color={sandbox.turn} role={role} />
                  <span className="promotion-label">{ROLE_NAME[role]}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSandboxPromo(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {activePremovePromo !== null && (
        <div className="promotion-backdrop">
          <div className="promotion-dialog" role="dialog" aria-modal="true" aria-label="Choose premove promotion piece">
            <p className="promotion-title">Premove promotion</p>
            <div className="promotion-choices">
              {(['q', 'r', 'b', 'n'] as const).map((role) => (
                <button
                  key={role}
                  type="button"
                  className="promotion-btn"
                  onClick={() => {
                    dispatch({
                      type: 'set-premove',
                      premove: {
                        from: activePremovePromo.from,
                        to: activePremovePromo.to,
                        promotion: role,
                      },
                    });
                    setPremovePromo(null);
                  }}
                >
                  <ChessPiece color={humanColor} role={role} />
                  <span className="promotion-label">{ROLE_NAME[role]}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPremovePromo(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
