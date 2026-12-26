import {
  asPieceId,
  createGame,
  hiddenQueenRuleset,
  project,
} from '@hidden-queen/engine';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { Board3D } from '../src/features/board3d/components/Board3D.js';
import { matchesPendingDragDrop } from '../src/features/board3d/scene/ChessSceneController.js';
import {
  assertPlayerViewFor3D,
  BOARD_3D_THEME_STORAGE_KEY,
  BOARD_VIEW_STORAGE_KEY,
  loadBoard3DThemePreference,
  loadBoardViewModePreference,
  saveBoard3DThemePreference,
  saveBoardViewModePreference,
} from '../src/features/board3d/types.js';
import { detectWebGL2Support } from '../src/features/board3d/webglSupport.js';
import { GameProvider } from '../src/game/GameContext.js';

describe('Board3D safety, fallback, and PlayerView-only contract', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('detects lack of WebGL2 safely in jsdom and falls back to 2D board in App without throwing', async () => {
    expect(detectWebGL2Support()).toBe(false);
    expect(loadBoardViewModePreference(false)).toBe('2d');

    // Even if user previously saved 3D, WebGL2-unavailable environments fall back to 2D.
    saveBoardViewModePreference('3d-perspective');
    expect(loadBoardViewModePreference(false)).toBe('2d');
    expect(loadBoardViewModePreference(true)).toBe('3d-perspective');

    const user = userEvent.setup();
    render(<App />);
    const viewSelect = screen.getByLabelText('Board view');
    expect(viewSelect).toHaveValue('2d');

    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));
    expect(screen.getByRole('grid', { name: /Chess board/i })).toBeInTheDocument();
    expect(screen.queryByTestId('board-3d')).not.toBeInTheDocument();
  });

  it('persists 3D board theme selection and view mode when WebGL2 is available', () => {
    expect(loadBoard3DThemePreference()).toBe('royal-emerald');
    saveBoard3DThemePreference('obsidian-brass');
    expect(window.localStorage.getItem(BOARD_3D_THEME_STORAGE_KEY)).toBe('obsidian-brass');
    expect(loadBoard3DThemePreference()).toBe('obsidian-brass');

    saveBoardViewModePreference('3d-top-down');
    expect(window.localStorage.getItem(BOARD_VIEW_STORAGE_KEY)).toBe('3d-top-down');
    expect(loadBoardViewModePreference(true)).toBe('3d-top-down');
    expect(loadBoardViewModePreference(false)).toBe('2d');
  });

  it('refuses FullState and accepts PlayerView without leaking unrevealed opponent secrets', () => {
    const full = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
    });
    expect(() => {
      assertPlayerViewFor3D(full as unknown as Parameters<typeof assertPlayerViewFor3D>[0]);
    }).toThrow(/non-PlayerView|FullState/i);

    const view = project(full, 'w', hiddenQueenRuleset);
    expect(() => {
      assertPlayerViewFor3D(view);
    }).not.toThrow();

    // Secret/metadata fields of PlayerView passed to Board3D never contain Black's unrevealed secret id.
    expect(JSON.stringify(view.publicVariantState)).not.toContain('b-p-d7');
    expect(JSON.stringify(view.viewerSecret)).not.toContain('b-p-d7');
    expect('variantState' in view).toBe(false);
    expect('positionCounts' in view).toBe(false);
  });

  it('triggers onFallbackTo2D gracefully when Board3D mounts without WebGL support', async () => {
    const onFallback = vi.fn();
    render(
      <GameProvider>
        <Board3D
          themeId="royal-emerald"
          cameraMode="perspective"
          replayTrigger={0}
          onFallbackTo2D={onFallback}
        />
      </GameProvider>,
    );
    await waitFor(() => {
      expect(onFallback).toHaveBeenCalledTimes(1);
    });
  });

  it('matches only the exact piece/from/to drag-and-drop so 3D places drops directly without sliding', () => {
    const pieceId = asPieceId('w-p-e2');
    const pending = { pieceId, from: 12, to: 28, atMs: 100 };

    expect(matchesPendingDragDrop(pending, pieceId, 12, 28)).toBe(true);
    expect(matchesPendingDragDrop(pending, asPieceId('w-p-d2'), 12, 28)).toBe(false);
    expect(matchesPendingDragDrop(pending, pieceId, 12, 20)).toBe(false);
    expect(matchesPendingDragDrop(pending, pieceId, 20, 28)).toBe(false);
    expect(matchesPendingDragDrop(null, pieceId, 12, 28)).toBe(false);
  });

  it('respects prefers-reduced-motion media query without throwing during mount', async () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      const onFallback = vi.fn();
      render(
        <GameProvider>
          <Board3D
            themeId="walnut-ivory"
            cameraMode="top-down"
            replayTrigger={1}
            onFallbackTo2D={onFallback}
          />
        </GameProvider>,
      );
      await waitFor(() => {
        expect(onFallback).toHaveBeenCalledTimes(1);
      });
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(window, 'matchMedia', originalDescriptor);
      } else {
        delete (window as { matchMedia?: unknown }).matchMedia;
      }
    }
  });
});
