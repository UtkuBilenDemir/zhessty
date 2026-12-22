import { test } from "node:test";
import { strict as assert } from "node:assert";
import { Chess } from "chess.js";
import {
  collectPositions, createEvalCache, fenKey, gradeNodes, moverLoss, nextNeeded, orderEntries,
  terminalScore, verdictForLoss,
} from "../src/grading.mjs";
import { createEmptyTree, appendMoveToTree } from "../src/position.mjs";

const start = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";

test("verdict thresholds follow the Vizier scale", () => {
  assert.equal(verdictForLoss(0, true), "Top");
  assert.equal(verdictForLoss(15, false), "Strong");
  assert.equal(verdictForLoss(16, false), "Good");
  assert.equal(verdictForLoss(49, false), "Good");
  assert.equal(verdictForLoss(50, false), "Subpar");
  assert.equal(verdictForLoss(100, false), "Error");
  assert.equal(verdictForLoss(299, false), "Error");
  assert.equal(verdictForLoss(300, false), "Blunder");
  assert.equal(verdictForLoss(null, false), "Unrated");
});

test("loss is measured from the mover's side and clamped", () => {
  assert.equal(moverLoss("w", 50, -20), 70);
  assert.equal(moverLoss("b", -50, 20), 70);
  assert.equal(moverLoss("w", -10, 40), 0);        // improving on the engine's estimate is no loss
  assert.equal(moverLoss("w", 100000, -100000), 100000);
});

test("a mating move scores as a decisive win for the mover", () => {
  assert.equal(terminalScore(new Chess("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1")), 100000);
  assert.equal(terminalScore(new Chess("7K/6q1/6k1/8/8/8/8/8 w - - 0 1")), -100000);
  assert.equal(terminalScore(new Chess("7k/5Q2/8/6K1/8/8/8/8 b - - 0 1")), 0);
  assert.equal(terminalScore(new Chess(start)), null);
});

function sampleTree() {
  const tree = createEmptyTree();
  const e4 = appendMoveToTree(tree, "root", "e4");
  appendMoveToTree(tree, e4, "Ke7");
  const e3 = appendMoveToTree(tree, "root", "e3");
  return { tree, e4, e3 };
}

test("positions are collected for every move, path first", () => {
  const { tree, e3 } = sampleTree();
  const entries = collectPositions(start, tree);
  assert.deepEqual(entries.map(e => e.uci), ["e2e4", "e8e7", "e2e3"]);
  assert.equal(entries[1].mover, "b");
  assert.deepEqual(orderEntries(entries, [e3]).map(e => e.san), ["e3", "e4", "Ke7"]);
});

test("nothing is graded until real evaluations exist", () => {
  const { tree } = sampleTree();
  const entries = collectPositions(start, tree);
  const cache = createEvalCache();
  assert.equal(gradeNodes(entries, cache).size, 0);
  assert.deepEqual(nextNeeded(entries, cache), { fen: entries[0].parentFen, depth: 18 });
});

test("grades come from parent best move and child evaluation; close calls are rechecked deeper", () => {
  const { tree, e4, e3 } = sampleTree();
  const entries = collectPositions(start, tree);
  const cache = createEvalCache();
  const e4Pos = entries.find(e => e.nodeId === e4);
  const e3Pos = entries.find(e => e.nodeId === e3);
  cache.set(e4Pos.parentFen, { cp: 100, bestUci: "e2e4", bestSan: "e4", depth: 18, searched: 18 });
  cache.set(e4Pos.childFen, { cp: 100, bestUci: "e8e7", bestSan: "Ke7", depth: 18, searched: 18 });
  cache.set(e3Pos.childFen, { cp: 60, bestUci: "e8e7", bestSan: "Ke7", depth: 18, searched: 18 });
  const ke7 = entries.find(e => e.san === "Ke7");
  cache.set(ke7.childFen, { cp: 100, bestUci: "e4e5", bestSan: "e5", depth: 18, searched: 18 });
  const grades = gradeNodes(entries, cache);
  assert.equal(grades.get(e4).verdict, "Top");
  assert.equal(grades.get(e3).verdict, "Good");             // 100 - 60 = 40 cp lost
});

test("a 40 centipawn loss is Good and queues a deeper check", () => {
  const { tree, e3 } = sampleTree();
  const entries = collectPositions(start, tree);
  const cache = createEvalCache();
  const e3Pos = entries.find(e => e.nodeId === e3);
  const e4Pos = entries.find(e => e.san === "e4");
  const ke7 = entries.find(e => e.san === "Ke7");
  cache.set(e3Pos.parentFen, { cp: 100, bestUci: "e2e4", bestSan: "e4", depth: 18, searched: 18 });
  cache.set(e3Pos.childFen, { cp: 60, bestUci: "e8e7", bestSan: "Ke7", depth: 18, searched: 18 });
  cache.set(e4Pos.childFen, { cp: 100, bestUci: "e8e7", bestSan: "Ke7", depth: 18, searched: 18 });
  cache.set(ke7.childFen, { cp: 100, bestUci: "e4e5", bestSan: "e5", depth: 18, searched: 18 });
  const grades = gradeNodes(entries, cache);
  assert.deepEqual([grades.get(e3).verdict, grades.get(e3).loss, grades.get(e3).bestSan], ["Good", 40, "e4"]);
  const need = nextNeeded(entries, cache);
  assert.equal(need.depth, 24);
  assert.ok([e3Pos.parentFen, e3Pos.childFen].includes(need.fen));
});

test("the cache keeps the deepest result and persists", () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const cache = createEvalCache(storage);
  cache.set(`${start}`, { cp: 1, bestUci: "e2e4", searched: 24 });
  cache.set(`${start}`, { cp: 2, bestUci: "e2e3", searched: 18 });
  assert.equal(cache.get(start).cp, 1);
  assert.equal(fenKey("4k3/8/8/8/8/8/4P3/4K3 w - - 5 9"), "4k3/8/8/8/8/8/4P3/4K3 w - -");
  assert.equal(cache.get("4k3/8/8/8/8/8/4P3/4K3 w - - 5 9").cp, 1);
});

import { bookDisagreement } from "../src/grading.mjs";
test("book symbols that the engine contradicts are flagged; risk symbols and agreement are not", () => {
  const g = (verdict, loss = 0) => ({ verdict, loss, bestSan: "Nf3" });
  assert.equal(bookDisagreement([1], g("Top")), null);
  assert.equal(bookDisagreement([1], g("Good", 40)), null);
  assert.match(bookDisagreement([1], g("Error", 180)).text, /Marked !, but the engine grades it Error \(180 cp lost; top choice Nf3\)/);
  assert.equal(bookDisagreement([3], g("Blunder", 100000)).kind, "overrated");
  assert.match(bookDisagreement([4], g("Top")).text, /Marked \?\?, but the engine grades it Top \(its first choice\)/);
  assert.equal(bookDisagreement([2], g("Subpar", 60)), null);
  assert.equal(bookDisagreement([5], g("Blunder", 400)), null, "!? is about risk");
  assert.equal(bookDisagreement([6], g("Top")), null, "?! is about risk");
  assert.equal(bookDisagreement([1], null), null);
});
