# Hidden Queen

A chess web application built around a custom **hidden-information variant**. Both **Standard Chess** and **Hidden Queen** run on one pure-TypeScript rules engine, supporting pass-and-play, a Web Worker search bot with post-game review, and authoritative WebSocket online rooms.

## The Game Idea

In **Hidden Queen**, each player secretly designates **one of their pawns** before move 1 as a **Secret Queen** (worth 9 points). While hidden:

- It moves, blocks, and captures **as a normal pawn** (unless its owner plays a queen-style reveal move).
- For **king-safety and check detection**, it counts as a **queen**. Any direct or **discovered queen-line check** reveals it immediately as check.
- If a player attempts a move that leaves their own king in check from an unrevealed secret pawn (including castling through its line), the host/server **rejects the move**, **publicly reveals** the secret pawn, keeps the turn, and lets the player choose another move.
- Normal single pushes, double pushes, diagonal captures, and en passant captures *by* the secret pawn do **not** reveal it unless they give queen-line check.
- Enemy king squares are **never** a legal capture target (verified across 1,000-game seeded fuzz tests for both Standard and Hidden Queen).

A hidden queen **reveals permanently** (with an animation and a move-list entry) when:

1. Its owner plays a non-pawn queen move (multi-square slide, sideways/backwards move, diagonal to an empty square, or straight-ahead capture).
2. It attacks the enemy king along a **queen line** (directly or via a **discovered attack**).
3. The opponent attempts a move that leaves their own king in check from it (the move is rejected and the piece reveals immediately).
4. It reaches the promotion rank (auto-reveals as a queen with no promotion choice).
5. It is captured while hidden (including en passant capture — it reveals at capture and counts as a captured queen worth 9).

Additional enforced invariants:

- Reveal moves cannot leave the owner's king in check.
- Threefold repetition hashes only the public board and castling/effective en passant rights, so repetition checks never leak secrets.
- Non-capture queen-style reveal moves reset the halfmove clock as an irreversible event.
- Authoritative legality uses `FullState` on the host/server (`tryApplyMove` + `validateMove` hook); `PlayerView`-only code (UI hints and the bot) stays consistent via determinization.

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

- **Search**: zero-allocation make/unmake internal board (`FastPosition`, `Int8Array(64)`, packed 32-bit moves, split 32-bit Zobrist hashing, flat typed-array transposition table), iterative deepening with **aspiration windows**, **PVS**, **null-move pruning**, **reverse futility pruning**, **late move reductions (LMR)**, **check extensions**, **MVV-LVA + killer + history** move ordering, and **6-ply quiescence** with delta pruning. Hits **~255k–373k nodes/sec** and **depth 8–10** in 1.5s in pure TypeScript with native **Hidden Queen** check/reveal tracking.
- **Magnus Carlsen Opening Book (Standard mode only)**: compact Zobrist-keyed opening book (`packages/engine/src/search/magnusBookData.ts`, **70.4 KB** raw, **1,644 positions / 2,011 candidate moves**, plies 1–24) distilled from **1,196** recent public Magnus Carlsen standard chess games fetched via the **Chess.com public API** (Feb–Dec 2026: `877W / 118D / 201L`, `78.3%` overall; unannotated move records only). Filters poor-scoring outliers, weights candidates by `count · (score + 0.1)^2`, skips Hidden Queen, and is disabled (`useBook: false`) during post-game review & **Know your Elo**.
- **Evaluation**: PeSTO-inspired **tapered middlegame/endgame** piece values and piece-square tables, bishop pair, passed/isolated/doubled pawns, rook open/semi-open files, piece mobility, castled king pawn shield, and tempo (hidden secret pawns score `1` until revealed as `9`). Checked against **11,183 quiet middlegame/endgame positions** from the Magnus corpus (`77.7%` decisive sign agreement, baseline MSE `0.19987` vs optimal `K=0.75` MSE `0.19884` — weights kept un-skewed to avoid overfitting).
- **Hidden Queen Bot (Determinization)**: `searchHiddenQueenFromView(view, options)` accepts **only `PlayerView`**. When the enemy secret is unrevealed, it samples candidate living enemy pawns consistent with public history, searches each determinized world within budget, and picks the move with the highest average score.
- **Game Review**: Lichess-style logistic win-probability curve, per-move classification (`best`, `good`, `inaccuracy`, `mistake`, `blunder`), accuracy % per player, SVG evaluation graph, clickable ply inspection, and **best-move arrows drawn directly on the board**. For **Hidden Queen**, review renders **two curves** (**Truth** vs **Player belief**) plus **Secret Pawn Choice** and **Reveal Timing** notes.
- **UX Polish**: smooth piece sliding animations (`prefers-reduced-motion` safe) and 4 synthesized Web Audio cues (`move`, `capture`, `check`, `reveal`) with a persistent mute toggle — zero external audio files.
- **Honest strength & review limits**: Stockfish WASM (`GPL-3.0`) was intentionally skipped so everything runs on our zero-dependency TypeScript engine (`Easy: depth 2`, `Medium: depth 5`, `Hard: 1.5s budget / d8–10 avg`). Review always shows search depth + `tapered MG/EG` caveat.

