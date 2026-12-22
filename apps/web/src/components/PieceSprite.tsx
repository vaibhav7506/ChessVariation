import type { Color, PieceRole } from '@hidden-queen/engine';

const ROLE_SYMBOL_ID: Record<PieceRole, string> = {
  p: 'hq-pawn',
  r: 'hq-rook',
  n: 'hq-knight',
  b: 'hq-bishop',
  q: 'hq-queen',
  k: 'hq-king',
};

/**
 * Original architectural minimalist SVG piece set (authored from scratch;
 * zero third-party license obligations). Mount once at the app root.
 */
export function PieceSprite() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
    >
      <symbol id="hq-pawn" viewBox="0 0 48 48">
        <g
          fill="currentColor"
          stroke="var(--hq-piece-outline, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M14 42 L14 38 L16.5 36.5 L19.4 27.6 L17.4 27.6 L17.4 25.1 L30.6 25.1 L30.6 27.6 L28.6 27.6 L31.5 36.5 L34 38 L34 42 Z" />
          <circle cx="24" cy="19.25" r="5.3" />
        </g>
        <line
          x1="16.2"
          y1="38.2"
          x2="31.8"
          y2="38.2"
          fill="none"
          stroke="var(--hq-piece-detail, Canvas)"
          strokeWidth="1.35"
          strokeLinecap="round"
          opacity="0.88"
        />
      </symbol>

      <symbol id="hq-rook" viewBox="0 0 48 48">
        <g
          fill="currentColor"
          stroke="var(--hq-piece-outline, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M12 42 L12 38 L14.5 36.5 L16 20 L12 18 L12 10 L17.5 10 L17.5 14.5 L21.25 14.5 L21.25 10 L26.75 10 L26.75 14.5 L30.5 14.5 L30.5 10 L36 10 L36 18 L32 20 L33.5 36.5 L36 38 L36 42 Z" />
        </g>
        <g
          fill="none"
          stroke="var(--hq-piece-detail, Canvas)"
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
          fill="currentColor"
          stroke="var(--hq-piece-outline, currentColor)"
          strokeWidth="var(--hq-piece-stroke-width, 1.75)"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M12 42 L12 38 L14.5 36.5 L15.5 31.25 L21.5 23.5 L15 26.25 L11.5 23.75 L11.5 20.5 L19 13.75 L21.25 9 L24.25 12.25 L29.5 14 L34 20.5 L34.75 30 L33.25 36.5 L36 38 L36 42 Z" />
        </g>
        <g
          fill="none"
          stroke="var(--hq-piece-detail, Canvas)"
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
          fill="var(--hq-piece-detail, Canvas)"
        />
      </symbol>

      <symbol id="hq-bishop" viewBox="0 0 48 48">
        <g
          fill="currentColor"
          stroke="var(--hq-piece-outline, currentColor)"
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
          stroke="var(--hq-piece-detail, Canvas)"
          strokeLinecap="round"
          opacity="0.92"
        >
          <line x1="28.3" y1="15" x2="23.4" y2="19.9" strokeWidth="2" />
          <line x1="14.2" y1="38.2" x2="33.8" y2="38.2" strokeWidth="1.35" />
        </g>
      </symbol>

      <symbol id="hq-queen" viewBox="0 0 48 48">
        <g
          fill="currentColor"
          stroke="var(--hq-piece-outline, currentColor)"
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
          stroke="var(--hq-piece-detail, Canvas)"
          strokeLinecap="round"
          opacity="0.9"
        >
          <line x1="16.9" y1="24.9" x2="31.1" y2="24.9" strokeWidth="1.35" />
          <line x1="13.8" y1="38.2" x2="34.2" y2="38.2" strokeWidth="1.35" />
        </g>
      </symbol>

      <symbol id="hq-king" viewBox="0 0 48 48">
        <g
          fill="currentColor"
          stroke="var(--hq-piece-outline, currentColor)"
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
          stroke="var(--hq-piece-detail, Canvas)"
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
}

export function ChessPiece({ color, role, small = false }: ChessPieceProps) {
  return (
    <svg
      className={`hq-piece hq-piece--${color}${small ? ' hq-piece--small' : ''}`}
      viewBox="0 0 48 48"
      aria-hidden="true"
    >
      <use href={`#${ROLE_SYMBOL_ID[role]}`} />
    </svg>
  );
}
