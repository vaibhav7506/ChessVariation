import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App.js';
import { ChessPiece, PieceSetProvider, PieceSprite } from '../src/components/PieceSprite.js';
import { PIECE_SET_STORAGE_KEY } from '../src/game/pieceSet.js';

describe('U1 — Piece sets (Geometric default + Classic) and revealed-queen brass accent', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-piece-set');
  });

  it('defaults to Geometric, persists switching to Classic, and updates board pieces', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(document.documentElement).toHaveAttribute('data-piece-set', 'geometric');
    const picker = screen.getByLabelText('Piece set');
    expect(picker).toHaveValue('geometric');

    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));
    const wPawn = document.querySelector('[data-square="e2"] .hq-piece');
    expect(wPawn).toHaveAttribute('data-piece-set', 'geometric');
    expect(wPawn?.querySelector('use')).toHaveAttribute('href', '#geo-pawn');

    await user.selectOptions(picker, 'classic');
    expect(document.documentElement).toHaveAttribute('data-piece-set', 'classic');
    expect(window.localStorage.getItem(PIECE_SET_STORAGE_KEY)).toBe('classic');
    expect(document.querySelector('[data-square="e2"] .hq-piece')).toHaveAttribute(
      'data-piece-set',
      'classic',
    );
    expect(
      document.querySelector('[data-square="e2"] .hq-piece use'),
    ).toHaveAttribute('href', '#hq-pawn');
  });

  it('applies the revealed-queen brass accent ONLY to revealed queens in both sets', () => {
    const { container } = render(
      <>
        <PieceSprite />
        <PieceSetProvider value="geometric">
          <div data-testid="geo-normal-q">
            <ChessPiece color="w" role="q" />
          </div>
          <div data-testid="geo-revealed-q">
            <ChessPiece color="w" role="q" revealedSecretQueen />
          </div>
          <div data-testid="geo-hidden-p">
            <ChessPiece color="w" role="p" revealedSecretQueen />
          </div>
        </PieceSetProvider>
        <PieceSetProvider value="classic">
          <div data-testid="classic-revealed-q">
            <ChessPiece color="b" role="q" revealedSecretQueen />
          </div>
        </PieceSetProvider>
      </>,
    );

    expect(container.querySelector('[data-testid="geo-normal-q"] .hq-piece')).not.toHaveClass(
      'hq-piece--revealed-queen',
    );
    expect(container.querySelector('[data-testid="geo-revealed-q"] .hq-piece')).toHaveClass(
      'hq-piece--revealed-queen',
    );
    expect(container.querySelector('[data-testid="geo-hidden-p"] .hq-piece')).not.toHaveClass(
      'hq-piece--revealed-queen',
    );
    expect(
      container.querySelector('[data-testid="classic-revealed-q"] .hq-piece'),
    ).toHaveClass('hq-piece--revealed-queen');
    expect(container.querySelector('#geo-pawn')).not.toBeNull();
    expect(container.querySelector('#hq-pawn')).not.toBeNull();
  });
});