## Win Meter (Evaluation Bar)

`<EvalBar />` (`apps/web/src/components/EvalBar.tsx`) displays a chess.com-style win-probability bar beside the board on desktop and as a thin horizontal bar directly above the full-width board on mobile (`<768px`), flipping with board orientation and respecting `prefers-reduced-motion` and the High Contrast theme.

- **Single source of math**: centipawns map to win probability (`0..1`) via the engine's existing `cpToWinProb` formula (`packages/engine/src/search/winProb.ts`). Mate scores map to `100%`/`0%` (`M3` / `-M3`), and finished games show the result (`1-0`, `0-1`, `½-½`).
- **Accessibility**: `role="meter"` with full `aria-label` (win %, eval, depth, and Belief/Truth when applicable), keyboard-focusable tooltip (`Escape` to close), numeric label on the advantaged color's side, and a distinct Truth marker in Hidden Queen review.
- **Post-game review**: follows the selected ply. In **Hidden Queen** review, the main fill shows the **Belief** eval (mover's `PlayerView`) and a separate marker shows **Truth** (all secrets known), explained in the legend and tooltip.
- **Opt-in live meter & privacy / anti-cheat rules** (toggle **Show evaluation**, OFF by default, persisted in `localStorage` under `hq-show-eval`):
  - **Standard (pass-and-play & vs bot)**: available.
  - **Hidden Queen vs bot**: available **only** from the human player's `PlayerView` (determinized **Belief** eval, computed on the human's turn while holding the prior value during the bot's turn). Never uses `FullState` or Truth eval live; runtime guard `assertPlayerViewOnly()` enforces this before posting to the worker.
  - **Hidden Queen pass-and-play**: **unavailable** (both players share the screen).
  - **Online rooms**: **unavailable** (anti-cheat; toggle is hidden with an explanation).
  - **Dedicated worker & throttling**: runs in `apps/web/src/workers/evalWorker.ts` (separate from the bot/review worker `engineWorker.ts`), cancels stale searches on every move, holds the prior value until `minDepth` completes (no flicker), and uses lower depth/time/longer debounce on mobile (`<768px`).
- **Honest accuracy caveat**: values are **approximate** and depend on the custom TypeScript engine's shallow in-browser search depth (`depth 2–6` live depending on mode/device; `depth 2–4` or `6` in review) — not Stockfish/NNUE strength. Treat evaluations as rough directional feedback rather than exact tactical verdicts.

## Premoves & Hidden Queen Leak Tradeoff

Premoves (single queued move while waiting) are available in **vs Bot** and **online rooms** (disabled in pass-and-play, during review, and after game end). Premove validation uses `PlayerView` only (`apps/web/src/game/premove.ts`) and stores only `{ from, to, promotion? }` (never `PieceId` or secrets).

- **Generic silent cancel**: if a queued premove becomes illegal (blocked, captured, or self-check against an opponent's hidden queen), it is cancelled with the exact same generic `"Premove cancelled"` message, styling, and timing — and it **never** triggers the Hidden Queen reject+reveal rule.
- **Hardened online flag**: the client sends `premove: true` on `make-move`; `apps/server` honors it **at most once per turn per seat**, and only when the move fails solely due to `hidden-queen-check`. A second rejected attempt with `premove: true` in the same turn falls back to normal reject+reveal. Other illegal moves return `ILLEGAL_MOVE` as usual.
- **Remaining one-bit leak (documented honestly)**: even without revealing the secret pawn, a player who notices that a publicly legal premove (e.g., castling or unblocking a file) was silently cancelled learns **one bit of information** — an unrevealed enemy queen is attacking that line, narrowing the candidate pawns. This is inherent to supporting silent-cancel premoves in Hidden Queen.

### Bot Elo Benchmarks (vs. Stockfish 19 — External CLI Only)

Measured locally against **Stockfish 19** (109 MiB NNUE, 1 thread, 32 MB hash) strictly as an **external** CLI opponent (Stockfish is **not** bundled or added as a dependency — see licensing below). Matches use **25 balanced opening positions**, alternating White and Black.

#### Current Engine (v2 — `FastPosition` + PVS/NMP/LMR + Tapered Eval)

| Match | Config | Avg Depth | Avg Time | Stockfish 19 Opponent | W / D / L | Score | Notes / Viewers |
|---|---|---:|---:|---|---:|---:|---|
| **Hard (100 games)** | `1.5s` budget (`maxDepth 12`) | `8.11` | `1340 ms` | `UCI_Elo 2150` (`250 ms/move`) | **69 / 18 / 13** | `78.0%` | `~2370` vs SF `2150` (`2296–2467` CI) · [PGN](docs/benchmarks/v2-hard-vs-sf2150.pgn) · [Viewer](docs/benchmarks/v2-hard-vs-sf2150-viewer.html) |
| **Hard check (20 games)** | `1.5s` budget (`maxDepth 12`) | `8.46` | `1713 ms` | `UCI_Elo 2400` (`500 ms/move`) | **10 / 9 / 1** | `72.5%` | [PGN](docs/benchmarks/v2-check-sf2400.pgn) · [Viewer](docs/benchmarks/v2-check-sf2400-viewer.html) |
| **Hard vs full NNUE (6 games)** | `1.5s` budget (`maxDepth 12`) | `9.65` | `1231 ms` | `Skill 20` (no limit), `depth 6` | **0 / 5 / 1** | `41.7%` | [PGN](docs/benchmarks/v2-vs-sf-full-d6.pgn) · [Viewer](docs/benchmarks/v2-vs-sf-full-d6-viewer.html) |
| **A/B: Magnus Book (100 games)** | `1.5s`, `useBook: true` (avg `5.1` book moves) | `8.23` | `~1329 ms` | `Skill 20` (no limit), `250 ms/move` | **0 / 3 / 97** | `1.5%` | `22` unique 4-ply openings · [PGN](docs/benchmarks/magnus-vs-sf-max-100.pgn) · [Viewer](docs/benchmarks/magnus-vs-sf-max-100-viewer.html) |
| **A/B: No-Book (100 games)** | `1.5s`, `useBook: false` | `8.17` | `~1320 ms` | `Skill 20` (no limit), `250 ms/move` | **0 / 7 / 93** | `3.5%` | `9` unique 4-ply openings (repeated lines) · [PGN](docs/benchmarks/nobook-vs-sf-max-100.pgn) · [Viewer](docs/benchmarks/nobook-vs-sf-max-100-viewer.html) |

#### Baseline Engine (v1 — Cloning Search + Material/PST, 300 Games)

| Difficulty | Engine Config | Avg Depth | Avg Time | Stockfish 19 Anchor | W / D / L | Score | Estimated Elo (95% CI) | Games |
|---|---|---:|---:|---|---:|---:|---:|---|
| **Easy** | `depth 1`, `400 ms` | `1.00` | `21 ms` | `UCI_Elo 1320` (`200 ms/move`) | 34 / 6 / 60 | `37.0%` | **~1228** (`1152–1295`) | [PGN](docs/benchmarks/easy-vs-sf1320.pgn) · [Viewer](docs/benchmarks/easy-vs-sf1320-viewer.html) |
| **Medium** | `depth 2`, `1000 ms` | `1.96` | `137 ms` | `UCI_Elo 1320` (`200 ms/move`) | 56 / 9 / 35 | `60.5%` | **~1394** (`1326–1468`) | [PGN](docs/benchmarks/medium-vs-sf1320.pgn) · [Viewer](docs/benchmarks/medium-vs-sf1320-viewer.html) |
| **Hard** | `depth 3`, `1500 ms` | `2.79` | `641 ms` | `UCI_Elo 1450` (`250 ms/move`) | 50 / 13 / 37 | `56.5%` | **~1495** (`1428–1567`) | [PGN](docs/benchmarks/hard-vs-sf1450.pgn) · [Viewer](docs/benchmarks/hard-vs-sf1450-viewer.html) |

- Elo offset formula: `−400 · log10(1 / p − 1)` where `p = (W + 0.5·D) / N`, with 95% normal-approximation confidence bounds.
- **Honest calibration caveats**: Stockfish's `UCI_Elo` scale is calibrated around longer blitz game clocks (~120s+1s) rather than fixed `250–500 ms` `movetime` calls, so `UCI_Elo 2150`/`2400` numbers should be read alongside the **full-strength `Skill 20, depth 6`** check (`0W / 5D / 1L`). In **Hidden Queen** mode, `timeLimitMs` is split across `3 / 4 / 5` determinized samples, so effective strength is lower and noisier than Standard.
- **Local replay archive (not deployed)**: run `npm run benchmarks` and open `http://localhost:3000` (`docs/benchmarks/index.html`) to browse and replay all **646** benchmark games (`v1`, `v2`, `v2 + Magnus Book`, and the 200-game A/B ceiling test vs Stockfish 19 Max). `vercel.json` deploys only `apps/web/dist`.

## Authoritative Online Rooms & Hardening

`apps/server/` implements a transport-agnostic `RoomManager` wrapped in a hardened Node `ws` server:

- **6-character shareable room codes** (`?room=CODE` invite link) with collision retry (up to 16 attempts) and automatic 8-character fallback
- **Secret rejoin tokens** stored only in `sessionStorage` (never in the URL)
- **Parallel secret-pawn selection** for Hidden Queen (server stores both secrets; opponent sees only `secretPicked: true`)
- **Authoritative turn & legality checks**; `legalMoves` sent only to the active player; `postGameSecrets` sent only after the game ends
- **Security & resilience hardening**:
  - **Message size cap**: `maxPayload: 16 KiB` on `WebSocketServer`
  - **Per-connection rate limiting**: sliding 2-second window (warns at `> 25` msgs, closes socket with `1008` at `> 50` msgs)
  - **Origin validation**: `verifyClient` enforces `ALLOWED_ORIGINS` (defaults in production to the Vercel domains; allows `localhost` / `127.0.0.1` in dev; rejects disallowed origins with HTTP `403`)
  - **Heartbeat ping/pong**: every `25s` to detect dead sockets and keep live connections healthy
  - **Room cap & idle TTL cleanup**: max `500` active rooms (`SERVER_BUSY` when full); idle/finished rooms pruned after `2h` every `10 min`
  - **Disconnect & forfeit policy**: disconnecting during active play starts a `60s` grace timer (`forfeitDeadlineAt` broadcast to the opponent with a live countdown); rejoining cancels the forfeit, otherwise `sweepDisconnectedForfeits` forfeits the disconnected seat and ends the game cleanly
- **Observability**: `GET /health` returns `{ ok, rooms, maxPayloadBytes }`

### Free-Tier WebSocket Sleep Caveats (as of 2026)

Vercel does **not** run long-lived WebSocket servers, so `apps/server` must be hosted on a container host:

- **Render (Free)**: spins down after ~15 min of *inbound* inactivity (~60s cold start on first connection).
- **Railway (Free)**: sleeps after ~5–10 min without *outbound* traffic (our 25s ping/pong heartbeat mitigates this while connected, though idle servers can still sleep and return a brief 502 on wake).
- **Fly.io (Hobby / allowance)**: micro-VMs wake much faster (sub-second to a few seconds) when `auto_start_machines = true` is configured in [apps/server/fly.toml](apps/server/fly.toml).

Because **`VITE_SERVER_URL` is a build-time Vite variable**, after deploying the WebSocket server you must set `VITE_SERVER_URL=wss://<your-server>` in Vercel and **redeploy** the frontend so the bundle picks it up (`wss://` is required from the `https://` frontend).

## Third-Party Licensing

| Dependency / Asset | License | Scope | Notes |
|---|---|---|---|
| Piece set (`PieceSprite.tsx`) | Original (repo license) | `apps/web` | Authored from scratch using geometric SVG primitives (`currentColor` + CSS tokens). Zero third-party obligations. |
| Custom search engine | Original (repo license) | `packages/engine` | Stockfish WASM (`stockfish@19.0.2`, **`GPL-3.0`**) was evaluated and **not** adopted to avoid GPL-3.0 copyleft obligations and multi-MB WASM bundles. |
| `react`, `react-dom`, `vite`, `vitest`, `eslint`, `ws`, `@vercel/analytics` | MIT | Runtime / Dev | Standard permissive licenses (`@vercel/analytics@2.0.1` tracks anonymous page views on Vercel). |
| `chess.js` (`1.4.0`) | BSD-2-Clause | Tests only | Used strictly for differential cross-checking in `packages/engine/tests`. |
| Opening book (`magnusBookData.ts`) | Public factual game records | `packages/engine` | Distilled from 1,196 public unannotated games of `magnuscarlsen` via the Chess.com public API (Feb–Dec 2026); no commentary/annotations included. |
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

> **Note on Playwright E2E specs (`e2e/*.spec.ts`):** `e2e/mobile-scroll.spec.ts` and `e2e/review-mobile-layout.spec.ts` are currently **manual/local checks** (not yet run in CI because `ubuntu-latest` does not install Playwright Chromium and `playwright.config.ts` points to a local Windows Chrome path). Run them locally with `npx playwright test` after pointing `executablePath` at your installed Chromium/Edge/Chrome binary.

## Deployment

- **Frontend (Vercel — live)**: https://hidden-queen-nu.vercel.app (configured via [vercel.json](vercel.json), auto-deploys from `main`). After deploying the room server, set `VITE_SERVER_URL=wss://<your-server>` in Vercel Project Settings → Environment Variables and **trigger a redeploy** (`VITE_*` variables are baked in at build time).
- **Server (Docker — Fly.io / Render / Railway)**:
  - **Fly.io**: [apps/server/fly.toml](apps/server/fly.toml) (`fly launch --config apps/server/fly.toml --dockerfile apps/server/Dockerfile`, then `fly deploy`)
  - **Render**: [render.yaml](render.yaml) (Blueprint deploy with `/health` check)
  - **Generic Docker**: [apps/server/Dockerfile](apps/server/Dockerfile) exposing port `8787` (`GET /health` health check, set `ALLOWED_ORIGINS` to your frontend URLs)
- **CI**: [.github/workflows/ci.yml](.github/workflows/ci.yml) runs engine build, typecheck, lint, tests, and full build on every push/PR.

## Known Limitations

- Online rooms are held in server memory (single-instance); multi-region or restart-safe persistence would port `RoomManager` into a Cloudflare Durable Object or Redis-backed store.
- Online games do not yet expose clocks (local pass-and-play and vs Bot include optional `3+2`, `5+0`, `10+0`, `15+10` clocks).
- In-browser search uses a `1.5s` budget on Hard (`d8–d10` average in Standard; `d4–d6` per determinized sample in Hidden Queen). It is not a 3000-Elo NNUE engine like native/WASM Stockfish.
- The room server (`apps/server`) is ready for deployment via `fly.toml` / `render.yaml` / `Dockerfile` and needs a container host login to go live; until `VITE_SERVER_URL` is set and Vercel redeployed, the live Vercel URL runs Pass & Play, vs Bot, and Post-Game Review locally in the browser.

## Screenshots

| Mode Select | Pass-and-Play Privacy Curtain |
|---|---|
| ![Mode Select](docs/screenshots/mode-select.png) | ![Hidden Queen Curtain](docs/screenshots/hidden-queen-curtain.png) |

| Queen Reveal & Material Shift (+8) | Obsidian Slate (Dark Mode) |
|---|---|
| ![Hidden Queen Reveal](docs/screenshots/hidden-queen-reveal.png) | ![Obsidian Slate Dark Mode](docs/screenshots/obsidian-slate.png) |

| Post-Game Review (Arrows + Dual Eval) | Active Selection & Legal Moves |
|---|---|
| ![Post-Game Review](docs/screenshots/review-arrows.png) | ![Active Board](docs/screenshots/board-playing.png) |

*(Optional: record a 15–30s reveal-animation GIF locally once you'd like to embed motion alongside these screenshots.)*
