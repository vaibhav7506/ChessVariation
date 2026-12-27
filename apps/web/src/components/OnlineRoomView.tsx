import {
  FILES,
  fileOf,
  formatTerminalSecretGuard,
  isLightSquare,
  makeSquare,
  rankOf,
  RANKS,
  squareToAlgebraic,
  type PieceId,
  type PromotionRole,
  type Square,
} from '@hidden-queen/engine';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  getDefaultServerUrl,
  getSavedRejoinToken,
  OnlineRoomClient,
  type OnlineRoomSnapshot,
  type OnlineRulesetId,
} from '../game/onlineClient.js';
import { describeResult, describeRevealReason } from '../game/gameReducer.js';
import { getLiveEvalAvailability } from '../game/liveEval.js';
import { ROLE_NAME } from '../game/pieceLabels.js';
import {
  appendPremove,
  applyOptimisticPremoveToBoard,
  buildVirtualPremoveView,
  isPremoveAvailable,
  isPromotionPremove,
  isPseudoLegalPremove,
  loadAskPremovePromotion,
  MAX_PREMOVE_CHAIN,
  PREMOVE_CANCELLED_MESSAGE,
  PREMOVE_SET_MESSAGE,
  type Premove,
} from '../game/premove.js';
import { CustomOnlineRoomView } from './CustomOnlineRoomView.js';
import { ChessPiece } from './PieceSprite.js';

interface OnlineRoomViewProps {
  readonly initialRuleset: OnlineRulesetId;
  readonly initialRoomCode?: string;
  readonly onExit: () => void;
}

