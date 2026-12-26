import type {
  BoardDims,
  Color,
  HiddenQueenPublicVariantState,
  HiddenQueenViewerSecret,
  PieceId,
  PlayerView,
  RevealEvent,
  Square,
} from '@hidden-queen/engine';

export type BoardViewMode = '3d-perspective' | '3d-top-down' | '2d';

export type Board3DThemeId = 'royal-emerald' | 'walnut-ivory' | 'obsidian-brass';

export interface Board3DThemeOption {
  readonly id: Board3DThemeId;
  readonly label: string;
}

export const BOARD_3D_THEMES: readonly Board3DThemeOption[] = [
  { id: 'royal-emerald', label: 'Royal Emerald & Marble' },
  { id: 'walnut-ivory', label: 'Classic Walnut & Ivory' },
  { id: 'obsidian-brass', label: 'Obsidian & Brass' },
];

export const BOARD_VIEW_STORAGE_KEY = 'hq-board-view-mode';
export const BOARD_3D_THEME_STORAGE_KEY = 'hq-board-3d-theme';

export type AnySafePlayerView = PlayerView<
  HiddenQueenPublicVariantState | undefined,
  HiddenQueenViewerSecret | undefined
>;

/**
 * Runtime guard enforcing that the 3D renderer ONLY ever receives a projected
 * `PlayerView` — never `FullState` or unrevealed opponent secret IDs.
 */
export function assertPlayerViewFor3D(view: AnySafePlayerView): void {
  const raw = view as unknown as Record<string, unknown>;
  if (raw['__kind'] !== 'PlayerView') {
    throw new Error('Board3D refused non-PlayerView input.');
  }
  if ('variantState' in raw || 'positionCounts' in raw) {
    throw new Error('Board3D refused object containing FullState fields.');
  }
}

export interface Board3DHighlightState {
  readonly selectedSquare: Square | null;
  readonly legalTargets: ReadonlyMap<Square, boolean>; // square -> isCapture
  readonly lastMoveFrom: Square | null;
  readonly lastMoveTo: Square | null;
  readonly checkSquare: Square | null;
  readonly premoveFrom: Square | null;
  readonly premoveTo: Square | null;
  readonly peekSquare: Square | null;
  readonly selectablePawnSquares: ReadonlySet<Square>;
  readonly postGameSecretSquares: ReadonlySet<Square>;
  readonly revealedQueenIds: ReadonlySet<PieceId>;
}

export interface RevealTrigger {
  readonly key: string;
  readonly square: Square;
  readonly color: Color;
  readonly pieceId: PieceId;
  readonly isCapture: boolean;
}

export interface Board3DSceneState {
  readonly dims?: BoardDims;
  readonly board: AnySafePlayerView['board'];
  readonly flipped: boolean;
  readonly themeId: Board3DThemeId;
  readonly cameraMode: 'perspective' | 'top-down';
  readonly highlights: Board3DHighlightState;
  readonly reducedMotion: boolean;
  readonly moveCount: number;
  readonly lastMoveFrom: Square | null;
  readonly lastMoveTo: Square | null;
  readonly latestRevealEvent: RevealEvent | null;
  readonly replayTrigger: number;
}

export function loadBoardViewModePreference(hasWebGL2: boolean): BoardViewMode {
  try {
    const saved = window.localStorage.getItem(BOARD_VIEW_STORAGE_KEY);
    if (saved === '3d-perspective' || saved === '3d-top-down' || saved === '2d') {
      return !hasWebGL2 && saved !== '2d' ? '2d' : saved;
    }
  } catch {
    // Ignore storage errors.
  }
  return hasWebGL2 ? '3d-perspective' : '2d';
}

export function saveBoardViewModePreference(mode: BoardViewMode): void {
  try {
    window.localStorage.setItem(BOARD_VIEW_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors.
  }
}

export function loadBoard3DThemePreference(): Board3DThemeId {
  try {
    const saved = window.localStorage.getItem(BOARD_3D_THEME_STORAGE_KEY);
    if (
      saved === 'royal-emerald' ||
      saved === 'walnut-ivory' ||
      saved === 'obsidian-brass'
    ) {
      return saved;
    }
  } catch {
    // Ignore storage errors.
  }
  return 'royal-emerald';
}

export function saveBoard3DThemePreference(theme: Board3DThemeId): void {
  try {
    window.localStorage.setItem(BOARD_3D_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors.
  }
}
