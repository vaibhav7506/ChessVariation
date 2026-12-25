import {
  createGame,
  formatFen,
  getLegalMoves,
  hiddenQueenRuleset,
  standardRuleset,
  START_FEN,
  tryApplyMove,
  type Color,
  type FullState,
  type HiddenQueenPublicVariantState,
  type HiddenQueenSetupConfig,
  type HiddenQueenVariantState,
  type Move,
  type MoveRecord,
  type Piece,
  type PromotionRole,
  type ReviewedMove,
  type SecretChoiceNote,
  type Square,
} from '@hidden-queen/engine';

export type SandboxFullState =
  | {
      readonly kind: 'standard';
      readonly state: FullState<undefined, undefined>;
    }
  | {
      readonly kind: 'hidden-queen';
      readonly state: FullState<
        HiddenQueenVariantState,
        HiddenQueenPublicVariantState
      >;
    };

/**
 * Internal sandbox session held in GameContext only.
 * Public UI receives `SandboxPublicView` (no FullState exposed to components).
 */
export interface SandboxSession {
  readonly rulesetId: 'standard' | 'hidden-queen';
  readonly originPly: number;
  readonly startFen: string;
  readonly setupConfig?: HiddenQueenSetupConfig;
  readonly active: SandboxFullState;
  readonly movesSan: readonly string[];
  readonly lastFrom: Square | null;
  readonly lastTo: Square | null;
}

export interface SandboxPublicView {
  readonly rulesetId: 'standard' | 'hidden-queen';
  readonly originPly: number;
  readonly fen: string;
  readonly board: readonly (Piece | null)[];
  readonly turn: Color;
  readonly legalMoves: readonly Move[];
  readonly movesSan: readonly string[];
  readonly lastFrom: Square | null;
  readonly lastTo: Square | null;
  readonly inCheck: boolean;
  readonly isFinished: boolean;
  readonly evalCpWhite: number | null;
  readonly evalDepth: number | null;
  readonly bestReplySan: string | null;
  readonly pending: boolean;
  /** Secret squares known strictly post-game for HQ sandbox outline rendering. */
  readonly secretSquares: readonly Square[];
  readonly error: string | null;
}

export function extractSetupConfigFromNotes(
  secretNotes: readonly SecretChoiceNote[] | undefined,
): HiddenQueenSetupConfig | undefined {
  if (secretNotes === undefined) {
    return undefined;
  }
  const white = secretNotes.find((n) => n.color === 'w')?.pieceId;
  const black = secretNotes.find((n) => n.color === 'b')?.pieceId;
  if (white === undefined || black === undefined) {
    return undefined;
  }
  return { whiteSecretPieceId: white, blackSecretPieceId: black };
}

function getBase(active: SandboxFullState): FullState {
  return active.kind === 'standard' ? active.state : active.state;
}

/**
 * Creates a post-game sandbox positioned strictly BEFORE `targetMove.ply`.
 * Returns `null` during any live game state (`!isGameFinished || !isReviewOpen`).
 */
export function createSandboxSession(params: {
  readonly isGameFinished: boolean;
  readonly isReviewOpen: boolean;
  readonly rulesetId: 'standard' | 'hidden-queen';
  readonly targetMove: ReviewedMove;
  readonly history: readonly MoveRecord[];
  readonly secretNotes?: readonly SecretChoiceNote[];
}): SandboxSession | null {
  if (!params.isGameFinished || !params.isReviewOpen) {
    return null;
  }

  const preMoveCount = Math.max(0, params.targetMove.ply - 1);

  if (params.rulesetId === 'hidden-queen') {
    const setupConfig = extractSetupConfigFromNotes(params.secretNotes);
    if (setupConfig !== undefined && preMoveCount <= params.history.length) {
      let state = createGame(hiddenQueenRuleset, {
        fen: START_FEN,
        setupConfig,
      });
      for (let i = 0; i < preMoveCount; i++) {
        const rec = params.history[i];
        if (rec === undefined) break;
        const r = tryApplyMove(
          state,
          rec.move.promotion !== undefined
            ? { from: rec.move.from, to: rec.move.to, promotion: rec.move.promotion }
            : { from: rec.move.from, to: rec.move.to },
          hiddenQueenRuleset,
        );
        if (!r.ok) break;
        state = r.state;
      }
      return {
        rulesetId: 'hidden-queen',
        originPly: params.targetMove.ply,
        startFen: formatFen(state),
        setupConfig,
        active: { kind: 'hidden-queen', state },
        movesSan: [],
        lastFrom: null,
        lastTo: null,
      };
    }
  }

  // Standard (or fallback using targetMove.fenBefore).
  const startFen = params.targetMove.fenBefore ?? START_FEN;
  const stdState = createGame(standardRuleset, { fen: startFen });
  return {
    rulesetId: 'standard',
    originPly: params.targetMove.ply,
    startFen,
    active: { kind: 'standard', state: stdState },
    movesSan: [],
    lastFrom: null,
    lastTo: null,
  };
}

