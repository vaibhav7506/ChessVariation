import type { Color, PieceRole } from '@hidden-queen/engine';
import { createContext, useContext, type ReactNode } from 'react';
import { DEFAULT_PIECE_SET, type PieceSetId } from '../game/pieceSet.js';

const CLASSIC_SYMBOL_ID: Record<PieceRole, string> = {
  p: 'hq-pawn',
  r: 'hq-rook',
  n: 'hq-knight',
  b: 'hq-bishop',
  q: 'hq-queen',
  k: 'hq-king',
};

const GEOMETRIC_SYMBOL_ID: Record<PieceRole, string> = {
  p: 'geo-pawn',
  r: 'geo-rook',
  n: 'geo-knight',
  b: 'geo-bishop',
  q: 'geo-queen',
  k: 'geo-king',
};

const PieceSetContext = createContext<PieceSetId>(DEFAULT_PIECE_SET);

export function PieceSetProvider({
  value,
  children,
}: {
  readonly value: PieceSetId;
  readonly children: ReactNode;
}) {
  return <PieceSetContext.Provider value={value}>{children}</PieceSetContext.Provider>;
}

/**
 * Dual original SVG piece sprites ("Geometric" default + "Classic"), authored
 * from scratch with zero third-party license obligations. Colors flow through
 * CSS tokens `--piece-fill`, `--piece-line`, `--piece-detail`, `--piece-accent`.
 * Mount once at the app root.
 */
