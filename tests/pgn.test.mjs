import { test } from "node:test";
import { strict as assert } from "node:assert";
import { findPosition, gameLabel, parsePgn, splitMoveWord, subtreeFrom } from "../src/pgn.mjs";
import { investigationToPgn, validateInvestigation } from "../src/position.mjs";

const sans = node => node.children.map(c => c.san);

test("move words: numbers, glyphs, figurines, zero-castling and check signs", () => {
  assert.deepEqual(splitMoveWord("12...Nxe5!?"), { san: "Nxe5", nags: [5] });
  assert.deepEqual(splitMoveWord("♘f3"), { san: "Nf3", nags: [] });
  assert.deepEqual(splitMoveWord("0-0-0+"), { san: "O-O-O", nags: [] });
  assert.deepEqual(splitMoveWord("Qh5#"), { san: "Qh5", nags: [] });
  assert.deepEqual(splitMoveWord("exd6e.p."), { san: "exd6", nags: [] });
  assert.deepEqual(splitMoveWord("Rxf7??"), { san: "Rxf7", nags: [4] });
  assert.equal(splitMoveWord("12."), null);
  assert.equal(splitMoveWord("1-0"), null);
});

test("a Lichess study export: comments, marks in their own braces, NAGs, nested variations", () => {
  const pgn = `[Event "Study: Italian"]
[Site "https://lichess.org/study/abc"]
[Result "*"]
[Annotator "someone"]

1. e4 { King's pawn } { [%csl Gd4,Ge5][%cal Ge2e4] } 1... e5 2. Nf3 $1 Nc6 3. Bc4 (3. Bb5 { Ruy } (3. d4 exd4 { Scotch } { [%cal Rf3d4] }) 3... a6) 3... Bc5 $5 *`;
  const [game] = parsePgn(pgn);
  assert.deepEqual(game.errors, []);
  const e4 = game.tree.children[0];
  assert.equal(e4.comment, "King's pawn");
  assert.deepEqual(e4.marks.squares.map(s => s.square), ["d4", "e5"]);
  assert.deepEqual(e4.marks.arrows, [{ from: "e2", to: "e4", color: "G" }]);
  const nf3 = e4.children[0].children[0];
  assert.deepEqual(nf3.nags, [1]);
  const afterNc6 = nf3.children[0];
  assert.deepEqual(sans(afterNc6), ["Bc4", "Bb5", "d4"]);
  const d4 = afterNc6.children[2];
  assert.equal(d4.children[0].comment, "Scotch");
  assert.deepEqual(d4.children[0].marks.arrows[0], { from: "f3", to: "d4", color: "R" });
  assert.deepEqual(afterNc6.children[1].children.map(c => c.san), ["a6"]);
  assert.deepEqual(afterNc6.children[0].children[0].nags, [5]);
  assert.equal(game.moveCount, 10);
});

