import {
  algebraicToSquare,
  DEFAULT_BOARD_DIMS,
  fileOf,
  findKingSquare,
  makeSquare,
  parseFen,
  parseUciDims,
  rankOf,
  squareToAlgebraic,
  type BoardDims,
  type MoveClassification,
  type Piece,
  type PieceId,
  type RevealEvent,
  type Square,
} from '@hidden-queen/engine';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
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
import { CLASS_BADGE_SYMBOL, CLASS_COLOR } from '../../../game/reviewMeta.js';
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

export interface Board3DReviewOverlay {
  readonly playedUci: string;
  readonly bestMoveUci: string | null;
  readonly classification: MoveClassification;
  readonly showPreMoveBoard: boolean;
}

export interface Board3DViewportProps {
  readonly dims?: BoardDims;
  readonly board: readonly (Piece | null)[];
  readonly flipped: boolean;
  readonly themeId: Board3DThemeId;
  readonly cameraMode: 'perspective' | 'top-down';
  readonly highlights: Board3DHighlightState;
  readonly reducedMotion?: boolean;
  readonly moveCount: number;
  readonly lastMoveFrom: Square | null;
  readonly lastMoveTo: Square | null;
  readonly latestRevealEvent?: RevealEvent | null;
  readonly replayTrigger?: number;
  readonly reviewOverlay?: Board3DReviewOverlay | null;
  readonly onSquareClick: (sq: Square) => void;
  readonly onDragMove: (from: Square, to: Square) => void;
  readonly onContextMenu?: (() => void) | undefined;
  readonly onFallbackTo2D: () => void;
  readonly testId?: string;
  readonly children?: ReactNode;
}

/**
 * Single shared Three.js 3D WebGL viewport for Standard, Hidden Queen, and
 * Custom (4x4..12x12) boards — owns controller lifecycle, GPU disposal, and
 * projected SVG review arrows + classification destination badges.
 */
