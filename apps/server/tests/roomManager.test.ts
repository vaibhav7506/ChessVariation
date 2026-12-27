import {
  algebraicToSquare,
  algebraicToSquareDims,
  asPieceId,
  createGame,
  CUSTOM_SETUP_PRESETS,
  formatTerminalSecretGuard,
  hiddenQueenRuleset,
} from '@hidden-queen/engine';
import { describe, expect, it } from 'vitest';
import { RoomManager } from '../src/roomManager.js';

describe('RoomManager authoritative server', () => {
  it('creates a room, joins with code, validates turns, and supports resign/draw', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('c-white', 'standard');
    expect(created.ok).toBe(true);
    const code = created.roomCode;
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    if (code === undefined) throw new Error('missing roomCode');

    const joined = manager.joinRoom('c-black', code.toLowerCase());
    expect(joined.ok).toBe(true);

    // Black cannot move on White's turn
    const wrongTurn = manager.makeMove('c-black', {
      from: algebraicToSquare('e7'),
      to: algebraicToSquare('e5'),
    });
    expect(wrongTurn.ok).toBe(false);

    // White plays e2->e4
    const moveRes = manager.makeMove('c-white', {
      from: algebraicToSquare('e2'),
      to: algebraicToSquare('e4'),
    });
    expect(moveRes.ok).toBe(true);
    expect(moveRes.envelopes).toHaveLength(2);

    // Draw offer/accept ends the game
    expect(manager.offerDraw('c-black').ok).toBe(true);
    const accepted = manager.acceptDraw('c-white');
    expect(accepted.ok).toBe(true);
    const firstMsg = accepted.envelopes[0]?.message;
    expect(firstMsg?.type).toBe('room-state');
    if (firstMsg?.type === 'room-state') {
      expect(firstMsg.payload.phase).toBe('finished');
      expect(firstMsg.payload.view.status).toEqual({
        status: 'draw',
        reason: 'agreement',
      });
    }
  });

  it('never leaks opponent unrevealed secret pawn in Hidden Queen room payloads', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('c-white', 'hidden-queen');
    const code = created.roomCode;
    if (code === undefined) throw new Error('missing roomCode');
    manager.joinRoom('c-black', code);

    const wPick = manager.pickSecretPawn('c-white', asPieceId('w-p-c2'));
    expect(wPick.ok).toBe(true);
    // Black receives ONLY secretPicked.w === true — NOT 'w-p-c2' in any non-board metadata!
    const blackEnv = wPick.envelopes.find((e) => e.connectionId === 'c-black');
    expect(blackEnv?.message.type).toBe('room-state');
    if (blackEnv?.message.type === 'room-state') {
      expect(blackEnv.message.payload.secretPicked).toEqual({ w: true, b: false });
      expect(blackEnv.message.payload.view.viewerSecret).toBeNull();
      expect(blackEnv.message.payload.postGameSecrets).toBeUndefined();
      expect(JSON.stringify(blackEnv.message.payload.secretPicked)).not.toContain('w-p-c2');
    }

    const bPick = manager.pickSecretPawn('c-black', asPieceId('b-p-f7'));
    expect(bPick.ok).toBe(true);

    const wEnvAfter = bPick.envelopes.find((e) => e.connectionId === 'c-white');
    const bEnvAfter = bPick.envelopes.find((e) => e.connectionId === 'c-black');

    // Serialized secret/metadata fields strictly contain ONLY own secret (never opponent's)!
    if (wEnvAfter?.message.type === 'room-state') {
      expect(wEnvAfter.message.payload.view.viewerSecret?.ownSecretPieceId).toBe('w-p-c2');
      expect(JSON.stringify(wEnvAfter.message.payload.view.viewerSecret)).not.toContain('b-p-f7');
      expect(JSON.stringify(wEnvAfter.message.payload.view.publicVariantState)).not.toContain('b-p-f7');
      expect(JSON.stringify(wEnvAfter.message.payload.view.publicVariantState)).not.toContain('w-p-c2');
      expect(wEnvAfter.message.payload.postGameSecrets).toBeUndefined();
      expect(JSON.stringify(wEnvAfter.message)).not.toContain('variantState');
    }

    if (bEnvAfter?.message.type === 'room-state') {
      expect(bEnvAfter.message.payload.view.viewerSecret?.ownSecretPieceId).toBe('b-p-f7');
      expect(JSON.stringify(bEnvAfter.message.payload.view.viewerSecret)).not.toContain('w-p-c2');
      expect(JSON.stringify(bEnvAfter.message.payload.view.publicVariantState)).not.toContain('w-p-c2');
      expect(JSON.stringify(bEnvAfter.message.payload.view.publicVariantState)).not.toContain('b-p-f7');
      expect(bEnvAfter.message.payload.postGameSecrets).toBeUndefined();
      expect(JSON.stringify(bEnvAfter.message)).not.toContain('variantState');
    }

    // Post-game reveal safely exposes secrets ONLY after game ends
    const resigned = manager.resign('c-white');
    const finalEnv = resigned.envelopes.find((e) => e.connectionId === 'c-black');
    expect(finalEnv?.message.type).toBe('room-state');
    if (finalEnv?.message.type === 'room-state') {
      expect(finalEnv.message.payload.postGameSecrets).toEqual({
        whiteSecretPieceId: 'w-p-c2',
        blackSecretPieceId: 'b-p-f7',
      });
    }
  });

  it('supports reconnect via rejoin token and rejects invalid tokens', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('c-white-1', 'standard');
    const code = created.roomCode;
    if (code === undefined) throw new Error('missing roomCode');
    const firstMsg = created.envelopes[0]?.message;
    if (firstMsg?.type !== 'room-state') throw new Error('expected room-state');
    const token = firstMsg.payload.rejoinToken;

    manager.handleDisconnect('c-white-1');
    const bad = manager.rejoinRoom('c-white-2', code, 'wrong-token');
    expect(bad.ok).toBe(false);

    const good = manager.rejoinRoom('c-white-2', code, token);
    expect(good.ok).toBe(true);
    const rejoinMsg = good.envelopes[0]?.message;
    if (rejoinMsg?.type === 'room-state') {
      expect(rejoinMsg.payload.yourColor).toBe('w');
      expect(rejoinMsg.payload.connected.w).toBe(true);
      expect(rejoinMsg.payload.forfeitDeadlineAt.w).toBeNull();
    }
  });

  it('forfeits a disconnected player after the grace period and enforces room cap & collision fallback', () => {
    const manager = new RoomManager({
      maxRooms: 2,
      disconnectForfeitMs: 30_000,
      codeGenerator: () => 'AAAAAA',
    });

    const r1 = manager.createRoom('w1', 'standard', 1_000);
    expect(r1.ok).toBe(true);
    expect(r1.roomCode).toBe('AAAAAA');
    manager.joinRoom('b1', 'AAAAAA', 1_100);

    // Second room collides with 'AAAAAA' and falls back cleanly to an 8-char code.
    const r2 = manager.createRoom('w2', 'standard', 1_200);
    expect(r2.ok).toBe(true);
    expect(r2.roomCode).not.toBe('AAAAAA');
    expect(r2.roomCode).toHaveLength(8);

    // Third room rejected because maxRooms = 2.
    const r3 = manager.createRoom('w3', 'standard', 1_300);
    expect(r3.ok).toBe(false);

    // White disconnects; deadline is set 30s ahead.
    const dc = manager.handleDisconnect('w1', 2_000);
    const bNotice = dc.find((e) => e.connectionId === 'b1');
    if (bNotice?.message.type === 'room-state') {
      expect(bNotice.message.payload.forfeitDeadlineAt.w).toBe(32_000);
    }

    // Before deadline: no forfeit yet.
    expect(manager.sweepDisconnectedForfeits(20_000)).toHaveLength(0);

    // After deadline: White forfeits, Black wins.
    const swept = manager.sweepDisconnectedForfeits(33_000);
    expect(swept).toHaveLength(1);
    if (swept[0]?.message.type === 'room-state') {
      expect(swept[0].message.payload.phase).toBe('finished');
      expect(swept[0].message.payload.view.status).toEqual({
        status: 'resigned',
        winner: 'b',
      });
    }
  });

  it('rejects a Hidden Queen self-check move, reveals the secret pawn to both seats, and keeps the turn', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('w', 'hidden-queen');
    const code = created.roomCode;
    if (code === undefined) throw new Error('missing roomCode');
    manager.joinRoom('b', code);
    manager.pickSecretPawn('w', asPieceId('w-p-e2'));
    manager.pickSecretPawn('b', asPieceId('b-p-d7'));

    // 1. e4 e5  2. d4 -> both hidden (e5 blocks e4->e8)
    expect(
      manager.makeMove('w', { from: algebraicToSquare('e2'), to: algebraicToSquare('e4') }).ok,
    ).toBe(true);
    expect(
      manager.makeMove('b', { from: algebraicToSquare('e7'), to: algebraicToSquare('e5') }).ok,
    ).toBe(true);
    expect(
      manager.makeMove('w', { from: algebraicToSquare('d2'), to: algebraicToSquare('d4') }).ok,
    ).toBe(true);

    // 2... exd4 opens the e-file, exposing Ke8 to White's hidden secret pawn on e4!
    const rejected = manager.makeMove('b', {
      from: algebraicToSquare('e5'),
      to: algebraicToSquare('d4'),
    });
    expect(rejected.ok).toBe(false);

    // Both seats receive room-state with White's secret queen NOW revealed and turn STILL Black.
    const errEnv = rejected.envelopes.find((e) => e.message.type === 'error');
    expect(errEnv?.message.type).toBe('error');
    if (errEnv?.message.type === 'error') {
      expect(errEnv.message.code).toBe('HIDDEN_QUEEN_CHECK');
    }
    const bState = rejected.envelopes.find(
      (e) => e.connectionId === 'b' && e.message.type === 'room-state',
    );
    expect(bState?.message.type).toBe('room-state');
    if (bState?.message.type === 'room-state') {
      expect(bState.message.payload.view.turn).toBe('b');
      expect(bState.message.payload.view.publicVariantState?.revealed.w).toBe(true);
      expect(
        bState.message.payload.view.board[algebraicToSquare('e4')]?.role,
      ).toBe('q');
    }
  });

  it('hardens premove flag: honored once per turn for hidden-queen-check, forged repeat reveals, other illegal moves unaffected', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('w', 'hidden-queen');
    const code = created.roomCode;
    if (code === undefined) throw new Error('missing roomCode');
    manager.joinRoom('b', code);
    manager.pickSecretPawn('w', asPieceId('w-p-e2'));
    manager.pickSecretPawn('b', asPieceId('b-p-d7'));

    expect(
      manager.makeMove('w', { from: algebraicToSquare('e2'), to: algebraicToSquare('e4') }).ok,
    ).toBe(true);
    expect(
      manager.makeMove('b', { from: algebraicToSquare('e7'), to: algebraicToSquare('e5') }).ok,
    ).toBe(true);
    expect(
      manager.makeMove('w', { from: algebraicToSquare('d2'), to: algebraicToSquare('d4') }).ok,
    ).toBe(true);

    // 1. Non-hidden-queen illegal move WITH premove: true still returns ILLEGAL_MOVE (does not consume silent HQ reject!).
    const regularIllegal = manager.makeMove('b', {
      from: algebraicToSquare('a7'),
      to: algebraicToSquare('a4'),
      premove: true,
    });
    expect(regularIllegal.ok).toBe(false);
    expect(regularIllegal.envelopes[0]?.message).toMatchObject({
      type: 'error',
      code: 'ILLEGAL_MOVE',
    });

    // 2. First hidden-queen-check WITH premove: true -> silently cancels, NO reveal, NO broadcast to opponent!
    const firstSilent = manager.makeMove('b', {
      from: algebraicToSquare('e5'),
      to: algebraicToSquare('d4'),
      premove: true,
    });
    expect(firstSilent.ok).toBe(false);
    expect(firstSilent.envelopes).toHaveLength(1);
    expect(firstSilent.envelopes[0]?.connectionId).toBe('b');
    expect(firstSilent.envelopes[0]?.message).toMatchObject({
      type: 'error',
      code: 'PREMOVE_CANCELLED',
      message: 'Premove cancelled',
    });

    // 3. Forged repeated premove: true in the SAME turn -> falls back to normal reject + public reveal!
    const secondForged = manager.makeMove('b', {
      from: algebraicToSquare('e5'),
      to: algebraicToSquare('d4'),
      premove: true,
    });
    expect(secondForged.ok).toBe(false);
    const errEnv = secondForged.envelopes.find((e) => e.message.type === 'error');
    expect(errEnv?.message).toMatchObject({
      type: 'error',
      code: 'HIDDEN_QUEEN_CHECK',
    });
    const bState = secondForged.envelopes.find(
      (e) => e.connectionId === 'b' && e.message.type === 'room-state',
    );
    expect(bState?.message.type).toBe('room-state');
    if (bState?.message.type === 'room-state') {
      expect(bState.message.payload.view.publicVariantState?.revealed.w).toBe(true);
      expect(bState.message.payload.view.board[algebraicToSquare('e4')]?.role).toBe('q');
    }
  });

  it('prevents a 3-premove chain from probing a Hidden Queen faster than once per opponent move', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('w', 'hidden-queen');
    const code = created.roomCode;
    if (code === undefined) throw new Error('missing roomCode');
    manager.joinRoom('b', code);
    manager.pickSecretPawn('w', asPieceId('w-p-e2'));
    manager.pickSecretPawn('b', asPieceId('b-p-d7'));

    // 1. e4 e5  2. d4 -> Black faces White's hidden queen behind e5.
    expect(
      manager.makeMove('w', { from: algebraicToSquare('e2'), to: algebraicToSquare('e4') }).ok,
    ).toBe(true);
    expect(
      manager.makeMove('b', { from: algebraicToSquare('e7'), to: algebraicToSquare('e5') }).ok,
    ).toBe(true);
    expect(
      manager.makeMove('w', { from: algebraicToSquare('d2'), to: algebraicToSquare('d4') }).ok,
    ).toBe(true);

    // Chain attempt #1 on this opponent move: silently cancelled, NO reveal.
    const chain1 = manager.makeMove('b', {
      from: algebraicToSquare('e5'),
      to: algebraicToSquare('d4'),
      premove: true,
    });
    expect(chain1.ok).toBe(false);
    expect(chain1.envelopes[0]?.message).toMatchObject({
      type: 'error',
      code: 'PREMOVE_CANCELLED',
    });

    // Chain attempt #2 in the SAME turn (trying to probe multiple squares at once):
    // falls back to normal reject + public reveal!
    const chain2SameTurn = manager.makeMove('b', {
      from: algebraicToSquare('e5'),
      to: algebraicToSquare('d4'),
      premove: true,
    });
    expect(chain2SameTurn.ok).toBe(false);
    const errEnv = chain2SameTurn.envelopes.find((e) => e.message.type === 'error');
    expect(errEnv?.message).toMatchObject({
      type: 'error',
      code: 'HIDDEN_QUEEN_CHECK',
    });
    const revealedState = chain2SameTurn.envelopes.find(
      (e) => e.connectionId === 'b' && e.message.type === 'room-state',
    );
    expect(revealedState?.message.type).toBe('room-state');
    if (revealedState?.message.type === 'room-state') {
      expect(revealedState.message.payload.view.publicVariantState?.revealed.w).toBe(true);
    }
  });

  it('finishes online Hidden Queen room on safety-net checkmate and exposes postGameSecrets + terminalSecretGuard', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('w', 'hidden-queen');
    const code = created.roomCode;
    if (code === undefined) throw new Error('missing roomCode');
    manager.joinRoom('b', code);
    manager.pickSecretPawn('w', asPieceId('w-p-b2'));
    manager.pickSecretPawn('b', asPieceId('b-p-a7'));

    const mateFen = '5rk1/5pQ1/p7/1pp3B1/4P3/8/PP6/2KR4 b - - 0 27';
    const mateState = createGame(hiddenQueenRuleset, {
      fen: mateFen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-b2'),
        blackSecretPieceId: asPieceId('b-p-a6'),
      },
    });
    const internalRooms = (manager as unknown as {
      rooms: Map<
        string,
        {
          active: { kind: string; state: unknown };
          phase: string;
          secretConfig: { whiteSecretPieceId: string; blackSecretPieceId: string } | null;
        }
      >;
    }).rooms;
    const room = internalRooms.get(code);
    expect(room).toBeDefined();
    if (room === undefined) return;
    room.secretConfig = {
      whiteSecretPieceId: asPieceId('w-p-b2'),
      blackSecretPieceId: asPieceId('b-p-a6'),
    };
    room.active = {
      kind: 'hidden-queen',
      state: { ...mateState, status: { status: 'ongoing' } },
    };

    const res = manager.makeMove('b', {
      from: algebraicToSquare('g8'),
      to: algebraicToSquare('g7'),
    });
    expect(res.ok).toBe(true);
    const wEnv = res.envelopes.find((e) => e.connectionId === 'w' && e.message.type === 'room-state');
    const bEnv = res.envelopes.find((e) => e.connectionId === 'b' && e.message.type === 'room-state');
    expect(wEnv?.message.type).toBe('room-state');
    expect(bEnv?.message.type).toBe('room-state');
    if (wEnv?.message.type === 'room-state' && bEnv?.message.type === 'room-state') {
      expect(wEnv.message.payload.phase).toBe('finished');
      expect(bEnv.message.payload.phase).toBe('finished');
      expect(wEnv.message.payload.view.status).toEqual({ status: 'checkmate', winner: 'w' });
      expect(bEnv.message.payload.view.status).toEqual({ status: 'checkmate', winner: 'w' });
      expect(bEnv.message.payload.postGameSecrets).toEqual({
        whiteSecretPieceId: asPieceId('w-p-b2'),
        blackSecretPieceId: asPieceId('b-p-a6'),
      });
      const guard = bEnv.message.payload.view.publicVariantState?.terminalSecretGuard;
      expect(guard).toBeDefined();
      if (guard !== undefined) {
        expect(formatTerminalSecretGuard(guard)).toBe("White's Secret Queen on b2 guarded g7.");
      }
    }
  });

  it('validates custom setups server-side and runs a custom 6x6 online room end to end', () => {
    const manager = new RoomManager();

    // Missing setup rejected
    const missing = manager.createRoom('w', 'custom');
    expect(missing.ok).toBe(false);
    expect(missing.envelopes[0]?.message).toMatchObject({
      type: 'error',
      code: 'INVALID_CUSTOM_SETUP',
    });

    // Invalid setup (missing Black king) rejected
    const bad = manager.createRoom('w', 'custom', Date.now(), {
      width: 5,
      height: 5,
      counts: {
        w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
        b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
      },
      placements: [{ square: 0, color: 'w', role: 'k' }],
      turn: 'w',
    });
    expect(bad.ok).toBe(false);
    expect(bad.envelopes[0]?.message).toMatchObject({
      type: 'error',
      code: 'INVALID_CUSTOM_SETUP',
    });

    // Valid Small 6x6 Skirmish room
    const preset6 = CUSTOM_SETUP_PRESETS.find((p) => p.presetId === 'small-6x6-skirmish');
    expect(preset6).toBeDefined();
    if (preset6 === undefined) return;

    const created = manager.createRoom('w', 'custom', Date.now(), preset6);
    expect(created.ok).toBe(true);
    const code = created.roomCode;
    if (code === undefined) throw new Error('missing roomCode');
    const cEnv = created.envelopes[0];
    expect(cEnv?.message.type).toBe('room-state');
    if (cEnv?.message.type === 'room-state') {
      expect(cEnv.message.payload.customDims).toEqual({ width: 6, height: 6 });
      expect(cEnv.message.payload.customSetup).toEqual(preset6);
    }

    const joined = manager.joinRoom('b', code);
    expect(joined.ok).toBe(true);

    const dims = { width: 6, height: 6 };
    // Legal pawn move c2 -> c3
    const mv = manager.makeMove('w', {
      from: algebraicToSquareDims('c2', dims),
      to: algebraicToSquareDims('c3', dims),
    });
    expect(mv.ok).toBe(true);

    // Illegal move rejected authoritatively
    const illegal = manager.makeMove('b', {
      from: algebraicToSquareDims('c5', dims),
      to: algebraicToSquareDims('c1', dims),
    });
    expect(illegal.ok).toBe(false);
    expect(illegal.envelopes[0]?.message).toMatchObject({
      type: 'error',
      code: 'ILLEGAL_MOVE',
    });

    // Resign ends custom room cleanly
    const resigned = manager.resign('b');
    expect(resigned.ok).toBe(true);
    const rEnv = resigned.envelopes[0];
    if (rEnv?.message.type === 'room-state') {
      expect(rEnv.message.payload.phase).toBe('finished');
      expect(rEnv.message.payload.view.status).toEqual({ status: 'resigned', winner: 'w' });
    }
  });
});
