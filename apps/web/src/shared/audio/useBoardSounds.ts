import type { GameResult, MoveRecord, RevealEvent } from '@hidden-queen/engine';
import { useEffect, useRef } from 'react';
import { getSharedSoundEngine, type ChessSoundEngine, type SoundEventKind } from './soundEngine.js';

export interface PublicSoundEventInput {
  readonly lastMove: MoveRecord | null;
  readonly latestRevealEvent: RevealEvent | null;
  readonly status: GameResult;
  readonly timeoutWinner: 'w' | 'b' | null;
  readonly isNewMove: boolean;
  readonly isNewGameOver: boolean;
}

/**
 * Pure PlayerView-only cue resolver mapping public move/reveal/result events
 * to ordered procedural sound cues. Never inspects `FullState` or secrets.
 */
export function resolveBoardSoundCues(input: PublicSoundEventInput): readonly SoundEventKind[] {
  const cues: SoundEventKind[] = [];

  if (input.isNewMove && input.lastMove !== null) {
    const rev = input.latestRevealEvent;
    const isRevealOnThisMove =
      rev !== null &&
      (input.lastMove.revealedPieceId !== undefined || rev.reason === 'captured') &&
      rev.reason !== 'king-safety';

    if (isRevealOnThisMove) {
      if (rev.reason === 'captured') {
        cues.push('capture-hidden-queen');
      } else {
        cues.push('reveal');
      }
    } else if (
      input.lastMove.move.kind === 'castle-kingside' ||
      input.lastMove.move.kind === 'castle-queenside'
    ) {
      cues.push('castle');
    } else if (input.lastMove.move.kind === 'promotion') {
      cues.push('promotion');
    } else if (input.lastMove.move.capturedPieceId !== undefined) {
      cues.push('capture');
    } else {
      cues.push('move');
    }

    if (input.lastMove.san.endsWith('+') || input.lastMove.san.endsWith('#')) {
      cues.push('check');
    }
  }

  if (input.isNewGameOver) {
    if (
      input.timeoutWinner !== null ||
      input.status.status === 'checkmate' ||
      input.status.status === 'resigned'
    ) {
      cues.push('gameover-win');
    } else if (input.status.status === 'draw') {
      cues.push('gameover-draw');
    }
  }

  return cues;
}

/**
 * React hook unlocking Web Audio on first user interaction and playing sounds
 * strictly from `PlayerView` diffs.
 */
export function useBoardSounds(params: {
  readonly moveCount: number;
  readonly lastMove: MoveRecord | null;
  readonly latestRevealEvent: RevealEvent | null;
  readonly status: GameResult;
  readonly timeoutWinner: 'w' | 'b' | null;
  readonly enabled: boolean;
  readonly volume: number;
  readonly engine?: ChessSoundEngine;
}): void {
  const prevMoveCountRef = useRef(params.moveCount);
  const prevRevealKeyRef = useRef<string | null>(
    params.latestRevealEvent !== null
      ? `${params.latestRevealEvent.ply}:${params.latestRevealEvent.pieceId}:${params.latestRevealEvent.reason}`
      : null,
  );
  const prevFinishedRef = useRef(
    params.timeoutWinner !== null || params.status.status !== 'ongoing',
  );

  const engine = params.engine ?? getSharedSoundEngine();

  // Keep engine enabled/volume synced
  useEffect(() => {
    engine.setEnabled(params.enabled);
    engine.setVolume(params.volume);
  }, [engine, params.enabled, params.volume]);

  // Lazy unlock on first pointer or keyboard interaction (autoplay-safe)
  useEffect(() => {
    const unlockOnce = () => {
      engine.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, [engine]);

  useEffect(() => {
    const isNewMove = params.moveCount > prevMoveCountRef.current;
    const finished =
      params.timeoutWinner !== null || params.status.status !== 'ongoing';
    const isNewGameOver = finished && !prevFinishedRef.current;

    const revealKey =
      params.latestRevealEvent !== null
        ? `${params.latestRevealEvent.ply}:${params.latestRevealEvent.pieceId}:${params.latestRevealEvent.reason}`
        : null;
    const isNewReveal =
      revealKey !== null && revealKey !== prevRevealKeyRef.current;

    // Handle standalone king-safety reject+reveal (moveCount did NOT advance)
    if (!isNewMove && isNewReveal && params.latestRevealEvent?.reason === 'king-safety') {
      engine.play('reveal');
    } else if (isNewMove || isNewGameOver) {
      const cues = resolveBoardSoundCues({
        lastMove: params.lastMove,
        latestRevealEvent: isNewReveal ? params.latestRevealEvent : null,
        status: params.status,
        timeoutWinner: params.timeoutWinner,
        isNewMove,
        isNewGameOver,
      });
      for (const cue of cues) {
        engine.play(cue);
      }
    }

    prevMoveCountRef.current = params.moveCount;
    prevRevealKeyRef.current = revealKey;
    prevFinishedRef.current = finished;
  }, [
    engine,
    params.lastMove,
    params.latestRevealEvent,
    params.moveCount,
    params.status,
    params.timeoutWinner,
  ]);
}
