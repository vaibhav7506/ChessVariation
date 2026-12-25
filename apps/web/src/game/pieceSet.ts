export type PieceSetId = 'geometric' | 'classic';

export const PIECE_SET_STORAGE_KEY = 'hq-piece-set';
export const DEFAULT_PIECE_SET: PieceSetId = 'geometric';

export const PIECE_SETS: readonly { readonly id: PieceSetId; readonly label: string }[] = [
  { id: 'geometric', label: 'Geometric' },
  { id: 'classic', label: 'Classic' },
];

export function loadPieceSetPreference(): PieceSetId {
  try {
    const saved = window.localStorage.getItem(PIECE_SET_STORAGE_KEY);
    if (saved === 'geometric' || saved === 'classic') {
      return saved;
    }
  } catch {
    // Ignore storage errors (private mode / quota).
  }
  return DEFAULT_PIECE_SET;
}

export function savePieceSetPreference(pieceSet: PieceSetId): void {
  try {
    window.localStorage.setItem(PIECE_SET_STORAGE_KEY, pieceSet);
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}