test("a ChessBase-style file: glyphs glued to moves, comments before moves, FEN start, two games", () => {
  const pgn = `[Event "Training"]
[White "Book"]
[Black "Reader"]
[Result "1-0"]
[SetUp "1"]
[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]

{Opposition matters.} 1.Kd2! Kd7 2.Ke3!! (2.Kd3? Kd6 3.Ke4 Ke6=) 2...Ke6 3.Ke4 $14 1-0

[Event "Second"]
[Result "0-1"]

1.f3 e5 2.g4?? Qh4# 0-1`;
  const games = parsePgn(pgn);
  assert.equal(games.length, 2);
  const [a, b] = games;
  assert.deepEqual(a.errors, []);
  assert.equal(a.startFen, "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
  assert.equal(a.tree.comment, "Opposition matters.");
  assert.deepEqual(a.tree.children[0].nags, [1]);
  const kd7 = a.tree.children[0].children[0];
  assert.deepEqual(sans(kd7), ["Ke3", "Kd3"]);
  assert.deepEqual(kd7.children[0].nags, [3]);
  assert.deepEqual(kd7.children[1].nags, [2]);
  assert.deepEqual(kd7.children[1].children[0].children[0].children[0].nags, [10]);
  assert.deepEqual(kd7.children[0].children[0].children[0].nags, [14]);
  assert.equal(b.moveCount, 4);
  assert.match(gameLabel(a, 0), /^1\. Book – Reader, Training \(1-0\)$/);
});

test("escape lines, semicolon comments, figurines and loose spacing are tolerated", () => {
  const pgn = `% exported by some tool\n1. e4 ; best by test\n e5 2. ♘f3 ♞c6 3. ♗b5 a6 4. 0-0 *`;
  const [game] = parsePgn(pgn);
  assert.deepEqual(game.errors, []);
  assert.equal(game.tree.children[0].comment, "best by test");
  assert.equal(game.moveCount, 7);
});

test("an illegal move stops that line with a clear message, the rest is kept", () => {
  const [game] = parsePgn("1. e4 e5 2. Nf3 Nc6 3. Bb6 a6 (3... Nf6) 4. O-O *");
  assert.equal(game.moveCount, 4);
  assert.match(game.errors[0], /"Bb6".*move 3/);
});

test("over-disambiguated and sloppy SAN from older tools still reads", () => {
  const [game] = parsePgn("1. e2e4 e7e5 2. Ng1f3 Nb8c6 *");
  assert.deepEqual(game.errors, []);
  assert.equal(game.moveCount, 4);
});

test("the book's diagram is found inside a whole game, and the game can start there", () => {
  const [game] = parsePgn("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 (3... Nf6 4. O-O) 4. Ba4 Nf6 *");
  const diagram = "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";
  const hits = findPosition(game, diagram);
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0].path, ["e4", "e5", "Nf3", "Nc6", "Bb5"]);
  const sub = subtreeFrom(hits[0].node);
  assert.equal(sub.id, "root");
  assert.deepEqual(sans(sub), ["a6", "Nf6"]);
  // and it is a valid Zhessty study from the diagram's position
  const study = validateInvestigation({ startFen: hits[0].fen, tree: sub });
  assert.equal(study.tree.children[0].children[0].san, "Ba4");
});

test("imported trees survive Zhessty's own save and export, NAGs and marks included", () => {
  const [game] = parsePgn("1. e4! { [%cal Ge7e5] } e5 2. Nf3 (2. f4?! exf4) Nc6 *");
  const study = validateInvestigation({ startFen: game.startFen, tree: game.tree });
  const pgn = investigationToPgn({ startFen: study.startFen, tree: study.tree, page: "1" });
  assert.match(pgn, /1\. e4 \$1 \{\[%cal Ge7e5\]\} 1\.\.\. e5 2\. Nf3 \(2\. f4 \$6 exf4\) 2\.\.\. Nc6 \*/);
  const [again] = parsePgn(pgn);
  assert.deepEqual(again.tree, game.tree, "export then import gives the same tree");
});

import { appendMoveToTree, createEmptyTree, mergeTree } from "../src/position.mjs";
test("an imported line merges into the study: shared moves join, new ones become branches", () => {
  const tree = createEmptyTree();
  const e4 = appendMoveToTree(tree, "root", "e4");
  tree.children[0].comment = "mine";
  appendMoveToTree(tree, e4, "e5");
  const [game] = parsePgn("1. e4 { book } { [%cal Ge7e5] } e5 (1... c5 2. Nf3) 2. Nf3! *");
  const added = mergeTree(tree, "root", game.tree);
  assert.equal(added, 3, "c5, Nf3 (after c5), Nf3 (after e5) are new; e4 and e5 join");
  const e4node = tree.children[0];
  assert.equal(e4node.comment, "mine | book");
  assert.deepEqual(e4node.marks.arrows, [{ from: "e7", to: "e5", color: "G" }]);
  assert.deepEqual(sans(e4node), ["e5", "c5"]);
  assert.deepEqual(e4node.children[0].children[0].nags, [1]);
  const ids = []; const walk = n => { ids.push(n.id); n.children.forEach(walk); }; walk(tree);
  assert.equal(new Set(ids).size, ids.length, "ids stay unique");
  assert.equal(mergeTree(tree, "root", game.tree), 0, "merging the same game again adds nothing");
  assert.equal(tree.children[0].comment, "mine | book", "and does not repeat comments");
});
