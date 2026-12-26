import type {
  BoardDims,
  Color,
  CustomSetup,
  HiddenQueenPublicVariantState,
  HiddenQueenSetupConfig,
  HiddenQueenViewerSecret,
  Move,
  PieceId,
  PlayerView,
  PromotionRole,
  Square,
} from '@hidden-queen/engine';

export type OnlineRulesetId = 'standard' | 'hidden-queen' | 'custom';

export type RoomPhase = 'waiting-for-opponent' | 'secret-setup' | 'playing' | 'finished';

export type ClientMessage =
  | {
      readonly type: 'create-room';
      readonly rulesetId: OnlineRulesetId;
      readonly customSetup?: CustomSetup;
    }
  | { readonly type: 'join-room'; readonly roomCode: string }
  | {
      readonly type: 'rejoin-room';
      readonly roomCode: string;
      readonly rejoinToken: string;
    }
  | { readonly type: 'pick-secret-pawn'; readonly pieceId: PieceId }
  | {
      readonly type: 'make-move';
      readonly from: Square;
      readonly to: Square;
      readonly promotion?: PromotionRole;
      /** Optional client hint indicating this move came from a queued premove. */
      readonly premove?: boolean;
    }
  | { readonly type: 'resign' }
  | { readonly type: 'offer-draw' }
  | { readonly type: 'accept-draw' }
  | { readonly type: 'decline-draw' };

export interface SeatPresence {
  readonly w: boolean;
  readonly b: boolean;
}

export interface SecretPickStatus {
  readonly w: boolean;
  readonly b: boolean;
}

export interface RoomSnapshotPayload {
  readonly roomCode: string;
  readonly rulesetId: OnlineRulesetId;
  readonly phase: RoomPhase;
  readonly yourColor: Color;
  readonly rejoinToken: string;
  readonly connected: SeatPresence;
  readonly forfeitDeadlineAt: Readonly<Record<Color, number | null>>;
  readonly secretPicked: SecretPickStatus;
  readonly drawOfferFrom: Color | null;
  /** Strictly projected PlayerView — NEVER FullState. */
  readonly view: PlayerView<
    HiddenQueenPublicVariantState | undefined,
    HiddenQueenViewerSecret | undefined
  >;
  /** Legal moves populated ONLY when it is `yourColor`'s turn during active play. */
  readonly legalMoves: readonly Move[];
  /** Revealed only AFTER the game has finished so clients can run Truth vs Belief review. */
  readonly postGameSecrets?: HiddenQueenSetupConfig;
  /** Present when `rulesetId === 'custom'` so clients know exact board size and initial setup. */
  readonly customDims?: BoardDims;
  readonly customSetup?: CustomSetup;
}

export type ServerMessage =
  | { readonly type: 'room-state'; readonly payload: RoomSnapshotPayload }
  | { readonly type: 'error'; readonly code: string; readonly message: string };
