import type { MoveClassification } from '@hidden-queen/engine';

export const CLASS_ORDER: readonly MoveClassification[] = [
  'best',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
];

export const CLASS_LABEL: Record<MoveClassification, string> = {
  best: 'Best',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

export const CLASS_COLOR: Record<MoveClassification, string> = {
  best: '#1f6f3b',
  good: '#4d6b3c',
  inaccuracy: '#a67410',
  mistake: '#b85014',
  blunder: '#a62626',
};

export const CLASS_BADGE_SYMBOL: Record<MoveClassification, string> = {
  best: '✓',
  good: '○',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};
