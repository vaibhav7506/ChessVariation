import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App.js';

function getSquare(alg: string): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>(`[data-square="${alg}"]`);
  if (el === null) {
    throw new Error(`Square ${alg} not found`);
  }
  return el;
}

describe('Standard chess UI & pass-and-play', () => {
  it('renders mode selection and starts a standard game', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole('heading', { name: 'Choose a game mode' })).toBeInTheDocument();
    expect(screen.getByText('Hidden Queen', { selector: 'h3' })).toBeInTheDocument();
    expect(screen.getByText('Variant')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '5+0' }));
    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));

    expect(screen.getByRole('grid', { name: /Chess board, White to move/i })).toBeInTheDocument();
    expect(screen.getByText('No moves yet. White to play.')).toBeInTheDocument();
    expect(screen.getByLabelText('White clock 5:00')).toBeInTheDocument();
  });

  it('plays moves via click-to-move, updates move list and live region', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));

    await user.click(getSquare('e2'));
    expect(getSquare('e4')).toHaveAttribute('aria-label', expect.stringContaining('legal move'));
    await user.click(getSquare('e4'));

    await user.click(getSquare('e7'));
    await user.click(getSquare('e5'));

    const table = screen.getByRole('table');
    expect(within(table).getByText('e4')).toBeInTheDocument();
    expect(within(table).getByText('e5')).toBeInTheDocument();
    expect(
      screen.getByText(/Black Pawn e7 to e5 \(e5\)\./i),
    ).toBeInTheDocument();

    // Undo button steps back 1 ply in pass-and-play
    const undoBtn = screen.getByRole('button', { name: 'Undo' });
    expect(undoBtn).toBeEnabled();
    await user.click(undoBtn);
    expect(getSquare('e7')).toHaveAttribute('aria-label', expect.stringContaining('Black Pawn'));
    expect(getSquare('e5')).not.toHaveAttribute('aria-label', expect.stringContaining('Black Pawn'));
    await user.click(undoBtn);
    expect(undoBtn).toBeDisabled();
  });

  it('supports keyboard square navigation and Escape cancel', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));

    const e2 = getSquare('e2');
    e2.focus();
    await user.keyboard('{Enter}');
    expect(e2).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{ArrowUp}');
    expect(getSquare('e3')).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(e2).toHaveAttribute('aria-pressed', 'false');
  });

  it('completes Scholar’s mate via SAN input and shows game-over banner', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));

    const input = screen.getByLabelText('Enter move in standard algebraic notation');
    const playBtn = screen.getByRole('button', { name: 'Play' });

    for (const san of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']) {
      await user.type(input, san);
      await user.click(playBtn);
    }

    expect(screen.getByRole('heading', { name: 'Checkmate' })).toBeInTheDocument();
    expect(screen.getByText('Checkmate. White wins.', { selector: 'p' })).toBeInTheDocument();
    expect(input).toBeDisabled();
  });

  it('opens promotion dialog when a pawn reaches the final rank', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));

    const input = screen.getByLabelText('Enter move in standard algebraic notation');
    const playBtn = screen.getByRole('button', { name: 'Play' });

    // Fast pawn race to promotion on h8/g8? Even quicker: a2->a4->a5->a6->a7->b8
    const setup = ['a4', 'h5', 'a5', 'h4', 'a6', 'h3', 'axb7', 'hxg2', 'bxa8'];
    for (const san of setup.slice(0, -1)) {
      await user.type(input, san);
      await user.click(playBtn);
    }

    // Click pawn on b7 then target a8 to trigger the interactive promotion picker
    await user.click(getSquare('b7'));
    await user.click(getSquare('a8'));

    expect(screen.getByRole('dialog', { name: 'Choose promotion piece' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Knight' }));
    expect(getSquare('a8')).toHaveAttribute('aria-label', expect.stringContaining('White Knight'));
  });

  it('flips board, handles resign/draw prompts, and toggles high-contrast theme', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'High contrast' }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'high-contrast');

    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));
    const firstSquareBefore = document.querySelector('[data-square]')?.getAttribute('data-square');
    expect(firstSquareBefore).toBe('a8');

    await user.click(screen.getByRole('button', { name: 'Flip board' }));
    const firstSquareAfter = document.querySelector('[data-square]')?.getAttribute('data-square');
    expect(firstSquareAfter).toBe('h1');

    await user.click(screen.getByRole('button', { name: 'Resign' }));
    await user.click(screen.getByRole('button', { name: 'Confirm resign' }));
    expect(screen.getByRole('heading', { name: 'Game resigned' })).toBeInTheDocument();
    expect(screen.getByText('White resigned. Black wins.', { selector: 'p' })).toBeInTheDocument();
  });

  it('switches between curated board themes via CSS data-theme', async () => {
    const user = userEvent.setup();
    render(<App />);

    const select = screen.getByLabelText('Board theme');
    await user.selectOptions(select, 'warm-walnut');
    expect(document.documentElement).toHaveAttribute('data-theme', 'warm-walnut');

    await user.selectOptions(select, 'obsidian-slate');
    expect(document.documentElement).toHaveAttribute('data-theme', 'obsidian-slate');
  });

  it('animates click-to-move slides but places drag-and-drop moves directly without sliding', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));

    // Click-to-move: e2 -> e4 should trigger .piece-slot--slide on e4.
    await user.click(getSquare('e2'));
    await user.click(getSquare('e4'));
    expect(getSquare('e4').querySelector('.piece-slot--slide')).not.toBeNull();

    // Drag-and-drop: e7 -> e5 should land directly WITHOUT .piece-slot--slide on e5.
    const grid = screen.getByRole('grid', { name: /Chess board/i });
    Object.defineProperty(grid, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 800, height: 800, right: 800, bottom: 800 }),
    });
    const e7 = getSquare('e7');
    fireEvent.pointerDown(e7, { button: 0, pointerId: 1, clientX: 450, clientY: 150 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 450, clientY: 350 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 450, clientY: 350 });

    expect(getSquare('e5')).toHaveAttribute('aria-label', expect.stringContaining('Black Pawn'));
    expect(getSquare('e5').querySelector('.piece-slot--slide')).toBeNull();

    // Next click-to-move: g1 -> f3 still animates smoothly!
    await user.click(getSquare('g1'));
    await user.click(getSquare('f3'));
    expect(getSquare('f3').querySelector('.piece-slot--slide')).not.toBeNull();
  });
});
