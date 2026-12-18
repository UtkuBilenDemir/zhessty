import { test } from "node:test";
import { strict as assert } from "node:assert";
import { arrowPolygon, arrowSpecs } from "../src/arrows.mjs";

test("width and colour show strength; opacity is constant so pieces stay visible", () => {
  const lines = new Map([
    [1, { evalCp: 60, mate: null, uci: ["e2e4"] }],
    [2, { evalCp: 55, mate: null, uci: ["d2d4"] }],
    [3, { evalCp: -300, mate: null, uci: ["g1f3"] }],
  ]);
  const [a, b, c] = arrowSpecs(lines, "w");
  assert.equal(a.weight, 1);
  assert.ok(a.width > b.width && b.width > c.width);
  assert.equal(new Set([a.opacity, b.opacity, c.opacity]).size, 1);
  assert.ok(a.opacity <= 0.45);
  assert.deepEqual([a.verdict, b.verdict, c.verdict], ["Top", "Strong", "Blunder"]);
  assert.deepEqual([a.color, c.color], ["#23643a", "#991b1b"]);   // Vizier Top and Blunder
  assert.deepEqual([a.from, a.to], ["e2", "e4"]);
});

test("strength is judged from the side to move", () => {
  const lines = new Map([
    [1, { evalCp: -80, mate: null, uci: ["e7e5"] }],
    [2, { evalCp: 100, mate: null, uci: ["c7c5"] }],
  ]);
  const [best, other] = arrowSpecs(lines, "b");
  assert.equal(best.weight, 1);
  assert.ok(other.weight < 0.5);
  assert.equal(other.verdict, "Error");
});

test("lines without a first move are skipped", () => {
  assert.deepEqual(arrowSpecs(new Map([[1, { evalCp: 0, mate: null, uci: [] }]]), "w"), []);
});

test("the arrow shape never changes: only the shaft width does", () => {
  const parse = s => s.split(" ").map(p => p.split(",").map(Number));
  const thin = parse(arrowPolygon(0, 0, 200, 0, 8, 50));
  const wide = parse(arrowPolygon(0, 0, 200, 0, 13, 50));
  // Points 2,3,4 are the head (base-left, tip, base-right): identical for every width.
  assert.deepEqual(thin.slice(2, 5), wide.slice(2, 5));
  const shaft = pts => Math.abs(pts[0][1] - pts[6][1]);
  assert.ok(shaft(wide) > shaft(thin));
  assert.ok(Math.max(...thin.map(p => p[0])) < 200);
  assert.equal(arrowPolygon(5, 5, 5, 5, 6, 50), "");
});
