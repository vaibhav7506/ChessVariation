import { START_FEN } from './coords.js';
import { applySanMove, createGame } from './engine.js';
import { standardRuleset } from './rulesets/standard.js';
import type { FullState, GameResult, Ruleset } from './types.js';

export type PgnHeaders = Record<string, string>;

const RESULT_TOKENS = new Set(['1-0', '0-1', '1/2-1/2', '*']);

export function gameResultToPgnToken(status: GameResult): string {
  switch (status.status) {
    case 'checkmate':
    case 'resigned':
      return status.winner === 'w' ? '1-0' : '0-1';
    case 'draw':
      return '1/2-1/2';
    case 'ongoing':
      return '*';
  }
}

export function exportPgn<TVariantState, TPublicVariant>(
  state: FullState<TVariantState, TPublicVariant>,
  headers: PgnHeaders = {},
  initialFen?: string,
): string {
  const resultToken = gameResultToPgnToken(state.status);
  const mergedHeaders: PgnHeaders = {
    Event: '?',
    Site: '?',
    Date: '????.??.??',
    Round: '?',
    White: '?',
    Black: '?',
    ...headers,
    Result: headers['Result'] ?? resultToken,
  };

  if (initialFen !== undefined && initialFen !== START_FEN) {
    mergedHeaders['SetUp'] = '1';
    mergedHeaders['FEN'] = initialFen;
  }

  const headerLines = Object.entries(mergedHeaders).map(
    ([key, value]) => `[${key} "${escapeHeaderValue(value)}"]`,
  );

  const moveTokens: string[] = [];
  let moveNumber =
    initialFen !== undefined ? extractFullMoveNumber(initialFen) : 1;
  const startsWithBlack =
    initialFen !== undefined ? extractTurn(initialFen) === 'b' : false;

  for (let i = 0; i < state.history.length; i++) {
    const rec = state.history[i];
    if (rec === undefined) {
      continue;
    }
    const isWhiteMove = (i === 0 && !startsWithBlack) || (startsWithBlack ? i % 2 === 1 : i % 2 === 0);
    if (i === 0 && startsWithBlack) {
      moveTokens.push(`${moveNumber}...`, rec.san);
      moveNumber++;
    } else if (isWhiteMove) {
      moveTokens.push(`${moveNumber}.`, rec.san);
    } else {
      moveTokens.push(rec.san);
      moveNumber++;
    }
  }
  moveTokens.push(resultToken);

  return `${headerLines.join('\n')}\n\n${moveTokens.join(' ')}\n`;
}

function escapeHeaderValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function extractFullMoveNumber(fen: string): number {
  const parts = fen.trim().split(/\s+/);
  const num = Number.parseInt(parts[5] ?? '1', 10);
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

function extractTurn(fen: string): 'w' | 'b' {
  const parts = fen.trim().split(/\s+/);
  return parts[1] === 'b' ? 'b' : 'w';
}

export interface ImportedPgn<TVariantState = undefined, TPublicVariant = undefined> {
  readonly headers: PgnHeaders;
  readonly result: string;
  readonly state: FullState<TVariantState, TPublicVariant>;
}

/**
 * Strips `{...}` brace comments, `;...` line comments, and nested `(...)`
 * variations from PGN movetext.
 */
function stripPgnAnnotations(movetext: string): string {
  let out = '';
  let i = 0;
  let variationDepth = 0;
  while (i < movetext.length) {
    const ch = movetext[i];
    if (ch === '{') {
      const end = movetext.indexOf('}', i + 1);
      i = end === -1 ? movetext.length : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = movetext.indexOf('\n', i + 1);
      i = end === -1 ? movetext.length : end + 1;
      continue;
    }
    if (ch === '(') {
      variationDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      if (variationDepth > 0) {
        variationDepth--;
      }
      i++;
      continue;
    }
    if (variationDepth === 0 && ch !== undefined) {
      out += ch;
    }
    i++;
  }
  return out;
}

export function importPgn<
  TVariantState = undefined,
  TPublicVariant = undefined,
  TViewerSecret = undefined,
  TSetupConfig = undefined,
>(
  pgn: string,
  ruleset?: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
  setupConfig?: TSetupConfig,
): ImportedPgn<TVariantState, TPublicVariant> {
  const effectiveRuleset = (ruleset ?? standardRuleset) as Ruleset<
    TVariantState,
    TPublicVariant,
    TViewerSecret,
    TSetupConfig
  >;

  const headers: PgnHeaders = {};
  const lines = pgn.replace(/\r\n/g, '\n').split('\n');
  const bodyLines: string[] = [];
  let inHeaders = true;

  for (const line of lines) {
    const trimmed = line.trim();
    if (inHeaders && trimmed.startsWith('[')) {
      const match = /^\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\]$/.exec(trimmed);
      if (match !== null && match[1] !== undefined && match[2] !== undefined) {
        headers[match[1]] = match[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        continue;
      }
    }
    if (inHeaders && trimmed === '') {
      if (Object.keys(headers).length > 0) {
        inHeaders = false;
      }
      continue;
    }
    inHeaders = false;
    bodyLines.push(line);
  }

  const startFen = headers['SetUp'] === '1' ? headers['FEN'] : undefined;
  let state = createGame(effectiveRuleset, {
    ...(startFen !== undefined ? { fen: startFen } : {}),
    ...(setupConfig !== undefined ? { setupConfig } : {}),
  });

  const cleanBody = stripPgnAnnotations(bodyLines.join('\n'));
  const rawTokens = cleanBody.split(/\s+/).filter((t) => t.length > 0);
  let result = headers['Result'] ?? '*';

  for (const token of rawTokens) {
    if (RESULT_TOKENS.has(token)) {
      result = token;
      break;
    }
    // Skip move numbers (e.g. "1.", "12...", "1...e5" handled below) and NAGs ("$1").
    if (/^\d+\.+$/.test(token) || /^\$\d+$/.test(token)) {
      continue;
    }
    const stripped = token.replace(/^\d+\.+/, '');
    if (stripped.length === 0 || RESULT_TOKENS.has(stripped)) {
      if (RESULT_TOKENS.has(stripped)) {
        result = stripped;
        break;
      }
      continue;
    }
    state = applySanMove(state, stripped, effectiveRuleset);
  }

  return { headers, result, state };
}
