import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage } from './protocol.js';
import { RoomManager, type DispatchEnvelope } from './roomManager.js';

const PORT = Number.parseInt(process.env['PORT'] ?? '8787', 10);
const IS_PROD = process.env['NODE_ENV'] === 'production';

// Hardening constants
const MAX_PAYLOAD_BYTES = 16 * 1024; // 16 KiB
const RATE_WINDOW_MS = 2_000;
const RATE_MAX_MESSAGES = 25;
const RATE_CLOSE_THRESHOLD = 50;
const HEARTBEAT_INTERVAL_MS = 25_000;
const FORFEIT_SWEEP_MS = 5_000;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;

const DEFAULT_PROD_ORIGINS = [
  'https://hidden-queen-nu.vercel.app',
  'https://hidden-queen-vaibhav-sharmas-projects-912ea00b.vercel.app',
];

const configuredOrigins = (process.env['ALLOWED_ORIGINS'] ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter((o) => o.length > 0);

const allowedOrigins = new Set(
  configuredOrigins.length > 0 ? configuredOrigins : DEFAULT_PROD_ORIGINS,
);

function isOriginAllowed(origin: string | undefined): boolean {
  if (origin === undefined || origin === '') {
    // Allow non-browser clients (health checks/CLI) only outside production.
    return !IS_PROD;
  }
  if (allowedOrigins.has(origin)) {
    return true;
  }
  if (!IS_PROD && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return true;
  }
  return false;
}

const manager = new RoomManager();
const sockets = new Map<string, WebSocket>();
const aliveFlags = new Map<string, boolean>();
const rateBuckets = new Map<string, { windowStart: number; count: number }>();

function sendEnvelopes(envelopes: readonly DispatchEnvelope[]): void {
  for (const env of envelopes) {
    const ws = sockets.get(env.connectionId);
    if (ws !== undefined && ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(env.message));
    }
  }
}

function checkRateLimit(connId: string, now = Date.now()): 'ok' | 'limit' | 'abuse' {
  const bucket = rateBuckets.get(connId);
  if (bucket === undefined || now - bucket.windowStart >= RATE_WINDOW_MS) {
    rateBuckets.set(connId, { windowStart: now, count: 1 });
    return 'ok';
  }
  bucket.count += 1;
  if (bucket.count > RATE_CLOSE_THRESHOLD) {
    return 'abuse';
  }
  if (bucket.count > RATE_MAX_MESSAGES) {
    return 'limit';
  }
  return 'ok';
}

const httpServer = createServer((req, res) => {
  const origin = req.headers.origin;
  if (origin !== undefined && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        rooms: manager.getRoomCount(),
        maxPayloadBytes: MAX_PAYLOAD_BYTES,
      }),
    );
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

const wss = new WebSocketServer({
  server: httpServer,
  maxPayload: MAX_PAYLOAD_BYTES,
  verifyClient({ origin }, cb) {
    if (isOriginAllowed(origin)) {
      cb(true);
      return;
    }
    cb(false, 403, 'Origin not allowed');
  },
});

wss.on('connection', (ws) => {
  const connId = randomUUID();
  sockets.set(connId, ws);
  aliveFlags.set(connId, true);

  ws.on('pong', () => {
    aliveFlags.set(connId, true);
  });

  ws.on('message', (data) => {
    const rate = checkRateLimit(connId);
    if (rate === 'abuse') {
      ws.close(1008, 'Rate limit exceeded');
      return;
    }
    if (rate === 'limit') {
      ws.send(
        JSON.stringify({
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'Too many messages. Please slow down.',
        }),
      );
      return;
    }

    let msg: ClientMessage;
    try {
      const text =
        typeof data === 'string'
          ? data
          : Buffer.isBuffer(data)
            ? data.toString('utf8')
            : Array.isArray(data)
              ? Buffer.concat(data).toString('utf8')
              : Buffer.from(data).toString('utf8');
      msg = JSON.parse(text) as ClientMessage;
    } catch {
      ws.send(
        JSON.stringify({
          type: 'error',
          code: 'BAD_JSON',
          message: 'Message must be valid JSON.',
        }),
      );
      return;
    }

    switch (msg.type) {
      case 'create-room':
        sendEnvelopes(
          manager.createRoom(connId, msg.rulesetId, Date.now(), msg.customSetup)
            .envelopes,
        );
        break;
      case 'join-room':
        sendEnvelopes(manager.joinRoom(connId, msg.roomCode).envelopes);
        break;
      case 'rejoin-room':
        sendEnvelopes(
          manager.rejoinRoom(connId, msg.roomCode, msg.rejoinToken).envelopes,
        );
        break;
      case 'pick-secret-pawn':
        sendEnvelopes(manager.pickSecretPawn(connId, msg.pieceId).envelopes);
        break;
      case 'make-move':
        sendEnvelopes(manager.makeMove(connId, msg).envelopes);
        break;
      case 'resign':
        sendEnvelopes(manager.resign(connId).envelopes);
        break;
      case 'offer-draw':
        sendEnvelopes(manager.offerDraw(connId).envelopes);
        break;
      case 'accept-draw':
        sendEnvelopes(manager.acceptDraw(connId).envelopes);
        break;
      case 'decline-draw':
        sendEnvelopes(manager.declineDraw(connId).envelopes);
        break;
      default:
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'UNKNOWN_MESSAGE',
            message: 'Unsupported message type.',
          }),
        );
    }
  });

  ws.on('close', () => {
    sockets.delete(connId);
    aliveFlags.delete(connId);
    rateBuckets.delete(connId);
    sendEnvelopes(manager.handleDisconnect(connId));
  });
});

// Ping/pong heartbeat keeps active WS connections clean and detects dead peers.
const heartbeatInterval = setInterval(() => {
  for (const [connId, ws] of sockets.entries()) {
    if (aliveFlags.get(connId) === false) {
      ws.terminate();
      continue;
    }
    aliveFlags.set(connId, false);
    if (ws.readyState === ws.OPEN) {
      ws.ping();
    }
  }
}, HEARTBEAT_INTERVAL_MS);
heartbeatInterval.unref();

const forfeitInterval = setInterval(() => {
  sendEnvelopes(manager.sweepDisconnectedForfeits());
}, FORFEIT_SWEEP_MS);
forfeitInterval.unref();

const pruneInterval = setInterval(() => {
  manager.pruneExpiredRooms();
}, PRUNE_INTERVAL_MS);
pruneInterval.unref();

httpServer.listen(PORT, () => {
  process.stdout.write(`Hidden Queen server listening on port ${PORT}\n`);
});

function shutdown(): void {
  clearInterval(heartbeatInterval);
  clearInterval(forfeitInterval);
  clearInterval(pruneInterval);
  wss.close();
  httpServer.close();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
