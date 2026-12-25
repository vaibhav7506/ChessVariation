import {
  algebraicToSquare,
  fileOf,
  findKingSquare,
  makeSquare,
  parseFen,
  rankOf,
  squareToAlgebraic,
  type PieceId,
  type Square,
} from '@hidden-queen/engine';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { PromotionPicker } from '../../../components/PromotionPicker.js';
import { useGame } from '../../../game/GameContext.js';
import { getPostGameSecretSquaresAtPly } from '../../../game/hqReviewNotes.js';
import { ROLE_NAME } from '../../../game/pieceLabels.js';
import {
  isPremoveAvailable,
  isPromotionPremove,
  isPseudoLegalPremove,
} from '../../../game/premove.js';
import { ChessSceneController } from '../scene/ChessSceneController.js';
import {
  assertPlayerViewFor3D,
  type Board3DHighlightState,
  type Board3DThemeId,
} from '../types.js';

export interface Board3DProps {
  readonly themeId: Board3DThemeId;
  readonly cameraMode: 'perspective' | 'top-down';
  readonly replayTrigger: number;
  readonly onFallbackTo2D: () => void;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (ev: MediaQueryListEvent) => {
      setReduced(ev.matches);
    };
    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
    };
  }, []);

  return reduced;
}

/**
 * Real-time 3D WebGL board wrapper consuming ONLY `PlayerView` + public
 * move/reveal events. Keeps a keyboard-accessible grid overlay synchronized
 * with the 3D canvas so screen readers and keyboard-only players work
 * identically to 2D mode.
 */
