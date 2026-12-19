> [!CAUTION]
> **This project has been heavily vibecoded.**

<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-lemon-light.svg">
<img src="docs/assets/logo-lemon.svg" alt="Zhessty logo: an upright lemon with a groove cut like a bishop's mitre" width="120">
</picture>
</p>

# Zhessty - `Z`otero plugin for c`hess` investigations with s`t`ockfish-assisted anal`y`sis

Turn the chessboard diagrams in your books and papers (PDF and EPUB, or a screenshot of any diagram) into a real, playable board inside Zotero: branches, comments, live Stockfish analysis and move grades. Everything runs locally.

Built on other people's work: [Stockfish](https://github.com/official-stockfish/Stockfish) (through [Stockfish.js](https://github.com/nmrugg/stockfish.js)) for the analysis, [fenshot](https://github.com/scoriiu/fenshot) for reading diagrams, and [cm-chessboard](https://github.com/shaack/cm-chessboard) and [chess.js](https://github.com/jhlywa/chess.js) for the board and the rules. Thank you all; full credits [below](#thanks).

<p align="center">

<a href="https://github.com/sponsors/UtkuBilenDemir"><img src="https://img.shields.io/badge/please%20give%20me%20money+-111111?style=flat-square" alt="please give me money+"></a>

</p>

https://github.com/user-attachments/assets/0cbe3e7b-c430-4f18-a4ac-e97a3f1b393e

# Install

