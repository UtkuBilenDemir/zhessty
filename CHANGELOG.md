# Changelog

## Unreleased

- Castling: choose which castling rights still exist when setting up a position. Only rights that are possible (king and rook on their home squares) are offered, pre-ticked; a full FEN typed by hand is respected. Before, castling was never possible in a study.
- The "Zotero / Chess" label above the title is gone.

## 0.7.0

First public release. Zhessty grew out of a private Zotero prototype called Zhess (0.1.x); this is the renamed, much extended version.

- Study chess diagrams from PDFs (image annotations), EPUBs, and images (clipboard, file, typed position): legal moves, branching variations, a comment on every move, delete and flip.
- Beside the page in the reader (side pane) or in a large separate workspace; studies are saved as ordinary Zotero notes. EPUB studies also add a note annotation at the diagram so you can come back to the page.
- Live Stockfish 19 analysis with three clickable lines and engine arrows; move grades (Top, Strong, Good, Subpar, Error, Blunder) from real evaluations.
- Export to standard PGN (one study or all); studies from Zhess are read unchanged.
- Everything runs locally. Tested on Zotero 10 (macOS) only.
