# Notices and third-party components

Zhessty is free software under **GPL-3.0-or-later** (see `LICENSE`). It bundles
the following third-party components under their own licences. Licence texts
are included in the add-on under `content/licenses/` and `content/engine/`.

| Component | Licence | Notes |
| --- | --- | --- |
| **Stockfish.js 19.0.2** (lite, single-threaded) | GPL-3.0 | © 2026 Chess.com, LLC. Based on Stockfish © T. Romstad, M. Costalba, J. Kiiski, G. Linscott and other contributors. Nets by Chris Bao (sscg13). **Modified:** one call, `WebAssembly.instantiateStreaming(t,e)`, is replaced by `t.arrayBuffer().then(b=>WebAssembly.instantiate(b,e))`, because Zotero serves wasm with a charset in its MIME type (the change is applied by `scripts/build.mjs` and marked at the top of the bundled file). Source: <https://github.com/nmrugg/stockfish.js> (tag v19.0.2) and <https://github.com/official-stockfish/Stockfish>. |
| **@scoriiu/fenshot 0.1.6**, incl. `chess-tiles-v2.onnx` | MIT | © 2026 Sortino Labs S.R.L. (kibitzo.com). <https://github.com/scoriiu/fenshot>. Its board detection is a TypeScript port of `chessboard_finder.py` from Elucidation/tensorflow_chessbot (MIT, <https://github.com/Elucidation/tensorflow_chessbot>); its model was trained on open piece sets from Lichess (<https://github.com/lichess-org/lila>) among others, which are not redistributed. |
| **onnxruntime-web 1.26.0** | MIT | © Microsoft Corporation. |
| **cm-chessboard 8.x** | MIT | © 2017 Stefan Haack. <https://github.com/shaack/cm-chessboard> |
| **Piece sprite** (`standard.svg`) | CC BY-SA 3.0 | By Cburnett and Rfc1394 (Wikimedia Commons), adapted by shaack for cm-chessboard. <https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces/Standard>. Shipped unmodified as a separate file; the share-alike term applies to that file, not to the plugin's code. |
| **chess.js 1.4.0** | BSD-2-Clause | © 2025 Jeff Hlywa. <https://github.com/jhlywa/chess.js> |
| **Lichess chess-openings** (opening names and ECO codes) | CC0-1.0 | Public domain dedication by the Lichess contributors. <https://github.com/lichess-org/chess-openings>. Converted at build time into a position index (`openings.json`). |

## Move grades

The grade labels (Top, Strong, Good, Subpar, Error, Blunder) and their
centipawn thresholds follow the convention used in the author's own Vizier
project. They are computed locally from Stockfish evaluations.

## Trademarks

Stockfish is named only to identify the engine. **Zotero** is a trademark of the
Corporation for Digital Scholarship. Zhessty is an independent add-on and is not
affiliated with or endorsed by Zotero, Stockfish, Chess.com or Lichess.

## Source

The complete corresponding source of this add-on, including the build script
that applies the Stockfish.js modification, is at
<https://github.com/UtkuBilenDemir/zhessty>.
