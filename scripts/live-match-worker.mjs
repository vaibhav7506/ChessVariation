import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_URL = pathToFileURL(
  path.resolve(__dirname, '..', 'packages', 'engine', 'dist', 'index.js'),
).href;
const engine = await import(ENGINE_URL);
const {
  createGame,
  standardRuleset,
  tryApplyMove,
  searchBestMove,
  formatFen,
} = engine;

function getArg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

const WHITE_KIND = getArg('white', 'magnus'); // magnus | nobook
const BLACK_KIND = getArg('black', 'nobook'); // magnus | nobook
const TOTAL_GAMES = Math.max(1, Math.min(50, Number(getArg('games', '6'))));
const TIME_MS = Math.max(100, Math.min(5000, Number(getArg('time', '1500'))));
const MAX_DEPTH = Math.max(1, Math.min(16, Number(getArg('depth', '12'))));
const MAX_PLIES = 200;

function emit(obj) {
  process.stdout.write(`LIVE:${JSON.stringify(obj)}\n`);
}

function labelFor(kind) {
  return kind === 'magnus' ? 'MagnusBook-Bot' : 'NoBook-Bot';
}

const score = { aWins: 0, bWins: 0, draws: 0 };

for (let gameNum = 1; gameNum <= TOTAL_GAMES; gameNum++) {
  const swap = (gameNum - 1) % 2 === 1;
  const wKind = swap ? BLACK_KIND : WHITE_KIND;
  const bKind = swap ? WHITE_KIND : BLACK_KIND;
  const whiteName = `${labelFor(wKind)} (${TIME_MS}ms)`;
  const blackName = `${labelFor(bKind)} (${TIME_MS}ms)`;

  let state = createGame(standardRuleset);
  emit({
    type: 'game-start',
    game: gameNum,
    totalGames: TOTAL_GAMES,
    whiteName,
    blackName,
    whiteKind: wKind,
    blackKind: bKind,
    fen: formatFen(state),
    score: { ...score },
  });

  let termination = 'ongoing';
  while (state.status.status === 'ongoing' && state.history.length < MAX_PLIES) {
    const turn = state.turn;
    const isWhiteTurn = turn === 'w';
    const activeKind = isWhiteTurn ? wKind : bKind;
    const useBook = activeKind === 'magnus';

    const t0 = Date.now();
    const res = searchBestMove(state, standardRuleset, {
      maxDepth: MAX_DEPTH,
      timeLimitMs: TIME_MS,
      useBook,
    });
    const elapsedMs = Date.now() - t0;

    if (!res.bestMove) {
      termination = 'no-move';
      break;
    }
    const applied = tryApplyMove(state, res.bestMove, standardRuleset);
    if (!applied.ok) {
      termination = 'illegal-move';
      break;
    }
    state = applied.state;
    const last = state.history[state.history.length - 1];
    const evalWhiteCp = isWhiteTurn ? res.scoreCp : -res.scoreCp;
    const isBook = res.depth === 0 && res.nodes === 1;

    emit({
      type: 'move',
      game: gameNum,
      ply: state.history.length,
      color: turn,
      uci: last.uci,
      san: last.san,
      fen: formatFen(state),
      evalWhiteCp,
      depth: res.depth,
      nodes: res.nodes,
      elapsedMs,
      isBook,
      pv: res.pv ?? [],
      inCheck: last.san.includes('+') || last.san.includes('#'),
    });

    // Brief pacing pause on instant book moves so spectators can follow the opening visually.
    if (isBook) {
      await new Promise((r) => setTimeout(r, 380));
    }
  }

  let resultToken = '1/2-1/2';
  let winner = null;
  if (state.status.status === 'checkmate') {
    termination = 'checkmate';
    winner = state.status.winner;
    resultToken = winner === 'w' ? '1-0' : '0-1';
  } else if (state.status.status === 'draw') {
    termination = state.status.reason;
  } else if (state.history.length >= MAX_PLIES) {
    termination = 'ply-cap-draw';
  }

  if (winner === null) {
    score.draws++;
  } else {
    const winKind = winner === 'w' ? wKind : bKind;
    if (winKind === WHITE_KIND) score.aWins++;
    else score.bWins++;
  }

  emit({
    type: 'game-end',
    game: gameNum,
    totalGames: TOTAL_GAMES,
    result: resultToken,
    winner,
    termination,
    plies: state.history.length,
    score: { ...score },
  });

  if (gameNum < TOTAL_GAMES) {
    await new Promise((r) => setTimeout(r, 1200));
  }
}

emit({
  type: 'series-end',
  totalGames: TOTAL_GAMES,
  score: { ...score },
});
