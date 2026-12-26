import { randomBytes } from 'node:crypto';
import {
  applyVariableMove,
  createGame,
  createGameFromCustomSetup,
  drawByAgreement,
  drawVariableGameByAgreement,
  getLegalMoves,
  getVariableLegalMoves,
  hiddenQueenRuleset,
  isVariableInCheck,
  oppositeColor,
  project,
  resign,
  resignVariableGame,
  standardRuleset,
  tryApplyMove,
  validateCustomSetup,
  type Color,
  type CustomSetup,
  type FullState,
  type HiddenQueenPublicVariantState,
  type HiddenQueenSetupConfig,
  type HiddenQueenVariantState,
  type HiddenQueenViewerSecret,
  type Move,
  type PieceId,
  type PlayerView,
  type PromotionRole,
  type VariableGameState,
} from '@hidden-queen/engine';
import type {
  OnlineRulesetId,
  RoomPhase,
  RoomSnapshotPayload,
  ServerMessage,
} from './protocol.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const MAX_CODE_ATTEMPTS = 16;
export const DEFAULT_MAX_ROOMS = 500;
export const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const DEFAULT_DISCONNECT_FORFEIT_MS = 60 * 1000; // 60 seconds

type RoomFullState =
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
    }
  | {
      readonly kind: 'custom';
      readonly state: VariableGameState;
      readonly setup: CustomSetup;
    };

export interface SeatRecord {
  readonly color: Color;
  readonly rejoinToken: string;
  connectionId: string | null;
  disconnectedAt: number | null;
}

export interface RoomRecord {
  readonly code: string;
  readonly rulesetId: OnlineRulesetId;
  phase: RoomPhase;
  readonly seats: { w: SeatRecord | null; b: SeatRecord | null };
  secretPicks: { w: PieceId | null; b: PieceId | null };
  secretConfig: HiddenQueenSetupConfig | null;
  active: RoomFullState;
  drawOfferFrom: Color | null;
  /** Tracks whether each seat already used its one silent hidden-queen premove reject this turn. */
  silentPremoveRejectUsed: { w: boolean; b: boolean };
  createdAt: number;
  updatedAt: number;
}

export interface DispatchEnvelope {
  readonly connectionId: string;
  readonly message: ServerMessage;
}

export interface RoomMutationResult {
  readonly ok: boolean;
  readonly roomCode?: string;
  readonly envelopes: readonly DispatchEnvelope[];
}

export interface RoomManagerOptions {
  readonly maxRooms?: number;
  readonly disconnectForfeitMs?: number;
  readonly codeGenerator?: () => string;
}

function generateRoomCode(length = ROOM_CODE_LENGTH): string {
  const bytes = randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) {
    const b = bytes[i] ?? 0;
    code += ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length] ?? 'A';
  }
  return code;
}

function generateRejoinToken(): string {
  return randomBytes(18).toString('base64url');
}

function errorEnvelope(
  connectionId: string,
  code: string,
  message: string,
): RoomMutationResult {
  return {
    ok: false,
    envelopes: [{ connectionId, message: { type: 'error', code, message } }],
  };
}

function baseTurnOf(active: RoomFullState): Color {
  return active.kind === 'custom' ? active.state.turn : active.state.turn;
}

function baseStatusOf(active: RoomFullState) {
  return active.kind === 'custom' ? active.state.status : active.state.status;
}

function legalMovesOf(active: RoomFullState): readonly Move[] {
  if (active.kind === 'standard') {
    return getLegalMoves(active.state, standardRuleset);
  }
  if (active.kind === 'hidden-queen') {
    return getLegalMoves(active.state, hiddenQueenRuleset);
  }
  return getVariableLegalMoves(active.state);
}

function projectForSeat(
  active: RoomFullState,
  seat: Color,
): PlayerView<
  HiddenQueenPublicVariantState | undefined,
  HiddenQueenViewerSecret | undefined
