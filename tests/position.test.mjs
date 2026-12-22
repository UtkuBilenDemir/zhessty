import { test } from "node:test";
import { strict as assert } from "node:assert";
import { Chess } from "chess.js";
import {
  appendMoveToTree,
  branchNeighbor,
  candidateFen,
  createEmptyTree,
  investigationSnapshot,
  investigationToPgn,
  pathToNode,
  play,
  replayLine,
  treeMainLine,
  validateInvestigation,
  validatedGame,
} from "../src/position.mjs";

const placement = "4k3/8/8/8/8/8/4P3/4K3";

test("turn is explicitly supplied, not guessed from the image", () => {
  assert.equal(validatedGame(candidateFen(placement, "b")).turn(), "b");
  assert.equal(validatedGame(candidateFen(placement, "w")).turn(), "w");
  assert.throws(() => candidateFen(placement), /Choose a side/);
});

test("only the correct side can play; play alternates turns", () => {
  const game = validatedGame(candidateFen(placement, "w"));
  assert.throws(() => play(game, "e8", "e7"));
  assert.equal(play(game, "e2", "e4").side, "b");
  assert.equal(play(game, "e8", "e7").side, "w");
});

test("castling is not inferred from a snapshot", () => {
  const game = validatedGame(candidateFen("r3k2r/8/8/8/8/8/8/R3K2R", "w"));
  assert.equal(game.moves({ square: "e1" }).includes("O-O"), false);
});

test("reviewing a move preserves the later line until a new move replaces it", () => {
  const start = candidateFen(placement, "w");
  const line = ["e4", "Ke7", "e5"];
  const reviewed = replayLine(start, line, 1);
  assert.equal(reviewed.history().join(" "), "e4");
  assert.equal(line.join(" "), "e4 Ke7 e5");
  const newMove = play(reviewed, "e8", "d7").move.san;
  const branch = [...line.slice(0, reviewed.history().length - 1), newMove];
  assert.equal(branch.join(" "), "e4 Kd7");
  assert.equal(replayLine(start, branch).history().join(" "), "e4 Kd7");
});

test("a black-to-move investigation retains its starting move number", () => {
  const start = "4k3/8/8/8/8/8/4P3/4K3 b - - 0 12";
  const game = replayLine(start, ["Kd7"]);
  assert.equal(replayLine(start, [], 0).moveNumber(), 12);
  assert.equal(game.history()[0], "Kd7");
  assert.equal(game.moveNumber(), 13);
});

test("a saved v1 investigation migrates to a tree at the reviewed move", () => {
  const saved = validateInvestigation({
    startFen: candidateFen(placement, "w"),
    line: ["e4", "Ke7", "e5"],
    cursorPly: 1,
    annotationKey: "ABCDEFGH",
    page: "89",
  });
  assert.equal(saved.version, 2);
  assert.deepEqual(treeMainLine(saved.tree), ["e4", "Ke7", "e5"]);
  assert.deepEqual(pathToNode(saved.tree, saved.currentNodeId), ["e4"]);
  assert.equal(
    investigationSnapshot(saved),
    investigationSnapshot({ startFen: saved.startFen, tree: saved.tree, currentNodeId: saved.currentNodeId })
  );
});

test("playing an alternative move branches instead of replacing the line", () => {
  const tree = createEmptyTree();
  const e4 = appendMoveToTree(tree, "root", "e4");
  const ke7 = appendMoveToTree(tree, e4, "Ke7");
  assert.equal(appendMoveToTree(tree, "root", "e4"), e4);
  const d4 = appendMoveToTree(tree, "root", "d4");
  assert.notEqual(d4, e4);
  assert.equal(tree.children.length, 2);
  assert.deepEqual(treeMainLine(tree), ["e4", "Ke7"]);
  assert.deepEqual(pathToNode(tree, ke7), ["e4", "Ke7"]);
  assert.deepEqual(pathToNode(tree, d4), ["d4"]);
  assert.equal(branchNeighbor(tree, e4, 1), d4);
  assert.equal(branchNeighbor(tree, d4, -1), e4);
  assert.equal(branchNeighbor(tree, d4, 1), null);
  assert.equal(branchNeighbor(tree, ke7, 1), d4);
});

