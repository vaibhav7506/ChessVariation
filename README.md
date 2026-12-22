# Hidden Queen

A chess web application built around a custom **hidden-information variant**. Both **Standard Chess** and **Hidden Queen** run on one pure-TypeScript rules engine, supporting pass-and-play, a Web Worker search bot with post-game review, and authoritative WebSocket online rooms.

## The Game Idea

In **Hidden Queen**, each player secretly designates **one of their pawns** before move 1 as a **Secret Queen** (worth 9 points). While hidden:

- It looks, moves, blocks, and attacks **strictly as a normal pawn** for all legality purposes — the opponent's king is never constrained by an invisible queen, and nothing leaks.
- Normal single pushes, double pushes, diagonal captures, en passant captures *by* the secret pawn, and discovered checks *through* it do **not** reveal it.

A hidden queen **reveals permanently** (with an animation and a move-list entry) when:

1. Its owner plays a non-pawn queen move (multi-square slide, sideways/backwards move, diagonal to an empty square, or straight-ahead capture).
2. It gives check to the enemy king via a normal pawn move (the resulting check immediately becomes a queen check).
3. It reaches the promotion rank (auto-reveals as a queen with no promotion choice).
4. It is captured while hidden (including en passant capture — it reveals at capture and counts as a captured queen worth 9).

Additional enforced invariants:

- Reveal moves cannot leave the owner's king in check.
- Threefold repetition hashes only the public board and castling/effective en passant rights, so repetition checks never leak secrets.
- Non-capture queen-style reveal moves reset the halfmove clock as an irreversible event.

## Architecture: State Projection & Hidden Information

The core engineering challenge is **preventing information leaks** across UI components, AI bots, and network clients.

```mermaid
flowchart LR
  subgraph Authority["Engine / Authoritative Server"]
    FS["FullState (holds secret piece IDs)"]
    RS["Ruleset Hooks"]
    FS --> RS
  end
  RS --> P["project(state, viewer, ruleset)"]
  P --> PVW["PlayerView (White)"]
  P --> PVB["PlayerView (Black)"]
  P --> PVS["PlayerView (Spectator)"]
  PVW --> UI["React UI (Pass & Play / Online)"]
  PVB --> BOT["Web Worker Bot (Determinization)"]
  PVS --> CUR["Curtain Screen"]
```

- **Stable `PieceId`s**: every piece has a branded, square-independent ID (e.g. `w-p-e2`) that persists across moves, captures, castling, and promotions so a secret pawn is tracked accurately regardless of position.
- **Type & runtime contract**: `FullState` contains `variantState` (secrets) and `positionCounts`. `PlayerView` omits both and carries only `viewerSecret` for the requested viewer (`'w'`, `'b'`, or `'spectator'`). Passing `FullState` where `PlayerView` is expected (including the Hidden Queen bot) is a **compile-time TypeScript error** (`@ts-expect-error` tests verify it) and a **runtime JSON-serialization test** proves opponent secrets never appear in `PlayerView` or WebSocket payloads.
- **Zero-dependency engine**: `packages/engine` has zero runtime dependencies and an ESLint `no-restricted-imports` rule blocking React/DOM/app imports so it runs identically in Node, browsers, and Web Workers.

## Ruleset Hook Design

All game modes share **one engine**. Variants layer behavior via optional hooks:

```ts
interface Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig> {
  readonly id: string;
  readonly name: string;
  initialSetup?(baseState, config?): { variantState; publicVariantState };
  generateMoves?(state, baseMoves): readonly Move[];
  onMoveApplied?(prevState, nextState, move): { state; revealedPieceId?; resetHalfMoveClock? };
  endConditions?(state, baseResult): GameResult;
  projectState?(state, viewer): { publicVariantState; viewerSecret; history?; board? };
}
```

- **`standardRuleset`** (`packages/engine/src/rulesets/standard.ts`) overrides **none** of the hooks.
- **`hiddenQueenRuleset`** (`packages/engine/src/rulesets/hiddenQueen.ts`) implements `initialSetup`, `generateMoves`, `onMoveApplied`, and `projectState`.

## Validation

### Perft

Verified in `packages/engine/tests/perft.test.ts` (plus a regression test in `hiddenQueen.test.ts`):

| Position | Depth 1 | Depth 2 | Depth 3 | Depth 4 |
|---|---:|---:|---:|---:|
| Start position | 20 | 400 | 8,902 | 197,281 |
| Kiwipete (Pos 2) | 48 | 2,039 | 97,862 | — |
| Position 3 (EP & pins) | 14 | 191 | 2,812 | 43,238 |
| Position 4 | 6 | 264 | 9,467 | — |
| Position 5 | 44 | 1,486 | 62,379 | — |
| Position 6 | 46 | 2,079 | 89,890 | — |

