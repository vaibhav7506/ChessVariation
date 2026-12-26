import {
  fileOfDims,
  isOnBoardDims,
  isValidBoardDims,
  makeSquareDims,
  MAX_BOARD_DIM,
  MIN_BOARD_DIM,
  rankOfDims,
  squareCountOf,
  squareToAlgebraicDims,
  type BoardDims,
} from './boardDims.js';
import {
  asPieceId,
  type Color,
  type Piece,
  type PieceRole,
  type Square,
} from './types.js';
import {
  createVariableGame,
  getVariableLegalMoves,
  isVariableInCheck,
  type VariableGameState,
} from './variablePosition.js';

export type RoleCounts = Readonly<Record<PieceRole, number>>;

export interface CustomPlacement {
  readonly square: Square;
  readonly color: Color;
  readonly role: PieceRole;
}

export interface CustomSetup {
  readonly width: number;
  readonly height: number;
  readonly counts: {
    readonly w: RoleCounts;
    readonly b: RoleCounts;
  };
  readonly placements: readonly CustomPlacement[];
  readonly turn: Color;
  readonly presetId?: string;
  readonly name?: string;
}

export type CustomSetupErrorCode =
  | 'INVALID_DIMS'
  | 'INVALID_COUNT'
  | 'OVERFLOW'
  | 'OUT_OF_BOUNDS'
  | 'DUPLICATE_SQUARE'
  | 'COUNT_MISMATCH'
  | 'MISSING_KING'
  | 'MULTIPLE_KINGS'
  | 'KINGS_ADJACENT'
  | 'PAWN_ON_PROMO_ROW'
  | 'START_IN_CHECK'
  | 'NO_LEGAL_MOVES';

export interface CustomSetupValidationError {
  readonly code: CustomSetupErrorCode;
  readonly message: string;
  readonly color?: Color;
  readonly square?: Square;
}

export interface CustomSetupValidationResult {
  readonly ok: boolean;
  readonly errors: readonly CustomSetupValidationError[];
}

export const ALL_PIECE_ROLES: readonly PieceRole[] = ['p', 'n', 'b', 'r', 'q', 'k'];

