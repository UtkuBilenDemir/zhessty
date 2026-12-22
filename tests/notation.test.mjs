import { test } from "node:test";
import { strict as assert } from "node:assert";
import { parseMoveText } from "../src/notation.mjs";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// Ruy Lopez after 3.Bb5 (Black to move, move 3)
const RUY = "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";
const main = tree => { const out = []; let n = tree; while (n.children.length) { n = n.children[0]; out.push(n.san); } return out; };

test("a plain book line with numbers, glyphs and prose comments", () => {
  const r = parseMoveText("3...a6 4.Ba4 Nf6 5.0-0 Be7!? with a solid position. 6.Re1 b5 7.Bb3", RUY);
  assert.equal(r.language, "en");
  assert.deepEqual(main(r.tree), ["a6", "Ba4", "Nf6", "O-O", "Be7", "Re1", "b5", "Bb3"]);
  const be7 = r.tree.children[0].children[0].children[0].children[0].children[0];
  assert.deepEqual(be7.nags, [5]);
  assert.equal(be7.comment, "with a solid position.");
});

test("variations in parentheses or brackets branch where their move number says", () => {
  const r = parseMoveText("3...a6 4.Ba4 (4.Bxc6 dxc6 5.0-0 f6) 4...Nf6 5.0-0 [5.d3 b5] 5...Be7", RUY);
  const a6 = r.tree.children[0];
  assert.deepEqual(a6.children.map(c => c.san), ["Ba4", "Bxc6"]);
  assert.deepEqual(main({ children: [a6.children[1]] }), ["Bxc6", "dxc6", "O-O", "f6"]);
  const nf6 = a6.children[0].children[0];
  assert.deepEqual(nf6.children.map(c => c.san), ["O-O", "d3"]);
  assert.equal(r.moves, 11);
});

test("a variation numbered for an earlier move branches there, not at the last move", () => {
  // the book writes the alternative to White's 4th move after Black's reply
  const r = parseMoveText("3...a6 4.Ba4 Nf6 (4.Bxc6 dxc6) 5.0-0", RUY);
  const a6 = r.tree.children[0];
  assert.deepEqual(a6.children.map(c => c.san), ["Ba4", "Bxc6"]);
  assert.deepEqual(main(r.tree), ["a6", "Ba4", "Nf6", "O-O"]);
});