export function PieceSprite() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
    >
      {/* ---------- GEOMETRIC (default archive / ink set) ---------- */}
      <symbol id="geo-pawn" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, #1b222c)"
          strokeWidth="var(--hq-piece-stroke-width, 1.85)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M12 43 L12 38.5 L15.5 36 L18.2 26.2 L29.8 26.2 L32.5 36 L36 38.5 L36 43 Z" />
          <rect x="15.5" y="23" width="17" height="3.4" rx="1.4" />
          <circle cx="24" cy="16.2" r="6.7" />
        </g>
        <g fill="none" stroke="var(--piece-detail, Canvas)" strokeLinecap="round" opacity="0.9">
          <line x1="15.2" y1="38.8" x2="32.8" y2="38.8" strokeWidth="1.4" />
          <line x1="18.6" y1="24.7" x2="29.4" y2="24.7" strokeWidth="1.2" />
        </g>
      </symbol>

      <symbol id="geo-rook" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, #1b222c)"
          strokeWidth="var(--hq-piece-stroke-width, 1.85)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M11 43 L11 38 L15 35.5 L16.2 20.5 L31.8 20.5 L33 35.5 L37 38 L37 43 Z" />
          <path d="M11 9.5 L17.2 9.5 L17.2 14 L21 14 L21 9.5 L27 9.5 L27 14 L30.8 14 L30.8 9.5 L37 9.5 L37 18 L32.4 20.5 L15.6 20.5 L11 18 Z" />
        </g>
        <g fill="none" stroke="var(--piece-detail, Canvas)" strokeLinecap="round" opacity="0.9">
          <line x1="14.2" y1="38.5" x2="33.8" y2="38.5" strokeWidth="1.4" />
          <line x1="16.5" y1="19.6" x2="31.5" y2="19.6" strokeWidth="1.3" />
          <line x1="24" y1="25" x2="24" y2="32" strokeWidth="2.1" />
        </g>
      </symbol>

      <symbol id="geo-knight" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, #1b222c)"
          strokeWidth="var(--hq-piece-stroke-width, 1.85)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M11 43 L11 38.2 L14.8 35.8 L15.8 30.8 L22.2 23.2 L15 26.8 L11 23.8 L12.2 18.6 L20.2 12.6 L21.8 7.5 L25.6 11.4 L31.2 13.6 L35.8 20.6 L36.2 31.8 L33.6 35.8 L37 38.2 L37 43 Z" />
        </g>
        <g fill="none" stroke="var(--piece-detail, Canvas)" strokeLinecap="round" opacity="0.9">
          <path d="M25.6 13.4 L29.4 19.8 L30.2 33.2" strokeWidth="1.55" strokeLinejoin="round" />
          <line x1="14.2" y1="38.6" x2="33.8" y2="38.6" strokeWidth="1.4" />
          <line x1="14.8" y1="22.8" x2="17.2" y2="21.4" strokeWidth="1.35" />
        </g>
        <circle cx="19.6" cy="17.4" r="1.5" fill="var(--piece-detail, Canvas)" />
      </symbol>

      <symbol id="geo-bishop" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, #1b222c)"
          strokeWidth="var(--hq-piece-stroke-width, 1.85)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M11.5 43 L11.5 38.2 L15.2 35.8 L18.5 26.8 L29.5 26.8 L32.8 35.8 L36.5 38.2 L36.5 43 Z" />
          <rect x="15.8" y="24" width="16.4" height="3" rx="1.2" />
          <path d="M17.8 24 C15.2 19 17.2 13.2 24 9.8 C30.8 13.2 32.8 19 30.2 24 Z" />
          <circle cx="24" cy="7.8" r="2.5" />
        </g>
        <g fill="none" stroke="var(--piece-detail, Canvas)" strokeLinecap="round" opacity="0.92">
          <line x1="28.6" y1="14.2" x2="22.6" y2="20.2" strokeWidth="2.1" />
          <line x1="14.6" y1="38.6" x2="33.4" y2="38.6" strokeWidth="1.4" />
        </g>
      </symbol>

      <symbol id="geo-queen" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, #1b222c)"
          strokeWidth="var(--hq-piece-stroke-width, 1.85)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M10.5 43 L10.5 38 L14 35.6 L17 26.8 L31 26.8 L34 35.6 L37.5 38 L37.5 43 Z" />
          <path d="M15.6 24.4 L10.2 14.8 L17.6 20 L18.4 10.6 L21.8 18.8 L24 8.8 L26.2 18.8 L29.6 10.6 L30.4 20 L37.8 14.8 L32.4 24.4 Z" />
          <circle cx="9.8" cy="13.4" r="2.2" />
          <circle cx="18.2" cy="9.2" r="2.2" />
          <circle cx="24" cy="7.2" r="2.5" />
          <circle cx="29.8" cy="9.2" r="2.2" />
          <circle cx="38.2" cy="13.4" r="2.2" />
        </g>
        {/* Dedicated accent collar + center jewel: quiet on normal queens, brass on revealed secret queen */}
        <rect
          x="14.8"
          y="23.8"
          width="18.4"
          height="3.4"
          rx="1.2"
          fill="var(--piece-accent, var(--piece-detail))"
          stroke="var(--piece-line, #1b222c)"
          strokeWidth="1.25"
        />
        <polygon
          points="24,14.8 26.6,18.2 24,21.6 21.4,18.2"
          fill="var(--piece-accent, var(--piece-detail))"
          stroke="var(--piece-line, #1b222c)"
          strokeWidth="1.05"
        />
        <line
          x1="13.6"
          y1="38.5"
          x2="34.4"
          y2="38.5"
          fill="none"
          stroke="var(--piece-detail, Canvas)"
          strokeWidth="1.4"
          strokeLinecap="round"
          opacity="0.9"
        />
      </symbol>

      <symbol id="geo-king" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, #1b222c)"
          strokeWidth="var(--hq-piece-stroke-width, 1.85)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M22.1 4 L25.9 4 L25.9 7.6 L29.5 7.6 L29.5 11.2 L25.9 11.2 L25.9 15.2 L22.1 15.2 L22.1 11.2 L18.5 11.2 L18.5 7.6 L22.1 7.6 Z" />
          <path d="M10.5 43 L10.5 38 L14 35.6 L16.8 26.8 L31.2 26.8 L34 35.6 L37.5 38 L37.5 43 Z" />
          <path d="M15.4 24.4 C11.8 20.8 11.6 15.4 16.4 13.8 C19.5 12.8 22.2 14.2 24 16.2 C25.8 14.2 28.5 12.8 31.6 13.8 C36.4 15.4 36.2 20.8 32.6 24.4 Z" />
          <rect x="14.8" y="23.8" width="18.4" height="3.2" rx="1.2" />
        </g>
        <g fill="none" stroke="var(--piece-detail, Canvas)" strokeLinecap="round" opacity="0.9">
          <line x1="24" y1="16.8" x2="24" y2="22.8" strokeWidth="1.6" />
          <line x1="13.6" y1="38.5" x2="34.4" y2="38.5" strokeWidth="1.4" />
        </g>
      </symbol>

      {/* ---------- CLASSIC (original architectural set) ---------- */}
      <symbol id="hq-pawn" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M13 42.5 L13 38.2 L16 36.2 L19 26.6 L16.6 26.6 L16.6 23.8 L31.4 23.8 L31.4 26.6 L29 26.6 L32 36.2 L35 38.2 L35 42.5 Z" />
          <circle cx="24" cy="17.6" r="5.9" />
        </g>
        <line
          x1="15.8"
          y1="38.5"
          x2="32.2"
          y2="38.5"
          fill="none"
          stroke="var(--piece-detail, Canvas)"
          strokeWidth="1.35"
          strokeLinecap="round"
          opacity="0.88"
        />
      </symbol>

      <symbol id="hq-rook" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M12 42 L12 38 L14.5 36.5 L16 20 L12 18 L12 10 L17.5 10 L17.5 14.5 L21.25 14.5 L21.25 10 L26.75 10 L26.75 14.5 L30.5 14.5 L30.5 10 L36 10 L36 18 L32 20 L33.5 36.5 L36 38 L36 42 Z" />
        </g>
        <g
          fill="none"
          stroke="var(--piece-detail, Canvas)"
          strokeLinecap="round"
          opacity="0.9"
        >
          <line x1="16.8" y1="20" x2="31.2" y2="20" strokeWidth="1.4" />
          <line x1="24" y1="24.5" x2="24" y2="30.8" strokeWidth="1.8" />
          <line x1="14.2" y1="38.2" x2="33.8" y2="38.2" strokeWidth="1.35" />
        </g>
      </symbol>

      <symbol id="hq-knight" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M12 42 L12 38 L14.5 36.5 L15.5 31.25 L21.5 23.5 L15 26.25 L11.5 23.75 L11.5 20.5 L19 13.75 L21.25 9 L24.25 12.25 L29.5 14 L34 20.5 L34.75 30 L33.25 36.5 L36 38 L36 42 Z" />
        </g>
        <g
          fill="none"
          stroke="var(--piece-detail, Canvas)"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.9"
        >
          <path d="M24.8 14.3 L28.1 19.6 L29.4 33" strokeWidth="1.45" />
          <line x1="21.5" y1="23.5" x2="23.8" y2="20.4" strokeWidth="1.4" />
          <line x1="14.2" y1="38.2" x2="33.8" y2="38.2" strokeWidth="1.35" />
        </g>
        <circle
          cx="19"
          cy="18.25"
          r="1.35"
          fill="var(--piece-detail, Canvas)"
        />
      </symbol>

      <symbol id="hq-bishop" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M12 42 L12 38 L14.5 36.5 L19 27.5 L17 27.5 L17 25 L31 25 L31 27.5 L29 27.5 L33.5 36.5 L36 38 L36 42 Z" />
          <path d="M18.25 25 C15.25 20.5 16.5 14.7 24 10.2 C31.5 14.7 32.75 20.5 29.75 25 Z" />
          <circle cx="24" cy="8.4" r="2.0" />
        </g>
        <g
          fill="none"
          stroke="var(--piece-detail, Canvas)"
          strokeLinecap="round"
          opacity="0.92"
        >
          <line x1="28.3" y1="15" x2="23.4" y2="19.9" strokeWidth="2" />
          <line x1="14.2" y1="38.2" x2="33.8" y2="38.2" strokeWidth="1.35" />
        </g>
      </symbol>

      <symbol id="hq-queen" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M11 42 L11 38 L14 36.5 L17.5 27.25 L15.5 27.25 L15.5 24.75 L32.5 24.75 L32.5 27.25 L30.5 27.25 L34 36.5 L37 38 L37 42 Z" />
          <path d="M16 24.75 L10.6 15.25 L17.25 20.5 L17.9 11.75 L21.75 19.75 L24 9.75 L26.25 19.75 L30.1 11.75 L30.75 20.5 L37.4 15.25 L32 24.75 Z" />
          <circle cx="10.1" cy="14" r="1.95" />
          <circle cx="17.7" cy="10.2" r="1.95" />
          <circle cx="24" cy="7.9" r="2.2" />
          <circle cx="30.3" cy="10.2" r="1.95" />
          <circle cx="37.9" cy="14" r="1.95" />
        </g>
        <g
          fill="none"
          stroke="var(--piece-detail, Canvas)"
          strokeLinecap="round"
          opacity="0.9"
        >
          <line x1="16.9" y1="24.9" x2="31.1" y2="24.9" strokeWidth="1.35" />
          <line x1="13.8" y1="38.2" x2="34.2" y2="38.2" strokeWidth="1.35" />
        </g>
        {/* Subtle brass ring/collar shown ONLY when this queen is a revealed secret queen */}
        <circle
          cx="24"
          cy="24.5"
          r="21"
          fill="none"
          stroke="var(--hq-brass, #b08535)"
          strokeWidth="2.4"
          opacity="var(--hq-classic-brass-ring, 0)"
        />
      </symbol>

      <symbol id="hq-king" viewBox="0 0 48 48">
        <g
          fill="var(--piece-fill, currentColor)"
          stroke="var(--piece-line, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M22.3 4 L25.7 4 L25.7 7.1 L28.9 7.1 L28.9 10.2 L25.7 10.2 L25.7 15.2 L22.3 15.2 L22.3 10.2 L19.1 10.2 L19.1 7.1 L22.3 7.1 Z" />
          <path d="M10.5 42 L10.5 38 L13.5 36.5 L16.75 27.25 L14.75 27.25 L14.75 24.75 L33.25 24.75 L33.25 27.25 L31.25 27.25 L34.5 36.5 L37.5 38 L37.5 42 Z" />
          <path d="M15.75 24.75 C12.5 21.5 11.75 16 16.5 14.25 C19.5 13.1 22.25 14.25 24 16 C25.75 14.25 28.5 13.1 31.5 14.25 C36.25 16 35.5 21.5 32.25 24.75 Z" />
        </g>
        <g
          fill="none"
          stroke="var(--piece-detail, Canvas)"
          strokeLinecap="round"
          opacity="0.9"
        >
          <line x1="24" y1="16.6" x2="24" y2="23.2" strokeWidth="1.5" />
          <line x1="16.4" y1="24.9" x2="31.6" y2="24.9" strokeWidth="1.35" />
          <line x1="13.2" y1="38.2" x2="34.8" y2="38.2" strokeWidth="1.35" />
        </g>
      </symbol>
    </svg>
  );
}

interface ChessPieceProps {
  readonly color: Color;
  readonly role: PieceRole;
  readonly small?: boolean;
  readonly pieceSet?: PieceSetId;
  readonly revealedSecretQueen?: boolean;
}

export function ChessPiece({
  color,
  role,
  small = false,
  pieceSet,
  revealedSecretQueen = false,
}: ChessPieceProps) {
  const contextSet = useContext(PieceSetContext);
  const activeSet = pieceSet ?? contextSet;
  const symbolId =
    activeSet === 'classic'
      ? CLASSIC_SYMBOL_ID[role]
      : GEOMETRIC_SYMBOL_ID[role];

  return (
    <svg
      className={`hq-piece hq-piece--${color}${small ? ' hq-piece--small' : ''}${
        revealedSecretQueen && role === 'q' ? ' hq-piece--revealed-queen' : ''
      }`}
      data-piece-set={activeSet}
      data-revealed-queen={revealedSecretQueen && role === 'q' ? 'true' : undefined}
      viewBox="0 0 48 48"
      aria-hidden="true"
    >
      <use href={`#${symbolId}`} />
    </svg>
  );
}
