import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App.js';

describe('Online room lobby UI', () => {
  it('opens Online Room lobby from ModeSelect and validates room code length', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Online room' }));
    expect(screen.getByRole('heading', { name: 'Online Room' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create room' })).toBeInTheDocument();

    const input = screen.getByLabelText('6-character room code');
    await user.type(input, 'AB1');
    await user.click(screen.getByRole('button', { name: 'Join room' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a 6-character room code.');

    await user.click(screen.getByRole('button', { name: 'Back to modes' }));
    expect(screen.getByRole('heading', { name: 'Choose a game mode' })).toBeInTheDocument();
  });
});
