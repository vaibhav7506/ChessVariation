import {
  parseUciDims,
  type BoardDims,
  type Piece,
  type PieceId,
  type Square,
} from '@hidden-queen/engine';
import { useEffect, useRef } from 'react';
import { ChessSceneController } from '../scene/ChessSceneController.js';
import type { Board3DHighlightState, Board3DThemeId } from '../types.js';

export interface CustomReviewOverlay {
  readonly uci: string;
  readonly bestMoveUci: string | null;
  readonly color: string;
  readonly symbol: string;
  readonly showBest: boolean;
}

export interface CustomBoard3DProps {
  readonly dims: BoardDims;
  readonly board: readonly (Piece | null)[];
  readonly flipped: boolean;
  readonly themeId: Board3DThemeId;
  readonly cameraMode: 'perspective' | 'top-down';
  readonly selectedSquare: Square | null;
  readonly legalTargets: ReadonlyMap<Square, boolean>;
  readonly lastMoveFrom: Square | null;
  readonly lastMoveTo: Square | null;
  readonly checkSquare: Square | null;
  readonly reviewOverlay: CustomReviewOverlay | null;
  readonly onSquareClick: (sq: Square) => void;
  readonly onDragMove: (from: Square, to: Square) => void;
  readonly onFallbackTo2D: () => void;
}

const EMPTY_SET_SQ = new Set<Square>();
const EMPTY_SET_ID = new Set<PieceId>();

/**
 * Variable-size (`4x4`..`12x12`) 3D WebGL board powered by the exact same
 * sculpted Royal Sovereign pieces, PBR marble/walnut/obsidian materials,
 * OutputPass tone mapping, and direct drag-and-drop controller as Standard/HQ.
 */
