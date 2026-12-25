import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cpToWinProb, MATE_SCORE } from '@hidden-queen/engine';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { EvalBar } from '../src/components/EvalBar.js';
import {
  buildEvalAriaLabel,
  cpToEvalBarDisplay,
  cpToWhiteWinProb01,
  formatEvalLabel,
  gameResultToEvalBar,
  getAdvantagedSide,
} from '../src/game/evalBar.js';

describe('evalBar helpers', () => {
  it('maps 0 cp to 0.5 win probability and "0.0" label', () => {
    expect(cpToWhiteWinProb01(0)).toBeCloseTo(0.5, 5);
    expect(formatEvalLabel(0)).toBe('0.0');
    expect(formatEvalLabel(2)).toBe('0.0');
    expect(formatEvalLabel(-4)).toBe('0.0');
    expect(getAdvantagedSide(0.5)).toBe('w');
  });

  it('reuses engine cpToWinProb formula for normal centipawn evaluations', () => {
    for (const cp of [-800, -250, -60, 45, 140, 520, 1400]) {
      expect(cpToWhiteWinProb01(cp)).toBeCloseTo(cpToWinProb(cp) / 100, 6);
    }
    expect(formatEvalLabel(140)).toBe('+1.4');
    expect(formatEvalLabel(-250)).toBe('-2.5');
  });

  it('maps mate scores to 100% / 0% and M-notation labels', () => {
    expect(cpToWhiteWinProb01(MATE_SCORE - 5)).toBe(1);
    expect(cpToWhiteWinProb01(-(MATE_SCORE - 5))).toBe(0);
    expect(cpToWhiteWinProb01(MATE_SCORE)).toBe(1);
    expect(cpToWhiteWinProb01(-MATE_SCORE)).toBe(0);

    expect(formatEvalLabel(MATE_SCORE - 5)).toBe('M3');
    expect(formatEvalLabel(-(MATE_SCORE - 5))).toBe('-M3');
    expect(formatEvalLabel(MATE_SCORE - 1)).toBe('M1');
    expect(formatEvalLabel(MATE_SCORE)).toBe('1-0');
    expect(formatEvalLabel(-MATE_SCORE)).toBe('0-1');
  });

  it('clamps very large and non-finite evals safely within [0, 1]', () => {
    expect(cpToWhiteWinProb01(99_999)).toBe(1);
    expect(cpToWhiteWinProb01(-99_999)).toBe(0);
    expect(cpToWhiteWinProb01(Number.NaN)).toBe(0.5);
    expect(cpToWhiteWinProb01(Number.POSITIVE_INFINITY)).toBe(1);
    expect(cpToWhiteWinProb01(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(formatEvalLabel(Number.NaN)).toBe('0.0');
  });

  it('maps game-over results and draws to terminal labels', () => {
    expect(gameResultToEvalBar({ status: 'ongoing' }, null)).toBeNull();
    expect(
      gameResultToEvalBar({ status: 'checkmate', winner: 'w' }, null),
    ).toEqual({ whiteWinProb: 1, label: '1-0', isGameOver: true });
    expect(
      gameResultToEvalBar({ status: 'resigned', winner: 'b' }, null),
    ).toEqual({ whiteWinProb: 0, label: '0-1', isGameOver: true });
    expect(
      gameResultToEvalBar({ status: 'draw', reason: 'stalemate' }, null),
    ).toEqual({ whiteWinProb: 0.5, label: '½-½', isGameOver: true });
    expect(gameResultToEvalBar({ status: 'ongoing' }, 'w')).toEqual({
      whiteWinProb: 1,
      label: '1-0',
      isGameOver: true,
    });
  });

  it('builds descriptive aria labels for standard, dual-eval, and game-over bars', () => {
    const std = cpToEvalBarDisplay(140, 6);
    const stdLabel = buildEvalAriaLabel(std);
    expect(stdLabel).toContain('White');
    expect(stdLabel).toContain('% to win');
    expect(stdLabel).toContain('eval +1.4');
    expect(stdLabel).toContain('approx., depth 6');

    const hqLabel = buildEvalAriaLabel({
      whiteWinProb: 0.54,
      label: '+0.4',
      depth: 2,
      isBeliefMain: true,
      truthWinProb: 0.02,
      truthLabel: '-10.4',
    });
    expect(hqLabel).toContain('(belief)');
    expect(hqLabel).toContain('truth marker -10.4');
    expect(hqLabel).toContain('approx., depth 2');

    expect(
      buildEvalAriaLabel({
        whiteWinProb: 0.5,
        label: '½-½',
        isGameOver: true,
      }),
    ).toBe('Game over, Draw (½-½)');
  });
});

describe('<EvalBar /> component', () => {
  it('places the label on the advantaged side and flips orientation cleanly', () => {
    const { container, rerender } = render(
      <EvalBar whiteWinProb={0.62} label="+1.4" depth={6} />,
    );
    const meter = screen.getByRole('meter');
    expect(meter).toHaveAttribute('aria-valuenow', '62');
    expect(meter.getAttribute('aria-label')).toContain('White 62% to win');
    expect(meter.getAttribute('aria-label')).toContain('eval +1.4');
    expect(meter.getAttribute('aria-label')).toContain('depth 6');
    expect(container.querySelector('.eval-bar-label--white')).toHaveTextContent('+1.4');
    expect(container.querySelector('.eval-bar--flipped')).toBeNull();

    rerender(<EvalBar whiteWinProb={0.31} label="-2.1" depth={5} flipped />);
    const flippedMeter = screen.getByRole('meter');
    expect(flippedMeter).toHaveAttribute('aria-valuenow', '31');
    expect(flippedMeter.getAttribute('aria-label')).toContain('Black 69% to win');
    expect(container.querySelector('.eval-bar--flipped')).not.toBeNull();
    expect(container.querySelector('.eval-bar-label--black')).toHaveTextContent('-2.1');
  });

  it('centers draw result label and shows Belief vs Truth marker + tooltip', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <EvalBar whiteWinProb={0.5} label="½-½" isGameOver />,
    );
    expect(document.querySelector('.eval-bar-label--center')).toHaveTextContent('½-½');

    rerender(
      <EvalBar
        whiteWinProb={0.54}
        label="+0.4"
        depth={2}
        isBeliefMain
        truthWinProb={0.02}
        truthLabel="-10.4"
      />,
    );
    expect(screen.getByTestId('eval-truth-marker')).toBeInTheDocument();

    const meter = screen.getByRole('meter');
    await user.hover(meter);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Belief');
    expect(tooltip).toHaveTextContent('Truth marker');
    expect(tooltip).toHaveTextContent('approx., depth 2');

    meter.focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('disables fill transition under prefers-reduced-motion', () => {
    const cssPath = resolve(import.meta.dirname, '../src/styles/app.css');
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.eval-bar-fill\s*\{[\s\S]*transition:\s*none\s*!important;/,
    );
  });
});