test("figurine fonts and long algebraic", () => {
  const r = parseMoveText("1.e2-e4 e7–e5 2.♘g1-f3 ♞b8-c6 3.♗b5 a6", START);
  assert.deepEqual(main(r.tree), ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"]);
});

test("German and French piece letters are detected", () => {
  const de = parseMoveText("1.e4 e5 2.Sf3 Sc6 3.Lb5 a6 4.La4 Sf6 5.0-0 Le7 6.Te1", START);
  assert.equal(de.language, "de");
  assert.deepEqual(main(de.tree).slice(-3), ["O-O", "Be7", "Re1"]);
  const fr = parseMoveText("1.e4 e5 2.Cf3 Cc6 3.Fb5 a6 4.Fa4 Cf6 5.0-0 Fe7 6.Te1 b5 7.Fb3 d6 8.c3 0-0 9.h3 Ca5 10.Fc2 c5 11.d4 Dc7", START);
  assert.equal(fr.language, "fr");
  assert.equal(main(fr.tree).at(-1), "Qc7");
});

test("text starting before the diagram waits for the diagram's move number", () => {
  const r = parseMoveText("After 1.e4 e5 2.Nf3 Nc6 3.Bb5 we reach the diagram. Now 3...a6 4.Ba4", RUY);
  assert.deepEqual(main(r.tree), ["a6", "Ba4"]);
});

test("prose with squares in it is not mistaken for moves", () => {
  const r = parseMoveText("The knight on f3 and the bishop on b5 are well placed. 3...Nf6 4.0-0", RUY);
  assert.deepEqual(main(r.tree), ["Nf6", "O-O"]);
});

test("PDF text-layer junk: soft hyphens, line breaks inside a move, ellipsis characters", () => {
  const r = parseMoveText("3…a6 4.B­a4 N f6", RUY);
  assert.deepEqual(main(r.tree).slice(0, 2), ["a6", "Ba4"]);
});

test("after prose, a bare square word is prose, not a move; numbered moves continue the line", () => {
  const r = parseMoveText("3...a6 4.Ba4 Nf6 5.0-0 b5 6.Bb3 Bb7, aiming for d4 later. 7.Re1", RUY);
  assert.deepEqual(main(r.tree), ["a6", "Ba4", "Nf6", "O-O", "b5", "Bb3", "Bb7", "Re1"]);
  assert.match(r.tree.children[0].children[0].children[0].children[0].children[0].children[0].children[0].comment, /aiming for d4 later/);
});

test("Russian notation with Кр for the king", () => {
  const r = parseMoveText("1.e4 e5 2.Кf3 Кc6 3.Сb5 a6 4.Сa4 Кf6 5.0-0 Сe7 6.Лe1 b5 7.Сb3 d6 8.c3 0-0 9.h3 Кa5 10.Сc2 c5 11.d4 Фc7", START);
  assert.equal(r.language, "ru");
  assert.equal(main(r.tree).at(-1), "Qc7");
});

test("nested variations inside variations", () => {
  const r = parseMoveText("3...a6 4.Ba4 (4.Bxc6 dxc6 5.0-0 (5.Nxe5 Qd4!) 5...f6) 4...Nf6", RUY);
  const bxc6 = r.tree.children[0].children[1];
  const afterDxc6 = bxc6.children[0];
  assert.deepEqual(afterDxc6.children.map(c => c.san), ["O-O", "Nxe5"]);
  assert.deepEqual(afterDxc6.children[1].children[0].nags, [1]);
  assert.deepEqual(main(r.tree), ["a6", "Ba4", "Nf6"]);
});

test("Russian knight moves (К) are not confused with the king (Кр)", () => {
  const r = parseMoveText("1.Кf3 Кf6 2.g3 g6 3.Сg2 Сg7 4.0-0 0-0 5.Крh1", START);
  assert.deepEqual(main(r.tree), ["Nf3", "Nf6", "g3", "g6", "Bg2", "Bg7", "O-O", "O-O", "Kh1"]);
});

test("dot-less move numbers as in many English books (Gambit style)", () => {
  const nimzo = "rnbqk2r/pppp1ppp/4pn2/8/1bPP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4";
  const r = parseMoveText("4 a3 Bxc3+ 5 bxc3 c5 6 e3 (6 f3 d5 7 cxd5 Nxd5) 6...b6 7 Bd3 Bb7", nimzo);
  assert.deepEqual(main(r.tree), ["a3", "Bxc3+", "bxc3", "c5", "e3", "b6", "Bd3", "Bb7"]);
  assert.deepEqual(r.tree.children[0].children[0].children[0].children[0].children.map(c => c.san), ["e3", "f3"]);
});

test("prose that returns to an earlier move continues from the most recent matching position", () => {
  // the shape of a real chapter: a heading line, prose mentioning 1 d4 alone, then the main moves by number
  const r = parseMoveText("Queen's Gambit Declined 1 d4 d5 2 c4 e6 (D) White to play. Played since the 1920s, when 1 d4 was rare. White now has 3 Nc3 and 3 Nf3. After 3 Nc3 Nf6 4 Bg5 Be7 the main line follows.", START);
  const e6 = r.tree.children[0].children[0].children[0].children[0];
  assert.equal(e6.san, "e6");
  assert.deepEqual(e6.children.map(c => c.san), ["Nc3", "Nf3"]);
  assert.deepEqual(main({ children: [e6.children[0]] }), ["Nc3", "Nf6", "Bg5", "Be7"]);
  assert.equal(r.numberedMisses.length, 0);
});

import { fuzzyMove } from "../src/notation.mjs";
test("OCR junk instead of figurines is resolved when only one piece can make the move", () => {
  const nimzo = "rnbqk2r/pppp1ppp/4pn2/8/1bPP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4";
  // real OCR output from a scanned Gambit book: bishop as "Jt", bishop as "iLl", knight as "tb"/"ctJ", 5 read as S
  // "Jt" is learned as the bishop from Jtxc3 (only a bishop can take on c3), which then settles
  // Jtd3 where both a bishop and the queen could go to d3
  const r = parseMoveText("4 a3 Jtxc3+ 5 bxc3 c5 6 e3 ctJc6 7 Jtd3 b6 8 tbh3 dS", nimzo);
  assert.deepEqual(main(r.tree), ["a3", "Bxc3+", "bxc3", "c5", "e3", "Nc6", "Bd3", "b6", "Nh3", "d5"]);
  assert.ok(r.fuzzy >= 4);
  const unknown = parseMoveText("4 a3 Bxc3+ 5 bxc3 c5 6 e3 Nc6 7 iLld3", nimzo);
  assert.equal(unknown.moves, 6, "junk never seen before, with two legal pieces, is not guessed");
});

test("learned junk settles a later ambiguous move the same way", () => {
  const learned = new Map();
  // only the knight can reach f3 here: "liJ" is learned as a knight
  assert.equal(fuzzyMove("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "liJf3", learned).san, "Nf3");
  // a position where both a knight and a bishop could go to d2: the learned meaning decides
  const both = "rnbqkbnr/pppppppp/8/8/8/3P4/PPP1PPPP/RNBQKBNR w KQkq - 0 2";
  assert.equal(fuzzyMove(both, "liJd2", learned).san, "Nd2");
  assert.equal(fuzzyMove(both, "zzd2", new Map()), null, "unknown junk with two candidates stays unread");
});

test("figurines as printed in books (the user's example): ♗xc5, dot-less numbers", () => {
  // Black has just played ...c5 against White's d4 set-up; White to play move 7
  const fen = "rnbqk2r/pp3ppp/4pn2/2pp4/1bPP4/2N1PN2/PP3PPP/R1BQKB1R w KQkq - 0 7";
  const r = parseMoveText("tension and developing the queen. 7 dxc5 ♗xc5 8 b4 and 9 ♗b2.", fen);
  assert.deepEqual(main(r.tree).slice(0, 3), ["dxc5", "Bxc5", "b4"]);
});

test("a numbered plan that can't be played stays readable in the comment", () => {
  const fen = "rnbqk2r/pp3ppp/4pn2/2pp4/1bPP4/2N1PN2/PP3PPP/R1BQKB1R w KQkq - 0 7";
  const r = parseMoveText("7 dxc5 ♗xc5 8 b4 and 9 ♗b2.", fen);
  const b4 = r.tree.children[0].children[0].children[0];
  assert.equal(b4.comment, "and 9 ♗b2.".replace("♗", "B"));
});

test("the parser reports the position where reading ended (as a book's '(D)' diagram shows it)", () => {
  const r = parseMoveText("Queen's Gambit Declined 1 d4 d5 2 c4 e6", START);
  assert.equal(r.finalFen.split(" ").slice(0, 2).join(" "), "rnbqkbnr/ppp2ppp/4p3/3p4/2PP4/8/PP2PPPP/RNBQKBNR w");
});