export function OnlineRoomView({
  initialRuleset,
  initialRoomCode,
  onExit,
}: OnlineRoomViewProps) {
  const [rulesetId, setRulesetId] = useState<OnlineRulesetId>(initialRuleset);
  const [joinCode, setJoinCode] = useState(initialRoomCode ?? '');
  const [room, setRoom] = useState<OnlineRoomSnapshot | null>(null);
  const [connStatus, setConnStatus] = useState<'idle' | 'connecting' | 'connected' | 'disconnected'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [selectedSq, setSelectedSq] = useState<Square | null>(null);
  const [selectedSetupPiece, setSelectedSetupPiece] = useState<PieceId | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: Square; to: Square } | null>(null);
  const [remindMe, setRemindMe] = useState(false);
  const [peeking, setPeeking] = useState(false);
  const [premoveQueue, setPremoveQueue] = useState<readonly Premove[]>([]);
  const [premoveNotice, setPremoveNotice] = useState<string | null>(null);
  const [premoveAnnouncement, setPremoveAnnouncement] = useState('');
  const premoveQueueRef = useRef<readonly Premove[]>([]);
  const serverConfirmedRoomRef = useRef<OnlineRoomSnapshot | null>(null);
  const awaitingPremoveRef = useRef(false);

  useEffect(() => {
    premoveQueueRef.current = premoveQueue;
  }, [premoveQueue]);

  const clientRef = useRef<OnlineRoomClient | null>(null);

  useEffect(() => {
    return () => {
      clientRef.current?.close();
    };
  }, []);

  const getClient = () => {
    clientRef.current ??= new OnlineRoomClient(getDefaultServerUrl(), {
      onRoomState(payload) {
        if (payload.rulesetId === 'custom') {
          clientRef.current?.close();
          clientRef.current = null;
        }
        setError(null);
        setSelectedSq(null);
        setPendingPromo(null);
        serverConfirmedRoomRef.current = payload;

        if (payload.phase !== 'playing') {
          setRoom(payload);
          premoveQueueRef.current = [];
          setPremoveQueue([]);
          setPremoveNotice(null);
          awaitingPremoveRef.current = false;
          return;
        }

        // Optimistic same-tick online premove chain: when the opponent's move arrives
        // and a queue is armed, pop head, apply it optimistically, keep tail armed, and
        // send head to the authoritative server. If rejected, roll back cleanly and
        // clear the ENTIRE remaining queue silently.
        const currentQueue = premoveQueueRef.current;
        const head = currentQueue[0] ?? null;
        if (head !== null && payload.view.turn === payload.yourColor) {
          const remaining = currentQueue.slice(1);
          premoveQueueRef.current = remaining;
          setPremoveQueue(remaining);
          setPremoveNotice(null);
          awaitingPremoveRef.current = true;
          const optimisticBoard = applyOptimisticPremoveToBoard(payload.view.board, head);
          setRoom({
            ...payload,
            view: {
              ...payload.view,
              board: optimisticBoard,
              turn: payload.yourColor === 'w' ? 'b' : 'w',
              moveCount: payload.view.moveCount + 1,
            },
          });
          clientRef.current?.send({
            type: 'make-move',
            from: head.from,
            to: head.to,
            ...(head.promotion !== undefined ? { promotion: head.promotion } : {}),
            premove: true,
          });
          return;
        }

        awaitingPremoveRef.current = false;
        setRoom(payload);
      },
      onError(message) {
        if (awaitingPremoveRef.current) {
          awaitingPremoveRef.current = false;
          premoveQueueRef.current = [];
          setPremoveQueue([]);
          setPremoveNotice(null);
          setPremoveAnnouncement(PREMOVE_CANCELLED_MESSAGE);
          // Flash-free rollback directly to the last server-confirmed snapshot.
          if (serverConfirmedRoomRef.current !== null) {
            setRoom(serverConfirmedRoomRef.current);
          }
          return;
        }
        setError(message);
      },
      onConnectionChange(status) {
        setConnStatus(status);
        if (status === 'disconnected') {
          premoveQueueRef.current = [];
          setPremoveQueue([]);
          awaitingPremoveRef.current = false;
        }
      },
    });
    return clientRef.current;
  };

  const handleCreate = () => {
    setError(null);
    getClient().connectAndSend({ type: 'create-room', rulesetId });
  };

  const handleJoin = (codeInput: string) => {
    const code = codeInput.trim().toUpperCase();
    if (code.length !== 6) {
      setError('Enter a 6-character room code.');
      return;
    }
    setError(null);
    const savedToken = getSavedRejoinToken(code);
    if (savedToken !== null) {
      getClient().connectAndSend({
        type: 'rejoin-room',
        roomCode: code,
        rejoinToken: savedToken,
      });
    } else {
      getClient().connectAndSend({ type: 'join-room', roomCode: code });
    }
  };

  const handleCopyLink = () => {
    if (room === null) return;
    const shareUrl = `${window.location.origin}${window.location.pathname}?room=${room.roomCode}`;
    if ('clipboard' in navigator) {
      void navigator.clipboard.writeText(shareUrl).then(() => {
        setCopied(true);
        window.setTimeout(() => {
          setCopied(false);
        }, 2000);
      });
    }
  };

  // Pre-room lobby
  if (room === null) {
    return (
      <main className="mode-page">
        <div className="mode-container">
          <h2 className="mode-heading">Online Room</h2>
          <p className="mode-lead">
            Authoritative WebSocket server holds <code>FullState</code> and sends each player only their projected <code>PlayerView</code>.
          </p>

          <div className="panel-card online-lobby-card">
            <div className="field-group">
              <span className="field-label">Variant for new room</span>
              <div className="preset-row" role="group" aria-label="Online ruleset">
                <button
                  type="button"
                  className="preset-btn"
                  aria-pressed={rulesetId === 'standard'}
                  onClick={() => {
                    setRulesetId('standard');
                  }}
                >
                  Standard
                </button>
                <button
                  type="button"
                  className="preset-btn"
                  aria-pressed={rulesetId === 'hidden-queen'}
                  onClick={() => {
                    setRulesetId('hidden-queen');
                  }}
                >
                  Hidden Queen
                </button>
              </div>
            </div>

            <div className="controls-row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={connStatus === 'connecting'}
                onClick={handleCreate}
              >
                {connStatus === 'connecting' ? 'Connecting…' : 'Create room'}
              </button>
            </div>

            <div className="online-divider" />

            <form
              className="san-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleJoin(joinCode);
              }}
            >
              <label htmlFor="room-code-input" className="sr-only">
                6-character room code
              </label>
              <input
                id="room-code-input"
                type="text"
                className="san-input"
                placeholder="Enter 6-char room code"
                maxLength={6}
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value.toUpperCase());
                }}
              />
              <button
                type="submit"
                className="btn btn-sm"
                disabled={connStatus === 'connecting'}
              >
                Join room
              </button>
            </form>

            {error !== null && (
              <p className="san-error" role="alert">
                {error}
              </p>
            )}

            <div className="controls-row">
              <button type="button" className="btn btn-sm" onClick={onExit}>
                Back to modes
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (room.rulesetId === 'custom') {
    return (
      <CustomOnlineRoomView
        initialSnapshot={room}
        onExit={onExit}
      />
    );
  }

  return (
    <ActiveOnlineRoom
      room={room}
      connStatus={connStatus}
      error={error}
      copied={copied}
      selectedSq={selectedSq}
      selectedSetupPiece={selectedSetupPiece}
      pendingPromo={pendingPromo}
      remindMe={remindMe}
      peeking={peeking}
      premove={premoveQueue[0] ?? null}
      premoveQueue={premoveQueue}
      premoveNotice={premoveNotice}
      premoveAnnouncement={premoveAnnouncement}
      onSetPremove={(pm) => {
        const next = appendPremove(premoveQueueRef.current, pm);
        premoveQueueRef.current = next;
        setPremoveQueue(next);
        setPremoveNotice(null);
        setPremoveAnnouncement(
          next.length > 1
            ? `${PREMOVE_SET_MESSAGE} (${next.length}/${MAX_PREMOVE_CHAIN})`
            : PREMOVE_SET_MESSAGE,
        );
      }}
      onCancelPremove={() => {
        premoveQueueRef.current = [];
        setPremoveQueue([]);
        setPremoveAnnouncement(PREMOVE_CANCELLED_MESSAGE);
      }}
      onSendPremove={(pm) => {
        awaitingPremoveRef.current = true;
        premoveQueueRef.current = [];
        setPremoveQueue([]);
        getClient().send({
          type: 'make-move',
          from: pm.from,
          to: pm.to,
          ...(pm.promotion !== undefined ? { promotion: pm.promotion } : {}),
          premove: true,
        });
      }}
      onCopyLink={handleCopyLink}
      onSelectSq={setSelectedSq}
      onSelectSetupPiece={setSelectedSetupPiece}
      onPendingPromo={setPendingPromo}
      onToggleRemind={() => {
        setRemindMe((prev) => !prev);
        setPeeking(false);
      }}
      onSetPeeking={setPeeking}
      onSend={(msg) => {
        if (msg.type === 'resign' || msg.type === 'accept-draw') {
          premoveQueueRef.current = [];
          setPremoveQueue([]);
          setPremoveNotice(null);
          awaitingPremoveRef.current = false;
        }
        getClient().send(msg);
      }}
      onExit={() => {
        premoveQueueRef.current = [];
        setPremoveQueue([]);
        setPremoveNotice(null);
        awaitingPremoveRef.current = false;
        getClient().close();
        onExit();
      }}
    />
  );
}

