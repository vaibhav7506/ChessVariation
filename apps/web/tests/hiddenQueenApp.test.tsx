import { fireEvent, render, screen } from '@testing-library/react';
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

describe('Hidden Queen pass-and-play UI', () => {
  it('walks through White pick -> curtain -> Black pick -> curtain -> active play with NO marker', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));

    // White picks e2
    expect(screen.getByText(/Secret Queen Setup/i)).toBeInTheDocument();
    await user.click(getSquare('e2'));
    expect(screen.getByText('Selected: e2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));

    // Curtain screen to Black
    expect(
      screen.getByRole('heading', { name: 'Pass the device to Black' }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'I am Black — pick my pawn' }),
    );

    // Black picks d7
    await user.click(getSquare('d7'));
    expect(screen.getByText('Selected: d7')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));

    // Curtain screen to White
    expect(
      screen.getByRole('heading', { name: 'Pass the device to White' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start game as White' }));

    // During active play, NO marker appears on e2 (and Remind me is OFF by default)
    const remindCheckbox = screen.getByRole('checkbox', {
      name: /Remind me/i,
    });
    expect(remindCheckbox).not.toBeChecked();
    expect(getSquare('e2')).not.toHaveClass('square--peek');
    expect(getSquare('e2')).toHaveAttribute('aria-label', 'e2, White Pawn');
  });

  it('supports optional hold-to-peek Remind me for the active player only', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));

    await user.click(getSquare('c2'));
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'I am Black — pick my pawn' }));
    await user.click(getSquare('f7'));
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'Start game as White' }));

    await user.click(screen.getByRole('checkbox', { name: /Remind me/i }));
    const peekBtn = screen.getByRole('button', { name: /Hold to peek \(White\)/i });

    expect(getSquare('c2')).not.toHaveClass('square--peek');
    fireEvent.pointerDown(peekBtn);
    expect(getSquare('c2')).toHaveClass('square--peek');
    expect(getSquare('f7')).not.toHaveClass('square--peek');
    fireEvent.pointerUp(peekBtn);
    expect(getSquare('c2')).not.toHaveClass('square--peek');
  });

  it('reveals queen with animation class and move list entry on queen-style move', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));

    // White picks e2, Black picks a7
    await user.click(getSquare('e2'));
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'I am Black — pick my pawn' }));
    await user.click(getSquare('a7'));
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'Start game as White' }));

    // White slides e2 -> e5 (3 squares: NOT a legal pawn move -> REVEALS!)
    await user.click(getSquare('e2'));
    await user.click(getSquare('e5'));

    expect(getSquare('e5')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('White Queen'),
    );
    expect(getSquare('e5').querySelector('.piece-slot--reveal')).not.toBeNull();
    expect(screen.getByText(/Queen revealed · White \(queen move\)/i)).toBeInTheDocument();
  });
});
