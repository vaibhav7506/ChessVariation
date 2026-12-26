import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App.js';

describe('Custom Setup UI & Variable-Size Board (C3)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('opens Custom Setup, switches presets, plays moves on a 6x6 board, and handles resign', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Open Custom Setup' }));
    expect(screen.getByRole('heading', { name: 'Custom Setup' })).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: /6 by 6 preview board/i })).toBeInTheDocument();

    // Switch to 10x10 Queen & Rooks vs 40 Pawns preset
    await user.click(screen.getByRole('button', { name: 'Queen & Rooks vs 40 Pawns' }));
    expect(screen.getByRole('grid', { name: /10 by 10 preview board/i })).toBeInTheDocument();

    // Switch back to Small 6x6 Skirmish and start pass-and-play game
    await user.click(screen.getByRole('button', { name: 'Small 6x6 Skirmish' }));
    await user.click(screen.getByRole('button', { name: 'Pass & Play' }));
    const startBtn = screen.getByRole('button', { name: 'Start Custom Game' });
    expect(startBtn).toBeEnabled();
    await user.click(startBtn);

    expect(screen.getByTestId('custom-game-view')).toBeInTheDocument();
    // Header view switcher stays visible in Custom mode (falls back to 2D cleanly in jsdom)
    expect(screen.getByRole('combobox', { name: 'Board view' })).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: /Custom 6 by 6 chess board/i })).toBeInTheDocument();

    // Make a legal pawn move on the 6x6 board (pawns start on rank 2: c2 -> c3)
    await user.click(screen.getByRole('gridcell', { name: /^c2,/ }));
    await user.click(screen.getByRole('gridcell', { name: /^c3,/ }));
    expect(screen.getByRole('row', { name: /1\.\s*c3/ })).toBeInTheDocument();

    // Resign flow ends the game cleanly
    await user.click(screen.getByRole('button', { name: 'Resign' }));
    await user.click(screen.getByRole('button', { name: 'Confirm resign' }));
    expect(screen.getAllByText(/wins by resignation/i).length).toBeGreaterThanOrEqual(1);
  });

  it('shows inline validation errors when pawn is placed on its promotion row', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Open Custom Setup' }));
    await user.click(screen.getByRole('button', { name: 'Small 6x6 Skirmish' }));

    // Move White pawn on a2 onto White's promotion row (a6)
    await user.click(screen.getByRole('gridcell', { name: /^a2,/ }));
    await user.click(screen.getByRole('gridcell', { name: /^a6,/ }));

    expect(screen.getByRole('alert', { name: 'Setup validation errors' })).toBeInTheDocument();
    expect(screen.getByText(/promotion row/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Custom Game' })).toBeDisabled();
  });
});
