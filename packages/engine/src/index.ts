export {
  algebraicToSquare,
  fileOf,
  FILES,
  isLightSquare,
  isOnBoard,
  isValidSquare,
  makeSquare,
  oppositeColor,
  pieceSymbol,
  rankOf,
  RANKS,
  SQUARE_COUNT,
  squareToAlgebraic,
  START_FEN,
} from './coords.js';
export {
  applyMove,
  applySanMove,
  createGame,
  drawByAgreement,
  getLegalMoves,
  MoveRejectedError,
  perft,
  perftDivide,
  project,
  resign,
  tryApplyMove,
} from './engine.js';
export { formatFen, parseFen } from './fen.js';
export type { FenSerializableState, ParsedFen } from './fen.js';
export { exportPgn, gameResultToPgnToken, importPgn } from './pgn.js';
export type { ImportedPgn, PgnHeaders } from './pgn.js';
export {
  applyMoveToBoard,
  cloneBoard,
  findKingSquare,
  generateStandardLegalMoves,
  getEffectiveEnPassantSquare,
  isInCheck,
  isInsufficientMaterial,
  isLegalMoveOnBoard,
  isSquareAttacked,
} from './position.js';
export {
  formatTerminalSecretGuard,
  hasAnyTrueLegalMoveHQ,
  hiddenQueenRuleset,
} from './rulesets/hiddenQueen.js';
export type {
  GameOverSecretInfo,
  HiddenQueenPublicVariantState,
  HiddenQueenSetupConfig,
  HiddenQueenVariantState,
  HiddenQueenViewerSecret,
  RevealEvent,
  RevealReason,
  TerminalSecretGuardInfo,
} from './rulesets/hiddenQueen.js';
export { standardRuleset } from './rulesets/standard.js';
export {
  getCandidateEnemyPawns,
  pickBotSecretPawn,
  searchHiddenQueenFromView,
} from './search/determinize.js';
export type { DeterminizedResult, DeterminizeOptions } from './search/determinize.js';
export {
  DEFAULT_SECRECY_BONUS_CP,
  evaluateBoard,
  evaluateBoardWhite,
  MATERIAL_CP,
} from './search/eval.js';
export type { SecretEvalOptions } from './search/eval.js';
export {
  ENGINE_VERSION,
  REVEAL_TIMING_NOISE_THRESHOLD_PCT,
  reviewHiddenQueenGame,
  reviewStandardGame,
} from './search/review.js';
export type {
  GameReviewReport,
  RevealTimingNote,
  ReviewedMove,
  ReviewOptions,
  SecretChoiceNote,
} from './search/review.js';
export { evaluateRootMoves, MATE_SCORE, searchBestMove } from './search/search.js';
export type { ScoredMove, SearchOptions, SearchResult } from './search/search.js';
export { MAGNUS_BOOK_META } from './search/magnusBookData.js';
export type { BookMoveTuple } from './search/magnusBookData.js';
export { lookupMagnusBookMove } from './search/openingBook.js';
export type { BookLookupResult } from './search/openingBook.js';
export {
  averageAccuracy,
  classifyMoveByWinProbLoss,
  cpToWinProb,
  eloTierLabel,
  estimateSingleGameElo,
  moveAccuracyFromLoss,
} from './search/winProb.js';
export type { EloEstimateResult, MoveClassification } from './search/winProb.js';
export { formatSan, formatSanBase, formatUci, matchSanMove } from './san.js';
export {
  asPieceId,
  type BaseState,
  type CastlingRights,
  type Color,
  type CreateGameOptions,
  type DrawReason,
  type FullState,
  type GameResult,
  type Move,
  type MoveInput,
  type MoveKind,
  type MoveRecord,
  type Piece,
  type PieceId,
  type PieceRole,
  type PlayerView,
  type PromotionRole,
  type Ruleset,
  type Square,
  type TryApplyMoveResult,
  type Viewer,
} from './types.js';
export { computePositionKey } from './zobrist.js';
export {
  algebraicToSquareDims,
  assertValidBoardDims,
  DEFAULT_BOARD_DIMS,
  fileOfDims,
  formatUciDims,
  formatVariableFen,
  formatVariablePlacement,
  isLightSquareDims,
  isOnBoardDims,
  isStandard8x8StartPlacement,
  isValidBoardDims,
  isValidSquareDims,
  makeSquareDims,
  MAX_BOARD_DIM,
  MIN_BOARD_DIM,
  parseUciDims,
  parseVariableFen,
  rankOfDims,
  squareCountOf,
  squareToAlgebraicDims,
  VAR_FILES,
  VAR_RANKS,
  type BoardDims,
  type ParsedUciMove,
  type ParsedVariableFen,
} from './boardDims.js';
export { computeVariablePositionKey } from './variableZobrist.js';
export {
  applyVariableMove,
  applyVariableMoveToBoard,
  applyVariableSanMove,
  computeVariableEnPassantSquare,
  createVariableGame,
  createVariableGameFromFen,
  drawVariableGameByAgreement,
  findVariableKingSquare,
  formatVariableSan,
  formatVariableSanBase,
  generateVariableLegalMoves,
  generateVariablePseudoMoves,
  getVariableEffectiveEnPassantSquare,
  getVariableLegalMoves,
  isVariableInCheck,
  isVariableInsufficientMaterial,
  isVariableSquareAttacked,
  NO_CASTLING,
  resignVariableGame,
  updateVariableCastlingRights,
  variablePerft,
  type CreateVariableGameOptions,
  type VariableGameState,
} from './variablePosition.js';
export {
  ALL_PIECE_ROLES,
  autoPlaceCustomSetup,
  buildBoardFromCustomSetup,
  countPlacementsBySide,
  createGameFromCustomSetup,
  CUSTOM_SETUP_PRESETS,
  decodeCustomSetupFromUrlParam,
  emptyRoleCounts,
  encodeCustomSetupToUrlParam,
  parseCustomSetupFromJson,
  serializeCustomSetupToJson,
  totalRoleCounts,
  validateCustomSetup,
  type CustomPlacement,
  type CustomSetup,
  type CustomSetupErrorCode,
  type CustomSetupValidationError,
  type CustomSetupValidationResult,
  type RoleCounts,
} from './customSetup.js';
export {
  CUSTOM_MATE_SCORE,
  evaluateVariableCpWhite,
  evaluateVariableForTurn,
} from './search/customEval.js';
export {
  DEFAULT_CUSTOM_MAX_DEPTH,
  DEFAULT_CUSTOM_MAX_NODES,
  DEFAULT_CUSTOM_TIME_LIMIT_MS,
  reviewCustomGame,
  searchCustomBestMove,
  type CustomGameReviewReport,
  type CustomReviewedMove,
  type CustomSearchOptions,
  type CustomSearchResult,
} from './search/customSearch.js';