> {
  if (active.kind === 'standard') {
    return project(active.state, seat, standardRuleset);
  }
  if (active.kind === 'hidden-queen') {
    return project(active.state, seat, hiddenQueenRuleset);
  }
  const st = active.state;
  return {
    __kind: 'PlayerView',
    viewer: seat,
    rulesetId: 'custom',
    board: st.board,
    turn: st.turn,
    castling: st.castling,
    enPassantSquare: st.enPassantSquare,
    halfMoveClock: st.halfMoveClock,
    fullMoveNumber: st.fullMoveNumber,
    lastMove: st.history[st.history.length - 1] ?? null,
    moveCount: st.history.length,
    history: st.history,
    capturedPieces: st.capturedPieces,
    status: st.status,
    inCheck: isVariableInCheck(st.board, st.dims, st.turn),
    publicVariantState: undefined,
    viewerSecret: null,
  };
}

function buildSnapshot(
  room: RoomRecord,
  seat: Color,
  disconnectForfeitMs: number,
): RoomSnapshotPayload {
  const seatRecord = room.seats[seat];
  if (seatRecord === null) {
    throw new Error(`Seat ${seat} is empty`);
  }
  const canMove = room.phase === 'playing' && baseTurnOf(room.active) === seat;

  const deadlineFor = (color: Color): number | null => {
    const s = room.seats[color];
    if (
      room.phase !== 'playing' ||
      s === null ||
      s.connectionId !== null ||
      s.disconnectedAt === null
    ) {
      return null;
    }
    return s.disconnectedAt + disconnectForfeitMs;
  };

  return {
    roomCode: room.code,
    rulesetId: room.rulesetId,
    phase: room.phase,
    yourColor: seat,
    rejoinToken: seatRecord.rejoinToken,
    connected: {
      w: room.seats.w?.connectionId !== null,
      b: room.seats.b?.connectionId !== null,
    },
    forfeitDeadlineAt: {
      w: deadlineFor('w'),
      b: deadlineFor('b'),
    },
    secretPicked: {
      w: room.secretPicks.w !== null,
      b: room.secretPicks.b !== null,
    },
    drawOfferFrom: room.drawOfferFrom,
    view: projectForSeat(room.active, seat),
    legalMoves: canMove ? legalMovesOf(room.active) : [],
    ...(room.phase === 'finished' && room.secretConfig !== null
      ? { postGameSecrets: room.secretConfig }
      : {}),
    ...(room.active.kind === 'custom'
      ? {
          customDims: room.active.state.dims,
          customSetup: room.active.setup,
        }
      : {}),
  };
}

function broadcastRoom(
  room: RoomRecord,
  disconnectForfeitMs: number,
): DispatchEnvelope[] {
  const out: DispatchEnvelope[] = [];
  for (const color of ['w', 'b'] as const) {
    const seat = room.seats[color];
    if (seat?.connectionId !== null && seat?.connectionId !== undefined) {
      out.push({
        connectionId: seat.connectionId,
        message: {
          type: 'room-state',
          payload: buildSnapshot(room, color, disconnectForfeitMs),
        },
      });
    }
  }
  return out;
}

/**
 * Transport-agnostic authoritative room state manager.
 * Holds FullState exclusively on the server and projects a PlayerView per seat.
 */
