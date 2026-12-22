import { useGame } from '../game/GameContext.js';

export function LiveAnnouncer() {
  const { snapshot } = useGame();
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {snapshot.announcement}
    </div>
  );
}
