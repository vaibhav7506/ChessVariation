export type Color = 'w' | 'b';

export type PieceRole = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

export type PromotionRole = Exclude<PieceRole, 'p' | 'k'>;

/** Stable piece identifier (independent of the square the piece occupies). */
export type PieceId = string & { readonly __brand: 'PieceId' };

export function asPieceId(id: string): PieceId {
  return id as PieceId;
}

/** Square index 0..63 where a1 = 0, h1 = 7, a8 = 56, h8 = 63. */
export type Square = number;

export interface Piece {
  readonly id: PieceId;
  readonly color: Color;
  readonly role: PieceRole;
}

export interface CastlingRights {
  readonly wK: boolean;
  readonly wQ: boolean;
  readonly bK: boolean;
  readonly bQ: boolean;
}

export type MoveKind =
  | 'normal'
  | 'double-pawn'
  | 'en-passant'
  | 'castle-kingside'
  | 'castle-queenside'
  | 'promotion';

export interface Move {
  readonly from: Square;
  readonly to: Square;
  readonly pieceId: PieceId;
  readonly pieceRole: PieceRole;
  readonly kind: MoveKind;
  readonly capturedPieceId?: PieceId;
  readonly capturedRole?: PieceRole;
  readonly capturedSquare?: Square;
  readonly promotion?: PromotionRole;
  readonly variantMeta?: Readonly<Record<string, unknown>>;
}

export interface MoveInput {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionRole;
}

export interface MoveRecord {
  readonly move: Move;
  readonly san: string;
  readonly uci: string;
  readonly fenAfterPublic: string;
  /** Hex-encoded 64-bit Zobrist hash so MoveRecord stays JSON-serializable. */
  readonly positionKeyAfter: string;
  readonly halfMoveClockBefore: number;
  readonly castlingRightsBefore: CastlingRights;
  readonly enPassantSquareBefore: Square | null;
  readonly revealedPieceId?: PieceId;
}

export type DrawReason =
  | 'stalemate'
  | 'fifty-move'
  | 'threefold-repetition'
  | 'insufficient-material'
  | 'agreement';

export type GameResult =
  | { readonly status: 'ongoing' }
  | { readonly status: 'checkmate'; readonly winner: Color }
  | { readonly status: 'draw'; readonly reason: DrawReason }
  | { readonly status: 'resigned'; readonly winner: Color };

export type Viewer = Color | 'spectator';

export interface BaseState {
  readonly board: readonly (Piece | null)[];
  readonly turn: Color;
  readonly castling: CastlingRights;
  readonly enPassantSquare: Square | null;
  readonly halfMoveClock: number;
  readonly fullMoveNumber: number;
  readonly history: readonly MoveRecord[];
  readonly positionCounts: ReadonlyMap<bigint, number>;
  readonly capturedPieces: readonly Piece[];
  readonly status: GameResult;
}

/**
 * Authoritative game state held exclusively by the engine / server.
 * Never pass FullState directly to UI components, bots, or network clients;
 * always project it through `project(state, viewer, ruleset)`.
 */
export interface FullState<TVariantState = unknown, TPublicVariant = unknown>
  extends BaseState {
  readonly __kind: 'FullState';
  readonly rulesetId: string;
  readonly variantState: TVariantState;
  readonly publicVariantState: TPublicVariant;
}

/**
 * Projected game view safe for a specific viewer.
 * Contains no `variantState` and no opponent unrevealed secrets.
 */
export interface PlayerView<TPublicVariant = unknown, TViewerSecret = unknown> {
  readonly __kind: 'PlayerView';
  readonly viewer: Viewer;
  readonly rulesetId: string;
  readonly board: readonly (Piece | null)[];
  readonly turn: Color;
  readonly castling: CastlingRights;
  readonly enPassantSquare: Square | null;
  readonly halfMoveClock: number;
  readonly fullMoveNumber: number;
  readonly lastMove: MoveRecord | null;
  readonly moveCount: number;
  readonly history: readonly MoveRecord[];
  readonly capturedPieces: readonly Piece[];
  readonly status: GameResult;
  readonly inCheck: boolean;
  readonly publicVariantState: TPublicVariant;
  readonly viewerSecret: TViewerSecret | null;
}

export interface MoveValidationResult<TVariantState, TPublicVariant> {
  readonly allowed: boolean;
  /** Optional updated state when rejection mutates public state (e.g. reveals a hidden queen). */
  readonly state?: FullState<TVariantState, TPublicVariant>;
  readonly revealedPieceId?: PieceId;
  readonly reason?: string;
  readonly message?: string;
}

export type TryApplyMoveResult<TVariantState = unknown, TPublicVariant = unknown> =
  | {
      readonly ok: true;
      readonly state: FullState<TVariantState, TPublicVariant>;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly message: string;
      readonly state: FullState<TVariantState, TPublicVariant>;
      readonly revealedPieceId?: PieceId;
    };

export interface Ruleset<
  TVariantState = undefined,
  TPublicVariant = undefined,
  TViewerSecret = undefined,
  TSetupConfig = undefined,
> {
  readonly id: string;
  readonly name: string;
  readonly defaultVariantState: TVariantState;
  readonly defaultPublicVariantState: TPublicVariant;
  initialSetup?(
    baseState: BaseState,
    config?: TSetupConfig,
  ): {
    readonly variantState: TVariantState;
    readonly publicVariantState: TPublicVariant;
  };
  generateMoves?(
    state: FullState<TVariantState, TPublicVariant>,
    baseMoves: readonly Move[],
  ): readonly Move[];
  /**
   * Optional authoritative move check run before applying a move.
   * Allows a variant to reject a publicly legal move and reveal hidden state
   * (e.g., walking into check from a hidden queen).
   */
  validateMove?(
    state: FullState<TVariantState, TPublicVariant>,
    move: Move,
  ): MoveValidationResult<TVariantState, TPublicVariant>;
  onMoveApplied?(
    prevState: FullState<TVariantState, TPublicVariant>,
    nextState: FullState<TVariantState, TPublicVariant>,
    move: Move,
  ): {
    readonly state: FullState<TVariantState, TPublicVariant>;
    readonly revealedPieceId?: PieceId;
    readonly resetHalfMoveClock?: boolean;
  };
  endConditions?(
    state: FullState<TVariantState, TPublicVariant>,
    baseResult: GameResult,
  ): GameResult;
  projectState?(
    state: FullState<TVariantState, TPublicVariant>,
    viewer: Viewer,
  ): {
    readonly publicVariantState: TPublicVariant;
    readonly viewerSecret: TViewerSecret | null;
    readonly history?: readonly MoveRecord[];
    readonly board?: readonly (Piece | null)[];
  };
}

export interface CreateGameOptions<TSetupConfig = undefined> {
  readonly fen?: string;
  readonly setupConfig?: TSetupConfig;
}
