import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage } from './protocol.js';
import { RoomManager, type DispatchEnvelope } from './roomManager.js';

const PORT = Number.parseInt(process.env['PORT'] ?? '8787', 10);
const manager = new RoomManager();
const sockets = new Map<string, WebSocket>();

function sendEnvelopes(envelopes: readonly DispatchEnvelope[]): void {
  for (const env of envelopes) {
    const ws = sockets.get(env.connectionId);
    if (ws !== undefined && ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(env.message));
    }
  }
}

const httpServer = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: manager.getRoomCount() }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws) => {
  const connId = randomUUID();
  sockets.set(connId, ws);

  ws.on('message', (data) => {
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
        sendEnvelopes(manager.createRoom(connId, msg.rulesetId).envelopes);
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
    }
  });

  ws.on('close', () => {
    sockets.delete(connId);
    sendEnvelopes(manager.handleDisconnect(connId));
  });
});

const pruneInterval = setInterval(() => {
  manager.pruneExpiredRooms();
}, 10 * 60 * 1000);
pruneInterval.unref();

httpServer.listen(PORT, () => {
  process.stdout.write(`Hidden Queen server listening on port ${PORT}\n`);
});

function shutdown(): void {
  clearInterval(pruneInterval);
  wss.close();
  httpServer.close();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
