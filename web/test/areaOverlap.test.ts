// Overlap check for a new floor area (lib/areaOverlap.ts): the shared area is measured,
// the trim is the new ring minus the earlier ones, and trims that cannot be one ring say so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { overlapWithEarlier, ringArea } from "../src/lib/areaOverlap.ts";

const sq = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][];

test("disjoint areas: no overlap, so no result", () => {
  assert.equal(overlapWithEarlier(sq(0, 0, 10, 10), [sq(20, 20, 30, 30)]), null);
});

test("a shared strip is measured and trimmed away", () => {
  // new 0..10, earlier 5..15: shared 5×10 = 50, trim leaves 50
  const r = overlapWithEarlier(sq(0, 0, 10, 10), [sq(5, 0, 15, 10)]);
  assert.ok(r);
  assert.ok(Math.abs(r.overlapPx - 50) < 1e-6);
  assert.equal(r.empty, false);
  assert.ok(r.trimmed);
  assert.ok(Math.abs(ringArea(r.trimmed) - 50) < 1e-6);
});

test("an earlier area that covers the new one leaves nothing to trim to", () => {
  const r = overlapWithEarlier(sq(2, 2, 8, 8), [sq(0, 0, 10, 10)]);
  assert.ok(r);
  assert.equal(r.empty, true);
  assert.equal(r.trimmed, null);
  assert.ok(Math.abs(r.overlapPx - 36) < 1e-6);
});

test("an earlier area inside the new one would leave a hole, so no single trim", () => {
  const r = overlapWithEarlier(sq(0, 0, 10, 10), [sq(4, 4, 6, 6)]);
  assert.ok(r);
  assert.ok(Math.abs(r.overlapPx - 4) < 1e-6);
  assert.equal(r.trimmed, null);
  assert.equal(r.empty, false);
});

test("several earlier areas are all cut away", () => {
  // new 0..10; earlier 0..4 and 6..10 leave the strip 4..6 (2 wide × 10 tall = 20)
  const r = overlapWithEarlier(sq(0, 0, 10, 10), [sq(0, 0, 4, 10), sq(6, 0, 10, 10)]);
  assert.ok(r);
  assert.ok(Math.abs(r.overlapPx - 80) < 1e-6);
  assert.ok(r.trimmed);
  assert.ok(Math.abs(ringArea(r.trimmed) - 20) < 1e-6);
});

test("a degenerate new ring is refused", () => {
  assert.equal(overlapWithEarlier([[0, 0], [1, 1]], [sq(0, 0, 10, 10)]), null);
});