test("branch navigation from a saved line's tip finds the nearest earlier fork", () => {
  const tree = createEmptyTree();
  const e4 = appendMoveToTree(tree, "root", "e4");
  const ke7 = appendMoveToTree(tree, e4, "Ke7");
  const kd7 = appendMoveToTree(tree, e4, "Kd7");
  const e5 = appendMoveToTree(tree, ke7, "e5");
  const d4 = appendMoveToTree(tree, "root", "d4");
  assert.equal(branchNeighbor(tree, e5, 1), kd7);
  assert.equal(branchNeighbor(tree, kd7, -1), ke7);
  assert.equal(branchNeighbor(tree, kd7, 1), d4);
  assert.equal(branchNeighbor(tree, "root", 1), null);
});

test("invalid branches and comments in saved trees are handled", () => {
  const startFen = candidateFen(placement, "w");
  const tree = createEmptyTree();
  const e4 = appendMoveToTree(tree, "root", "e4");
  tree.children[0].comment = "a push";
  const saved = validateInvestigation({ startFen, tree, currentNodeId: e4 });
  assert.equal(saved.tree.children[0].comment, "a push");
  const bad = createEmptyTree();
  bad.children.push({ id: "n1", san: "e9", comment: "", children: [] });
  assert.throws(() => validateInvestigation({ startFen, tree: bad, currentNodeId: "n1" }));
  assert.throws(() => validateInvestigation({ startFen, tree, currentNodeId: "missing" }), /does not exist/);
});

test("PGN export carries the FEN, variations and comments", () => {
  const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const tree = createEmptyTree();
  const e4 = appendMoveToTree(tree, "root", "e4");
  tree.children[0].comment = "push {now}";
  appendMoveToTree(tree, e4, "e5");
  appendMoveToTree(tree, "root", "d4");
  const pgn = investigationToPgn({
    startFen, tree, annotationKey: "ABCDEFGH", attachmentKey: "HGFEDCBA", page: "89", annotationComment: "book note",
  });
  assert.ok(pgn.includes(`[FEN "${startFen}"]`));
  assert.ok(pgn.includes('[ZhesstyAnnotation "ABCDEFGH"]'));
  assert.ok(pgn.includes('[ZhesstyAnnotationComment "book note"]'));
  assert.ok(pgn.includes("1. e4 {push now} (1. d4) 1... e5"), "after a comment or variation the Black move repeats its number");
  const loaded = new Chess();
  loaded.loadPgn(pgn);
  assert.deepEqual(loaded.history(), ["e4", "e5"]);
});

test("PGN export numbers a black-to-move start correctly", () => {
  const startFen = "4k3/8/8/8/8/8/4P3/4K3 b - - 0 12";
  const tree = createEmptyTree();
  appendMoveToTree(tree, "root", "Kd7");
  const pgn = investigationToPgn({ startFen, tree });
  assert.ok(pgn.includes("12... Kd7"));
});

test("nested alternative continuations and their comments survive PGN output", () => {
  const startFen = candidateFen(placement, "w");
  const tree = createEmptyTree();
  tree.comment = "Starting position";
  const e4 = appendMoveToTree(tree, "root", "e4");
  appendMoveToTree(tree, e4, "Ke7");
  const kd7 = appendMoveToTree(tree, e4, "Kd7");
  tree.children[0].children[1].comment = "alternative reply";
  appendMoveToTree(tree, kd7, "e5");
  const pgn = investigationToPgn({ startFen, tree, annotationComment: "from Zotero" });
  assert.match(pgn, /\{Annotation: from Zotero\} \{Starting position\}/);
  assert.match(pgn, /1\. e4 Ke7 \(1\.\.\. Kd7 \{alternative reply\} 2\. e5\)/);
});

