import { test } from "node:test";
import { strict as assert } from "node:assert";
import { numberedLine, whyNot } from "../src/whynot.mjs";

const ITALIAN = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";

test("numbered lines read like a book", () => {
  assert.equal(numberedLine(ITALIAN, ["Nf6", "Ng5", "d5", "exd5"]), "3...Nf6 4.Ng5 d5 5.exd5");
  assert.equal(numberedLine("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", ["e4", "e5"]), "1.e4 e5");
});

test("a bad candidate gets its refutation, grade and loss in one sentence", () => {
  // 3...Qh4?? 4.Nxh4: the queen is simply lost
  const r = whyNot(ITALIAN, "Qh4", { cp: 30, bestUci: "g8f6", bestSan: "Nf6" }, { cp: 900, line: ["Nxh4", "Nf6", "Nf3"] });
  assert.equal(r.verdict, "Blunder");
  assert.equal(r.loss, 870);
  assert.equal(r.sentence, "Why not 3...Qh4? It loses the queen: 4.Nxh4 Nf6 5.Nf3 (Blunder, 8.7 pawns worse). Better: 3...Nf6.");
  assert.deepEqual(r.refutation[0], { from: "f3", to: "h4" });
});

test("the engine's own choice and a good alternative are described as such", () => {
  const top = whyNot(ITALIAN, "Nf6", { cp: 30, bestUci: "g8f6", bestSan: "Nf6" }, { cp: 30, line: ["Ng5", "d5"] });
  assert.equal(top.verdict, "Top");
  assert.match(top.sentence, /^3\.\.\.Nf6 is the engine's first choice; play could go 4\.Ng5 d5 \(\+0\.30\)\.$/);
  const fine = whyNot(ITALIAN, "Bc5", { cp: 30, bestUci: "g8f6", bestSan: "Nf6" }, { cp: 45, line: ["c3"] });
  assert.match(fine.sentence, /^3\.\.\.Bc5 is fine \((Top|Strong|Good), 0\.1 pawns behind 3\.\.\.Nf6\)/);
});

import { consequence, materialSwing, materialWords } from "../src/whynot.mjs";
test("material along a line, in chess words", () => {
  // after 3...Qh4?? 4.Nxh4: Black loses the queen
  const afterQh4 = "r1b1kbnr/pppp1ppp/2n5/4p3/2B1P2q/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
  assert.equal(materialSwing(afterQh4, ["Nxh4"], "w"), 9);
  assert.equal(consequence(afterQh4, ["Nxh4", "Nf6"], "w", { cp: 880 }).text, "wins the queen");
  assert.equal(materialWords(-2), "the exchange");
  assert.equal(materialWords(0), "");
  // Scholar's mate threat
  const scholar = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
  assert.equal(consequence(scholar, ["Qxf7#"], "w", { mate: 1 }).text, "mates");
  assert.equal(consequence(scholar, ["Qxf7#"], "w", { mate: 2 }).text, "mates in 2");
  // a quiet move: no material change
  assert.equal(consequence("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", ["e4", "e5"], "w", { cp: 30 }).kind, "position");
});

import { threatSummary } from "../src/whynot.mjs";
test("threats are judged by what ignoring them costs, in chess words", () => {
  // Scholar's mate: Black to move, White threatens Qxf7#
  const fen = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3";
  const nullFen = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
  const mate = threatSummary(fen, nullFen, { cp: 50 }, { mate: 1, bestSan: "Qxf7#", line: ["Qxf7#"] });
  assert.equal(mate.serious, true);
  assert.equal(mate.text, "White threatens Qxf7#, with mate.");
  // the user's position: White threatens dxe6, winning a pawn; ignoring it costs about 1.4
  const fen2 = "rn1qkbnr/pp1b1ppp/4p3/3P4/3N4/8/PP2PPPP/R1BQKBNR b KQkq - 0 6";
  const null2 = "rn1qkbnr/pp1b1ppp/4p3/3P4/3N4/8/PP2PPPP/R1BQKBNR w KQkq - 1 7";
  const pawn = threatSummary(fen2, null2, { cp: 25 }, { cp: 166, bestSan: "dxe6", line: ["dxe6", "fxe6", "Nxe6"] });
  assert.equal(pawn.serious, true);
  assert.match(pawn.text, /^White threatens dxe6, winning (a pawn|a piece and a pawn|the exchange|a piece)\. Ignoring it costs about 1\.4 pawns\.$/);
  // nothing much: the null move barely changes the eval
  const quiet = threatSummary(fen2, null2, { cp: 25 }, { cp: 45, bestSan: "e4", line: ["e4"] });
  assert.equal(quiet.serious, false);
  assert.equal(quiet.text, "No serious threat right now (White's most useful move would be e4).");
});