export function Board3D({
  themeId,
  cameraMode,
  replayTrigger,
  onFallbackTo2D,
}: Board3DProps) {
  const { snapshot, dispatch, sandbox, playSandboxMove } = useGame();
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
    timeoutWinner,
    review,
  } = snapshot;

  // Enforce PlayerView-only contract at runtime.
  assertPlayerViewFor3D(view);

  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ChessSceneController | null>(null);
  const squareRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const reducedMotion = usePrefersReducedMotion();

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

  const reviewMove = useMemo(() => {
    if (!review.open || review.selectedPly === null) return null;
    const moves = review.report?.moves ?? review.streamedMoves;
    return moves.find((m) => m.ply === review.selectedPly) ?? null;
  }, [review]);

  const displayedBoard = useMemo(() => {
    if (sandbox !== null) return sandbox.board;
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

  const effectiveFlipped =
    setupPhase === 'pick-black'
      ? true
      : setupPhase === 'pick-white'
        ? false
        : flipped;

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
        if (
          sn.revealedAtPly !== null &&
          (review.selectedPly === null || sn.revealedAtPly <= review.selectedPly)
        ) {
          ids.add(sn.pieceId);
        }
      }
    }
    return ids;
  }, [review.open, review.report, review.selectedPly, view.publicVariantState]);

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
            ply:
              reviewMove !== null
                ? review.showBestMove
                  ? reviewMove.ply - 1
                  : reviewMove.ply
                : view.history.length,
          }),
    [
      isFinished,
      review.open,
      review.report,
      review.showBestMove,
      reviewMove,
      sandbox,
      view.history,
    ],
  );

  const legalTargets = useMemo(() => {
    const map = new Map<Square, boolean>();
    if (sandbox !== null) {
      if (sandboxPick === null) return map;
      for (const m of sandbox.legalMoves) {
        if (m.from === sandboxPick) {
          map.set(m.to, m.capturedPieceId !== undefined);
        }
      }
      return map;
    }
    if (selectedSquare === null || !isActivePlay) return map;
    for (const m of legalMoves) {
      if (m.from === selectedSquare) {
        map.set(m.to, m.capturedPieceId !== undefined);
      }
    }
    return map;
  }, [isActivePlay, legalMoves, sandbox, sandboxPick, selectedSquare]);

  const selectablePawnSquares = useMemo(() => {
    const set = new Set<Square>();
    if (!isPicking) return set;
    for (let sq = 0; sq < 64; sq++) {
      const p = view.board[sq];
      if (p?.color === pickerColor && p.role === 'p') {
        set.add(sq);
      }
    }
    return set;
  }, [isPicking, pickerColor, view.board]);

  const peekSquare = useMemo(() => {
    if (
      !isActivePlay ||
      !remindMeEnabled ||
      !peeking ||
      view.viewerSecret === null ||
      view.viewerSecret === undefined ||
      view.viewerSecret.revealed
    ) {
      return null;
    }
    const id = view.viewerSecret.ownSecretPieceId;
    for (let sq = 0; sq < 64; sq++) {
      if (view.board[sq]?.id === id) return sq;
    }
    return null;
  }, [isActivePlay, peeking, remindMeEnabled, view.board, view.viewerSecret]);

  const { lastMoveFrom, lastMoveTo } = useMemo(() => {
    if (reviewMove !== null && reviewMove.uci.length >= 4) {
      try {
        return {
          lastMoveFrom: algebraicToSquare(reviewMove.uci.slice(0, 2)),
          lastMoveTo: algebraicToSquare(reviewMove.uci.slice(2, 4)),
        };
      } catch {
        return { lastMoveFrom: null, lastMoveTo: null };
      }
    }
    if (sandbox !== null) {
      return { lastMoveFrom: sandbox.lastFrom, lastMoveTo: sandbox.lastTo };
    }
    if (!isPicking && view.lastMove !== null) {
      return {
        lastMoveFrom: view.lastMove.move.from,
        lastMoveTo: view.lastMove.move.to,
      };
    }
    return { lastMoveFrom: null, lastMoveTo: null };
  }, [isPicking, reviewMove, sandbox, view.lastMove]);

  const checkSquare = useMemo(() => {
    if (reviewMove !== null || sandbox !== null) return null;
    if (!view.inCheck) return null;
    return findKingSquare(displayedBoard, view.turn);
  }, [displayedBoard, reviewMove, sandbox, view.inCheck, view.turn]);

  const highlights: Board3DHighlightState = useMemo(
    () => ({
      selectedSquare: isPicking
        ? selectedSetupPawn
        : sandbox !== null
          ? sandboxPick
          : canPremove && premovePick !== null && premovePick.ply === view.moveCount
            ? premovePick.square
            : selectedSquare,
      legalTargets,
      lastMoveFrom,
      lastMoveTo,
      checkSquare,
      premoveFrom: canPremove && premove !== null ? premove.from : null,
      premoveTo: canPremove && premove !== null ? premove.to : null,
      peekSquare,
      selectablePawnSquares,
      postGameSecretSquares,
      revealedQueenIds,
    }),
    [
      canPremove,
      checkSquare,
      isPicking,
      lastMoveFrom,
      lastMoveTo,
      legalTargets,
      peekSquare,
      postGameSecretSquares,
      premove,
      premovePick,
      revealedQueenIds,
      sandbox,
      sandboxPick,
      selectablePawnSquares,
      selectedSetupPawn,
      selectedSquare,
      view.moveCount,
    ],
  );

  // Refs so Three.js callbacks always read latest handlers without remounting
  const clickHandlerRef = useRef<(sq: Square) => void>(() => undefined);
  const dragHandlerRef = useRef<(from: Square, to: Square) => void>(() => undefined);

  const handlePremoveClick = (sq: Square) => {
    const piece = view.board[sq];
    const origin =
      premovePick !== null && premovePick.ply === view.moveCount
        ? premovePick.square
        : null;
    if (origin === null) {
      if (piece?.color === humanColor) {
        setPremovePick({ square: sq, ply: view.moveCount });
      } else if (premove !== null) {
        dispatch({ type: 'cancel-premove' });
      }
      return;
    }
    if (origin === sq) {
      setPremovePick(null);
      if (premove !== null) dispatch({ type: 'cancel-premove' });
      return;
    }
    if (piece?.color === humanColor) {
      setPremovePick({ square: sq, ply: view.moveCount });
      return;
    }
    if (isPseudoLegalPremove(view, humanColor, origin, sq)) {
      setPremovePick(null);
      if (isPromotionPremove(view, humanColor, origin, sq)) {
        setPremovePromo({ from: origin, to: sq, ply: view.moveCount });
      } else {
        dispatch({ type: 'set-premove', premove: { from: origin, to: sq } });
      }
      return;
    }
    setPremovePick(null);
    if (premove !== null) dispatch({ type: 'cancel-premove' });
  };

  useEffect(() => {
    clickHandlerRef.current = (sq: Square) => {
      if (sandbox !== null) {
        if (sandbox.isFinished) return;
        const p = sandbox.board[sq];
        if (sandboxPick === null) {
          if (p?.color === sandbox.turn) setSandboxPick(sq);
          return;
        }
        if (sandboxPick === sq) {
          setSandboxPick(null);
          return;
        }
        const match = sandbox.legalMoves.find(
          (m) => m.from === sandboxPick && m.to === sq,
        );
        if (match === undefined) {
          setSandboxPick(p?.color === sandbox.turn ? sq : null);
          return;
        }
        playSandboxMove(sandboxPick, sq);
        setSandboxPick(null);
        return;
      }
      if (canPremove) {
        handlePremoveClick(sq);
        return;
      }
      dispatch({ type: 'square-click', square: sq, now: Date.now() });
    };

    dragHandlerRef.current = (from: Square, to: Square) => {
      if (sandbox !== null) {
        if (sandbox.isFinished) return;
        playSandboxMove(from, to);
        setSandboxPick(null);
        return;
      }
      if (canPremove) {
        if (isPseudoLegalPremove(view, humanColor, from, to, { allowOwnTarget: true })) {
          setPremovePick(null);
          if (isPromotionPremove(view, humanColor, from, to)) {
            setPremovePromo({ from, to, ply: view.moveCount });
          } else {
            dispatch({ type: 'set-premove', premove: { from, to } });
          }
        }
        return;
      }
      dispatch({ type: 'attempt-move', from, to, now: Date.now() });
    };
  });

  // Mount Three.js controller once (safe cleanup disposes every GPU resource).
  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    let ctrl: ChessSceneController;
    try {
      ctrl = new ChessSceneController(host, themeId, {
        onSquareClick(sq) {
          clickHandlerRef.current(sq);
        },
        onDragMove(from, to) {
          dragHandlerRef.current(from, to);
        },
        onContextLost() {
          onFallbackTo2D();
        },
      });
    } catch {
      onFallbackTo2D();
      return;
    }
    controllerRef.current = ctrl;
    return () => {
      ctrl.dispose();
      controllerRef.current = null;
    };
    // Intentionally mount once; theme/camera changes sync through `syncState`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push PlayerView updates into the scene controller
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (ctrl === null) return;
    ctrl.syncState({
      board: displayedBoard,
      flipped: effectiveFlipped,
      themeId,
      cameraMode,
      highlights,
      reducedMotion,
      moveCount: view.moveCount,
      lastMoveFrom,
      lastMoveTo,
      latestRevealEvent: reviewMove?.revealedOnThisMove === true
        ? {
            ply: reviewMove.ply,
            color: reviewMove.color,
            pieceId: reviewMove.revealedPieceId ?? ('none' as PieceId),
            square:
              reviewMove.uci.length >= 4
                ? algebraicToSquare(reviewMove.uci.slice(2, 4))
                : 0,
            reason: reviewMove.revealReason ?? 'queen-move',
          }
        : latestRevealEvent,
      replayTrigger,
    });
  }, [
    cameraMode,
    displayedBoard,
    effectiveFlipped,
    highlights,
    lastMoveFrom,
    lastMoveTo,
    latestRevealEvent,
    reducedMotion,
    replayTrigger,
    reviewMove,
    themeId,
    view.moveCount,
  ]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, sq: Square) => {
    const f = fileOf(sq);
    const r = rankOf(sq);
    const step = effectiveFlipped ? -1 : 1;
    let target: Square | null = null;
    if (event.key === 'ArrowRight') target = f + step >= 0 && f + step < 8 ? makeSquare(f + step, r) : null;
    else if (event.key === 'ArrowLeft') target = f - step >= 0 && f - step < 8 ? makeSquare(f - step, r) : null;
    else if (event.key === 'ArrowUp') target = r + step >= 0 && r + step < 8 ? makeSquare(f, r + step) : null;
    else if (event.key === 'ArrowDown') target = r - step >= 0 && r - step < 8 ? makeSquare(f, r - step) : null;
    else if (event.key === 'Escape') {
      event.preventDefault();
      if (canPremove) {
        setPremovePick(null);
        setPremovePromo(null);
        dispatch({ type: 'cancel-premove' });
      } else {
        dispatch({ type: 'clear-selection' });
      }
      return;
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      clickHandlerRef.current(sq);
      return;
    }
    if (target !== null) {
      event.preventDefault();
      dispatch({ type: 'set-focus-square', square: target });
      squareRefs.current[target]?.focus();
    }
  };

  const activePremovePromo =
    canPremove && premovePromo !== null && premovePromo.ply === view.moveCount
      ? premovePromo
      : null;

  return (
    <div className="board-wrap board3d-wrap" data-testid="board-3d">
      <div
        ref={hostRef}
        className="board3d-canvas-host"
        onContextMenu={(e) => {
          if (canPremove && premove !== null) {
            e.preventDefault();
            setPremovePick(null);
            dispatch({ type: 'cancel-premove' });
          }
        }}
      />

      {/* Keyboard- & screen-reader-accessible board grid synced with the 3D scene */}
      <div
        className="board3d-a11y-grid"
        role="grid"
        aria-label={`Chess board, 3D ${cameraMode} view${effectiveFlipped ? ', Black perspective' : ', White perspective'}`}
      >
        {Array.from({ length: 64 }, (_, idx) => {
          const row = Math.floor(idx / 8);
          const col = idx % 8;
          const file = effectiveFlipped ? 7 - col : col;
          const rank = effectiveFlipped ? row : 7 - row;
          const sq = makeSquare(file, rank);
          const piece = displayedBoard[sq] ?? null;
          const alg = squareToAlgebraic(sq);
          const pieceDesc =
            piece === null
              ? 'empty'
              : `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}`;
          return (
            <button
              key={sq}
              ref={(el) => {
                squareRefs.current[sq] = el;
              }}
              type="button"
              role="gridcell"
              data-square={alg}
              className="board3d-a11y-cell"
              tabIndex={focusedSquare === sq ? 0 : -1}
              aria-label={`${alg}, ${pieceDesc}`}
              onClick={() => {
                clickHandlerRef.current(sq);
              }}
              onKeyDown={(e) => {
                handleKeyDown(e, sq);
              }}
            />
          );
        })}
      </div>

      {pendingPromotion !== null && (
        <PromotionPicker color={view.turn} />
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
  );
}

export default Board3D;