export function Board3DViewport({
  dims = DEFAULT_BOARD_DIMS,
  board,
  flipped,
  themeId,
  cameraMode,
  highlights,
  reducedMotion: reducedMotionProp,
  moveCount,
  lastMoveFrom,
  lastMoveTo,
  latestRevealEvent = null,
  replayTrigger = 0,
  reviewOverlay = null,
  onSquareClick,
  onDragMove,
  onContextMenu,
  onFallbackTo2D,
  testId = 'board-3d',
  children,
}: Board3DViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ChessSceneController | null>(null);
  const reviewSvgRef = useRef<SVGSVGElement>(null);
  const playedLineRef = useRef<SVGLineElement>(null);
  const bestLineRef = useRef<SVGLineElement>(null);
  const badgeGroupRef = useRef<SVGGElement>(null);
  const badgeCircleRef = useRef<SVGCircleElement>(null);
  const badgeTextRef = useRef<SVGTextElement>(null);
  const systemReduced = usePrefersReducedMotion();
  const reducedMotion = reducedMotionProp ?? systemReduced;

  const clickHandlerRef = useRef(onSquareClick);
  const dragHandlerRef = useRef(onDragMove);
  useEffect(() => {
    clickHandlerRef.current = onSquareClick;
    dragHandlerRef.current = onDragMove;
  });

  const parseOverlayUci = (
    uci: string | null | undefined,
  ): { readonly uci: string; readonly fromSq: Square; readonly toSq: Square } | null => {
    if (uci === null || uci === undefined || uci.length < 4) return null;
    try {
      const parsed = parseUciDims(uci, dims);
      return { uci, fromSq: parsed.from, toSq: parsed.to };
    } catch {
      return null;
    }
  };

  const reviewPlayed = reviewOverlay !== null ? parseOverlayUci(reviewOverlay.playedUci) : null;
  const reviewBest =
    reviewOverlay?.showPreMoveBoard === true ? parseOverlayUci(reviewOverlay.bestMoveUci) : null;
  const showDifferentBest = reviewBest !== null && reviewBest.uci !== reviewPlayed?.uci;

  const syncReviewSvgRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    syncReviewSvgRef.current = () => {
      const ctrl = controllerRef.current;
      const svg = reviewSvgRef.current;
      if (ctrl === null || svg === null || reviewOverlay === null) return;
      const { width, height } = ctrl.getViewportSize();
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

      const strokeW = Math.max(4, Math.min(9, width * 0.013));
      const playedEl = playedLineRef.current;
      if (playedEl !== null && reviewPlayed !== null) {
        const a = ctrl.projectSquareToPx(reviewPlayed.fromSq, 0.08);
        const b = ctrl.projectSquareToPx(reviewPlayed.toSq, 0.08);
        if (a !== null && b !== null) {
          playedEl.setAttribute('x1', a.x.toFixed(1));
          playedEl.setAttribute('y1', a.y.toFixed(1));
          playedEl.setAttribute('x2', b.x.toFixed(1));
          playedEl.setAttribute('y2', b.y.toFixed(1));
          playedEl.setAttribute('stroke-width', strokeW.toFixed(1));
        }
      }

      const bestEl = bestLineRef.current;
      if (bestEl !== null && showDifferentBest) {
        const a = ctrl.projectSquareToPx(reviewBest.fromSq, 0.08);
        const b = ctrl.projectSquareToPx(reviewBest.toSq, 0.08);
        if (a !== null && b !== null) {
          bestEl.setAttribute('x1', a.x.toFixed(1));
          bestEl.setAttribute('y1', a.y.toFixed(1));
          bestEl.setAttribute('x2', b.x.toFixed(1));
          bestEl.setAttribute('y2', b.y.toFixed(1));
          bestEl.setAttribute('stroke-width', strokeW.toFixed(1));
        }
      }

      const badgeGroup = badgeGroupRef.current;
      const badgeCircle = badgeCircleRef.current;
      const badgeText = badgeTextRef.current;
      if (
        badgeGroup !== null &&
        badgeCircle !== null &&
        badgeText !== null &&
        !reviewOverlay.showPreMoveBoard &&
        reviewPlayed !== null
      ) {
        const dest = ctrl.projectSquareToPx(reviewPlayed.toSq, 0.14);
        if (dest !== null) {
          const r = Math.max(10, Math.min(16, width * 0.025));
          const offset = r * 1.15;
          const cx = Math.min(width - r - 4, Math.max(r + 4, dest.x + offset));
          const cy = Math.min(height - r - 4, Math.max(r + 4, dest.y - offset));
          const sym = CLASS_BADGE_SYMBOL[reviewOverlay.classification];
          badgeCircle.setAttribute('cx', cx.toFixed(1));
          badgeCircle.setAttribute('cy', cy.toFixed(1));
          badgeCircle.setAttribute('r', r.toFixed(1));
          badgeCircle.setAttribute('stroke-width', Math.max(1.8, r * 0.16).toFixed(1));
          badgeText.setAttribute('x', cx.toFixed(1));
          badgeText.setAttribute('y', (cy + r * 0.36).toFixed(1));
          badgeText.setAttribute('font-size', (sym.length > 1 ? r * 0.92 : r * 1.15).toFixed(1));
        }
      }
    };
    syncReviewSvgRef.current();
  });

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
    ctrl.setOnRender(() => {
      syncReviewSvgRef.current();
    });
    return () => {
      ctrl.setOnRender(null);
      ctrl.dispose();
      controllerRef.current = null;
    };
    // Intentionally mount once; theme/camera/dims sync via `syncState`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const ctrl = controllerRef.current;
    if (ctrl === null) return;
    ctrl.syncState({
      dims,
      board,
      flipped,
      themeId,
      cameraMode,
      highlights,
      reducedMotion,
      moveCount,
      lastMoveFrom,
      lastMoveTo,
      latestRevealEvent,
      replayTrigger,
    });
  }, [
    board,
    cameraMode,
    dims,
    flipped,
    highlights,
    lastMoveFrom,
    lastMoveTo,
    latestRevealEvent,
    moveCount,
    reducedMotion,
    replayTrigger,
    themeId,
  ]);

  return (
    <div className="board-wrap board3d-wrap" data-testid={testId}>
      <div
        ref={hostRef}
        className="board3d-canvas-host"
        onContextMenu={(e) => {
          if (onContextMenu !== undefined) {
            e.preventDefault();
            onContextMenu();
          }
        }}
      />

      {reviewOverlay !== null && (reviewPlayed !== null || reviewBest !== null) && (() => {
        const playedColor = CLASS_COLOR[reviewOverlay.classification];
        const badgeSymbol = CLASS_BADGE_SYMBOL[reviewOverlay.classification];
        return (
          <svg
            ref={reviewSvgRef}
            className="board3d-review-overlay"
            viewBox="0 0 600 600"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="hq3d-played-arrow-head"
                markerWidth="3"
                markerHeight="3"
                refX="2.1"
                refY="1.5"
                orient="auto"
              >
                <polygon points="0 0, 3 1.5, 0 3" fill={playedColor} />
              </marker>
              <marker
                id="hq3d-best-arrow-head"
                markerWidth="3"
                markerHeight="3"
                refX="2.1"
                refY="1.5"
                orient="auto"
              >
                <polygon points="0 0, 3 1.5, 0 3" fill="#1f6f3b" />
              </marker>
            </defs>
            {reviewPlayed !== null && (
              <line
                ref={playedLineRef}
                data-arrow-kind="played"
                stroke={playedColor}
                strokeOpacity={showDifferentBest ? 0.58 : 0.8}
                strokeWidth="7"
                strokeLinecap="round"
                markerEnd="url(#hq3d-played-arrow-head)"
              />
            )}
            {showDifferentBest && (
              <line
                ref={bestLineRef}
                data-arrow-kind="best"
                stroke="#1f6f3b"
                strokeOpacity="0.9"
                strokeWidth="7"
                strokeLinecap="round"
                markerEnd="url(#hq3d-best-arrow-head)"
              />
            )}
            {!reviewOverlay.showPreMoveBoard && reviewPlayed !== null && (
              <g ref={badgeGroupRef} data-testid="review-dest-badge">
                <circle
                  ref={badgeCircleRef}
                  r="13"
                  fill={playedColor}
                  stroke="#ffffff"
                  strokeWidth="2.2"
                />
                <text
                  ref={badgeTextRef}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize={badgeSymbol.length > 1 ? '12' : '15'}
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

      {children}
    </div>
  );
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
  const { snapshot, dispatch, askPremovePromo, sandbox, playSandboxMove } = useGame();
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
        if (askPremovePromo) {
          setPremovePromo({ from: origin, to: sq, ply: view.moveCount });
        } else {
          dispatch({
            type: 'set-premove',
            premove: { from: origin, to: sq, promotion: 'q' },
          });
        }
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
            if (askPremovePromo) {
              setPremovePromo({ from, to, ply: view.moveCount });
            } else {
              dispatch({
                type: 'set-premove',
                premove: { from, to, promotion: 'q' },
              });
            }
          } else {
            dispatch({ type: 'set-premove', premove: { from, to } });
          }
        }
        return;
      }
      dispatch({ type: 'attempt-move', from, to, now: Date.now() });
    };
  });

  const showPreMoveBoard =
    reviewMove !== null &&
    review.showBestMove &&
    reviewMove.fenBefore !== undefined;

  const reviewOverlay: Board3DReviewOverlay | null =
    sandbox === null && reviewMove !== null
      ? {
          playedUci: reviewMove.uci,
          bestMoveUci: reviewMove.bestMoveUci,
          classification: reviewMove.classification,
          showPreMoveBoard,
        }
      : null;

  const resolvedRevealEvent =
    reviewMove?.revealedOnThisMove === true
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
      : latestRevealEvent;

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
    <Board3DViewport
      board={displayedBoard}
      flipped={effectiveFlipped}
      themeId={themeId}
      cameraMode={cameraMode}
      highlights={highlights}
      reducedMotion={reducedMotion}
      moveCount={view.moveCount}
      lastMoveFrom={lastMoveFrom}
      lastMoveTo={lastMoveTo}
      latestRevealEvent={resolvedRevealEvent}
      replayTrigger={replayTrigger}
      reviewOverlay={reviewOverlay}
      onSquareClick={(sq) => {
        clickHandlerRef.current(sq);
      }}
      onDragMove={(from, to) => {
        dragHandlerRef.current(from, to);
      }}
      onContextMenu={
        canPremove && premove !== null
          ? () => {
              setPremovePick(null);
              dispatch({ type: 'cancel-premove' });
            }
          : undefined
      }
      onFallbackTo2D={onFallbackTo2D}
    >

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
    </Board3DViewport>
  );
}

export default Board3D;