test("invalid saved investigations are rejected", () => {
  const startFen = candidateFen(placement, "w");
  assert.throws(() => validateInvestigation({ line: [] }), /starting position/);
  assert.throws(() => validateInvestigation({ startFen, line: ["e9"] }));
  assert.throws(() => validateInvestigation({ startFen, line: ["e4"], cursorPly: 2 }), RangeError);
  assert.throws(() => validateInvestigation(null), /missing/);
});

import { investigationToPgn as pgnFor } from "../src/position.mjs";
test("PGN names the source: a PDF page, or the image a free study came from", () => {
  const tree = { id: "root", san: null, comment: "", children: [] };
  const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
  assert.match(pgnFor({ startFen: fen, tree, page: "90" }), /\[Source "PDF page 90"\]/);
  assert.match(pgnFor({ startFen: fen, tree, page: "x", sourceLabel: "image from clipboard" }), /\[Source "image from clipboard"\]/);
});

import { removeNode as dropNode, countDescendants, appendMoveToTree as addMove, createEmptyTree as emptyTree } from "../src/position.mjs";
test("deleting a move removes it and everything after it, and returns its parent", () => {
  const tree = emptyTree();
  const e4 = addMove(tree, "root", "e4");
  const e5 = addMove(tree, e4, "e5");
  addMove(tree, e5, "Nf3");
  const c5 = addMove(tree, e4, "c5");                 // a variation at move 1
  assert.equal(countDescendants(tree.children[0]), 3);
  assert.equal(dropNode(tree, e5), e4);               // drops e5 and Nf3, keeps c5
  assert.deepEqual(tree.children[0].children.map(n => n.san), ["c5"]);
  assert.equal(dropNode(tree, c5), e4);
  assert.deepEqual(tree.children[0].children, []);
  assert.equal(dropNode(tree, e4), "root");
  assert.deepEqual(tree.children, []);
});

test("the starting position and unknown moves cannot be deleted", () => {
  const tree = emptyTree();
  assert.throws(() => dropNode(tree, "root"), /starting position/);
  assert.throws(() => dropNode(tree, "n99"), /does not exist/);
});

import { castlingOptions, castlingField, candidateFen as candidate } from "../src/position.mjs";
test("castling is only offered when king and rook are on their home squares", () => {
  assert.deepEqual(castlingOptions("r3k2r/8/8/8/8/8/8/R3K2R"), { K: true, Q: true, k: true, q: true });
  assert.deepEqual(castlingOptions("r3k3/8/8/8/8/8/8/4K2R"), { K: true, Q: false, k: false, q: true });
  assert.deepEqual(castlingOptions("4k3/8/8/8/8/8/8/R3K1R1"), { K: false, Q: true, k: false, q: false }); // h1 rook missing
  assert.deepEqual(castlingOptions("8/8/8/8/8/8/8/4K3"), { K: false, Q: false, k: false, q: false });
  assert.deepEqual(castlingOptions("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR"), { K: true, Q: true, k: true, q: true });
  assert.deepEqual(castlingOptions(""), { K: false, Q: false, k: false, q: false });
});

