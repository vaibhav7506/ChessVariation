# AGENTS.md — Hidden Queen Project Brief

PROJECT: "Hidden Queen" — a chess web app with multiple game modes, built around
a custom hidden-information variant.

## GAME IDEA
Standard chess plus a variant. In the variant ("Hidden Queen"), each player
secretly picks ONE of their own pawns before the game starts. That pawn is a
"Secret Queen" worth 9 points, but it looks and behaves like a normal pawn on
the board until it is revealed. Both players must remember their own pick; the
board shows NO marker for it.

## INTENTION
1. Portfolio project for SDE-1 / backend / AI-agent-systems roles. It should
   demonstrate: a clean, modular rules engine, hidden-information game state
   (state projection), a search-based bot running off the main thread, and a
   post-game review feature in the style of Lichess / chess.com.
2. It must be genuinely playable and fun, deployed at a public link, with a
   clear README explaining the hidden-information problem and how it's solved.
3. Standard mode must behave EXACTLY like normal chess. Variants are layered on
   top without changing standard behavior.

## MODES
- Standard: normal chess, no modifications.
- Hidden Queen: the variant above.
Both modes support: pass-and-play on one device (two people face to face),
vs bot, and (last phase) online rooms via a shareable room ID.

## HIDDEN QUEEN RULES
### SETUP
- Before move 1, White picks a pawn, then a "Pass the device to Black" curtain
  screen appears, then Black picks. The picking screen is shown only to the
  picker. No on-board marker ever shows the secret pawn.
- Optional setting "Remind me" (hold-to-peek, only after the curtain, OFF by
  default).

### WHILE HIDDEN
- The secret pawn moves, blocks and captures ONLY as a normal pawn (except its
  owner may voluntarily make a queen-style reveal move).
- For **king-safety and check detection**, the hidden secret pawn counts as a
  **QUEEN**. If it attacks the enemy king along a queen line (directly or by a
  discovered attack), that is check and it reveals immediately.
- If a player attempts a move that leaves their own king in check from a hidden
  secret pawn (including castling through its line), **REJECT** the move,
  publicly reveal the secret pawn, keep the turn, and let the player choose
  another move.
- Enemy king squares are **never** a legal capture target (the king is never
  captured).

### REVEAL TRIGGERS
Piece becomes a normal queen from then on, with an animation:
1. The owner makes a move that is NOT a legal pawn move for that piece
   (e.g. sliding multiple squares, moving sideways/backwards, moving diagonally
   to an empty square, capturing straight ahead). Normal pawn moves, double
   step and en passant do NOT reveal unless they give check.
2. The secret pawn attacks the enemy king along a **queen line** (either by
   moving itself or by a **discovered attack** when another piece moves).
3. The opponent attempts a move leaving their own king in check from the hidden
   secret pawn (move is rejected and the secret pawn reveals immediately).

### DEFAULT DECISIONS
- Promotion: if the secret pawn reaches the last rank it is already a queen;
  it reveals and becomes a queen with no promotion choice.
- Capture: if the secret pawn is captured while hidden, it is revealed at the
  moment of capture.
- Material: worth 1 while hidden, 9 once revealed (or captured-and-revealed).

### CONFIRMED INVARIANTS
- En passant capture of a hidden secret pawn reveals it at capture.
- Normal pawn move or discovered attack giving queen-line check reveals immediately; the resulting check is a queen check.
- Self-check attempts against a hidden secret pawn are rejected, reveal the secret pawn publicly, and let the player pick another move.
- Enemy king is never captured (enforced in `getLegalMoves`, `generateMoves`, and verified via 1,000-game seeded fuzz tests per ruleset).
- Threefold repetition compares public board/rights only so secrets never leak.
- Non-capture reveal via a queen-style move resets the halfmove clock as an irreversible event.
- Host/server validates legality with `FullState`; `PlayerView`-only code (UI hints, bot) stays consistent via determinization.

## ARCHITECTURE PRINCIPLES
- ONE custom TypeScript rules engine for all modes. Modes are "rulesets" that
  override hooks (`initialSetup`, `generateMoves`, `onMoveApplied`, `endConditions`).
  Standard overrides nothing.
- Pieces have stable ids (not square-based), so the secret pawn can be tracked
  as it moves.
- Hidden-information contract: `FullState` (has secrets) -> `project(state, viewer)`
  -> `PlayerView` (own secret only; opponent's secret absent until revealed).
  The UI, the bot and any network layer ONLY ever receive a `PlayerView`, never
  `FullState`. Enforce this in types and in a test.
- Engine is a pure TS package with no React/DOM dependency, so it runs in
  Web Workers and Node tests.
- Bump `ENGINE_VERSION` in `packages/engine/src/search/review.ts` whenever
  evaluation weights, search logic, or rules change so cached post-game reviews
  invalidate automatically.
  - `2.1.0`: Hidden Queen evaluation values unrevealed secret pieces as queens
    from move 1 (with tunable `DEFAULT_SECRECY_BONUS_CP = 0`) so revealing is
    never a +8 material swing; quiet reveals no longer outrank normal quiet
    moves on ties; reveal-timing notes report "no clear difference" below 3%
    win-probability swing.
  - `2.2.0`: Hidden Queen terminal detection (`endConditions` + `validateMove`
    reject+reveal safety net) uses full-state legality so positions where every
    escape is guarded by an unrevealed secret queen end immediately in
    checkmate/stalemate (`#` in SAN); game-over `PlayerView` reveals both
    secrets and attaches `terminalSecretGuard`.
- Stack: React + Vite + TypeScript, Vitest + React Testing Library.
  State management: minimal (React `useReducer` + Context; no external store unless later phases require it).

## GLOBAL WORKFLOW RULES
- Re-read this `AGENTS.md` at the start of every phase.
- ONE phase at a time. At the start of each phase give a short plan (files,
  deps, risks, open questions) and wait for "go ahead". At the end run
  typecheck + lint + tests + build, summarize, and STOP until confirmed.
- Never refactor or restyle earlier-phase work unless the current phase
  requires it. If unsure, ask.
- Strict TypeScript, no `any` without a justification comment.
- Pin dependency versions; verify peer deps/engines with `npm view` before
  installing; report conflicts instead of silently substituting.
- Licensing: before adding a chess piece set or Stockfish WASM, check its
  license, state what obligations it creates (Stockfish is GPLv3), and wait
  for decision. Record all third-party licenses in the README.
- UI should feel hand-built, not template-generated: board-first layout, calm
  restrained palette, no gradients/glassmorphism/emoji, a real type scale,
  designed empty/loading/error states, full keyboard access, visible focus,
  AA contrast, and respect for `prefers-reduced-motion`.

## PHASES
- **PHASE 1 — Rules engine + tooling (no UI beyond a test harness)**
  Repo setup, `AGENTS.md`, engine package, ruleset hook interface. Full standard
  chess (legal moves, check/checkmate/stalemate, castling, en passant, promotion,
  fifty-move rule, threefold repetition, insufficient material, FEN/PGN import-export).
  Validate with perft (start depth 1-4: 20, 400, 8902, 197281; plus Kiwipete and
  other known positions) and cross-check legality against `chess.js` in tests only.
  Define `FullState`, `PlayerView`, `Move`, `Ruleset`, stable piece ids, and
  `project(state, viewer)`.
- **PHASE 2 — Standard game UI + pass-and-play**
- **PHASE 3 — Hidden Queen ruleset**
- **PHASE 4 — Bot + game review**
- **PHASE 5 — Online rooms + deploy + README**
