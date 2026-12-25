import type { ReviewedMove } from '@hidden-queen/engine';

/**
 * Defines a review "key moment":
 * - any move classified as 'mistake' or 'blunder', OR
 * - any move that revealed a Hidden Queen (`revealedOnThisMove === true`).
 */
export function isKeyMoment(move: ReviewedMove): boolean {
  return (
    move.classification === 'mistake' ||
    move.classification === 'blunder' ||
    move.revealedOnThisMove
  );
}

export function getKeyMomentPlies(moves: readonly ReviewedMove[]): number[] {
  const plies: number[] = [];
  for (const m of moves) {
    if (isKeyMoment(m)) {
      plies.push(m.ply);
    }
  }
  return plies.sort((a, b) => a - b);
}

export function getPrevKeyMomentPly(
  moves: readonly ReviewedMove[],
  currentPly: number | null,
): number | null {
  const keyPlies = getKeyMomentPlies(moves);
  if (keyPlies.length === 0) {
    return null;
  }
  if (currentPly === null) {
    return keyPlies[keyPlies.length - 1] ?? null;
  }
  for (let i = keyPlies.length - 1; i >= 0; i--) {
    const p = keyPlies[i];
    if (p !== undefined && p < currentPly) {
      return p;
    }
  }
  return null;
}

export function getNextKeyMomentPly(
  moves: readonly ReviewedMove[],
  currentPly: number | null,
): number | null {
  const keyPlies = getKeyMomentPlies(moves);
  if (keyPlies.length === 0) {
    return null;
  }
  if (currentPly === null) {
    return keyPlies[0] ?? null;
  }
  for (const p of keyPlies) {
    if (p > currentPly) {
      return p;
    }
  }
  return null;
}

export function getPrevPly(
  moves: readonly ReviewedMove[],
  currentPly: number | null,
): number | null {
  if (moves.length === 0) return null;
  const first = moves[0]?.ply ?? 1;
  if (currentPly === null) return first;
  for (let i = moves.length - 1; i >= 0; i--) {
    const p = moves[i]?.ply;
    if (p !== undefined && p < currentPly) return p;
  }
  return null;
}

export function getNextPly(
  moves: readonly ReviewedMove[],
  currentPly: number | null,
): number | null {
  if (moves.length === 0) return null;
  const first = moves[0]?.ply ?? 1;
  if (currentPly === null) return first;
  for (const m of moves) {
    if (m.ply > currentPly) return m.ply;
  }
  return null;
}

/**
 * Returns false when keyboard focus is inside a text input, editable area,
 * dialog, or tooltip so review shortcuts never hijack typing or modals.
 */
export function shouldHandleReviewShortcut(target: EventTarget | null): boolean {
  if (target === null || !(target instanceof Element)) {
    return true;
  }
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return false;
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return false;
  }
  if (
    target.closest(
      '[role="dialog"], [role="alertdialog"], [role="tooltip"], [contenteditable="true"]',
    ) !== null
  ) {
    return false;
  }
  return true;
}