### Differential Cross-Check

`packages/engine/tests/chessjs-crosscheck.test.ts` cross-checks legal move lists, SAN, check, game-over states, and normalized FEN across tricky positions and seeded random playouts against **`chess.js`** (devDependency only — never imported in runtime code).

## Search Bot & Post-Game Review

Both run off the main thread in `apps/web/src/workers/engineWorker.ts` (`~29 kB` compiled worker bundle) with hard-terminate cancellation:

- **Search**: iterative-deepening negamax alpha-beta with MVV-LVA & TT move ordering, quiescence search, Zobrist transposition table, material + piece-square table evaluation (hidden pawns score `1`, revealed queens score `9`).
- **Hidden Queen Bot (Determinization)**: `searchHiddenQueenFromView(view, options)` accepts **only `PlayerView`**. When the enemy secret is unrevealed, it samples candidate living enemy pawns consistent with public history, searches each determinized world within budget, and picks the move with the highest average score.
- **Game Review**: Lichess-style logistic win-probability curve, per-move classification (`best`, `good`, `inaccuracy`, `mistake`, `blunder`), accuracy % per player, SVG evaluation graph, and clickable ply inspection. For **Hidden Queen**, review renders **two curves** (**Truth** vs **Player belief**) plus **Secret Pawn Choice** and **Reveal Timing** notes.
- **Honest limits**: because Stockfish WASM (`GPL-3.0`) was intentionally skipped, the bot plays at depth 1–3 (~0.4–1.5s budget) and review runs at depth 2 — always displayed in the UI.

## Authoritative Online Rooms

`apps/server/` implements a transport-agnostic `RoomManager` wrapped in a thin Node `ws` server:

- 6-character shareable room codes (`?room=CODE` invite link)
- Secret rejoin tokens stored only in `sessionStorage` (never in the URL)
- Parallel secret-pawn picking for Hidden Queen (server stores both secrets; opponent sees only `secretPicked: true`)
- Turn & legality enforcement on the server; `legalMoves` sent only to the active player
- Post-game secrets (`postGameSecrets`) sent only after the game terminates
- `/health` HTTP endpoint and idle-room TTL pruning

## Third-Party Licensing

| Dependency / Asset | License | Scope | Notes |
|---|---|---|---|
| Piece set (`PieceSprite.tsx`) | Original (repo license) | `apps/web` | Authored from scratch using geometric SVG primitives (`currentColor` + CSS tokens). Zero third-party obligations. |
| Custom search engine | Original (repo license) | `packages/engine` | Stockfish WASM (`stockfish@19.0.2`, **`GPL-3.0`**) was evaluated and **not** adopted to avoid GPL-3.0 copyleft obligations and multi-MB WASM bundles. |
| `react`, `react-dom`, `vite`, `vitest`, `eslint`, `ws` | MIT | Runtime / Dev | Standard permissive licenses. |
| `chess.js` (`1.4.0`) | BSD-2-Clause | Tests only | Used strictly for differential cross-checking in `packages/engine/tests`. |
| `typescript` (`6.0.3`) | Apache-2.0 | Dev | Pinned to `<6.1.0` for `typescript-eslint@8.77.0` peer compatibility. |

## Running Locally

```bash
npm ci
npm run build -w @hidden-queen/engine
npm run dev          # Frontend at http://localhost:5173
npm run dev:server   # Optional online room server at ws://localhost:8787
```

Verification:

```bash
npm run build -w @hidden-queen/engine
npm run typecheck
npm run lint
npm run test
npm run build
```

## Deployment

- **Frontend (Vercel)**: configured via [vercel.json](vercel.json) (`outputDirectory: apps/web/dist`). Set `VITE_SERVER_URL` to your deployed `wss://` server URL for online rooms.
- **Server (Docker — Fly.io / Render / Railway)**: deploy using [apps/server/Dockerfile](apps/server/Dockerfile) exposing port `8787` (`GET /health` for health checks).
- **CI**: [.github/workflows/ci.yml](.github/workflows/ci.yml) runs engine build, typecheck, lint, tests, and full build on every push/PR.

## Known Limitations

- Online rooms are held in server memory (single-instance); multi-region or restart-safe persistence would port `RoomManager` into a Cloudflare Durable Object or Redis-backed store.
- Online games do not yet expose clocks (local pass-and-play and vs Bot include optional `3+2`, `5+0`, `10+0`, `15+10` clocks).
- Search depth is capped at `d1–d3` in-browser to keep turns fast on the custom TS engine.
- Online `vite` dev/production builds have not been pushed to a live cloud host yet (requires hosting credentials).

## Screenshots

*(Add real screenshots captured from `npm run dev` before publishing: mode select, Hidden Queen curtain screen, reveal moment, and dual-eval review graph.)*
