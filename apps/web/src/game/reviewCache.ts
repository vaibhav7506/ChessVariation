import {
  ENGINE_VERSION,
  type GameReviewReport,
  type HiddenQueenSetupConfig,
  type MoveRecord,
} from '@hidden-queen/engine';

export const REVIEW_CACHE_SCHEMA_VERSION = 1;
export const REVIEW_CACHE_MAX_ENTRIES = 20;
const REVIEW_CACHE_STORAGE_KEY = 'hq-review-cache-v1';

interface CachedReviewEntry {
  readonly key: string;
  readonly schemaVersion: number;
  readonly engineVersion: string;
  readonly savedAt: number;
  readonly lastAccessedAt: number;
  readonly report: GameReviewReport;
}

interface ReviewCachePayload {
  readonly entries: CachedReviewEntry[];
}

function fnv1aHex(input: string): string {
  // Deterministic 64-bit FNV-1a implemented via two 32-bit lanes.
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function buildReviewCacheKey(params: {
  readonly rulesetId: 'standard' | 'hidden-queen';
  readonly startFen: string;
  readonly history: readonly MoveRecord[];
  readonly setupConfig?: HiddenQueenSetupConfig;
  readonly depth: number;
  readonly engineVersion?: string;
}): string {
  const version = params.engineVersion ?? ENGINE_VERSION;
  const ucis = params.history.map((h) => h.uci).join(',');
  const secrets =
    params.setupConfig !== undefined
      ? `${params.setupConfig.whiteSecretPieceId}:${params.setupConfig.blackSecretPieceId}`
      : 'none';
  const raw = [
    `schema:${REVIEW_CACHE_SCHEMA_VERSION}`,
    `engine:${version}`,
    `ruleset:${params.rulesetId}`,
    `depth:${params.depth}`,
    `fen:${params.startFen}`,
    `secrets:${secrets}`,
    `moves:${ucis}`,
  ].join('|');
  return `rev-${REVIEW_CACHE_SCHEMA_VERSION}-${version}-${fnv1aHex(raw)}`;
}

function readCachePayload(): ReviewCachePayload {
  try {
    const raw = window.localStorage.getItem(REVIEW_CACHE_STORAGE_KEY);
    if (raw === null) {
      return { entries: [] };
    }
    const parsed = JSON.parse(raw) as { readonly entries?: unknown };
    if (!Array.isArray(parsed.entries)) {
      return { entries: [] };
    }
    return {
      entries: parsed.entries.filter((e: unknown): e is CachedReviewEntry => {
        if (typeof e !== 'object' || e === null) {
          return false;
        }
        const rec = e as Record<string, unknown>;
        const report = rec['report'];
        return (
          typeof rec['key'] === 'string' &&
          typeof rec['schemaVersion'] === 'number' &&
          typeof rec['engineVersion'] === 'string' &&
          typeof report === 'object' &&
          report !== null &&
          Array.isArray((report as Record<string, unknown>)['moves'])
        );
      }),
    };
  } catch {
    return { entries: [] };
  }
}

function writeCachePayload(payload: ReviewCachePayload): void {
  try {
    window.localStorage.setItem(
      REVIEW_CACHE_STORAGE_KEY,
      JSON.stringify(payload),
    );
  } catch {
    // Quota exceeded or private mode — silently skip caching.
  }
}

export function loadCachedReview(
  key: string,
  expectedMovesCount?: number,
  expectedEngineVersion = ENGINE_VERSION,
): GameReviewReport | null {
  try {
    const payload = readCachePayload();
    const idx = payload.entries.findIndex((e) => e.key === key);
    if (idx < 0) {
      return null;
    }
    const entry = payload.entries[idx];
    if (
      entry === undefined ||
      entry.schemaVersion !== REVIEW_CACHE_SCHEMA_VERSION ||
      entry.engineVersion !== expectedEngineVersion
    ) {
      return null;
    }
    if (
      expectedMovesCount !== undefined &&
      entry.report.moves.length !== expectedMovesCount
    ) {
      return null;
    }
    const updated = payload.entries.slice();
    updated[idx] = { ...entry, lastAccessedAt: Date.now() };
    writeCachePayload({ entries: updated });
    return entry.report;
  } catch {
    return null;
  }
}

export function saveCachedReview(
  key: string,
  report: GameReviewReport,
  expectedMovesCount?: number,
  now = Date.now(),
): boolean {
  // Never cache partial/cancelled reviews.
  if (
    report.moves.length === 0 ||
    (expectedMovesCount !== undefined &&
      report.moves.length !== expectedMovesCount)
  ) {
    return false;
  }
  try {
    const payload = readCachePayload();
    const filtered = payload.entries.filter(
      (e) =>
        e.key !== key &&
        e.schemaVersion === REVIEW_CACHE_SCHEMA_VERSION &&
        e.engineVersion === (report.engineVersion ?? ENGINE_VERSION),
    );
    const nextEntry: CachedReviewEntry = {
      key,
      schemaVersion: REVIEW_CACHE_SCHEMA_VERSION,
      engineVersion: report.engineVersion ?? ENGINE_VERSION,
      savedAt: now,
      lastAccessedAt: now,
      report,
    };
    const combined = [...filtered, nextEntry];
    combined.sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
    const trimmed = combined.slice(0, REVIEW_CACHE_MAX_ENTRIES);
    writeCachePayload({ entries: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function clearReviewCache(): void {
  try {
    window.localStorage.removeItem(REVIEW_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
