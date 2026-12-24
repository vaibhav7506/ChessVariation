import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BENCHMARKS_DIR = path.resolve(__dirname, '..', 'docs', 'benchmarks');
const WORKER_SCRIPT = path.resolve(__dirname, 'live-match-worker.mjs');
const PORT = Number(process.env['PORT'] ?? '3000');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.pgn': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const sseClients = new Set();
let liveChild = null;
let liveState = {
  running: false,
  whiteKind: 'magnus',
  blackKind: 'nobook',
  whiteName: 'MagnusBook-Bot',
  blackName: 'NoBook-Bot',
  game: 0,
  totalGames: 0,
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  moves: [],
  evalWhiteCp: 0,
  depth: 0,
  nodes: 0,
  elapsedMs: 0,
  isBook: false,
  statusText: 'Idle — click Start Live Match to watch two bots play move by move.',
  score: { aWins: 0, bWins: 0, draws: 0 },
  labelA: 'MagnusBook-Bot',
  labelB: 'NoBook-Bot',
};

function broadcast(payload) {
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

function stopLiveMatch() {
  if (liveChild !== null) {
    try {
      liveChild.kill();
    } catch {
      // ignore
    }
    liveChild = null;
  }
  if (liveState.running) {
    liveState.running = false;
    liveState.statusText = 'Stopped.';
    broadcast({ type: 'state', state: liveState });
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
      if (body.length > 16 * 1024) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body.length > 0 ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url ?? '/').split('?')[0] ?? '/';

  // Live SSE stream
  if (urlPath === '/api/live/stream' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`data: ${JSON.stringify({ type: 'state', state: liveState })}\n\n`);
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // Current snapshot
  if (urlPath === '/api/live/state' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(liveState));
    return;
  }

  // Start live bot-vs-bot match
  if (urlPath === '/api/live/start' && req.method === 'POST') {
    try {
      const cfg = await readJsonBody(req);
      stopLiveMatch();
      const whiteKind = cfg.white === 'nobook' ? 'nobook' : 'magnus';
      const blackKind = cfg.black === 'magnus' ? 'magnus' : 'nobook';
      const games = Math.max(1, Math.min(50, Number(cfg.games ?? 6)));
      const timeMs = Math.max(150, Math.min(5000, Number(cfg.timeMs ?? 1500)));

      liveState = {
        running: true,
        whiteKind,
        blackKind,
        whiteName: whiteKind === 'magnus' ? `MagnusBook-Bot (${timeMs}ms)` : `NoBook-Bot (${timeMs}ms)`,
        blackName: blackKind === 'magnus' ? `MagnusBook-Bot (${timeMs}ms)` : `NoBook-Bot (${timeMs}ms)`,
        labelA: whiteKind === 'magnus' ? 'MagnusBook-Bot' : 'NoBook-Bot',
        labelB: blackKind === 'magnus' ? 'MagnusBook-Bot' : 'NoBook-Bot',
        game: 1,
        totalGames: games,
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        moves: [],
        evalWhiteCp: 0,
        depth: 0,
        nodes: 0,
        elapsedMs: 0,
        isBook: false,
        statusText: `Starting live series (${games} games, ${timeMs}ms/move)…`,
        score: { aWins: 0, bWins: 0, draws: 0 },
      };
      broadcast({ type: 'state', state: liveState });

      const child = spawn(
        process.execPath,
        [
          WORKER_SCRIPT,
          '--white', whiteKind,
          '--black', blackKind,
          '--games', String(games),
          '--time', String(timeMs),
          '--depth', '12',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      liveChild = child;

      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('LIVE:')) continue;
          const ev = JSON.parse(line.slice(5));
          if (ev.type === 'game-start') {
            liveState = {
              ...liveState,
              running: true,
              game: ev.game,
              totalGames: ev.totalGames,
              whiteName: ev.whiteName,
              blackName: ev.blackName,
              whiteKind: ev.whiteKind,
              blackKind: ev.blackKind,
              fen: ev.fen,
              moves: [],
              evalWhiteCp: 0,
              depth: 0,
              nodes: 0,
              elapsedMs: 0,
              isBook: false,
              score: ev.score,
              statusText: `Game ${ev.game}/${ev.totalGames} live — ${ev.whiteName} vs ${ev.blackName}`,
            };
          } else if (ev.type === 'move') {
            liveState = {
              ...liveState,
              fen: ev.fen,
              evalWhiteCp: ev.evalWhiteCp,
              depth: ev.depth,
              nodes: ev.nodes,
              elapsedMs: ev.elapsedMs,
              isBook: ev.isBook,
              moves: [...liveState.moves, { ply: ev.ply, color: ev.color, uci: ev.uci, san: ev.san, evalWhiteCp: ev.evalWhiteCp, depth: ev.depth, isBook: ev.isBook, inCheck: ev.inCheck }],
              statusText: `Game ${ev.game}/${liveState.totalGames} · Ply ${ev.ply}: ${ev.san}${ev.isBook ? ' (Magnus book)' : ` (d${ev.depth}, ${ev.elapsedMs}ms)`}`,
            };
          } else if (ev.type === 'game-end') {
            liveState = {
              ...liveState,
              score: ev.score,
              statusText: `Game ${ev.game}/${ev.totalGames} finished: ${ev.result} (${ev.termination}, ${ev.plies} plies)`,
            };
          } else if (ev.type === 'series-end') {
            liveState = {
              ...liveState,
              running: false,
              score: ev.score,
              statusText: `Series complete (${ev.totalGames} games).`,
            };
          }
          broadcast({ type: 'event', event: ev, state: liveState });
        }
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        console.error('[live-worker]', chunk.trim());
      });

      child.on('exit', () => {
        if (liveChild === child) {
          liveChild = null;
          if (liveState.running) {
            liveState.running = false;
            liveState.statusText = 'Live match ended.';
            broadcast({ type: 'state', state: liveState });
          }
        }
      });

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Error' }));
    }
    return;
  }

  // Stop live match
  if (urlPath === '/api/live/stop' && req.method === 'POST') {
    stopLiveMatch();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // Static files inside docs/benchmarks
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(BENCHMARKS_DIR, rel);

  if (!fullPath.startsWith(BENCHMARKS_DIR) || !fs.existsSync(fullPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath);
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': contentType });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Hidden Queen benchmark archive + live spectator running at http://localhost:${PORT}`);
});
