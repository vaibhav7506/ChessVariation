import { describe, expect, it } from 'vitest';
import {
  applySanMove,
  asPieceId,
  createGame,
  project,
  standardRuleset,
  type PieceId,
  type PlayerView,
  type Ruleset,
} from '../src/index.js';

interface TestSecretState {
  readonly secrets: Readonly<Record<'w' | 'b', PieceId>>;
}

const secretTestRuleset: Ruleset<
  TestSecretState,
  { readonly revealed: readonly PieceId[] },
  { readonly ownSecretId: PieceId }
> = {
  id: 'secret-test',
  name: 'Secret Test',
  defaultVariantState: {
    secrets: {
      w: asPieceId('w-p-e2'),
      b: asPieceId('b-p-d7'),
    },
  },
  defaultPublicVariantState: { revealed: [] },
  projectState(state, viewer) {
    return {
      publicVariantState: { revealed: [...state.publicVariantState.revealed] },
      viewerSecret:
        viewer === 'spectator'
          ? null
          : { ownSecretId: state.variantState.secrets[viewer] },
    };
  },
};

function consumeViewOnly(view: PlayerView): number {
  return view.moveCount;
}

describe('hidden-information state projection contract', () => {
  it('projects Standard FullState to a JSON-serializable PlayerView', () => {
    let state = createGame(standardRuleset);
    state = applySanMove(state, 'e4', standardRuleset);
    const whiteView = project(state, 'w', standardRuleset);
    const spectatorView = project(state, 'spectator', standardRuleset);

    expect(whiteView.__kind).toBe('PlayerView');
    expect(whiteView.viewer).toBe('w');
    expect(whiteView.viewerSecret).toBeNull();
    expect(whiteView.moveCount).toBe(1);
    expect(whiteView.lastMove?.san).toBe('e4');
    expect(spectatorView.viewer).toBe('spectator');
    expect('variantState' in whiteView).toBe(false);
    expect('positionCounts' in whiteView).toBe(false);
    expect(() => JSON.stringify(whiteView)).not.toThrow();
    expect(consumeViewOnly(whiteView)).toBe(1);

    // @ts-expect-error FullState must not be assignable to PlayerView
    consumeViewOnly(state);
  });

  it('strips opponent secrets from PlayerView including serialized form', () => {
    const state = createGame(secretTestRuleset);
    const whiteView = project(state, 'w', secretTestRuleset);
    const blackView = project(state, 'b', secretTestRuleset);
    const spectatorView = project(state, 'spectator', secretTestRuleset);

    expect(whiteView.viewerSecret?.ownSecretId).toBe('w-p-e2');
    expect(JSON.stringify(whiteView.viewerSecret)).not.toContain('b-p-d7');
    expect(JSON.stringify(whiteView.publicVariantState)).not.toContain('b-p-d7');
    expect(JSON.stringify(whiteView.publicVariantState)).not.toContain('w-p-e2');

    expect(blackView.viewerSecret?.ownSecretId).toBe('b-p-d7');
    expect(JSON.stringify(blackView.viewerSecret)).not.toContain('w-p-e2');

    expect(spectatorView.viewerSecret).toBeNull();
    expect(JSON.stringify(spectatorView)).not.toContain('"ownSecretId"');
  });

  it('does not allow mutating projected board/history to mutate FullState', () => {
    const state = createGame(standardRuleset);
    const view = project(state, 'w', standardRuleset);
    (view.board as (typeof view.board[number])[])[0] = null;
    expect(state.board[0]).not.toBeNull();
  });
});
