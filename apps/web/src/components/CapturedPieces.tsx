import type { Color, Piece, PieceId, PieceRole } from '@hidden-queen/engine';
import { ChessPiece } from './PieceSprite.js';

const ROLE_VALUE: Record<PieceRole, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const ROLE_ORDER: Record<PieceRole, number> = {
  q: 0,
  r: 1,
  b: 2,
  n: 3,
  p: 4,
  k: 5,
};

function materialSum(board: readonly (Piece | null)[], color: Color): number {
  let total = 0;
  for (const piece of board) {
    if (piece?.color === color) {
      total += ROLE_VALUE[piece.role];
    }
  }
  return total;
}

interface CapturedPiecesProps {
  /** Color of the player whose captured trophies are displayed (opponent's lost pieces). */
  readonly owner: Color;
  readonly capturedPieces: readonly Piece[];
  readonly board: readonly (Piece | null)[];
  readonly revealedQueenIds?: ReadonlySet<PieceId>;
}

export function CapturedPieces({
  owner,
  capturedPieces,
  board,
  revealedQueenIds,
}: CapturedPiecesProps) {
  const capturedByOwner = capturedPieces
    .filter((piece) => piece.color !== owner)
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);

  const ownMaterial = materialSum(board, owner);
  const enemyMaterial = materialSum(board, owner === 'w' ? 'b' : 'w');
  const advantage = ownMaterial - enemyMaterial;

  return (
    <div
      className="captured-row"
      aria-label={
        capturedByOwner.length === 0
          ? 'No pieces captured'
          : `${capturedByOwner.length} captured` + (advantage > 0 ? `, plus ${advantage}` : '')
      }
    >
      {capturedByOwner.map((piece) => (
        <ChessPiece
          key={piece.id}
          color={piece.color}
          role={piece.role}
          small
          revealedSecretQueen={
            piece.role === 'q' && revealedQueenIds?.has(piece.id) === true
          }
        />
      ))}
      {advantage > 0 && <span className="material-diff">+{advantage}</span>}
    </div>
  );
}