interface ActiveOnlineRoomProps {
  readonly room: OnlineRoomSnapshot;
  readonly connStatus: 'idle' | 'connecting' | 'connected' | 'disconnected';
  readonly error: string | null;
  readonly copied: boolean;
  readonly selectedSq: Square | null;
  readonly selectedSetupPiece: PieceId | null;
  readonly pendingPromo: { from: Square; to: Square } | null;
  readonly remindMe: boolean;
  readonly peeking: boolean;
  readonly premove: Premove | null;
  readonly premoveQueue: readonly Premove[];
  readonly premoveNotice: string | null;
  readonly premoveAnnouncement: string;
  readonly onSetPremove: (pm: Premove) => void;
  readonly onCancelPremove: () => void;
  readonly onSendPremove: (pm: Premove) => void;
  readonly onCopyLink: () => void;
  readonly onSelectSq: (sq: Square | null) => void;
  readonly onSelectSetupPiece: (id: PieceId | null) => void;
  readonly onPendingPromo: (p: { from: Square; to: Square } | null) => void;
  readonly onToggleRemind: () => void;
  readonly onSetPeeking: (v: boolean) => void;
  readonly onSend: (msg: Parameters<OnlineRoomClient['send']>[0]) => void;
  readonly onExit: () => void;
}

