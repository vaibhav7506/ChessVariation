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
- The secret pawn attacks, blocks and moves ONLY as a normal pawn for all
  legality purposes (so the opponent's king is never constrained by an
  invisible queen, and nothing leaks).

### REVEAL TRIGGERS
Piece becomes a normal queen from then on, with an animation:
1. The owner makes a move that is NOT a legal pawn move for that piece
   (e.g. sliding multiple squares, moving sideways/backwards, moving diagonally
   to an empty square, capturing straight ahead). Normal pawn moves, double
   step and en passant do NOT reveal.
2. The secret pawn gives check to the enemy king.

### DEFAULT DECISIONS
- Promotion: if the secret pawn reaches the last rank it is already a queen;
  it reveals and becomes a queen with no promotion choice.
- Capture: if the secret pawn is captured while hidden, it is revealed at the
  moment of capture.
- Material: worth 1 while hidden, 9 once revealed (or captured-and-revealed).

### ADDITIONAL DEFAULT ASSUMPTIONS (CONFIRM BEFORE PHASE 3)
- En passant capture of a hidden secret pawn reveals it at capture.
- Normal pawn move giving check reveals immediately; the resulting check is a queen check.
- Discovered check through a hidden secret pawn does NOT trigger reveal (it attacks only as a pawn while hidden).
- Reveal moves cannot leave the owner's king in check.
- Threefold repetition compares public board/rights only so secrets never leak.
- Non-capture reveal via a queen-style move resets the halfmove clock as an irreversible event.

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
