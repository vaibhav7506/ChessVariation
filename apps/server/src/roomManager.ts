import { randomBytes } from 'node:crypto';
import {
  applyMove,
  createGame,
  drawByAgreement,
  getLegalMoves,
  hiddenQueenRuleset,
  oppositeColor,
  project,
  resign,
  standardRuleset,
  type Color,
  type FullState,
  type HiddenQueenPublicVariantState,
  type HiddenQueenSetupConfig,
  type HiddenQueenVariantState,
  type HiddenQueenViewerSecret,
  type Move,
  type PieceId,
  type PlayerView,
  type PromotionRole,
} from '@hidden-queen/engine';
import type {
  OnlineRulesetId,
  RoomPhase,
  RoomSnapshotPayload,
  ServerMessage,
} from './protocol.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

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
    };

export interface SeatRecord {
  readonly color: Color;
  readonly rejoinToken: string;
  connectionId: string | null;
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

function generateRoomCode(): string {
  const bytes = randomBytes(ROOM_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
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

function baseOf(active: RoomFullState): FullState {
  return active.kind === 'standard' ? active.state : active.state;
}

function legalMovesOf(active: RoomFullState): readonly Move[] {
  return active.kind === 'standard'
    ? getLegalMoves(active.state, standardRuleset)
    : getLegalMoves(active.state, hiddenQueenRuleset);
}

function projectForSeat(
  active: RoomFullState,
  seat: Color,
): PlayerView<
  HiddenQueenPublicVariantState | undefined,
  HiddenQueenViewerSecret | undefined
> {
  return active.kind === 'standard'
    ? project(active.state, seat, standardRuleset)
    : project(active.state, seat, hiddenQueenRuleset);
}

function buildSnapshot(room: RoomRecord, seat: Color): RoomSnapshotPayload {
  const seatRecord = room.seats[seat];
  if (seatRecord === null) {
    throw new Error(`Seat ${seat} is empty`);
  }
  const base = baseOf(room.active);
  const canMove = room.phase === 'playing' && base.turn === seat;

  const payload: RoomSnapshotPayload = {
    roomCode: room.code,
    rulesetId: room.rulesetId,
    phase: room.phase,
    yourColor: seat,
    rejoinToken: seatRecord.rejoinToken,
    connected: {
      w: room.seats.w?.connectionId !== null,
      b: room.seats.b?.connectionId !== null,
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
  };
  return payload;
}

function broadcastRoom(room: RoomRecord): DispatchEnvelope[] {
  const out: DispatchEnvelope[] = [];
  for (const color of ['w', 'b'] as const) {
    const seat = room.seats[color];
    if (seat?.connectionId !== null && seat?.connectionId !== undefined) {
      out.push({
        connectionId: seat.connectionId,
        message: { type: 'room-state', payload: buildSnapshot(room, color) },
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

  public createRoom(
    connectionId: string,
    rulesetId: OnlineRulesetId,
    now = Date.now(),
  ): RoomMutationResult {
    this.detachConnection(connectionId);

    let code = generateRoomCode();
    while (this.rooms.has(code)) {
      code = generateRoomCode();
    }

    const baseStd = createGame(standardRuleset);
    const room: RoomRecord = {
      code,
      rulesetId,
      phase: 'waiting-for-opponent',
      seats: {
        w: { color: 'w', rejoinToken: generateRejoinToken(), connectionId },
        b: null,
      },
      secretPicks: { w: null, b: null },
      secretConfig: null,
      active: { kind: 'standard', state: baseStd },
      drawOfferFrom: null,
      createdAt: now,
      updatedAt: now,
    };

    this.rooms.set(code, room);
    this.connToRoom.set(connectionId, { code, color: 'w' });

    return { ok: true, roomCode: code, envelopes: broadcastRoom(room) };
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

    this.detachConnection(connectionId);
    room.seats.b = { color: 'b', rejoinToken: generateRejoinToken(), connectionId };
    room.phase = room.rulesetId === 'hidden-queen' ? 'secret-setup' : 'playing';
    room.updatedAt = now;
    this.connToRoom.set(connectionId, { code, color: 'b' });

    return { ok: true, roomCode: code, envelopes: broadcastRoom(room) };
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

    this.detachConnection(connectionId);
    if (seat.connectionId !== null && seat.connectionId !== connectionId) {
      this.connToRoom.delete(seat.connectionId);
    }
    seat.connectionId = connectionId;
    room.updatedAt = now;
    this.connToRoom.set(connectionId, { code, color: matchingColor });

    return { ok: true, roomCode: code, envelopes: broadcastRoom(room) };
  }

  public handleDisconnect(connectionId: string, now = Date.now()): DispatchEnvelope[] {
    const room = this.detachConnection(connectionId, now);
    return room !== null ? broadcastRoom(room) : [];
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

    const board = baseOf(room.active).board;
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

    return { ok: true, roomCode: room.code, envelopes: broadcastRoom(room) };
  }

  public makeMove(
    connectionId: string,
    input: { from: number; to: number; promotion?: PromotionRole },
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
    const base = baseOf(room.active);
    if (base.turn !== color) {
      return errorEnvelope(connectionId, 'NOT_YOUR_TURN', 'It is not your turn.');
    }

    try {
      const moveInput =
        input.promotion !== undefined
          ? { from: input.from, to: input.to, promotion: input.promotion }
          : { from: input.from, to: input.to };
      room.active =
        room.active.kind === 'standard'
          ? {
              kind: 'standard',
              state: applyMove(room.active.state, moveInput, standardRuleset),
            }
          : {
              kind: 'hidden-queen',
              state: applyMove(room.active.state, moveInput, hiddenQueenRuleset),
            };
      room.drawOfferFrom = null;
      if (baseOf(room.active).status.status !== 'ongoing') {
        room.phase = 'finished';
      }
      room.updatedAt = now;
      return { ok: true, roomCode: room.code, envelopes: broadcastRoom(room) };
    } catch (err) {
      return errorEnvelope(
        connectionId,
        'ILLEGAL_MOVE',
        err instanceof Error ? err.message : 'Illegal move.',
      );
    }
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
        : { kind: 'hidden-queen', state: resign(room.active.state, color) };
    room.phase = 'finished';
    room.drawOfferFrom = null;
    room.updatedAt = now;
    return { ok: true, roomCode: room.code, envelopes: broadcastRoom(room) };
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
    return { ok: true, roomCode: room.code, envelopes: broadcastRoom(room) };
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
        : { kind: 'hidden-queen', state: drawByAgreement(room.active.state) };
    room.phase = 'finished';
    room.drawOfferFrom = null;
    room.updatedAt = now;
    return { ok: true, roomCode: room.code, envelopes: broadcastRoom(room) };
  }

  public declineDraw(connectionId: string, now = Date.now()): RoomMutationResult {
    const ctx = this.requireMembership(connectionId);
    if (ctx === null) {
      return errorEnvelope(connectionId, 'NOT_IN_ROOM', 'Join a room first.');
    }
    const { room } = ctx;
    room.drawOfferFrom = null;
    room.updatedAt = now;
    return { ok: true, roomCode: room.code, envelopes: broadcastRoom(room) };
  }

  public pruneExpiredRooms(now = Date.now(), ttlMs = DEFAULT_TTL_MS): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      const bothDisconnected =
        room.seats.w?.connectionId === null &&
        (room.seats.b === null || room.seats.b.connectionId === null);
      if (now - room.updatedAt > ttlMs && bothDisconnected) {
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