export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly connToRoom = new Map<string, { code: string; color: Color }>();
  private readonly maxRooms: number;
  private readonly disconnectForfeitMs: number;
  private readonly codeGenerator: () => string;

  public constructor(options: RoomManagerOptions = {}) {
    this.maxRooms = options.maxRooms ?? DEFAULT_MAX_ROOMS;
    this.disconnectForfeitMs =
      options.disconnectForfeitMs ?? DEFAULT_DISCONNECT_FORFEIT_MS;
    this.codeGenerator = options.codeGenerator ?? (() => generateRoomCode());
  }

  private allocateUniqueRoomCode(): string | null {
    for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) {
      const candidate = this.codeGenerator();
      if (!this.rooms.has(candidate)) {
        return candidate;
      }
    }
    // Collision fallback: try an 8-character room code.
    const fallback = generateRoomCode(8);
    return this.rooms.has(fallback) ? null : fallback;
  }

  public createRoom(
    connectionId: string,
    rulesetId: OnlineRulesetId,
    now = Date.now(),
    customSetup?: CustomSetup,
  ): RoomMutationResult {
    if (this.rooms.size >= this.maxRooms) {
      return errorEnvelope(
        connectionId,
        'SERVER_BUSY',
        'Room limit reached. Please try again shortly.',
      );
    }

    let initialActive: RoomFullState;
    if (rulesetId === 'custom') {
      if (customSetup === undefined) {
        return errorEnvelope(
          connectionId,
          'INVALID_CUSTOM_SETUP',
          'A custom setup configuration is required for custom rooms.',
        );
      }
      const validation = validateCustomSetup(customSetup);
      if (!validation.ok) {
        return errorEnvelope(
          connectionId,
          'INVALID_CUSTOM_SETUP',
          validation.errors.map((e) => e.message).join(' '),
        );
      }
      initialActive = {
        kind: 'custom',
        state: createGameFromCustomSetup(customSetup),
        setup: customSetup,
      };
    } else {
      initialActive = { kind: 'standard', state: createGame(standardRuleset) };
    }

    this.detachConnection(connectionId, now);

    const code = this.allocateUniqueRoomCode();
    if (code === null) {
      return errorEnvelope(
        connectionId,
        'CODE_ALLOCATION_FAILED',
        'Could not allocate a unique room code. Please retry.',
      );
    }

    const room: RoomRecord = {
      code,
      rulesetId,
      phase: 'waiting-for-opponent',
      seats: {
        w: {
          color: 'w',
          rejoinToken: generateRejoinToken(),
          connectionId,
          disconnectedAt: null,
        },
        b: null,
      },
      secretPicks: { w: null, b: null },
      secretConfig: null,
      active: initialActive,
      drawOfferFrom: null,
      silentPremoveRejectUsed: { w: false, b: false },
      createdAt: now,
      updatedAt: now,
    };

    this.rooms.set(code, room);
    this.connToRoom.set(connectionId, { code, color: 'w' });

    return {
      ok: true,
      roomCode: code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  public joinRoom(
    connectionId: string,
    rawCode: string,
    now = Date.now(),
  ): RoomMutationResult {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (room === undefined) {
      return errorEnvelope(connectionId, 'ROOM_NOT_FOUND', `Room "${code}" not found.`);
    }
    if (room.seats.b !== null) {
      return errorEnvelope(connectionId, 'ROOM_FULL', `Room "${code}" is already full.`);
    }

    this.detachConnection(connectionId, now);
    room.seats.b = {
      color: 'b',
      rejoinToken: generateRejoinToken(),
      connectionId,
      disconnectedAt: null,
    };
    room.phase = room.rulesetId === 'hidden-queen' ? 'secret-setup' : 'playing';
    room.updatedAt = now;
    this.connToRoom.set(connectionId, { code, color: 'b' });

    return {
      ok: true,
      roomCode: code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  public rejoinRoom(
    connectionId: string,
    rawCode: string,
    rejoinToken: string,
    now = Date.now(),
  ): RoomMutationResult {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (room === undefined) {
      return errorEnvelope(connectionId, 'ROOM_NOT_FOUND', `Room "${code}" not found.`);
    }

    const matchingColor: Color | null =
      room.seats.w?.rejoinToken === rejoinToken
        ? 'w'
        : room.seats.b?.rejoinToken === rejoinToken
          ? 'b'
          : null;

    if (matchingColor === null) {
      return errorEnvelope(connectionId, 'INVALID_TOKEN', 'Invalid rejoin token.');
    }

    const seat = room.seats[matchingColor];
    if (seat === null) {
      return errorEnvelope(connectionId, 'INVALID_TOKEN', 'Seat unavailable.');
    }

    this.detachConnection(connectionId, now);
    if (seat.connectionId !== null && seat.connectionId !== connectionId) {
      this.connToRoom.delete(seat.connectionId);
    }
    seat.connectionId = connectionId;
    seat.disconnectedAt = null;
    room.updatedAt = now;
    this.connToRoom.set(connectionId, { code, color: matchingColor });

    return {
      ok: true,
      roomCode: code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  public handleDisconnect(connectionId: string, now = Date.now()): DispatchEnvelope[] {
    const room = this.detachConnection(connectionId, now);
    return room !== null ? broadcastRoom(room, this.disconnectForfeitMs) : [];
  }

  private detachConnection(connectionId: string, now = Date.now()): RoomRecord | null {
    const membership = this.connToRoom.get(connectionId);
    if (membership === undefined) {
      return null;
    }
    this.connToRoom.delete(connectionId);
    const room = this.rooms.get(membership.code);
    if (room === undefined) {
      return null;
    }
    const seat = room.seats[membership.color];
    if (seat !== null && seat.connectionId === connectionId) {
      seat.connectionId = null;
      seat.disconnectedAt = now;
      room.updatedAt = now;
    }
    return room;
  }

  private requireMembership(
    connectionId: string,
  ): { room: RoomRecord; color: Color } | null {
    const membership = this.connToRoom.get(connectionId);
    if (membership === undefined) {
      return null;
    }
    const room = this.rooms.get(membership.code);
    if (room === undefined) {
      return null;
    }
    return { room, color: membership.color };
  }

  public pickSecretPawn(
    connectionId: string,
    pieceId: PieceId,
    now = Date.now(),
  ): RoomMutationResult {
    const ctx = this.requireMembership(connectionId);
    if (ctx === null) {
      return errorEnvelope(connectionId, 'NOT_IN_ROOM', 'Join a room first.');
    }
    const { room, color } = ctx;
    if (room.rulesetId !== 'hidden-queen' || room.phase !== 'secret-setup') {
      return errorEnvelope(
        connectionId,
        'INVALID_PHASE',
        'Secret pawn selection is not active.',
      );
    }
    if (room.secretPicks[color] !== null) {
      return errorEnvelope(
        connectionId,
        'ALREADY_PICKED',
        'You have already chosen your secret pawn.',
      );
    }

    const board = room.active.state.board;
    const valid = board.some(
      (piece) => piece?.id === pieceId && piece.color === color && piece.role === 'p',
    );
    if (!valid) {
      return errorEnvelope(
        connectionId,
        'INVALID_PAWN',
        'Selected piece must be one of your own pawns.',
      );
    }

    room.secretPicks[color] = pieceId;
    room.updatedAt = now;

    if (room.secretPicks.w !== null && room.secretPicks.b !== null) {
      const setupConfig: HiddenQueenSetupConfig = {
        whiteSecretPieceId: room.secretPicks.w,
        blackSecretPieceId: room.secretPicks.b,
      };
      room.secretConfig = setupConfig;
      room.active = {
        kind: 'hidden-queen',
        state: createGame(hiddenQueenRuleset, { setupConfig }),
      };
      room.phase = 'playing';
    }

    return {
      ok: true,
      roomCode: room.code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  public makeMove(
    connectionId: string,
    input: {
      from: number;
      to: number;
      promotion?: PromotionRole;
      premove?: boolean;
    },
    now = Date.now(),
  ): RoomMutationResult {
    const ctx = this.requireMembership(connectionId);
    if (ctx === null) {
      return errorEnvelope(connectionId, 'NOT_IN_ROOM', 'Join a room first.');
    }
    const { room, color } = ctx;
    if (room.phase !== 'playing') {
      return errorEnvelope(connectionId, 'INVALID_PHASE', 'Game is not in progress.');
    }
    if (baseTurnOf(room.active) !== color) {
      return errorEnvelope(connectionId, 'NOT_YOUR_TURN', 'It is not your turn.');
    }

    const moveInput =
      input.promotion !== undefined
        ? { from: input.from, to: input.to, promotion: input.promotion }
        : { from: input.from, to: input.to };

    if (room.active.kind === 'custom') {
      try {
        const nextState = applyVariableMove(room.active.state, moveInput);
        room.active = { kind: 'custom', state: nextState, setup: room.active.setup };
      } catch (err) {
        return errorEnvelope(
          connectionId,
          'ILLEGAL_MOVE',
          err instanceof Error ? err.message : 'Illegal move.',
        );
      }
    } else if (room.active.kind === 'standard') {
      const res = tryApplyMove(room.active.state, moveInput, standardRuleset);
      if (!res.ok) {
        return errorEnvelope(connectionId, 'ILLEGAL_MOVE', res.message);
      }
      room.active = { kind: 'standard', state: res.state };
    } else {
      const res = tryApplyMove(room.active.state, moveInput, hiddenQueenRuleset);
      if (!res.ok) {
        if (res.reason === 'hidden-queen-check') {
          // Hardened premove flag: suppress the reveal AT MOST ONCE per turn per seat
          // when the move is illegal solely because of a hidden queen.
          if (input.premove === true && !room.silentPremoveRejectUsed[color]) {
            room.silentPremoveRejectUsed[color] = true;
            room.updatedAt = now;
            return {
              ok: false,
              roomCode: room.code,
              envelopes: [
                {
                  connectionId,
                  message: {
                    type: 'error',
                    code: 'PREMOVE_CANCELLED',
                    message: 'Premove cancelled',
                  },
                },
              ],
            };
          }

          // Publicly reveal the enemy secret pawn on the room state. If the
          // safety net ended the game (checkmate/stalemate), finish the room
          // cleanly and broadcast to both seats.
          room.active = { kind: 'hidden-queen', state: res.state };
          room.updatedAt = now;
          if (baseStatusOf(room.active).status !== 'ongoing') {
            room.phase = 'finished';
            room.drawOfferFrom = null;
            room.silentPremoveRejectUsed = { w: false, b: false };
            return {
              ok: true,
              roomCode: room.code,
              envelopes: broadcastRoom(room, this.disconnectForfeitMs),
            };
          }
          return {
            ok: false,
            roomCode: room.code,
            envelopes: [
              ...broadcastRoom(room, this.disconnectForfeitMs),
              {
                connectionId,
                message: {
                  type: 'error',
                  code: 'HIDDEN_QUEEN_CHECK',
                  message: res.message,
                },
              },
            ],
          };
        }
        return errorEnvelope(connectionId, 'ILLEGAL_MOVE', res.message);
      }
      room.active = { kind: 'hidden-queen', state: res.state };
    }

    // Legal move advanced the turn — reset silent premove reject counters for the new turn.
    room.silentPremoveRejectUsed = { w: false, b: false };
    room.drawOfferFrom = null;
    if (baseStatusOf(room.active).status !== 'ongoing') {
      room.phase = 'finished';
    }
    room.updatedAt = now;
    return {
      ok: true,
      roomCode: room.code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  public resign(connectionId: string, now = Date.now()): RoomMutationResult {
    const ctx = this.requireMembership(connectionId);
    if (ctx === null) {
      return errorEnvelope(connectionId, 'NOT_IN_ROOM', 'Join a room first.');
    }
    const { room, color } = ctx;
    if (room.phase !== 'playing') {
      return errorEnvelope(connectionId, 'INVALID_PHASE', 'Game is not in progress.');
    }
    room.active =
      room.active.kind === 'standard'
        ? { kind: 'standard', state: resign(room.active.state, color) }
        : room.active.kind === 'hidden-queen'
          ? { kind: 'hidden-queen', state: resign(room.active.state, color) }
          : { kind: 'custom', state: resignVariableGame(room.active.state, color), setup: room.active.setup };
    room.phase = 'finished';
    room.drawOfferFrom = null;
    room.updatedAt = now;
    return {
      ok: true,
      roomCode: room.code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  public offerDraw(connectionId: string, now = Date.now()): RoomMutationResult {
    const ctx = this.requireMembership(connectionId);
    if (ctx === null) {
      return errorEnvelope(connectionId, 'NOT_IN_ROOM', 'Join a room first.');
    }
    const { room, color } = ctx;
    if (room.phase !== 'playing') {
      return errorEnvelope(connectionId, 'INVALID_PHASE', 'Game is not in progress.');
    }
    room.drawOfferFrom = color;
    room.updatedAt = now;
    return {
      ok: true,
      roomCode: room.code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  public acceptDraw(connectionId: string, now = Date.now()): RoomMutationResult {
    const ctx = this.requireMembership(connectionId);
    if (ctx === null) {
      return errorEnvelope(connectionId, 'NOT_IN_ROOM', 'Join a room first.');
    }
    const { room, color } = ctx;
    if (room.phase !== 'playing' || room.drawOfferFrom !== oppositeColor(color)) {
      return errorEnvelope(
        connectionId,
        'NO_DRAW_OFFER',
        'No draw offer from your opponent to accept.',
      );
    }
    room.active =
      room.active.kind === 'standard'
        ? { kind: 'standard', state: drawByAgreement(room.active.state) }
        : room.active.kind === 'hidden-queen'
          ? { kind: 'hidden-queen', state: drawByAgreement(room.active.state) }
          : { kind: 'custom', state: drawVariableGameByAgreement(room.active.state), setup: room.active.setup };
    room.phase = 'finished';
    room.drawOfferFrom = null;
    room.updatedAt = now;
    return {
      ok: true,
      roomCode: room.code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  public declineDraw(connectionId: string, now = Date.now()): RoomMutationResult {
    const ctx = this.requireMembership(connectionId);
    if (ctx === null) {
      return errorEnvelope(connectionId, 'NOT_IN_ROOM', 'Join a room first.');
    }
    const { room } = ctx;
    room.drawOfferFrom = null;
    room.updatedAt = now;
    return {
      ok: true,
      roomCode: room.code,
      envelopes: broadcastRoom(room, this.disconnectForfeitMs),
    };
  }

  /**
   * Forfeits any player who stayed disconnected beyond `disconnectForfeitMs`
   * during active play, notifying the remaining connected player.
   */
  public sweepDisconnectedForfeits(now = Date.now()): DispatchEnvelope[] {
    const out: DispatchEnvelope[] = [];
    for (const room of this.rooms.values()) {
      if (room.phase !== 'playing') {
        continue;
      }
      for (const color of ['w', 'b'] as const) {
        const seat = room.seats[color];
        if (
          seat !== null &&
          seat.connectionId === null &&
          seat.disconnectedAt !== null &&
          now - seat.disconnectedAt >= this.disconnectForfeitMs
        ) {
          room.active =
            room.active.kind === 'standard'
              ? { kind: 'standard', state: resign(room.active.state, color) }
              : room.active.kind === 'hidden-queen'
                ? { kind: 'hidden-queen', state: resign(room.active.state, color) }
                : { kind: 'custom', state: resignVariableGame(room.active.state, color), setup: room.active.setup };
          room.phase = 'finished';
          room.drawOfferFrom = null;
          room.updatedAt = now;
          out.push(...broadcastRoom(room, this.disconnectForfeitMs));
          break;
        }
      }
    }
    return out;
  }

  public pruneExpiredRooms(now = Date.now(), ttlMs = DEFAULT_TTL_MS): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      const bothDisconnected =
        room.seats.w?.connectionId === null &&
        (room.seats.b === null || room.seats.b.connectionId === null);
      if (now - room.updatedAt > ttlMs && (bothDisconnected || room.phase === 'finished')) {
        this.rooms.delete(code);
        removed++;
      }
    }
    return removed;
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }
}