export function applySandboxMove(
  session: SandboxSession,
  input: { readonly from: Square; readonly to: Square; readonly promotion?: PromotionRole },
): { readonly ok: true; readonly session: SandboxSession } | { readonly ok: false; readonly message: string; readonly session?: SandboxSession } {
  const moveInput =
    input.promotion !== undefined
      ? { from: input.from, to: input.to, promotion: input.promotion }
      : { from: input.from, to: input.to };

  if (session.active.kind === 'standard') {
    const res = tryApplyMove(session.active.state, moveInput, standardRuleset);
    if (!res.ok) {
      return { ok: false, message: res.message };
    }
    const last = res.state.history[res.state.history.length - 1];
    return {
      ok: true,
      session: {
        ...session,
        active: { kind: 'standard', state: res.state },
        movesSan: [...session.movesSan, last?.san ?? ''],
        lastFrom: input.from,
        lastTo: input.to,
      },
    };
  }

  const res = tryApplyMove(session.active.state, moveInput, hiddenQueenRuleset);
  if (!res.ok) {
    return {
      ok: false,
      message: res.message,
      ...(res.reason === 'hidden-queen-check'
        ? {
            session: {
              ...session,
              active: { kind: 'hidden-queen', state: res.state },
            },
          }
        : {}),
    };
  }
  const last = res.state.history[res.state.history.length - 1];
  return {
    ok: true,
    session: {
      ...session,
      active: { kind: 'hidden-queen', state: res.state },
      movesSan: [...session.movesSan, last?.san ?? ''],
      lastFrom: input.from,
      lastTo: input.to,
    },
  };
}

export function toSandboxPublicView(
  session: SandboxSession,
  evalState: {
    readonly evalCpWhite: number | null;
    readonly evalDepth: number | null;
    readonly bestReplySan: string | null;
    readonly pending: boolean;
  },
  error: string | null,
): SandboxPublicView {
  const base = getBase(session.active);
  const legalMoves =
    session.active.kind === 'standard'
      ? getLegalMoves(session.active.state, standardRuleset)
      : getLegalMoves(session.active.state, hiddenQueenRuleset);

  const secretSquares: Square[] = [];
  if (session.active.kind === 'hidden-queen') {
    const secrets = session.active.state.variantState.secrets;
    for (let sq = 0; sq < 64; sq++) {
      const p = base.board[sq];
      if (p !== null && p !== undefined && (p.id === secrets.w || p.id === secrets.b)) {
        secretSquares.push(sq);
      }
    }
  }

  const last = base.history[base.history.length - 1];
  const inCheck = last?.san.endsWith('+') === true || last?.san.endsWith('#') === true;

  return {
    rulesetId: session.rulesetId,
    originPly: session.originPly,
    fen: formatFen(base),
    board: base.board,
    turn: base.turn,
    legalMoves,
    movesSan: session.movesSan,
    lastFrom: session.lastFrom,
    lastTo: session.lastTo,
    inCheck,
    isFinished: base.status.status !== 'ongoing',
    evalCpWhite: evalState.evalCpWhite,
    evalDepth: evalState.evalDepth,
    bestReplySan: evalState.bestReplySan,
    pending: evalState.pending,
    secretSquares,
    error,
  };
}