function ActiveOnlineRoom(props: ActiveOnlineRoomProps) {
  const {
    room,
    selectedSq,
    selectedSetupPiece,
    pendingPromo,
    remindMe,
    peeking,
    premove,
    premoveQueue,
  } = props;
  const flipped = room.yourColor === 'b';
  const myTurn = room.phase === 'playing' && room.view.turn === room.yourColor;
  const oppColor = room.yourColor === 'w' ? 'b' : 'w';
  const isPicking = room.phase === 'secret-setup' && !room.secretPicked[room.yourColor];
  const revealEvents = room.view.publicVariantState?.revealEvents ?? [];
  const oppForfeitAt = room.forfeitDeadlineAt?.[oppColor] ?? null;
  const [countdownNow, setCountdownNow] = useState<number>(() => Date.now());
  const [premovePick, setPremovePick] = useState<{ square: Square; ply: number } | null>(null);
  const [premovePromo, setPremovePromo] = useState<{ from: Square; to: Square; ply: number } | null>(null);
  const [onlineDrag, setOnlineDrag] = useState<{
    readonly from: Square;
    readonly piece: { readonly color: 'w' | 'b'; readonly role: 'p' | 'n' | 'b' | 'r' | 'q' | 'k' };
    readonly x: number;
    readonly y: number;
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly moved: boolean;
    readonly ply: number;
    readonly isPremoveDrag: boolean;
  } | null>(null);
  const onlineGridRef = useRef<HTMLDivElement>(null);
  const justDraggedRef = useRef<{ readonly from: Square; readonly to: Square | null } | null>(null);
  const justDraggedTimerRef = useRef<number | null>(null);
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
  });

  const revealedQueenIds = useMemo(() => {
    const ids = new Set<PieceId>();
    const pub = room.view.publicVariantState;
    if (pub !== undefined) {
      for (const ev of pub.revealEvents) {
        ids.add(ev.pieceId);
      }
      if (pub.gameOverSecrets !== undefined) {
        ids.add(pub.gameOverSecrets.w.pieceId);
        ids.add(pub.gameOverSecrets.b.pieceId);
      }
    }
    return ids;
  }, [room.view.publicVariantState]);

  const canPremove = isPremoveAvailable({
    opponentType: 'human',
    isOnline: true,
    setupPhase: room.phase === 'playing' ? 'active' : room.phase,
    reviewOpen: false,
    isFinished: room.phase === 'finished' || room.view.status.status !== 'ongoing',
    isViewingLive: true,
    yourColor: room.yourColor,
    turn: room.view.turn,
  });
  const activePremoveOrigin =
    canPremove && premovePick !== null && premovePick.ply === room.view.moveCount
      ? premovePick.square
      : null;
  const activePremovePromo =
    canPremove && premovePromo !== null && premovePromo.ply === room.view.moveCount
      ? premovePromo
      : null;

  // Online premoves now execute optimistically inside `onRoomState` (zero 100ms delay).

  // Cancel queued online premove on Escape or right-click anywhere.
  useEffect(() => {
    if (!canPremove || (premove === null && premovePick === null && premovePromo === null)) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPremovePick(null);
        setPremovePromo(null);
        if (premove !== null) {
          propsRef.current.onCancelPremove();
        }
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      if (premove !== null) {
        e.preventDefault();
        setPremovePick(null);
        setPremovePromo(null);
        propsRef.current.onCancelPremove();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, [canPremove, premove, premovePick, premovePromo]);

  // Virtual view with earlier queued own premoves applied (zero opponent hidden info).
  const virtualOnlineView = useMemo(
    () =>
      premoveQueue.length > 0
        ? buildVirtualPremoveView(room.view, premoveQueue, room.yourColor)
        : room.view,
    [premoveQueue, room.view, room.yourColor],
  );

  // Drag-to-move & drag-to-premove (with mid-drag ply race guard & synthetic-click guard).
  const dragCtxRef = useRef({
    room,
    virtualOnlineView,
    premoveQueue,
    myTurn,
    canPremove,
    flipped,
    pendingPromo,
    activePremovePromo,
  });
  useEffect(() => {
    dragCtxRef.current = {
      room,
      virtualOnlineView,
      premoveQueue,
      myTurn,
      canPremove,
      flipped,
      pendingPromo,
      activePremovePromo,
    };
  });

  useEffect(() => {
    if (onlineDrag === null) {
      return;
    }
    const onMove = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== onlineDrag.pointerId) return;
      const moved =
        onlineDrag.moved ||
        Math.hypot(e.clientX - onlineDrag.startX, e.clientY - onlineDrag.startY) >= 6;
      setOnlineDrag((prev) =>
        prev === null ? null : { ...prev, x: e.clientX, y: e.clientY, moved },
      );
    };
    const onUp = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== onlineDrag.pointerId) return;
      const ctx = dragCtxRef.current;
      // Drag SURVIVES turn boundaries across opponent moves.
      if (onlineDrag.moved && onlineGridRef.current !== null) {
        const rect = onlineGridRef.current.getBoundingClientRect();
        let dropSquare: Square | null = null;
        if (
          rect.width > 0 &&
          rect.height > 0 &&
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          const col = Math.min(7, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * 8)));
          const row = Math.min(7, Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * 8)));
          const to = makeSquare(ctx.flipped ? 7 - col : col, ctx.flipped ? row : 7 - row);
          dropSquare = to;
          if (to !== onlineDrag.from) {
            if (ctx.canPremove) {
              if (
                ctx.premoveQueue.length < MAX_PREMOVE_CHAIN &&
                isPseudoLegalPremove(ctx.virtualOnlineView, ctx.room.yourColor, onlineDrag.from, to, {
                  allowOwnTarget: true,
                })
              ) {
                setPremovePick(null);
                if (isPromotionPremove(ctx.virtualOnlineView, ctx.room.yourColor, onlineDrag.from, to)) {
                  if (loadAskPremovePromotion()) {
                    setPremovePromo({ from: onlineDrag.from, to, ply: ctx.room.view.moveCount });
                  } else {
                    propsRef.current.onSetPremove({ from: onlineDrag.from, to, promotion: 'q' });
                  }
                } else {
                  propsRef.current.onSetPremove({ from: onlineDrag.from, to });
                }
              }
            } else if (ctx.myTurn) {
              const matching = ctx.room.legalMoves.filter(
                (m) => m.from === onlineDrag.from && m.to === to,
              );
              if (matching.length > 1 && matching.some((m) => m.kind === 'promotion')) {
                propsRef.current.onPendingPromo({ from: onlineDrag.from, to });
              } else if (matching[0] !== undefined) {
                const mv = matching[0];
                propsRef.current.onSend({
                  type: 'make-move',
                  from: mv.from,
                  to: mv.to,
                  ...(mv.promotion !== undefined ? { promotion: mv.promotion } : {}),
                });
              }
            }
          }
        }
        justDraggedRef.current = { from: onlineDrag.from, to: dropSquare };
        if (justDraggedTimerRef.current !== null) {
          window.clearTimeout(justDraggedTimerRef.current);
        }
        justDraggedTimerRef.current = window.setTimeout(() => {
          justDraggedRef.current = null;
          justDraggedTimerRef.current = null;
        }, 0);
      }
      setOnlineDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [onlineDrag]);

  const handleOnlinePointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    sq: Square,
  ) => {
    if (e.button !== 0 || pendingPromo !== null || activePremovePromo !== null) {
      return;
    }
    const piece = virtualOnlineView.board[sq];
    if (piece === null || piece === undefined || piece.color !== room.yourColor) {
      return;
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore in jsdom / unsupported environments.
    }
    if (canPremove) {
      setOnlineDrag({
        from: sq,
        piece,
        x: e.clientX,
        y: e.clientY,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        ply: room.view.moveCount,
        isPremoveDrag: true,
      });
    } else if (myTurn) {
      setOnlineDrag({
        from: sq,
        piece,
        x: e.clientX,
        y: e.clientY,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        ply: room.view.moveCount,
        isPremoveDrag: false,
      });
    }
  };

  useEffect(() => {
    if (oppForfeitAt === null || room.connected[oppColor]) {
      return;
    }
    const id = window.setInterval(() => {
      setCountdownNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [oppColor, oppForfeitAt, room.connected]);

  const targets = useMemo(() => {
    const map = new Map<Square, boolean>();
    if (selectedSq === null || !myTurn) return map;
    for (const m of room.legalMoves) {
      if (m.from === selectedSq) {
        map.set(m.to, m.capturedPieceId !== undefined);
      }
    }
    return map;
  }, [myTurn, room.legalMoves, selectedSq]);

  const displaySquares = useMemo<Square[]>(() => {
    const out: Square[] = [];
    for (let row = 0; row < 8; row++) {
      const rank = flipped ? row : 7 - row;
      for (let col = 0; col < 8; col++) {
        const file = flipped ? 7 - col : col;
        out.push(makeSquare(file, rank));
      }
    }
    return out;
  }, [flipped]);

  const peekPieceId =
    room.rulesetId === 'hidden-queen' &&
    room.phase === 'playing' &&
    remindMe &&
    peeking &&
    room.view.viewerSecret !== null &&
    room.view.viewerSecret !== undefined &&
    !room.view.viewerSecret.revealed
      ? room.view.viewerSecret.ownSecretPieceId
      : null;

  const handleSquareClick = (sq: Square) => {
    if (isPicking) {
      const piece = room.view.board[sq];
      if (piece?.color === room.yourColor && piece.role === 'p') {
        props.onSelectSetupPiece(piece.id);
      }
      return;
    }
    if (!myTurn || pendingPromo !== null) {
      if (canPremove && activePremovePromo === null) {
        const piece = room.view.board[sq];
        if (activePremoveOrigin === null) {
          if (piece?.color === room.yourColor) {
            if (premove !== null && premove.from === sq) {
              props.onCancelPremove();
            } else {
              setPremovePick({ square: sq, ply: room.view.moveCount });
            }
          } else if (premove !== null) {
            props.onCancelPremove();
          }
          return;
        }
        if (activePremoveOrigin === sq) {
          setPremovePick(null);
          if (premove !== null && premove.from === sq) {
            props.onCancelPremove();
          }
          return;
        }
        if (
          piece?.color === room.yourColor &&
          !isPseudoLegalPremove(virtualOnlineView, room.yourColor, activePremoveOrigin, sq)
        ) {
          if (premoveQueue.length < MAX_PREMOVE_CHAIN) {
            setPremovePick({ square: sq, ply: room.view.moveCount });
          }
          return;
        }
        if (
          premoveQueue.length < MAX_PREMOVE_CHAIN &&
          isPseudoLegalPremove(virtualOnlineView, room.yourColor, activePremoveOrigin, sq)
        ) {
          setPremovePick(null);
          if (isPromotionPremove(virtualOnlineView, room.yourColor, activePremoveOrigin, sq)) {
            if (loadAskPremovePromotion()) {
              setPremovePromo({ from: activePremoveOrigin, to: sq, ply: room.view.moveCount });
            } else {
              props.onSetPremove({ from: activePremoveOrigin, to: sq, promotion: 'q' });
            }
          } else {
            props.onSetPremove({ from: activePremoveOrigin, to: sq });
          }
        } else {
          setPremovePick(null);
          if (premoveQueue.length > 0) props.onCancelPremove();
        }
      }
      return;
    }
    if (selectedSq === null) {
      const piece = room.view.board[sq];
      if (piece?.color === room.yourColor) {
        props.onSelectSq(sq);
      }
      return;
    }
    if (selectedSq === sq) {
      props.onSelectSq(null);
      return;
    }
    const matching = room.legalMoves.filter((m) => m.from === selectedSq && m.to === sq);
    if (matching.length === 0) {
      const piece = room.view.board[sq];
      props.onSelectSq(piece?.color === room.yourColor ? sq : null);
      return;
    }
    if (matching.length > 1 && matching.some((m) => m.kind === 'promotion')) {
      props.onPendingPromo({ from: selectedSq, to: sq });
      return;
    }
    const move = matching[0];
    if (move !== undefined) {
      props.onSend({
        type: 'make-move',
        from: move.from,
        to: move.to,
        ...(move.promotion !== undefined ? { promotion: move.promotion } : {}),
      });
    }
  };

  return (
    <main className="game-layout">
      <div className="board-column">
        <div className="player-strip">
          <div className="player-meta">
            <span className={`player-swatch player-swatch--${oppColor}`} />
            <span className="player-name">
              Opponent ({oppColor === 'w' ? 'White' : 'Black'})
            </span>
            <span className="turn-tag">
              {room.connected[oppColor]
                ? 'Connected'
                : oppForfeitAt !== null
                  ? `Offline · forfeit in ${Math.max(0, Math.ceil((oppForfeitAt - countdownNow) / 1000))}s`
                  : 'Waiting / Offline'}
            </span>
          </div>
        </div>

          <div className="board-bezel">
            <div className="board-wrapper">
              <div
                ref={onlineGridRef}
                className="board-grid"
                role="grid"
                aria-label="Online chess board"
                onContextMenu={(e) => {
                  if (canPremove && (premove !== null || activePremoveOrigin !== null)) {
                    e.preventDefault();
                    setPremovePick(null);
                    setPremovePromo(null);
                    props.onCancelPremove();
                  }
                }}
              >
            {displaySquares.map((sq, idx) => {
              const piece = room.view.board[sq] ?? null;
              const isDark = !isLightSquare(sq);
              const isSel = isPicking
                ? piece?.id === selectedSetupPiece
                : canPremove
                  ? activePremoveOrigin === sq
                  : selectedSq === sq;
              let premoveStep = 0;
              let premoveDestStep = 0;
              if (canPremove && premoveQueue.length > 0) {
                for (let pi = 0; pi < premoveQueue.length; pi++) {
                  const qm = premoveQueue[pi];
                  if (qm === undefined) continue;
                  if (qm.from === sq || qm.to === sq) premoveStep = pi + 1;
                  if (qm.to === sq) premoveDestStep = pi + 1;
                }
              }
              const isPremoveSq = premoveStep > 0;
              const isPickable =
                isPicking && piece?.color === room.yourColor && piece.role === 'p';
              const isPeek = peekPieceId !== null && piece?.id === peekPieceId;
              const isTarget = targets.has(sq);
              const isCap = targets.get(sq) === true;
              const row = Math.floor(idx / 8);
              const col = idx % 8;
              const classes = ['square'];
              if (isDark) classes.push('square--dark');
              if (isPremoveSq) {
                classes.push('square--premove');
                if (premoveStep >= 2) classes.push(`square--premove-${Math.min(3, premoveStep)}`);
              }
              if (isSel) classes.push('square--selected');
              if (isPickable) classes.push('square--pickable');
              if (isPeek) classes.push('square--peek');

              return (
                <button
                  key={sq}
                  type="button"
                  role="gridcell"
                  data-square={squareToAlgebraic(sq)}
                  className={classes.join(' ')}
                  aria-label={`${squareToAlgebraic(sq)}, ${piece ? `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}` : 'empty'}`}
                  onPointerDown={(e) => {
                    handleOnlinePointerDown(e, sq);
                  }}
                  onClick={() => {
                    const suppressed = justDraggedRef.current;
                    if (suppressed !== null) {
                      justDraggedRef.current = null;
                      if (suppressed.from === sq || suppressed.to === sq) {
                        return;
                      }
                    }
                    handleSquareClick(sq);
                  }}
                >
                  {col === 0 && (
                    <span className="square-coord square-coord--rank" aria-hidden="true">
                      {RANKS[rankOf(sq)]}
                    </span>
                  )}
                  {row === 7 && (
                    <span className="square-coord square-coord--file" aria-hidden="true">
                      {FILES[fileOf(sq)]}
                    </span>
                  )}
                  {piece !== null && (
                    <ChessPiece
                      color={piece.color}
                      role={piece.role}
                      revealedSecretQueen={
                        piece.role === 'q' && revealedQueenIds.has(piece.id)
                      }
                    />
                  )}
                  {isTarget && !isCap && <span className="legal-dot" aria-hidden="true" />}
                  {premoveDestStep > 0 && premoveQueue.length > 1 && (
                    <span className="premove-step-badge" aria-hidden="true">
                      {premoveDestStep}
                    </span>
                  )}
                  {isCap && <span className="legal-ring" aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          {canPremove && premove !== null && (
            <svg className="board-arrow-layer" viewBox="0 0 8 8" aria-hidden="true">
              <defs>
                <marker id="hq-online-pm-head" markerWidth="3" markerHeight="3" refX="2.1" refY="1.5" orient="auto">
                  <polygon points="0 0, 3 1.5, 0 3" fill="#3b5998" />
                </marker>
              </defs>
              <line
                x1={(flipped ? 7 - fileOf(premove.from) : fileOf(premove.from)) + 0.5}
                y1={(flipped ? rankOf(premove.from) : 7 - rankOf(premove.from)) + 0.5}
                x2={(flipped ? 7 - fileOf(premove.to) : fileOf(premove.to)) + 0.5}
                y2={(flipped ? rankOf(premove.to) : 7 - rankOf(premove.to)) + 0.5}
                data-arrow-kind="premove"
                stroke="#3b5998"
                strokeOpacity="0.82"
                strokeWidth="0.14"
                strokeLinecap="round"
                markerEnd="url(#hq-online-pm-head)"
              />
            </svg>
          )}

          {activePremovePromo !== null && (
            <div className="promotion-backdrop">
              <div className="promotion-dialog" role="dialog" aria-modal="true" aria-label="Choose premove promotion piece">
                <p className="promotion-title">Premove promotion</p>
                <div className="promotion-choices">
                  {(['q', 'r', 'b', 'n'] as PromotionRole[]).map((role) => (
                    <button
                      key={role}
                      type="button"
                      className="promotion-btn"
                      onClick={() => {
                        props.onSetPremove({
                          from: activePremovePromo.from,
                          to: activePremovePromo.to,
                          promotion: role,
                        });
                        setPremovePromo(null);
                      }}
                    >
                      <ChessPiece color={room.yourColor} role={role} />
                      <span className="promotion-label">{ROLE_NAME[role]}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setPremovePromo(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {onlineDrag?.moved === true && (
            <div
              className="drag-ghost"
              style={{ left: onlineDrag.x, top: onlineDrag.y }}
              aria-hidden="true"
            >
              <ChessPiece color={onlineDrag.piece.color} role={onlineDrag.piece.role} />
            </div>
          )}

          {pendingPromo !== null && (
            <div className="promotion-backdrop">
              <div className="promotion-dialog" role="dialog" aria-modal="true">
                <p className="promotion-title">Choose promotion piece</p>
                <div className="promotion-choices">
                  {(['q', 'r', 'b', 'n'] as PromotionRole[]).map((role) => (
                    <button
                      key={role}
                      type="button"
                      className="promotion-btn"
                      onClick={() => {
                        props.onSend({
                          type: 'make-move',
                          from: pendingPromo.from,
                          to: pendingPromo.to,
                          promotion: role,
                        });
                      }}
                    >
                      <ChessPiece color={room.yourColor} role={role} />
                      <span className="promotion-label">{ROLE_NAME[role]}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
            </div>
          </div>

        <div className={`player-strip${myTurn ? ' player-strip--active' : ''}`}>
          <div className="player-meta">
            <span className={`player-swatch player-swatch--${room.yourColor}`} />
            <span className="player-name">
              You ({room.yourColor === 'w' ? 'White' : 'Black'})
            </span>
            {myTurn && <span className="turn-tag">Your turn</span>}
          </div>
          <span className="badge">{props.connStatus}</span>
        </div>
      </div>

      <aside className="side-panel side-panel--online" aria-label="Online room panel">
        <section className="panel-card online-room-card">
          <div className="console-pill-row">
            <h2 className="panel-title">Online Room</h2>
            <span className={`badge${room.rulesetId === 'hidden-queen' ? ' badge--accent' : ''}`}>
              {room.rulesetId === 'hidden-queen' ? 'Hidden Queen' : 'Standard'}
            </span>
          </div>
          <div className="room-ticket">
            <span className="room-ticket-code">
              {room.roomCode.length === 6
                ? `${room.roomCode.slice(0, 3)}-${room.roomCode.slice(3)}`
                : room.roomCode}
            </span>
            <button type="button" className="btn btn-sm" onClick={props.onCopyLink}>
              {props.copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          <div className="seat-pills">
            <span className={`seat-pill${room.connected.w ? ' seat-pill--ready' : ''}`}>
              <span className="seat-pill-dot" aria-hidden="true" />
              White {room.connected.w ? 'ready' : 'offline'}
            </span>
            <span className={`seat-pill${room.connected.b ? ' seat-pill--ready' : ''}`}>
              <span className="seat-pill-dot" aria-hidden="true" />
              Black {room.connected.b ? 'ready' : 'waiting'}
            </span>
          </div>
          <div className="controls-row">
            <button type="button" className="btn btn-sm" onClick={props.onExit}>
              Leave room
            </button>
          </div>
          {props.error !== null && (
            <p className="san-error" role="alert">
              {props.error}
            </p>
          )}
          {/* Silent clear on cancel: aria-live only, zero visible toast */}
          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {props.premoveAnnouncement}
          </div>
          <p className="help-text eval-unavailable-note">
            {getLiveEvalAvailability({
              mode: room.rulesetId === 'hidden-queen' ? 'hidden-queen' : 'standard',
              opponentType: 'human',
              isOnline: true,
            }).reason}
          </p>
        </section>

        {room.phase === 'waiting-for-opponent' && (
          <section className="panel-card" role="status">
            <h2 className="panel-title">Waiting for opponent</h2>
            <p className="help-text">
              Send code <strong className="mono">{room.roomCode}</strong> to a friend. The game begins once they join.
            </p>
          </section>
        )}

        {room.phase === 'secret-setup' && (
          <section className="panel-card setup-card">
            <h2 className="panel-title">Secret Queen Setup</h2>
            {isPicking ? (
              <>
                <p className="setup-text">
                  Click one of your pawns to secretly make it your Hidden Queen.
                </p>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={selectedSetupPiece === null}
                  onClick={() => {
                    if (selectedSetupPiece !== null) {
                      props.onSend({
                        type: 'pick-secret-pawn',
                        pieceId: selectedSetupPiece,
                      });
                    }
                  }}
                >
                  Lock in secret pawn
                </button>
              </>
            ) : (
              <p className="help-text">
                Your secret pawn is locked in. Waiting for opponent to choose…
              </p>
            )}
          </section>
        )}

        {room.phase === 'finished' && (
          <section className="game-over-banner" role="status">
            <h2 className="game-over-title">Game over</h2>
            <p className="game-over-detail">
              {describeResult(room.view.status, null)}
              {room.view.publicVariantState?.terminalSecretGuard !== undefined
                ? ` ${formatTerminalSecretGuard(room.view.publicVariantState.terminalSecretGuard)}`
                : ''}
            </p>
            {room.postGameSecrets !== undefined && (
              <p className="help-text">
                Secret pawns revealed — White:{' '}
                <strong className="mono">{room.postGameSecrets.whiteSecretPieceId}</strong>,
                Black:{' '}
                <strong className="mono">{room.postGameSecrets.blackSecretPieceId}</strong>
              </p>
            )}
          </section>
        )}

        {room.phase === 'playing' && (
          <section className="panel-card online-actions-card">
            <h2 className="panel-title">Actions</h2>
            <div className="controls-row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  props.onSend({ type: 'offer-draw' });
                }}
              >
                Offer draw
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  props.onSend({ type: 'resign' });
                }}
              >
                Resign
              </button>
            </div>
            {room.drawOfferFrom !== null && room.drawOfferFrom !== room.yourColor && (
              <div className="inline-prompt" role="alertdialog">
                <span>Opponent offered a draw.</span>
                <div className="controls-row">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      props.onSend({ type: 'accept-draw' });
                    }}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      props.onSend({ type: 'decline-draw' });
                    }}
                  >
                    Decline
                  </button>
                </div>
              </div>
            )}
            {room.rulesetId === 'hidden-queen' && (
              <div className="remind-controls">
                <label className="remind-toggle">
                  <input
                    type="checkbox"
                    checked={remindMe}
                    onChange={props.onToggleRemind}
                  />
                  <span>Remind me (hold-to-peek)</span>
                </label>
                {remindMe && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onPointerDown={() => {
                      props.onSetPeeking(true);
                    }}
                    onPointerUp={() => {
                      props.onSetPeeking(false);
                    }}
                    onPointerLeave={() => {
                      props.onSetPeeking(false);
                    }}
                  >
                    Hold to peek
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {revealEvents.length > 0 && (
          <section className="panel-card">
            <h2 className="panel-title">Reveals</h2>
            {revealEvents.map((ev) => (
              <p key={`${ev.ply}-${ev.color}`} className="hq-note-line">
                Ply {ev.ply}: {ev.color === 'w' ? 'White' : 'Black'} queen revealed (
                {describeRevealReason(ev.reason)})
              </p>
            ))}
          </section>
        )}
      </aside>
    </main>
  );
}
