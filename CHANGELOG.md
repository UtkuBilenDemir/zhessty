# Changelog

## 0.7.1

- Castling: choose which castling rights still exist when setting up a position. Only rights that are possible (king and rook on their home squares) are offered, pre-ticked; a full FEN typed by hand is respected. Before, castling was never possible in a study.
- Board editor on the setup screen: a piece palette, an eraser, Clear board and Standard start, and drag-to-move, so a wrongly recognised diagram can be fixed without typing a position string. The board now redraws live while you type in the position box, and a message says when the position is not legal yet.
- En passant: if the last move was a two-square pawn advance, pick the capture from a dropdown. It is offered up front (before you choose a side), only when the pawns make it possible, defaults to None, and picking one also sets whose move it is.
- Castling rights are now pre-ticked straight after a diagram is recognised (they were offered but unticked).
- Fixed two quick-click races: the board could end up facing the wrong side after clicking Black then White, and a harmless "moveInput already enabled" error could appear.
- The "Zotero / Chess" label above the title is gone.

## 0.7.0

First public release. Zhessty grew out of a private Zotero prototype called Zhess (0.1.x); this is the renamed, much extended version.

- Study chess diagrams from PDFs (image annotations), EPUBs, and images (clipboard, file, typed position): legal moves, branching variations, a comment on every move, delete and flip.
- Beside the page in the reader (side pane) or in a large separate workspace; studies are saved as ordinary Zotero notes. EPUB studies also add a note annotation at the diagram so you can come back to the page.
- Live Stockfish 19 analysis with three clickable lines and engine arrows; move grades (Top, Strong, Good, Subpar, Error, Blunder) from real evaluations.
- Export to standard PGN (one study or all); studies from Zhess are read unchanged.
- Everything runs locally. Tested on Zotero 10 (macOS) only.
