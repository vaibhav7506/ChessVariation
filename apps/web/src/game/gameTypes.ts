import type {
  Color,
  GameReviewReport,
  HiddenQueenPublicVariantState,
  HiddenQueenViewerSecret,
  Move,
  PlayerView,
  RevealEvent,
  ReviewedMove,
  Square,
} from '@hidden-queen/engine';
import type { Premove } from './premove.js';

export type ScreenMode = 'mode-select' | 'playing';

export type GameModeId = 'standard' | 'hidden-queen';

export type OpponentType = 'human' | 'bot';

export type BotDifficultyId = 'easy' | 'medium' | 'hard';

export interface BotDifficultyConfig {
  readonly id: BotDifficultyId;
  readonly label: string;
  readonly maxDepth: number;
  readonly timeLimitMs: number;
  readonly sampleCount: number;
}

export const BOT_DIFFICULTIES: readonly BotDifficultyConfig[] = [
  { id: 'easy', label: 'Easy (depth 2)', maxDepth: 2, timeLimitMs: 300, sampleCount: 2 },
  { id: 'medium', label: 'Medium (depth 5)', maxDepth: 5, timeLimitMs: 900, sampleCount: 3 },
  { id: 'hard', label: 'Hard (1.8s, d8–10 avg)', maxDepth: 12, timeLimitMs: 1800, sampleCount: 3 },
];

export type SetupPhase =
  | 'pick-white'
  | 'curtain-to-black'
  | 'pick-black'
  | 'curtain-to-white'
  | 'active';

export interface ClockConfig {
  readonly id: string;
  readonly label: string;
  readonly baseMs: number;
  readonly incrementMs: number;
}

export const CLOCK_PRESETS: readonly (ClockConfig | null)[] = [
  null,
  { id: '3+2', label: '3+2', baseMs: 3 * 60 * 1000, incrementMs: 2 * 1000 },
  { id: '5+0', label: '5+0', baseMs: 5 * 60 * 1000, incrementMs: 0 },
  { id: '10+0', label: '10+0', baseMs: 10 * 60 * 1000, incrementMs: 0 },
  { id: '15+10', label: '15+10', baseMs: 15 * 60 * 1000, incrementMs: 10 * 1000 },
];

export interface ClockState {
  readonly config: ClockConfig;
  readonly remainingMs: Readonly<Record<Color, number>>;
  readonly running: boolean;
  readonly lastTickAt: number | null;
}

export interface PendingPromotion {
  readonly from: Square;
  readonly to: Square;
}

export type ReviewViewMode = 'summary' | 'steps';

export interface ReviewUiState {
  readonly open: boolean;
  readonly status: 'idle' | 'running' | 'done' | 'error';
  readonly viewMode: ReviewViewMode;
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly streamedMoves: readonly ReviewedMove[];
  readonly report: GameReviewReport | null;
  readonly cacheHit: boolean;
  readonly error: string | null;
  readonly selectedPly: number | null;
  readonly showBestMove: boolean;
}

export interface PublicGameSnapshot {
  readonly screen: ScreenMode;
  readonly mode: GameModeId;
  readonly opponentType: OpponentType;
  readonly knowYourElo: boolean;
  readonly humanColor: Color;
  readonly botDifficulty: BotDifficultyConfig;
  readonly botThinking: boolean;
  readonly botError: string | null;
  readonly setupPhase: SetupPhase;
  readonly selectedSetupPawn: Square | null;
  readonly remindMeEnabled: boolean;
  readonly peeking: boolean;
  readonly revealEvents: readonly RevealEvent[];
  readonly latestRevealEvent: RevealEvent | null;
  readonly view: PlayerView<
    HiddenQueenPublicVariantState | undefined,
    HiddenQueenViewerSecret | undefined
  >;
  readonly legalMoves: readonly Move[];
  readonly selectedSquare: Square | null;
  readonly focusedSquare: Square;
  readonly pendingPromotion: PendingPromotion | null;
  readonly premove: Premove | null;
  readonly premoveQueue: readonly Premove[];
  readonly premoveNotice: string | null;
  readonly drawOfferFrom: Color | null;
  readonly confirmingResign: boolean;
  readonly flipped: boolean;
  readonly clock: ClockState | null;
  readonly timeoutWinner: Color | null;
  readonly announcement: string;
  readonly sanError: string | null;
  readonly canUndo: boolean;
  readonly review: ReviewUiState;
}
