# مراجعة الشطرنج — Chess review in the browser

A personal chess analysis web app. Paste a PGN, or pull games from a chess.com or Lichess
account, and get a full review: every move graded, centipawn loss, accuracy for both sides,
the best move in each position, an eval graph, an estimated playing level for the game, plus
openings, endgame and cross-game weakness reports.

Arabic interface, mobile-first, installable to the home screen. No server, no account, no
paywall: the engine runs on the phone.

## Engine

The engine is [Stockfish.js 19](https://github.com/nmrugg/stockfish.js) (npm `stockfish`
v19.0.1), the WebAssembly build of Stockfish 19, running in a Web Worker. The bundled build
is the **lite single-threaded** one (about 1.7 MB, no cross-origin isolation needed).

The full 94 MB single-threaded build can be dropped into `engine/full/` as
`stockfish-19-single.js` + `stockfish-19-single.wasm` and will be used when the engine
setting is switched to "كامل". It is fetched once, on demand, and the phone keeps it cached.

## Rules and analysis

- `js/chess.js` — move generation, SAN, FEN, PGN parsing. Verified with perft on the standard
  test positions (start position to depth 4 = 197,281; Kiwipete to depth 3 = 97,862; and four
  more), all exact.
- `js/engine.js` — UCI wrapper around the worker.
- `js/review.js` — centipawn loss, grading, accuracy (Lichess win-percentage model), phase and
  time-pressure breakdowns, endgame report, opening detection, cross-game weaknesses.
- `js/api.js` — chess.com and Lichess public APIs, plus PGN text.
- `js/store.js` — settings and reviewed games, kept in the browser.

## Licence

The app code is the owner's. Stockfish and Stockfish.js are GPLv3; the bundled engine files in
`engine/` are unmodified builds from the `stockfish` npm package v19.0.1, and their source is at
https://github.com/nmrugg/stockfish.js (see `engine/Copying.txt` upstream).