1. Download `zhessty-<version>.xpi` from [Releases](https://github.com/UtkuBilenDemir/zhessty/releases) (latest `0.7.0`).
2. In Zotero: `Tools` → `Plugins` → `gear` → `Install Plugin From File…` → pick the `.xpi`.
3. Right-click an image annotation around a diagram → `Open diagram in Zhessty`, or open `Tools` → `Zhessty` → `Workspace`.

Tested on Zotero 10 (macOS). This is a beta: it works for me, and I would like to hear wherever it does not.

# Use

## From a PDF

1. **Draw an image annotation** around a diagram in the Zotero PDF reader, right-click it, `Open diagram in Zhessty`.
2. **Confirm the position.** The pieces are recognised locally. A picture cannot show whose turn it is, so you pick the side to move, and you tick which castling rights still exist (only possible ones are offered, pre-ticked when the king and rook are on their home squares). En passant is never assumed either: if the last move was a two-square pawn advance, pick the capture from a dropdown (offered only when the pawns make it possible), and it works for moves you play. Fix anything the recogniser got wrong with the piece palette under the board: pick a piece and click squares to place it, use the eraser to remove one, or drag pieces to move them. The board and the position box stay in sync, and a message tells you if the position is not legal yet (for example a missing king).
3. **Play.** Make a move, step back, play another and you get a new branch; click any move in the tree to go there. Every move has its own comment box. `Delete move` removes the selected move and everything after it on that branch (other branches stay; it asks first, and only becomes permanent when you save). `Flip board` turns the board around.
4. **Save.** `Save moves & comments` writes a separate Zotero note under the book. Your annotation comment is never touched. `Copy PGN` includes the starting position, variations and comments.
5. **Workspace.** `Tools` → `Zhessty` → `Workspace` lists every saved investigation. `Analyse here` loads one on a large board, `Open PDF at page` jumps back to the source. Reader panel and workspace edit the same note.

<p align="center">
<img src="docs/assets/screenshot-panel.png" alt="The Zhessty side panel inside the reader" width="320">
</p>

## From an EPUB

1. Open the EPUB in Zotero and scroll so the diagram is on screen.
2. `Tools` → `Zhessty` → `Diagram on this EPUB Page` (also in the reader's right-click menu). Zhessty takes the diagram you right-clicked, or the largest one visible on the page, and opens it in the **side pane** next to the text (if it does not, a workaround is to zoom in up until only one board is remains on the page).
3. Confirm the position and study it as usual. The first `Save moves & comments` also adds a small **note annotation at the diagram** (starting with `♞ Zhessty study`). It shows in the annotation sidebar: click it to jump back to that page, right-click it → `Open diagram in Zhessty` to pick the study up where you left it. The study itself is a note under the book.

## From a screenshot or image (newer, less tested)

Zotero only draws image annotations in PDFs, so for anything else Zhessty takes the diagram as an **image**. This is the newest part and the least tested: it has been tried with a clean screenshot, not yet with photos, scans or web pages, so those may need corrections after recognition:

1. Select the book or paper in your library (or open it in a reader tab). The study is saved as a note under it.
2. Copy or screenshot the diagram. 
3. `Tools` → `Zhessty` → `Diagram from Clipboard Image`, or right-click in the reader → `Open clipboard image in Zhessty`. With a reader open it appears in the side pane, otherwise in the workspace. In the workspace you can also use `From clipboard image`, `From image file…`, or `From a position (FEN)` if you would rather type it.

Studies not tied to a PDF annotation are listed in the workspace with their source (`EPUB diagram`, `image from clipboard`, …) and `Open the book` / `Show in library` instead of `Open PDF at page`. For EPUB studies, `Open the book` jumps to the annotation.

# Export to other chess tools

Your studies are not locked in. Every study is standard PGN with the starting position (`FEN` / `SetUp` headers), all variations and all your move comments.

- **One study:** `Copy PGN` in the board panel.
- **All studies:** `Export all as PGN…` in the workspace writes every saved study to one `.pgn` file, with the book and source in each game's `Event` tag.
- The PGN is also stored inside each Zotero note.

Paste or import it into ChessBase, Lichess or Chess.com analysis, SCID vs. PC, Arena, or any other tool that reads PGN. It is plain standard PGN, but I have not tried every program, so tell me if one chokes on it.

# Analysis

Turn on **Live analysis** and Stockfish 19 follows the board as you move.

- **Lines.** The top three lines with White-relative scores and a deepening depth. Click any move in a line to play it onto the board.
- **Arrows.** The three candidate moves are drawn on the board. Arrow shape and transparency are fixed so pieces stay visible; the shaft width and colour show how close a line is to the best one. Switch them off with `Show arrows for engine moves`.
- **Move grades.** Every move in the tree is graded against the engine's best move once both positions have been evaluated (depth 18, close calls re-checked at depth 24). Nothing is graded before the engine has actually looked.

| Grade | Centipawns lost (mover's view) |
| --- | --- |
| Top | the engine's choice |
| Strong | ≤ 15 |
| Good | > 15 |
| Subpar | ≥ 50 |
| Error | ≥ 100 |
| Blunder | ≥ 300 |

<p align="center">
<img src="docs/assets/screenshot-workspace.png" alt="The Zhessty workspace: saved studies on the left, a large board with engine arrows, three clickable analysis lines, a move grade and the move tree on the right" width="900">
</p>

*The workspace: your saved studies, a large board with engine arrows, clickable lines and graded moves.*

# Safety

- Zhessty never edits your PDFs or EPUBs and does not read their text.
- It saves only through Zotero's own item API (new notes, and on EPUBs one small note annotation that it creates itself), never by writing to `zotero.sqlite` directly.
- Your existing annotations and their comments are left alone. A study is a separate note under the book, so deleting it never touches your reading.
- A backup is always a good idea before trying any plugin, this one included.

# Good to know

- The bundled engine is Stockfish 19 *lite*, single-threaded WebAssembly.
- Scanned or unusual diagrams can need corrections. EPUB diagrams are read from the page as images; diagrams drawn as text or vector graphics rather than pictures are not picked up.
- Nothing is sent anywhere: no telemetry, no account, no network calls by the plugin. Zotero itself checks GitHub for updates.
- Zhessty never edits PDFs and does not read their text, your chess secrets are safe.
- Unsaved changes are kept until you save or confirm discarding them.
- Investigations are ordinary Zotero notes, so they sync like any note. Move grades are computed on demand (and cached locally); they are not written into your notes.

# Build from source

```bash
npm ci
npm test          # unit tests
npm run build     # dist/zhessty-<version>.xpi, dist/zhessty.xpi, dist/updates.json
```

Node 20+ and the `zip` / `unzip` commands. The build bundles the panel with esbuild, applies one documented patch to Stockfish.js, bundles licences and verifies the package. Layout: `plugin/` (Zotero bootstrap, windows, styles), `src/` (board, move tree, engine, grading, arrows), `tests/`, `scripts/`.

# Thanks

Zhessty is mostly other people's work, assembled. Thank you:

- The **Stockfish** developers (Tord Romstad, Marco Costalba, Joona Kiiski, Gary Linscott and all contributors), **Nathan Rugg and Chess.com** for Stockfish.js, and **Chris Bao (sscg13)** for the network.
- **Kibitzo / Sortino Labs** for [fenshot](https://github.com/scoriiu/fenshot) and its diagram-reading model, and the projects it builds on: **Elucidation's** [tensorflow_chessbot](https://github.com/Elucidation/tensorflow_chessbot) (board detection) and **Lichess** (open piece sets used as training input).
- **Stefan Haack** for [cm-chessboard](https://github.com/shaack/cm-chessboard).
- **Jeff Hlywa** for [chess.js](https://github.com/jhlywa/chess.js).
- **Microsoft** and the ONNX Runtime contributors.
- **Cburnett** and **Rfc1394** (Wikimedia Commons) for the chess pieces.
- The **Zotero** team at the Corporation for Digital Scholarship, and everyone who writes Zotero plugins and shares how.

# Licence and credits

GPL-3.0-or-later (see `LICENSE`), because it ships [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0). Also bundled: [fenshot](https://github.com/scoriiu/fenshot) with its model (MIT), ONNX Runtime Web (MIT), [cm-chessboard](https://github.com/shaack/cm-chessboard) (MIT), chess.js (BSD-2-Clause) and the Wikimedia standard piece set by Cburnett and Rfc1394 (CC BY-SA 3.0). Authors, licences, the Stockfish.js modification notice and source links are in [`NOTICE.md`](NOTICE.md).

Independent project, not affiliated with or endorsed by Zotero, Stockfish etc.

Issues and pull requests are welcome.
