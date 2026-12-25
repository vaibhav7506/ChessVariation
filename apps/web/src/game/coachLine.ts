import type { ReviewedMove } from '@hidden-queen/engine';

function describeRevealSuffix(move: ReviewedMove): string {
  if (!move.revealedOnThisMove) {
    return '';
  }
  const color = move.color === 'w' ? 'White' : 'Black';
  if (move.revealReason === 'captured') {
    return ` This captured ${color === 'White' ? 'Black' : 'White'}'s hidden queen.`;
  }
  if (move.revealReason === 'check') {
    return ` It revealed ${color}'s Secret Queen with check.`;
  }
  if (move.revealReason === 'promotion') {
    return ` It promoted and revealed ${color}'s Secret Queen.`;
  }
  return ` It revealed ${color}'s Secret Queen.`;
}

/**
 * Generates a concise, deterministic coach explanation strictly from numeric
 * review outputs and precomputed SAN (no LLM / AI prose).
 */
export function buildCoachLine(move: ReviewedMove): string {
  const san = move.san;
  const best = move.bestMoveSan ?? move.bestMoveUci;
  const lossPct = Math.round(Math.max(0, move.winProbLoss));
  const revealSuffix = describeRevealSuffix(move);
  const differsFromBest =
    best !== null &&
    best.length > 0 &&
    move.bestMoveUci !== null &&
    move.bestMoveUci !== move.uci;

  switch (move.classification) {
    case 'best':
      return `${san} is the best move.${revealSuffix}`;
    case 'good': {
      const lossPart =
        lossPct >= 1 ? ` You lost about ${lossPct}% win chance.` : '';
      const bestPart = differsFromBest ? ` Best was ${best}.` : '';
      return `${san} is a good move.${lossPart}${bestPart}${revealSuffix}`;
    }
    case 'inaccuracy': {
      const lossPart =
        lossPct >= 1 ? ` You lost about ${lossPct}% win chance.` : '';
      const bestPart = differsFromBest ? ` Best was ${best}.` : '';
      return `${san} is an inaccuracy.${lossPart}${bestPart}${revealSuffix}`;
    }
    case 'mistake': {
      const lossPart =
        lossPct >= 1 ? ` You lost about ${lossPct}% win chance.` : '';
      const bestPart = differsFromBest ? ` Best was ${best}.` : '';
      return `${san} is a mistake.${lossPart}${bestPart}${revealSuffix}`;
    }
    case 'blunder': {
      const lossPart =
        lossPct >= 1 ? ` You lost about ${lossPct}% win chance.` : '';
      const bestPart = differsFromBest ? ` Best was ${best}.` : '';
      return `${san} is a blunder.${lossPart}${bestPart}${revealSuffix}`;
    }
  }
}
