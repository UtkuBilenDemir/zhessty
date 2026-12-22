import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { Chess } from "chess.js";
import { buildOpeningIndex, lookupOpening, openingAlong } from "../src/openings.mjs";

const tsv = ["a", "b", "c", "d", "e"].map(l => readFileSync(new URL(`../data/openings/${l}.tsv`, import.meta.url), "utf8"));
const index = buildOpeningIndex(tsv);
const fensOf = moves => { const g = new Chess(); return moves.split(" ").map(m => { g.move(m); return g.fen(); }); };

test("the whole Lichess list indexes, thousands of positions", () => {
  assert.ok(Object.keys(index).length > 3000);
});

test("names a line by its deepest known position", () => {
  const along = openingAlong(index, fensOf("e4 e5 Nf3 Nc6 Bb5 Nf6"));
  assert.equal(along.eco, "C65");
  assert.match(along.name, /^Ruy Lopez: Berlin Defense/);
});

test("transpositions get the same name", () => {
  const a = fensOf("d4 Nf6 c4 e6 Nc3 Bb4").at(-1);
  const b = fensOf("c4 e6 Nc3 Nf6 d4 Bb4").at(-1);
  assert.equal(lookupOpening(index, a).name, lookupOpening(index, b).name);
  assert.match(lookupOpening(index, a).name, /Nimzo-Indian/);
});

test("a diagram without castling rights is still named (castling and en passant are ignored if needed)", () => {
  const fen = fensOf("e4 c5 Nf3").at(-1).split(" ");
  fen[2] = "-";
  assert.match(lookupOpening(index, fen.join(" ")).name, /^Sicilian Defense/);
});

test("after the book ends, the last name carries on; unknown starts have none", () => {
  const along = openingAlong(index, fensOf("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 h3 h6"));
  assert.match(along.name, /^Sicilian Defense: Najdorf Variation/);
  assert.equal(lookupOpening(index, "8/8/8/8/8/8/4k3/4K3 w - - 0 1"), null);
});
