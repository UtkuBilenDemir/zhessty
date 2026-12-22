import { test } from "node:test";
import { strict as assert } from "node:assert";
import { colorFromModifiers, engineArrowStyle, userArrowShape } from "../src/markview.mjs";

const center = sq => ({ x: (sq.charCodeAt(0) - 97 + 0.5) * 10, y: (8 - Number(sq[1]) + 0.5) * 10 });

test("straight arrows have a start and an end; knight jumps bend at the long leg", () => {
  assert.equal(userArrowShape("e2", "e4", center, 10).points.length, 2);
  const knight = userArrowShape("g1", "f3", center, 10).points;
  assert.equal(knight.length, 3);
  assert.deepEqual(knight[1], [65, 55], "goes up to g3 first, then across to f3");
  const sideways = userArrowShape("b1", "d2", center, 10).points;
  assert.deepEqual(sideways[1], [35, 75], "two files first, then one rank");
});

test("the arrow head ends just before the target centre", () => {
  const { head } = userArrowShape("e2", "e4", center, 10);
  const tip = head.split(" ")[0].split(",").map(Number);
  assert.deepEqual(tip, [45, 45.6]);
});

test("modifier colours: Ctrl or Cmd red, Alt blue, both yellow, otherwise the palette", () => {
  assert.equal(colorFromModifiers({}, "G"), "G");
  assert.equal(colorFromModifiers({ ctrlKey: true }, "G"), "R");
  assert.equal(colorFromModifiers({ metaKey: true }, "G"), "R");
  assert.equal(colorFromModifiers({ altKey: true }, "G"), "B");
  assert.equal(colorFromModifiers({ metaKey: true, altKey: true }, "G"), "Y");
});

test("engine arrows are dashed outlines unless filled is chosen", () => {
  assert.ok(engineArrowStyle("#123", 0.4)["stroke-dasharray"]);
  assert.deepEqual(engineArrowStyle("#123", 0.4, "filled"), { fill: "#123", "fill-opacity": "0.40" });
});
