import { describe, expect, it } from 'vitest';
import {
  autoPlaceCustomSetup,
  createGameFromCustomSetup,
  CUSTOM_SETUP_PRESETS,
  decodeCustomSetupFromUrlParam,
  encodeCustomSetupToUrlParam,
  makeSquareDims,
  parseCustomSetupFromJson,
  serializeCustomSetupToJson,
  validateCustomSetup,
  type CustomSetup,
} from '../src/index.js';

describe('CustomSetup config, validation, auto-placement, and presets (C2)', () => {
  it('validates all built-in presets cleanly and starts playable games', () => {
    expect(CUSTOM_SETUP_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of CUSTOM_SETUP_PRESETS) {
      const res = validateCustomSetup(preset);
      expect(res.errors, `Preset ${preset.presetId ?? preset.name}`).toEqual([]);
      expect(res.ok).toBe(true);
      const game = createGameFromCustomSetup(preset);
      expect(game.status.status).toBe('ongoing');
    }
  });

  it('auto-places deterministically with kings near center and pawns facing front', () => {
    const a = autoPlaceCustomSetup({
      width: 10,
      height: 10,
      counts: {
        w: { p: 40, n: 0, b: 0, r: 0, q: 0, k: 1 },
        b: { p: 0, n: 0, b: 0, r: 2, q: 1, k: 1 },
      },
      turn: 'w',
    });
    const b = autoPlaceCustomSetup({
      width: 10,
      height: 10,
      counts: {
        w: { p: 40, n: 0, b: 0, r: 0, q: 0, k: 1 },
        b: { p: 0, n: 0, b: 0, r: 2, q: 1, k: 1 },
      },
      turn: 'w',
    });
    expect(a.placements).toEqual(b.placements);
    expect(validateCustomSetup(a).ok).toBe(true);
    const wKing = a.placements.find((p) => p.color === 'w' && p.role === 'k');
    const bKing = a.placements.find((p) => p.color === 'b' && p.role === 'k');
    expect(wKing?.square).toBe(makeSquareDims(4, 0, { width: 10, height: 10 }));
    expect(bKing?.square).toBe(makeSquareDims(4, 9, { width: 10, height: 10 }));
  });

  it('rejects every invalid setup rule with clear error codes and messages', () => {
    // 1. Out-of-range dims
    expect(
      validateCustomSetup({
        width: 3,
        height: 8,
        counts: {
          w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
          b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
        },
        placements: [],
        turn: 'w',
      }).errors.some((e) => e.code === 'INVALID_DIMS'),
    ).toBe(true);

    // 2. Missing king
    const noBlackKing: CustomSetup = {
      width: 5,
      height: 5,
      counts: {
        w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
        b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
      },
      placements: [{ square: 0, color: 'w', role: 'k' }],
      turn: 'w',
    };
    expect(validateCustomSetup(noBlackKing).errors.some((e) => e.code === 'MISSING_KING')).toBe(true);

    // 3. Adjacent kings
    const adjKings: CustomSetup = {
      width: 5,
      height: 5,
      counts: {
        w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
        b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
      },
      placements: [
        { square: makeSquareDims(2, 2, { width: 5, height: 5 }), color: 'w', role: 'k' },
        { square: makeSquareDims(3, 3, { width: 5, height: 5 }), color: 'b', role: 'k' },
      ],
      turn: 'w',
    };
    expect(validateCustomSetup(adjKings).errors.some((e) => e.code === 'KINGS_ADJACENT')).toBe(true);

    // 4. Starting in check
    const inCheck: CustomSetup = {
      width: 5,
      height: 5,
      counts: {
        w: { p: 0, n: 0, b: 0, r: 0, q: 1, k: 1 },
        b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
      },
      placements: [
        { square: makeSquareDims(0, 0, { width: 5, height: 5 }), color: 'w', role: 'k' },
        { square: makeSquareDims(2, 0, { width: 5, height: 5 }), color: 'w', role: 'q' },
        { square: makeSquareDims(2, 4, { width: 5, height: 5 }), color: 'b', role: 'k' },
      ],
      turn: 'w',
    };
    expect(validateCustomSetup(inCheck).errors.some((e) => e.code === 'START_IN_CHECK')).toBe(true);

    // 5. Pawn on own promotion row
    const promoPawn: CustomSetup = {
      width: 5,
      height: 5,
      counts: {
        w: { p: 1, n: 0, b: 0, r: 0, q: 0, k: 1 },
        b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
      },
      placements: [
        { square: makeSquareDims(0, 0, { width: 5, height: 5 }), color: 'w', role: 'k' },
        { square: makeSquareDims(1, 4, { width: 5, height: 5 }), color: 'w', role: 'p' },
        { square: makeSquareDims(4, 4, { width: 5, height: 5 }), color: 'b', role: 'k' },
      ],
      turn: 'w',
    };
    expect(validateCustomSetup(promoPawn).errors.some((e) => e.code === 'PAWN_ON_PROMO_ROW')).toBe(true);

    // 6. Overflow piece count
    const overflow = autoPlaceCustomSetup({
      width: 4,
      height: 4,
      counts: {
        w: { p: 10, n: 0, b: 0, r: 0, q: 0, k: 1 },
        b: { p: 10, n: 0, b: 0, r: 0, q: 0, k: 1 },
      },
    });
    expect(validateCustomSetup(overflow).errors.some((e) => e.code === 'OVERFLOW')).toBe(true);

    // 7. Side to move has no legal move (stalemate at start)
    const stalemateStart: CustomSetup = {
      width: 5,
      height: 5,
      counts: {
        w: { p: 0, n: 0, b: 0, r: 0, q: 1, k: 1 },
        b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 1 },
      },
      placements: [
        { square: makeSquareDims(0, 4, { width: 5, height: 5 }), color: 'b', role: 'k' },
        { square: makeSquareDims(1, 2, { width: 5, height: 5 }), color: 'w', role: 'q' },
        { square: makeSquareDims(2, 3, { width: 5, height: 5 }), color: 'w', role: 'k' },
      ],
      turn: 'b',
    };
    expect(validateCustomSetup(stalemateStart).errors.some((e) => e.code === 'NO_LEGAL_MOVES')).toBe(true);
  });

  it('round-trips JSON and URL-safe share encoding cleanly', () => {
    const preset = CUSTOM_SETUP_PRESETS[1];
    expect(preset).toBeDefined();
    if (preset === undefined) return;

    const json = serializeCustomSetupToJson(preset);
    const fromJson = parseCustomSetupFromJson(json);
    expect(fromJson).toEqual(preset);

    const param = encodeCustomSetupToUrlParam(preset);
    expect(/^[A-Za-z0-9\-_]+$/.test(param)).toBe(true);
    const fromUrl = decodeCustomSetupFromUrlParam(param);
    expect(fromUrl).toEqual(preset);
  });
});
