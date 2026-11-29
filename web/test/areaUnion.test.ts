// Union Areas (lib/areaUnion.ts): overlaps count once, shared edges vanish,
// exterior perimeter only, and disjoint areas are refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { unionAreaRings } from "../src/lib/areaUnion.ts";

const sq = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][];

test("two overlapping squares give one area, overlap counted once", () => {
  const u = unionAreaRings([sq(0, 0, 10, 10), sq(5, 5, 15, 15)]);
  assert.ok(u);
  assert.ok(Math.abs(u.area - 175) < 1e-6);        // 100 + 100 − 25
  assert.equal(u.holes.length, 0);
});

test("the perimeter follows the exterior boundary; the shared edge is gone", () => {
  const u = unionAreaRings([sq(0, 0, 10, 10), sq(5, 5, 15, 15)]);
  assert.ok(u);
  assert.ok(Math.abs(u.perim - 60) < 1e-6);        // L-shape outline
});

test("two squares that share an edge become one rectangle", () => {
  const u = unionAreaRings([sq(0, 0, 10, 10), sq(10, 0, 20, 10)]);
  assert.ok(u);
  assert.ok(Math.abs(u.area - 200) < 1e-6);
  assert.ok(Math.abs(u.perim - 60) < 1e-6);        // 20 × 10 rectangle
});

test("disjoint areas are refused: they would not be one measurement", () => {
  assert.equal(unionAreaRings([sq(0, 0, 10, 10), sq(50, 50, 60, 60)]), null);
});

test("fewer than two areas, or a degenerate ring, gives nothing", () => {
  assert.equal(unionAreaRings([sq(0, 0, 10, 10)]), null);
  assert.equal(unionAreaRings([sq(0, 0, 10, 10), [[0, 0], [5, 5]]]), null);
});