export function CustomBoard3D({
  dims,
  board,
  flipped,
  themeId,
  cameraMode,
  selectedSquare,
  legalTargets,
  lastMoveFrom,
  lastMoveTo,
  checkSquare,
  reviewOverlay,
  onSquareClick,
  onDragMove,
  onFallbackTo2D,
}: CustomBoard3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<ChessSceneController | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const playedLineRef = useRef<SVGLineElement>(null);
  const bestLineRef = useRef<SVGLineElement>(null);
  const badgeCircleRef = useRef<SVGCircleElement>(null);
  const badgeTextRef = useRef<SVGTextElement>(null);
  const clickRef = useRef(onSquareClick);
  const dragRef = useRef(onDragMove);
  const syncSvgRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    clickRef.current = onSquareClick;
    dragRef.current = onDragMove;
  });

  useEffect(() => {
    syncSvgRef.current = () => {
      const ctrl = ctrlRef.current;
      const svg = svgRef.current;
      if (ctrl === null || svg === null || reviewOverlay === null) return;
      const { width, height } = ctrl.getViewportSize();
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      const strokeW = Math.max(3.5, Math.min(8, width * 0.012));

      let playedParsed: ReturnType<typeof parseUciDims> | null = null;
      try {
        playedParsed = parseUciDims(reviewOverlay.uci, dims);
      } catch {
        playedParsed = null;
      }
      if (playedParsed !== null && playedLineRef.current !== null) {
        const a = ctrl.projectSquareToPx(playedParsed.from, 0.08);
        const b = ctrl.projectSquareToPx(playedParsed.to, 0.08);
        if (a !== null && b !== null) {
          playedLineRef.current.setAttribute('x1', a.x.toFixed(1));
          playedLineRef.current.setAttribute('y1', a.y.toFixed(1));
          playedLineRef.current.setAttribute('x2', b.x.toFixed(1));
          playedLineRef.current.setAttribute('y2', b.y.toFixed(1));
          playedLineRef.current.setAttribute('stroke-width', strokeW.toFixed(1));
        }
      }

      if (
        reviewOverlay.showBest &&
        reviewOverlay.bestMoveUci !== null &&
        reviewOverlay.bestMoveUci !== reviewOverlay.uci &&
        bestLineRef.current !== null
      ) {
        try {
          const bp = parseUciDims(reviewOverlay.bestMoveUci, dims);
          const a = ctrl.projectSquareToPx(bp.from, 0.08);
          const b = ctrl.projectSquareToPx(bp.to, 0.08);
          if (a !== null && b !== null) {
            bestLineRef.current.setAttribute('x1', a.x.toFixed(1));
            bestLineRef.current.setAttribute('y1', a.y.toFixed(1));
            bestLineRef.current.setAttribute('x2', b.x.toFixed(1));
            bestLineRef.current.setAttribute('y2', b.y.toFixed(1));
            bestLineRef.current.setAttribute('stroke-width', strokeW.toFixed(1));
          }
        } catch {
          // ignore
        }
      }

      if (
        !reviewOverlay.showBest &&
        playedParsed !== null &&
        badgeCircleRef.current !== null &&
        badgeTextRef.current !== null
      ) {
        const dest = ctrl.projectSquareToPx(playedParsed.to, 0.14);
        if (dest !== null) {
          const r = Math.max(9, Math.min(15, width * 0.023));
          const cx = Math.min(width - r - 4, Math.max(r + 4, dest.x + r * 1.1));
          const cy = Math.min(height - r - 4, Math.max(r + 4, dest.y - r * 1.1));
          badgeCircleRef.current.setAttribute('cx', cx.toFixed(1));
          badgeCircleRef.current.setAttribute('cy', cy.toFixed(1));
          badgeCircleRef.current.setAttribute('r', r.toFixed(1));
          badgeTextRef.current.setAttribute('x', cx.toFixed(1));
          badgeTextRef.current.setAttribute('y', (cy + r * 0.36).toFixed(1));
          badgeTextRef.current.setAttribute(
            'font-size',
            (reviewOverlay.symbol.length > 1 ? r * 0.9 : r * 1.15).toFixed(1),
          );
        }
      }
    };
    syncSvgRef.current();
  });

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    let ctrl: ChessSceneController;
    try {
      ctrl = new ChessSceneController(host, themeId, {
        onSquareClick(sq) {
          clickRef.current(sq);
        },
        onDragMove(from, to) {
          dragRef.current(from, to);
        },
        onContextLost() {
          onFallbackTo2D();
        },
      });
    } catch {
      onFallbackTo2D();
      return;
    }
    ctrlRef.current = ctrl;
    ctrl.setOnRender(() => {
      syncSvgRef.current();
    });
    return () => {
      ctrl.setOnRender(null);
      ctrl.dispose();
      ctrlRef.current = null;
    };
    // Mount once; state syncs dynamically.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const ctrl = ctrlRef.current;
    if (ctrl === null) return;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const highlights: Board3DHighlightState = {
      selectedSquare,
      legalTargets,
      lastMoveFrom,
      lastMoveTo,
      checkSquare,
      premoveFrom: null,
      premoveTo: null,
      peekSquare: null,
      selectablePawnSquares: EMPTY_SET_SQ,
      postGameSecretSquares: EMPTY_SET_SQ,
      revealedQueenIds: EMPTY_SET_ID,
    };
    ctrl.syncState({
      dims,
      board,
      flipped,
      themeId,
      cameraMode,
      highlights,
      reducedMotion,
      moveCount: 0,
      lastMoveFrom,
      lastMoveTo,
      latestRevealEvent: null,
      replayTrigger: 0,
    });
  }, [
    board,
    cameraMode,
    checkSquare,
    dims,
    flipped,
    lastMoveFrom,
    lastMoveTo,
    legalTargets,
    selectedSquare,
    themeId,
  ]);

  const showDiffBest =
    reviewOverlay !== null &&
    reviewOverlay.showBest &&
    reviewOverlay.bestMoveUci !== null &&
    reviewOverlay.bestMoveUci !== reviewOverlay.uci;

  return (
    <div className="board-wrap board3d-wrap" data-testid="custom-board-3d">
      <div ref={hostRef} className="board3d-canvas-host" />
      {reviewOverlay !== null && (
        <svg
          ref={svgRef}
          className="board3d-review-overlay"
          viewBox="0 0 600 600"
          aria-hidden="true"
        >
          <defs>
            <marker
              id="hqc-played-head"
              markerWidth="3"
              markerHeight="3"
              refX="2.1"
              refY="1.5"
              orient="auto"
            >
              <polygon points="0 0, 3 1.5, 0 3" fill={reviewOverlay.color} />
            </marker>
            <marker
              id="hqc-best-head"
              markerWidth="3"
              markerHeight="3"
              refX="2.1"
              refY="1.5"
              orient="auto"
            >
              <polygon points="0 0, 3 1.5, 0 3" fill="#1f6f3b" />
            </marker>
          </defs>
          <line
            ref={playedLineRef}
            data-arrow-kind="played"
            stroke={reviewOverlay.color}
            strokeOpacity={showDiffBest ? 0.58 : 0.82}
            strokeWidth="7"
            strokeLinecap="round"
            markerEnd="url(#hqc-played-head)"
          />
          {showDiffBest && (
            <line
              ref={bestLineRef}
              data-arrow-kind="best"
              stroke="#1f6f3b"
              strokeOpacity="0.9"
              strokeWidth="7"
              strokeLinecap="round"
              markerEnd="url(#hqc-best-head)"
            />
          )}
          {!reviewOverlay.showBest && (
            <g data-testid="review-dest-badge">
              <circle
                ref={badgeCircleRef}
                r="13"
                fill={reviewOverlay.color}
                stroke="#ffffff"
                strokeWidth="2.2"
              />
              <text
                ref={badgeTextRef}
                textAnchor="middle"
                fill="#ffffff"
                fontSize={reviewOverlay.symbol.length > 1 ? '11' : '14'}
                fontWeight="800"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
              >
                {reviewOverlay.symbol}
              </text>
            </g>
          )}
        </svg>
      )}
    </div>
  );
}

export default CustomBoard3D;