const ROLE_LABEL: Record<PieceRole, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export function emptyRoleCounts(): Record<PieceRole, number> {
  return { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
}

export function totalRoleCounts(counts: RoleCounts): number {
  return counts.p + counts.n + counts.b + counts.r + counts.q + counts.k;
}

export function countPlacementsBySide(
  placements: readonly CustomPlacement[],
): { w: Record<PieceRole, number>; b: Record<PieceRole, number> } {
  const w = emptyRoleCounts();
  const b = emptyRoleCounts();
  for (const p of placements) {
    const bucket = p.color === 'w' ? w : b;
    bucket[p.role] += 1;
  }
  return { w, b };
}

/** Ordering of file indices radiating outward from the center file. */
function centerOutFiles(width: number): number[] {
  const center = Math.floor((width - 1) / 2);
  const files: number[] = [];
  const used = new Set<number>();
  files.push(center);
  used.add(center);
  for (let delta = 1; files.length < width; delta++) {
    const right = center + delta;
    const left = center - delta;
    if (right < width && !used.has(right)) {
      files.push(right);
      used.add(right);
    }
    if (left >= 0 && !used.has(left)) {
      files.push(left);
      used.add(left);
    }
  }
  return files;
}

/**
 * Deterministic auto-placement for any `width x height` custom setup:
 * - Each side's king sits near the center of its back row.
 * - Other pieces (Q, R, B, N) fill outward on back rows.
 * - Pawns fill rows nearest the front facing the opponent (never on own promo row).
 * - If one side has many pieces (e.g. 40 pawns vs 4 pieces), extra rows are
 *   borrowed safely from the middle as long as total pieces fit the board.
 */
export function autoPlaceCustomSetup(input: {
  readonly width: number;
  readonly height: number;
  readonly counts: { readonly w: RoleCounts; readonly b: RoleCounts };
  readonly turn?: Color;
  readonly presetId?: string;
  readonly name?: string;
}): CustomSetup {
  const dims: BoardDims = { width: input.width, height: input.height };
  if (!isValidBoardDims(dims)) {
    return {
      width: input.width,
      height: input.height,
      counts: input.counts,
      placements: [],
      turn: input.turn ?? 'w',
      ...(input.presetId !== undefined ? { presetId: input.presetId } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
    };
  }

  const occupied = new Set<Square>();
  const placements: CustomPlacement[] = [];
  const files = centerOutFiles(dims.width);

  const placeAt = (color: Color, role: PieceRole, sq: Square): boolean => {
    if (occupied.has(sq)) return false;
    occupied.add(sq);
    placements.push({ square: sq, color, role });
    return true;
  };

  // Helper returning list of back-to-front ranks for a side.
  const ranksFromBack = (color: Color): number[] => {
    const out: number[] = [];
    if (color === 'w') {
      for (let r = 0; r < dims.height; r++) out.push(r);
    } else {
      for (let r = dims.height - 1; r >= 0; r--) out.push(r);
    }
    return out;
  };

  // 1. Place kings first near center of each side's back row.
  for (const color of ['w', 'b'] as const) {
    const kingCount = Math.max(0, input.counts[color].k);
    const backRanks = ranksFromBack(color);
    let placed = 0;
    for (const r of backRanks) {
      if (placed >= kingCount) break;
      for (const f of files) {
        if (placed >= kingCount) break;
        const sq = makeSquareDims(f, r, dims);
        if (placeAt(color, 'k', sq)) {
          placed++;
        }
      }
    }
  }

  // 2. Place non-pawn pieces (Q, R, B, N) on back rows outward from center.
  const pieceOrder: readonly PieceRole[] = ['q', 'r', 'b', 'n'];
  for (const color of ['w', 'b'] as const) {
    const queue: PieceRole[] = [];
    for (const role of pieceOrder) {
      const n = Math.max(0, input.counts[color][role]);
      for (let i = 0; i < n; i++) queue.push(role);
    }
    const backRanks = ranksFromBack(color);
    let qIdx = 0;
    for (const r of backRanks) {
      if (qIdx >= queue.length) break;
      for (const f of files) {
        if (qIdx >= queue.length) break;
        const role = queue[qIdx];
        if (role === undefined) break;
        if (placeAt(color, role, makeSquareDims(f, r, dims))) {
          qIdx++;
        }
      }
    }
  }

  // 3. Place pawns nearest each side's front rows (strictly off promo row).
  for (const color of ['w', 'b'] as const) {
    let remaining = Math.max(0, input.counts[color].p);
    if (remaining <= 0) continue;
    const promoRank = color === 'w' ? dims.height - 1 : 0;
    const pawnRanks: number[] = [];
    if (color === 'w') {
      // Fill from White's 2nd rank forward (leaves natural open center rows and allows double-step).
      for (let r = 1; r < promoRank; r++) pawnRanks.push(r);
      pawnRanks.push(0);
    } else {
      for (let r = dims.height - 2; r > promoRank; r--) pawnRanks.push(r);
      pawnRanks.push(dims.height - 1);
    }

    for (const r of pawnRanks) {
      if (remaining <= 0) break;
      for (let f = 0; f < dims.width; f++) {
        if (remaining <= 0) break;
        if (placeAt(color, 'p', makeSquareDims(f, r, dims))) {
          remaining--;
        }
      }
    }
  }

  return {
    width: dims.width,
    height: dims.height,
    counts: {
      w: { ...input.counts.w },
      b: { ...input.counts.b },
    },
    placements,
    turn: input.turn ?? 'w',
    ...(input.presetId !== undefined ? { presetId: input.presetId } : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
  };
}

export function buildBoardFromCustomSetup(setup: CustomSetup): (Piece | null)[] {
  const dims: BoardDims = { width: setup.width, height: setup.height };
  const board: (Piece | null)[] = Array.from({ length: squareCountOf(dims) }, () => null);
  const seq: Record<string, number> = {};
  for (const p of setup.placements) {
    if (!isOnBoardDims(fileOfDims(p.square, dims), rankOfDims(p.square, dims), dims)) {
      continue;
    }
    const key = `${p.color}-${p.role}`;
    const n = (seq[key] ?? 0) + 1;
    seq[key] = n;
    board[p.square] = {
      id: asPieceId(`${p.color}-${p.role}-${squareToAlgebraicDims(p.square, dims)}-${n}`),
      color: p.color,
      role: p.role,
    };
  }
  return board;
}

/**
 * Validates every structural and legality constraint for a CustomSetup config.
 */
export function validateCustomSetup(setup: CustomSetup): CustomSetupValidationResult {
  const errors: CustomSetupValidationError[] = [];
  const dims: BoardDims = { width: setup.width, height: setup.height };

  if (!isValidBoardDims(dims)) {
    errors.push({
      code: 'INVALID_DIMS',
      message: `Board size must be between ${MIN_BOARD_DIM} and ${MAX_BOARD_DIM} for both width and height.`,
    });
    return { ok: false, errors };
  }

  // Validate piece counts are non-negative integers.
  for (const color of ['w', 'b'] as const) {
    const sideLabel = color === 'w' ? 'White' : 'Black';
    for (const role of ALL_PIECE_ROLES) {
      const val = setup.counts[color][role];
      if (!Number.isInteger(val) || val < 0) {
        errors.push({
          code: 'INVALID_COUNT',
          color,
          message: `${sideLabel} ${ROLE_LABEL[role]} count must be a whole number of 0 or more.`,
        });
      }
    }
  }

  const maxSquares = squareCountOf(dims);
  const requestedTotal = totalRoleCounts(setup.counts.w) + totalRoleCounts(setup.counts.b);
  if (requestedTotal > maxSquares) {
    errors.push({
      code: 'OVERFLOW',
      message: `Too many pieces (${requestedTotal}) for a ${dims.width}x${dims.height} board (${maxSquares} squares).`,
    });
  }

  // Validate placements bounds, uniqueness, promo row, and king counts.
  const seenSquares = new Set<Square>();
  const placedCounts = countPlacementsBySide(setup.placements);
  let whiteKingSq: Square | null = null;
  let blackKingSq: Square | null = null;

  for (const p of setup.placements) {
    if (!Number.isInteger(p.square) || p.square < 0 || p.square >= maxSquares) {
      errors.push({
        code: 'OUT_OF_BOUNDS',
        color: p.color,
        square: p.square,
        message: `A piece is placed outside the ${dims.width}x${dims.height} board.`,
      });
      continue;
    }
    if (seenSquares.has(p.square)) {
      errors.push({
        code: 'DUPLICATE_SQUARE',
        color: p.color,
        square: p.square,
        message: `Two pieces occupy ${squareToAlgebraicDims(p.square, dims)}.`,
      });
      continue;
    }
    seenSquares.add(p.square);

    const rank = rankOfDims(p.square, dims);
    const promoRank = p.color === 'w' ? dims.height - 1 : 0;
    if (p.role === 'p' && rank === promoRank) {
      errors.push({
        code: 'PAWN_ON_PROMO_ROW',
        color: p.color,
        square: p.square,
        message: `${p.color === 'w' ? 'White' : 'Black'} pawn cannot start on its promotion row (${squareToAlgebraicDims(p.square, dims)}).`,
      });
    }

    if (p.role === 'k') {
      if (p.color === 'w' && whiteKingSq === null) whiteKingSq = p.square;
      if (p.color === 'b' && blackKingSq === null) blackKingSq = p.square;
    }
  }

  for (const color of ['w', 'b'] as const) {
    const sideLabel = color === 'w' ? 'White' : 'Black';
    if (setup.counts[color].k === 0 || placedCounts[color].k === 0) {
      errors.push({
        code: 'MISSING_KING',
        color,
        message: `${sideLabel} must have exactly one king.`,
      });
    } else if (setup.counts[color].k > 1 || placedCounts[color].k > 1) {
      errors.push({
        code: 'MULTIPLE_KINGS',
        color,
        message: `${sideLabel} cannot have more than one king.`,
      });
    }

    for (const role of ALL_PIECE_ROLES) {
      if (placedCounts[color][role] !== setup.counts[color][role]) {
        errors.push({
          code: 'COUNT_MISMATCH',
          color,
          message: `${sideLabel} ${ROLE_LABEL[role]} placements (${placedCounts[color][role]}) do not match count (${setup.counts[color][role]}).`,
        });
      }
    }
  }

  // Stop before legality checks if structural errors prevent safe board building.
  if (errors.length > 0 || whiteKingSq === null || blackKingSq === null) {
    return { ok: false, errors };
  }

  // Kings cannot start adjacent.
  const kdf = Math.abs(fileOfDims(whiteKingSq, dims) - fileOfDims(blackKingSq, dims));
  const kdr = Math.abs(rankOfDims(whiteKingSq, dims) - rankOfDims(blackKingSq, dims));
  if (Math.max(kdf, kdr) <= 1) {
    errors.push({
      code: 'KINGS_ADJACENT',
      message: 'The two kings cannot start on adjacent squares.',
    });
  }

  const board = buildBoardFromCustomSetup(setup);
  if (isVariableInCheck(board, dims, 'w')) {
    errors.push({
      code: 'START_IN_CHECK',
      color: 'w',
      message: 'White king cannot start in check.',
    });
  }
  if (isVariableInCheck(board, dims, 'b')) {
    errors.push({
      code: 'START_IN_CHECK',
      color: 'b',
      message: 'Black king cannot start in check.',
    });
  }

  if (errors.length === 0) {
    const game = createVariableGame({
      dims,
      board,
      turn: setup.turn,
    });
    if (getVariableLegalMoves(game).length === 0) {
      errors.push({
        code: 'NO_LEGAL_MOVES',
        color: setup.turn,
        message: `${setup.turn === 'w' ? 'White' : 'Black'} has no legal move to start the game.`,
      });
    }
  }

  return { ok: errors.length === 0, errors };
}

export function createGameFromCustomSetup(setup: CustomSetup): VariableGameState {
  const result = validateCustomSetup(setup);
  if (!result.ok) {
    const summary = result.errors.map((e) => e.message).join(' ');
    throw new Error(`Invalid custom setup: ${summary}`);
  }
  return createVariableGame({
    dims: { width: setup.width, height: setup.height },
    board: buildBoardFromCustomSetup(setup),
    turn: setup.turn,
  });
}

// ---------- Built-in presets (all validated in tests) ----------

function makeStandardLikePreset(
  presetId: string,
  name: string,
  width: number,
  height: number,
  w: RoleCounts,
  b: RoleCounts,
): CustomSetup {
  return autoPlaceCustomSetup({ width, height, counts: { w, b }, turn: 'w', presetId, name });
}

export const CUSTOM_SETUP_PRESETS: readonly CustomSetup[] = [
  makeStandardLikePreset(
    'horde-style',
    'Horde-style',
    8,
    8,
    { p: 24, n: 0, b: 0, r: 0, q: 0, k: 1 },
    { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 },
  ),
  makeStandardLikePreset(
    'queen-rooks-vs-40-pawns',
    'Queen & Rooks vs 40 Pawns',
    10,
    10,
    { p: 40, n: 0, b: 0, r: 0, q: 0, k: 1 },
    { p: 0, n: 0, b: 0, r: 2, q: 1, k: 1 },
  ),
  makeStandardLikePreset(
    'small-6x6-skirmish',
    'Small 6x6 Skirmish',
    6,
    6,
    { p: 6, n: 1, b: 1, r: 1, q: 1, k: 1 },
    { p: 6, n: 1, b: 1, r: 1, q: 1, k: 1 },
  ),
  makeStandardLikePreset(
    'grand-10x10',
    '10x10 Grand Chess',
    10,
    10,
    { p: 10, n: 2, b: 2, r: 2, q: 1, k: 1 },
    { p: 10, n: 2, b: 2, r: 2, q: 1, k: 1 },
  ),
  makeStandardLikePreset(
    'knights-vs-bishops',
    'Knights vs Bishops',
    8,
    8,
    { p: 8, n: 4, b: 0, r: 0, q: 0, k: 1 },
    { p: 8, n: 0, b: 4, r: 0, q: 0, k: 1 },
  ),
];

// ---------- JSON & URL-safe serialization (runtime-agnostic) ----------

export function serializeCustomSetupToJson(setup: CustomSetup): string {
  return JSON.stringify({
    v: 1,
    width: setup.width,
    height: setup.height,
    turn: setup.turn,
    counts: setup.counts,
    placements: setup.placements.map((p) => [p.square, p.color, p.role]),
    ...(setup.presetId !== undefined ? { presetId: setup.presetId } : {}),
    ...(setup.name !== undefined ? { name: setup.name } : {}),
  });
}

function isRole(v: unknown): v is PieceRole {
  return v === 'p' || v === 'n' || v === 'b' || v === 'r' || v === 'q' || v === 'k';
}

function parseCounts(raw: unknown): RoleCounts | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const out = emptyRoleCounts();
  for (const role of ALL_PIECE_ROLES) {
    const val = obj[role];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) return null;
    out[role] = val;
  }
  return out;
}

export function parseCustomSetupFromJson(json: string): CustomSetup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Invalid custom setup JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Invalid custom setup payload.');
  }
  const obj = parsed as Record<string, unknown>;
  const width = obj['width'];
  const height = obj['height'];
  const turn = obj['turn'];
  const countsObj = obj['counts'];
  const placementsRaw = obj['placements'];

  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    (turn !== 'w' && turn !== 'b') ||
    typeof countsObj !== 'object' ||
    countsObj === null ||
    !Array.isArray(placementsRaw)
  ) {
    throw new Error('Custom setup JSON is missing required fields.');
  }

  const cMap = countsObj as Record<string, unknown>;
  const wCounts = parseCounts(cMap['w']);
  const bCounts = parseCounts(cMap['b']);
  if (wCounts === null || bCounts === null) {
    throw new Error('Custom setup piece counts are invalid.');
  }

  const placements: CustomPlacement[] = [];
  for (const entry of placementsRaw) {
    if (Array.isArray(entry) && entry.length === 3) {
      const [sq, color, role] = entry as [unknown, unknown, unknown];
      if (typeof sq === 'number' && (color === 'w' || color === 'b') && isRole(role)) {
        placements.push({ square: sq, color, role });
        continue;
      }
    } else if (typeof entry === 'object' && entry !== null) {
      const pObj = entry as Record<string, unknown>;
      const sq = pObj['square'];
      const color = pObj['color'];
      const role = pObj['role'];
      if (typeof sq === 'number' && (color === 'w' || color === 'b') && isRole(role)) {
        placements.push({ square: sq, color, role });
        continue;
      }
    }
    throw new Error('Invalid placement entry in custom setup JSON.');
  }

  const presetId = typeof obj['presetId'] === 'string' ? obj['presetId'] : undefined;
  const name = typeof obj['name'] === 'string' ? obj['name'] : undefined;

  return {
    width,
    height,
    counts: { w: wCounts, b: bCounts },
    placements,
    turn,
    ...(presetId !== undefined ? { presetId } : {}),
    ...(name !== undefined ? { name } : {}),
  };
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const trip = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(trip >> 18) & 63] ?? 'A';
    out += B64_CHARS[(trip >> 12) & 63] ?? 'A';
    if (i + 1 < bytes.length) out += B64_CHARS[(trip >> 6) & 63] ?? 'A';
    if (i + 2 < bytes.length) out += B64_CHARS[trip & 63] ?? 'A';
  }
  return out;
}

