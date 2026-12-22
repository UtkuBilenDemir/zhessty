# Changelog

## 0.8.1

- **Last move on the board,** as in Vizier: subtle corner brackets on the edge of the square the piece left (grey) and of the square it landed on (in the move's grade colour once Stockfish has graded it). Replaces the yellow squares of 0.8.0.
- New screenshots in the README.

## 0.8.0

### New
- **Arrows and circles.** Right-drag for an arrow, right-click a square for a circle, or use `Draw` on a trackpad.
  - Four colours and an optional note on each mark.
  - Saved with the move and exported as `[%cal]`/`[%csl]`, so Lichess and ChessBase show them.
  - Engine arrows are now dashed, so they never look like yours.
- **Play the book's moves.** Select move text in the reader, e.g. `7 dxc5 ♗xc5 8 b4 (8 ♕a4+ ♘c6)`, and click `Play in Zhessty`.
  - Moves, variations and symbols are added from the diagram's position, the prose in between as comments.
  - Reads figurines, numbers with or without dots, piece letters in 11 languages and text from scanned books.
  - The study takes the book's move numbering; the setup screen also has a move-number field.
- **Import PGN** by pasting or choosing a file, with variations, comments, symbols and arrows. A game that passes through the diagram's position is added from there.
- **Symbols:** `! ? !! ?? !? ?!` and `= ± ∓ +− −+ …`, shown in the notation and exported as PGN NAGs.
- **Branches** get book-style labels (A, B, A1…) and can be named, collapsed, promoted or deleted from their ⋯ menu or by right-clicking a move. Names are exported to PGN.
- **Opening names** from Lichess's open list: under the board, on branches, in the workspace and as `ECO`/`Opening` PGN headers. Transpositions are recognised.
- **Experimental engine tools,** all off by default:
  - *Book vs. engine:* a ⚑ where the book's `!` or `?` and the engine's grade clearly disagree.
  - *Show threat:* what the opponent would play if it were their move, and what ignoring it would cost.
  - *Test a move:* try a move without playing it and get the verdict in plain words, e.g. "It loses the queen … Better: 3…Nf6".
  - `↗` on an engine line keeps it as your own arrows.

### Changed
- Moves, Analysis, Annotate and Tools tabs under the board.
- `|<` `<` `>` `>|` and ← → step through the moves, ↑ ↓ switch branches.
- On the setup screen, the side to move and `Start playing` stay at the bottom, and the button says what is still missing.

### Fixed
- `Standard start` in the board editor restores castling rights.
- Dropdowns, which Zotero's reader panel cannot open, are replaced by buttons.
- In PGN, a Black move after a comment or variation repeats its number (`1. e4 {…} 1... e5`).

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
