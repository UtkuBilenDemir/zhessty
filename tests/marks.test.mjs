import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  emptyMarks, isEmptyMarks, marksToPgnComment, mergeMarks, normalizeMarks,
  parsePgnComment, setMarkNote, toggleArrow, toggleSquare,
} from "../src/marks.mjs";
import { appendMoveToTree, createEmptyTree, investigationToPgn, validateInvestigation } from "../src/position.mjs";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

test("normalising drops invalid, duplicate and same-square marks and unknown colours become green", () => {
  const m = normalizeMarks({
    arrows: [{ from: "E2", to: "e4", color: "r" }, { from: "e2", to: "e4", color: "B" }, { from: "e2", to: "e2" }, { from: "z9", to: "e4" }, { from: "g1", to: "f3", color: "purple" }],
    squares: [{ square: "d4", color: "Y" }, { square: "d4", color: "R" }, { square: "x1" }],
    junk: 1,
  });
  assert.deepEqual(m, {
    arrows: [{ from: "e2", to: "e4", color: "R" }, { from: "g1", to: "f3", color: "G" }],
    squares: [{ square: "d4", color: "Y" }],
  });
  assert.deepEqual(normalizeMarks(null), emptyMarks());
});

test("drawing an arrow again removes it; another colour recolours it (Lichess behaviour)", () => {
  let m = toggleArrow(emptyMarks(), "b5", "c6", "R");
  assert.deepEqual(m.arrows, [{ from: "b5", to: "c6", color: "R" }]);
  m = toggleArrow(m, "b5", "c6", "B");
  assert.deepEqual(m.arrows, [{ from: "b5", to: "c6", color: "B" }]);
  m = toggleArrow(m, "b5", "c6", "B");
  assert.ok(isEmptyMarks(m));
});

test("square marks toggle the same way", () => {
  let m = toggleSquare(emptyMarks(), "e5", "Y");
  m = toggleSquare(m, "e5", "R");
  assert.deepEqual(m.squares, [{ square: "e5", color: "R" }]);
  m = toggleSquare(m, "e5", "R");
  assert.ok(isEmptyMarks(m));
});

test("marks are written as standard [%csl] and [%cal] commands", () => {
  const m = normalizeMarks({ arrows: [{ from: "b5", to: "c6", color: "R" }, { from: "f3", to: "e5", color: "B" }], squares: [{ square: "e5", color: "Y" }] });
  assert.equal(marksToPgnComment(m), "[%csl Ye5][%cal Rb5c6,Bf3e5]");
  assert.equal(marksToPgnComment(emptyMarks()), "");
});

test("notes survive a round trip as readable text that every tool shows", () => {
  let m = toggleArrow(emptyMarks(), "b5", "c6", "R");
  m = toggleSquare(m, "c6", "R");
  m = setMarkNote(m, "b5c6", "pins the knight; {not} [really]");
  m = setMarkNote(m, "c6", "weak, 50% sure");
  const body = marksToPgnComment(m);
  assert.equal(body, "[%csl Rc6][%cal Rb5c6] Marks: b5–c6: pins the knight; not really; c6: weak, 50% sure");
  const back = parsePgnComment(body);
  assert.deepEqual(back.marks, m);
  assert.equal(back.text, "", "the notes are not duplicated into the move comment");
  assert.equal(back.hasNotes, true);
});

test("text merged into the marks comment is kept, and text that only looks like notes is left alone", () => {
  const m = setMarkNote(toggleArrow(emptyMarks(), "b5", "c6", "R"), "b5c6", "pin");
  assert.equal(parsePgnComment(`Good move. ${marksToPgnComment(m)}`).text, "Good move.");
  const foreign = parsePgnComment("[%cal Rb5c6] Marks: d4: centre");   // d4 has no mark here
  assert.equal(foreign.text, "Marks: d4: centre");
  assert.equal(foreign.marks.arrows[0].note, undefined);
});

test("reads comments as Lichess, ChessBase and Chess Tempo write them", () => {
  const lichess = parsePgnComment("[%csl Gc3,Bd3,Ye3,Rf3][%cal Ge7e5,Bd7d5,Rb8c6,Yg8f6]");
  assert.equal(lichess.marks.squares.length, 4);
  assert.deepEqual(lichess.marks.arrows[1], { from: "d7", to: "d5", color: "B" });
  const spaced = parsePgnComment("White is better [%cal Gf2f5, Gg2g3] [%csl Gb3,Yc4] [%eval 0.53] [%clk 0:01:23]");
  assert.equal(spaced.text, "White is better");
  assert.equal(spaced.marks.arrows.length, 2);
  assert.equal(spaced.eval, "0.53");
  assert.equal(spaced.clock, "0:01:23");
  const unknown = parsePgnComment("keep [%foo 1] this");
  assert.equal(unknown.text, "keep [%foo 1] this");
});

test("orange/cyan map to shared colours and the old numeric Lichess form is understood", () => {
  const extra = parsePgnComment("[%cal Oe2e4,Cd2d4][%csl Of3]");
  assert.deepEqual(extra.marks.arrows.map(a => a.color), ["Y", "B"]);
  assert.equal(extra.marks.squares[0].color, "Y");
  const numeric = parsePgnComment("[%csl G18][%cal G5236]");   // lichess-org/lila#11983
  assert.deepEqual(numeric.marks.squares, [{ square: "c3", color: "G" }]);
  assert.deepEqual(numeric.marks.arrows, [{ from: "e7", to: "e5", color: "G" }]);
});

test("marks from split comments merge without duplicates", () => {
  const a = normalizeMarks({ arrows: [{ from: "e2", to: "e4", color: "G" }] });
  const b = normalizeMarks({ arrows: [{ from: "e2", to: "e4", color: "R" }, { from: "d2", to: "d4", color: "R" }], squares: [{ square: "e4", color: "G" }] });
  const m = mergeMarks(a, b);
  assert.equal(m.arrows.length, 2);
  assert.equal(m.arrows[0].color, "G");
  assert.equal(m.squares.length, 1);
});

test("exported PGN puts marks in their own comment after the text, also on the start position", () => {
  const tree = createEmptyTree();
  tree.marks = normalizeMarks({ squares: [{ square: "e4", color: "G" }] });
  const e4 = appendMoveToTree(tree, "root", "e4");
  const node = tree.children[0];
  node.comment = "Best by test";
  node.marks = normalizeMarks({ arrows: [{ from: "e7", to: "e5", color: "R" }] });
  appendMoveToTree(tree, e4, "e5");
  const pgn = investigationToPgn({ startFen: START, tree, page: "12" });
  assert.match(pgn, /\{\[%csl Ge4\]\} 1\. e4 \{Best by test\} \{\[%cal Re7e5\]\} 1\.\.\. e5 \*/);
});

test("saved investigations keep marks, drop empty ones, and old notes without marks still load", () => {
  const tree = createEmptyTree();
  appendMoveToTree(tree, "root", "e4");
  tree.children[0].marks = { arrows: [{ from: "e7", to: "e5", color: "R" }], squares: [] };
  tree.marks = { arrows: [], squares: [] };
  const saved = validateInvestigation({ startFen: START, tree: structuredClone(tree) });
  assert.deepEqual(saved.tree.children[0].marks, { arrows: [{ from: "e7", to: "e5", color: "R" }], squares: [] });
  assert.equal("marks" in saved.tree, false);
  const old = validateInvestigation({ startFen: START, line: ["e4", "e5"] });
  assert.equal("marks" in old.tree.children[0], false);
});
