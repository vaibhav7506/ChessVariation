import type {
  BoardDims,
  Color,
  CustomSetup,
  HiddenQueenPublicVariantState,
  HiddenQueenSetupConfig,
  HiddenQueenViewerSecret,
  Move,
  PieceId,
  PlayerView,
  PromotionRole,
  Square,
} from '@hidden-queen/engine';

export type OnlineRulesetId = 'standard' | 'hidden-queen' | 'custom';
export type OnlinePhase =
  | 'waiting-for-opponent'
  | 'secret-setup'
  | 'playing'
  | 'finished';

export interface OnlineRoomSnapshot {
  readonly roomCode: string;
  readonly rulesetId: OnlineRulesetId;
  readonly phase: OnlinePhase;
  readonly yourColor: Color;
  readonly rejoinToken: string;
  readonly connected: Readonly<Record<Color, boolean>>;
  readonly forfeitDeadlineAt?: Readonly<Record<Color, number | null>>;
  readonly secretPicked: Readonly<Record<Color, boolean>>;
  readonly drawOfferFrom: Color | null;
  readonly view: PlayerView<
    HiddenQueenPublicVariantState | undefined,
    HiddenQueenViewerSecret | undefined
  >;
  readonly legalMoves: readonly Move[];
  readonly postGameSecrets?: HiddenQueenSetupConfig;
  readonly customDims?: BoardDims;
  readonly customSetup?: CustomSetup;
}

type OutboundMsg =
  | {
      readonly type: 'create-room';
      readonly rulesetId: OnlineRulesetId;
      readonly customSetup?: CustomSetup;
    }
  | { readonly type: 'join-room'; readonly roomCode: string }
  | { readonly type: 'rejoin-room'; readonly roomCode: string; readonly rejoinToken: string }
  | { readonly type: 'pick-secret-pawn'; readonly pieceId: PieceId }
  | {
      readonly type: 'make-move';
      readonly from: Square;
      readonly to: Square;
      readonly promotion?: PromotionRole;
      readonly premove?: boolean;
    }
  | { readonly type: 'resign' }
  | { readonly type: 'offer-draw' }
  | { readonly type: 'accept-draw' }
  | { readonly type: 'decline-draw' };

type InboundMsg =
  | { readonly type: 'room-state'; readonly payload: OnlineRoomSnapshot }
  | { readonly type: 'error'; readonly code: string; readonly message: string };

const TOKEN_PREFIX = 'hq-rejoin:';

export function getSavedRejoinToken(roomCode: string): string | null {
  try {
    return window.sessionStorage.getItem(`${TOKEN_PREFIX}${roomCode.toUpperCase()}`);
  } catch {
    return null;
  }
}

export function saveRejoinToken(roomCode: string, token: string): void {
  try {
    window.sessionStorage.setItem(`${TOKEN_PREFIX}${roomCode.toUpperCase()}`, token);
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export function getDefaultServerUrl(): string {
  const configured = import.meta.env['VITE_SERVER_URL'] as string | undefined;
  return configured !== undefined && configured.length > 0
    ? configured
    : 'ws://localhost:8787';
}

export interface OnlineClientHandlers {
  readonly onRoomState: (payload: OnlineRoomSnapshot) => void;
  readonly onError: (message: string) => void;
  readonly onConnectionChange: (status: 'connecting' | 'connected' | 'disconnected') => void;
}

export class OnlineRoomClient {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private readonly handlers: OnlineClientHandlers;

  public constructor(url: string, handlers: OnlineClientHandlers) {
    this.url = url;
    this.handlers = handlers;
  }

  public connectAndSend(firstMessage: OutboundMsg): void {
    this.close();
    this.handlers.onConnectionChange('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.onopen = () => {
      this.handlers.onConnectionChange('connected');
      ws.send(JSON.stringify(firstMessage));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as InboundMsg;
        if (msg.type === 'room-state') {
          saveRejoinToken(msg.payload.roomCode, msg.payload.rejoinToken);
          this.handlers.onRoomState(msg.payload);
        } else {
          this.handlers.onError(msg.message);
        }
      } catch {
        this.handlers.onError('Malformed message from server.');
      }
    };

    ws.onerror = () => {
      this.handlers.onError('Could not connect to room server.');
    };

    ws.onclose = () => {
      this.handlers.onConnectionChange('disconnected');
    };
  }

  public send(message: OutboundMsg): void {
    if (this.ws !== null && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    } else {
      this.handlers.onError('Disconnected from room server.');
    }
  }

  public close(): void {
    if (this.ws !== null) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }
}
