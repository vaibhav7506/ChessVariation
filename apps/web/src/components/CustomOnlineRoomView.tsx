import {
  fileOfDims,
  isLightSquareDims,
  makeSquareDims,
  rankOfDims,
  squareToAlgebraicDims,
  VAR_FILES,
  VAR_RANKS,
  type Color,
  type CustomSetup,
  type PromotionRole,
  type Square,
} from '@hidden-queen/engine';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from 'react';
import {
  getDefaultServerUrl,
  OnlineRoomClient,
  type OnlineRoomSnapshot,
} from '../game/onlineClient.js';
import { ROLE_NAME } from '../game/pieceLabels.js';
import { ChessPiece } from './PieceSprite.js';

export interface CustomOnlineRoomViewProps {
  readonly setup?: CustomSetup;
  readonly initialSnapshot?: OnlineRoomSnapshot;
  readonly onExit: () => void;
}

export function CustomOnlineRoomView({
  setup,
  initialSnapshot,
  onExit,
}: CustomOnlineRoomViewProps) {
  const [room, setRoom] = useState<OnlineRoomSnapshot | null>(initialSnapshot ?? null);
  const [connStatus, setConnStatus] = useState<'connecting' | 'connected' | 'disconnected'>(
    initialSnapshot !== undefined ? 'connected' : 'connecting',
  );
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedSq, setSelectedSq] = useState<Square | null>(null);
  const [dragFromSq, setDragFromSq] = useState<Square | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: Square; to: Square } | null>(null);

  const clientRef = useRef<OnlineRoomClient | null>(null);

  useEffect(() => {
    const client = new OnlineRoomClient(getDefaultServerUrl(), {
      onRoomState(payload) {
        setError(null);
        setRoom(payload);
        setSelectedSq(null);
        setPendingPromo(null);
      },
      onError(message) {
        setError(message);
      },
      onConnectionChange(status) {
        setConnStatus(status);
      },
    });
    clientRef.current = client;
    if (initialSnapshot !== undefined) {
      client.connectAndSend({
        type: 'rejoin-room',
        roomCode: initialSnapshot.roomCode,
        rejoinToken: initialSnapshot.rejoinToken,
      });
    } else if (setup !== undefined) {
      client.connectAndSend({
        type: 'create-room',
        rulesetId: 'custom',
        customSetup: setup,
      });
    }
    return () => {
      client.close();
      clientRef.current = null;
    };
  }, [initialSnapshot, setup]);

  const dims = room?.customDims ?? {
    width: setup?.width ?? 8,
    height: setup?.height ?? 8,
  };
  const myColor: Color = room?.yourColor ?? 'w';
  const flipped = myColor === 'b';
  const myTurn = room?.phase === 'playing' && room.view.turn === myColor;
  const board = room?.view.board ?? [];
  const lastMove = room?.view.lastMove ?? null;

  const targets = useMemo(() => {
    const map = new Map<Square, boolean>();
    if (room === null || !myTurn || selectedSq === null) return map;
    for (const m of room.legalMoves) {
      if (m.from === selectedSq) {
        map.set(m.to, m.capturedPieceId !== undefined);
      }
    }
    return map;
  }, [myTurn, room, selectedSq]);

  const sendMove = (from: Square, to: Square, promotion?: PromotionRole) => {
    if (room === null || !myTurn) return;
    const matching = room.legalMoves.filter((m) => m.from === from && m.to === to);
    if (matching.length === 0) return;
    if (promotion === undefined && matching.some((m) => m.kind === 'promotion')) {
      setPendingPromo({ from, to });
      return;
    }
    const chosen =
      promotion !== undefined
        ? matching.find((m) => m.promotion === promotion)
        : matching[0];
    if (chosen === undefined) return;
    clientRef.current?.send({
      type: 'make-move',
      from: chosen.from,
      to: chosen.to,
      ...(chosen.promotion !== undefined ? { promotion: chosen.promotion } : {}),
    });
    setSelectedSq(null);
    setPendingPromo(null);
  };

  const handleSquareClick = (sq: Square) => {
    if (!myTurn || pendingPromo !== null) return;
    const piece = board[sq] ?? null;
    if (selectedSq === null) {
      if (piece?.color === myColor) {
        setSelectedSq(sq);
      }
      return;
    }
    if (selectedSq === sq) {
      setSelectedSq(null);
      return;
    }
    if (targets.has(sq)) {
      sendMove(selectedSq, sq);
      return;
    }
    setSelectedSq(piece?.color === myColor ? sq : null);
  };

  const handleDrop = (e: DragEvent<HTMLButtonElement>, to: Square) => {
    e.preventDefault();
    if (dragFromSq !== null && dragFromSq !== to) {
      sendMove(dragFromSq, to);
    }
    setDragFromSq(null);
  };

  const handleCopyInvite = async () => {
    if (room === null) return;
    try {
      const url = `${window.location.origin}${window.location.pathname}?room=${room.roomCode}`;
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch {
      setCopied(false);
    }
  };

  const squares: Square[] = [];
  for (let row = 0; row < dims.height; row++) {
    const rank = flipped ? row : dims.height - 1 - row;
    for (let col = 0; col < dims.width; col++) {
      const file = flipped ? dims.width - 1 - col : col;
      squares.push(makeSquareDims(file, rank, dims));
    }
  }

  const boardStyle = {
    '--board-cols': String(dims.width),
    '--board-rows': String(dims.height),
    aspectRatio: `${dims.width} / ${dims.height}`,
  } as CSSProperties;

  const statusText = (() => {
    if (room === null) {
      return connStatus === 'connecting'
        ? 'Connecting to room server…'
        : 'Could not create online room.';
    }
    if (room.phase === 'waiting-for-opponent') {
      return `Waiting for opponent to join room ${room.roomCode}…`;
    }
    if (room.view.status.status === 'checkmate') {
      return `Checkmate — ${room.view.status.winner === 'w' ? 'White' : 'Black'} wins`;
    }
    if (room.view.status.status === 'resigned') {
      return `${room.view.status.winner === 'w' ? 'White' : 'Black'} wins by resignation`;
    }
    if (room.view.status.status === 'draw') {
      return `Draw (${room.view.status.reason.replace('-', ' ')})`;
    }
    return myTurn
      ? `Your turn (${myColor === 'w' ? 'White' : 'Black'})${room.view.inCheck ? ' — in check' : ''}`
      : `Opponent's turn (${room.view.turn === 'w' ? 'White' : 'Black'})`;
  })();

  return (
    <main className="game-layout" data-testid="custom-online-view">
      <div className="board-column" aria-label="Custom online chessboard">
        <div className="board-bezel custom-board-bezel">
          <div
            className="board-grid custom-board-grid"
            style={boardStyle}
            role="grid"
            aria-label={`Online custom ${dims.width} by ${dims.height} chess board`}
          >
            {squares.map((sq) => {
              const piece = board[sq] ?? null;
              const f = fileOfDims(sq, dims);
              const r = rankOfDims(sq, dims);
              const light = isLightSquareDims(sq, dims);
              const isSelected = selectedSq === sq;
              const isLast =
                lastMove !== null && (lastMove.move.from === sq || lastMove.move.to === sq);
              const isTarget = targets.has(sq);
              const isCap = targets.get(sq) === true;
              const alg = squareToAlgebraicDims(sq, dims);
              const showRankLabel = flipped ? f === dims.width - 1 : f === 0;
              const showFileLabel = flipped ? r === dims.height - 1 : r === 0;

              return (
                <button
                  key={sq}
                  type="button"
                  role="gridcell"
                  data-square={alg}
                  draggable={myTurn && piece?.color === myColor}
                  className={[
                    'square',
                    light ? 'square--light' : 'square--dark',
                    isLast ? 'square--last' : '',
                    isSelected ? 'square--selected' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  aria-label={`${alg}, ${piece !== null ? `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}` : 'empty'}`}
                  onClick={() => {
                    handleSquareClick(sq);
                  }}
                  onDragStart={() => {
                    if (myTurn && piece?.color === myColor) {
                      setDragFromSq(sq);
                      setSelectedSq(sq);
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                  }}
                  onDrop={(e) => {
                    handleDrop(e, sq);
                  }}
                >
                  {showRankLabel && (
                    <span className="square-coord square-coord--rank" aria-hidden="true">
                      {VAR_RANKS[r]}
                    </span>
                  )}
                  {showFileLabel && (
                    <span className="square-coord square-coord--file" aria-hidden="true">
                      {VAR_FILES[f]}
                    </span>
                  )}
                  {piece !== null && (
                    <span className="piece-slot">
                      <ChessPiece color={piece.color} role={piece.role} />
                    </span>
                  )}
                  {isTarget && (
                    <span
                      className={isCap ? 'target-ring' : 'target-dot'}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {pendingPromo !== null && (
            <div className="promotion-backdrop">
              <div className="promotion-dialog" role="dialog" aria-modal="true" aria-label="Choose promotion piece">
                <p className="promotion-title">Promote pawn</p>
                <div className="promotion-choices">
                  {(['q', 'r', 'b', 'n'] as const).map((role) => (
                    <button
                      key={role}
                      type="button"
                      className="promotion-btn"
                      onClick={() => {
                        sendMove(pendingPromo.from, pendingPromo.to, role);
                      }}
                    >
                      <ChessPiece color={myColor} role={role} />
                      <span className="promotion-label">{ROLE_NAME[role]}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setPendingPromo(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <aside className="side-panel">
        <div className="panel-card console-header">
          <div className="console-pill-row">
            <span className="badge badge--accent">
              Online Custom {dims.width}×{dims.height}
            </span>
            {room !== null && (
              <span className="help-text mono">Room {room.roomCode}</span>
            )}
          </div>
          <p className="console-status">{statusText}</p>
          {error !== null && (
            <p className="san-error" role="alert">{error}</p>
          )}
        </div>

        <section className="panel-card controls-card" aria-label="Room controls">
          <h2 className="panel-title">Online Room</h2>
          <div className="controls-grid">
            {room !== null && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  void handleCopyInvite();
                }}
              >
                {copied ? 'Invite copied' : 'Copy invite link'}
              </button>
            )}
            {room?.phase === 'playing' && (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    clientRef.current?.send({ type: 'offer-draw' });
                  }}
                >
                  Offer draw
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    clientRef.current?.send({ type: 'resign' });
                  }}
                >
                  Resign
                </button>
              </>
            )}
            <button type="button" className="btn btn-sm" onClick={onExit}>
              Leave room
            </button>
          </div>
          {room?.phase === 'playing' && room.drawOfferFrom !== null && room.drawOfferFrom !== myColor && (
            <div className="inline-prompt" role="alertdialog" aria-label="Draw offer">
              <span>Opponent offers a draw.</span>
              <div className="controls-row">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    clientRef.current?.send({ type: 'accept-draw' });
                  }}
                >
                  Accept draw
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    clientRef.current?.send({ type: 'decline-draw' });
                  }}
                >
                  Decline
                </button>
              </div>
            </div>
          )}
        </section>
      </aside>
    </main>
  );
}