test("the chosen castling rights go into the starting FEN, in the standard order", () => {
  assert.equal(castlingField({ K: true, Q: false, k: false, q: true }), "Kq");
  assert.equal(castlingField({ q: true, K: true }), "Kq");
  assert.equal(castlingField({}), "-");
  assert.equal(candidate("r3k2r/8/8/8/8/8/8/R3K2R", "w", "KQkq"), "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  assert.equal(candidate("4k3/8/8/8/8/8/8/4K3", "b"), "4k3/8/8/8/8/8/8/4K3 b - - 0 1");   // default: none
  assert.throws(() => candidate("4k3/8/8/8/8/8/8/4K3", "w", "XQ"), /castling/);
  const game = new Chess(candidate("r3k2r/8/8/8/8/8/8/R3K2R", "w", "KQkq"));
  assert.ok(game.moves().includes("O-O") && game.moves().includes("O-O-O"));
  const none = new Chess(candidate("r3k2r/8/8/8/8/8/8/R3K2R", "w", "-"));
  assert.ok(!none.moves().includes("O-O"));
});

import { enPassantOptions } from "../src/position.mjs";
test("en passant is offered only where the pawns make it possible", () => {
  // White pawn e5, black pawn d5 (just advanced from d7): White could capture on d6.
  assert.deepEqual(enPassantOptions("4k3/8/8/3pP3/8/8/8/4K3", "w"), ["d6"]);
  // Both neighbours: black pawns on d5 and f5 beside e5 -> two candidates.
  assert.deepEqual(enPassantOptions("4k3/8/8/3pPp2/8/8/8/4K3", "w"), ["d6", "f6"]);
  // Black to move: white pawn e4 just advanced from e2, black pawn d4 beside it -> e3.
  assert.deepEqual(enPassantOptions("4k3/8/8/8/3pP3/8/8/4K3", "b"), ["e3"]);
  // Nothing beside it, or a piece on the square behind / the pawn's origin: not possible.
  assert.deepEqual(enPassantOptions("4k3/8/8/p3P3/8/8/8/4K3", "w"), []);
  assert.deepEqual(enPassantOptions("4k3/3n4/8/3pP3/8/8/8/4K3", "w"), []);      // d7 occupied
  assert.deepEqual(enPassantOptions("4k3/8/3b4/3pP3/8/8/8/4K3", "w"), []);      // d6 occupied
  assert.deepEqual(enPassantOptions("4k3/8/8/3pP3/8/8/8/4K3", "b"), []);        // wrong side to move
  assert.deepEqual(enPassantOptions("4k3/8/8/3pP3/8/8/8/4K3", null), []);
});

test("a chosen en passant square makes the capture legal; invalid squares are rejected", () => {
  const fen = candidate("4k3/8/8/3pP3/8/8/8/4K3", "w", "-", "d6");
  assert.equal(fen, "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
  assert.ok(new Chess(fen).moves().includes("exd6"));
  assert.ok(!new Chess(candidate("4k3/8/8/3pP3/8/8/8/4K3", "w")).moves().includes("exd6"));
  assert.throws(() => candidate("4k3/8/8/3pP3/8/8/8/4K3", "w", "-", "d5"), /en passant/);
});

import { START_PLACEMENT, EMPTY_PLACEMENT, placementToGrid, gridToPlacement, setPiece, movePiece } from "../src/position.mjs";
test("board editing helpers place, remove and move pieces", () => {
  assert.equal(gridToPlacement(placementToGrid(START_PLACEMENT)), START_PLACEMENT);
  assert.equal(gridToPlacement(placementToGrid(EMPTY_PLACEMENT)), EMPTY_PLACEMENT);
  assert.equal(setPiece(EMPTY_PLACEMENT, "e1", "K"), "8/8/8/8/8/8/8/4K3");
  assert.equal(setPiece("8/8/8/8/8/8/8/4K3", "e1", ""), EMPTY_PLACEMENT);
  assert.equal(setPiece("8/8/8/8/8/8/8/4K3", "e1", "q"), "8/8/8/8/8/8/8/4q3");           // replaces
  assert.equal(setPiece(START_PLACEMENT, "e2", ""), "rnbqkbnr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBNR");
  assert.equal(movePiece(START_PLACEMENT, "e2", "e4"), "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR");
  assert.equal(movePiece(START_PLACEMENT, "e4", "e5"), START_PLACEMENT);                     // nothing there
  assert.equal(movePiece(START_PLACEMENT, "a1", "a8"), "Rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBNR"); // captures
  assert.equal(setPiece("r3k2r/8/8/8/8/8/8/R3K2R", "h1", ""), "r3k2r/8/8/8/8/8/8/R3K3");
});

test("malformed placements and squares are rejected, not silently accepted", () => {
  assert.throws(() => placementToGrid("8/8/8"), /8 ranks/);
  assert.throws(() => placementToGrid("9/8/8/8/8/8/8/8"), /Unknown/);
  assert.throws(() => placementToGrid("7/8/8/8/8/8/8/8"), /8 squares/);
  assert.throws(() => setPiece(EMPTY_PLACEMENT, "i9", "K"), /Invalid square/);
  assert.throws(() => setPiece(EMPTY_PLACEMENT, "e1", "x"), /Unknown piece/);
});

import { enPassantAnyOptions } from "../src/position.mjs";
test("before a side is chosen, en passant captures for either side are listed with the move they imply", () => {
  assert.deepEqual(enPassantAnyOptions("4k3/8/8/3pP3/8/8/8/4K3"), [{ square: "d6", side: "w" }]);
  assert.deepEqual(enPassantAnyOptions("4k3/8/8/8/3pP3/8/8/4K3"), [{ square: "e3", side: "b" }]);
  assert.deepEqual(enPassantAnyOptions("4k3/8/8/3pP3/3pP3/8/8/4K3").map(o => o.square + o.side), ["d6w", "e3b"]);
  assert.deepEqual(enPassantAnyOptions("4k3/8/8/8/8/8/8/4K3"), []);
});

import { branchStart, promoteNode } from "../src/position.mjs";
import { parsePgn } from "../src/pgn.mjs";
test("branches: promote moves an alternative up, branchStart finds the branch's first move", () => {
  const tree = createEmptyTree();
  const e4 = appendMoveToTree(tree, "root", "e4");
  const d4 = appendMoveToTree(tree, "root", "d4");
  const c4 = appendMoveToTree(tree, "root", "c4");
  const c5 = appendMoveToTree(tree, c4, "c5");
  assert.equal(branchStart(tree, c5), c4);
  assert.equal(branchStart(tree, e4), null);
  assert.ok(promoteNode(tree, c4));
  assert.deepEqual(tree.children.map(c => c.san), ["e4", "c4", "d4"]);
  assert.ok(promoteNode(tree, c4));
  assert.deepEqual(tree.children.map(c => c.san), ["c4", "e4", "d4"], "promoted to the main line");
  assert.equal(promoteNode(tree, c4), false);
});

test("branch names are saved and round-trip through PGN as a variation's opening comment", () => {
  const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const tree = createEmptyTree();
  const e4 = appendMoveToTree(tree, "root", "e4");
  appendMoveToTree(tree, e4, "e5");
  const c5 = appendMoveToTree(tree, e4, "c5");
  tree.children[0].children[1].label = "Sicilian {Defence}";
  const saved = validateInvestigation({ startFen, tree: structuredClone(tree) });
  assert.equal(saved.tree.children[0].children[1].label, "Sicilian Defence");
  const pgn = investigationToPgn({ startFen, tree: saved.tree, page: "1" });
  assert.match(pgn, /1\. e4 e5 \(\{Sicilian Defence\} 1\.\.\. c5\)/);
  const [game] = parsePgn(pgn);
  assert.equal(game.tree.children[0].children[1].label, "Sicilian Defence");
  assert.equal(game.tree.children[0].comment, "", "the name did not leak into the parent's comment");
  assert.ok(c5);
});

import { nullMoveFen } from "../src/position.mjs";
test("null move: the other side to move, no en passant, numbering kept consistent; none while in check", () => {
  assert.equal(nullMoveFen("r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3"), "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4");
  assert.equal(nullMoveFen("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2"), "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 1 2");
  assert.equal(nullMoveFen("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"), null, "White is mated/in check");
});