function base64UrlToBytes(input: string): Uint8Array {
  const clean = input.replace(/=+$/g, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i] ?? '');
    const c1 = B64_CHARS.indexOf(clean[i + 1] ?? '');
    const c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2] ?? '') : -1;
    const c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3] ?? '') : -1;
    if (c0 < 0 || c1 < 0 || (i + 2 < clean.length && c2 < 0) || (i + 3 < clean.length && c3 < 0)) {
      throw new Error('Invalid base64url character in custom setup parameter.');
    }
    const trip = (c0 << 18) | (c1 << 12) | ((c2 >= 0 ? c2 : 0) << 6) | (c3 >= 0 ? c3 : 0);
    out.push((trip >> 16) & 255);
    if (c2 >= 0) out.push((trip >> 8) & 255);
    if (c3 >= 0) out.push(trip & 255);
  }
  return new Uint8Array(out);
}

function utf8Encode(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i++] ?? 0;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      const b1 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      const b1 = bytes[i++] ?? 0;
      const b2 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else {
      const b1 = bytes[i++] ?? 0;
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      const cp =
        ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      const off = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (off >> 10), 0xdc00 + (off & 0x3ff));
    }
  }
  return out;
}

/** Encodes a CustomSetup into a compact URL-safe parameter (works in Node & browsers). */
export function encodeCustomSetupToUrlParam(setup: CustomSetup): string {
  const json = serializeCustomSetupToJson(setup);
  return bytesToBase64Url(utf8Encode(json));
}

/** Decodes a CustomSetup from a URL-safe parameter produced by `encodeCustomSetupToUrlParam`. */
export function decodeCustomSetupFromUrlParam(param: string): CustomSetup {
  const bytes = base64UrlToBytes(param.trim());
  return parseCustomSetupFromJson(utf8Decode(bytes));
}
