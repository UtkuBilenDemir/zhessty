# Contributing

Issues and pull requests are welcome. This project is heavily vibecoded, so tests and small, focused changes are appreciated.

```bash
npm ci
npm test          # unit tests (Node's built-in runner)
npm run build     # builds and verifies dist/zhessty-<version>.xpi
```

- `src/` is the board, move tree, engine, grading and arrows (plain modules, unit-tested). `plugin/` is the Zotero side (bootstrap, workspace window, styles).
- Please keep the Zotero side defensive: never overwrite an annotation comment, never discard unsaved work, never write grades into notes.
- Third-party code and licences are listed in `NOTICE.md`. New dependencies need a compatible licence (the project is GPL-3.0-or-later).
- Bug reports are most useful with the diagram (or FEN), your Zotero version, and what you were doing: PDF annotation, EPUB, clipboard image or file.
