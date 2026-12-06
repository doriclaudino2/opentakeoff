// Overlap and merge of floor areas (lib/areaOverlap.ts). Results are always areas WITHOUT
// holes: a cutout is cut into pieces, so the total area is kept and nothing is refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { overlapWithEarlier, unionPieces, ringArea } from "../src/lib/areaOverlap.ts";

type P = [number, number];
const sq = (x0: number, y0: number, x1: number, y1: number): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const shape = (outer: P[], holes: P[][] = []) => ({ outer, holes });
const sumArea = (rings: P[][]) => rings.reduce((s, r) => s + ringArea(r), 0);
const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

test("disjoint areas: no overlap, so no result", () => {
  assert.equal(overlapWithEarlier(shape(sq(0, 0, 10, 10)), [shape(sq(20, 20, 30, 30))]), null);
});

test("a shared strip is measured and trimmed away", () => {
  // new 0..10, earlier 5..15: shared 5×10 = 50, the rest is 50
  const r = overlapWithEarlier(shape(sq(0, 0, 10, 10)), [shape(sq(5, 0, 15, 10))]);
  assert.ok(r);
  assert.ok(close(r.overlapPx, 50));
  assert.equal(r.empty, false);
  assert.equal(r.pieces.length, 1);
  assert.ok(close(sumArea(r.pieces), 50));
});

test("an earlier area that covers the new one leaves nothing", () => {
  const r = overlapWithEarlier(shape(sq(2, 2, 8, 8)), [shape(sq(0, 0, 10, 10))]);
  assert.ok(r);
  assert.equal(r.empty, true);
  assert.equal(r.pieces.length, 0);
  assert.ok(close(r.overlapPx, 36));
});

test("an earlier area inside the new one leaves a hole: it becomes several areas, total kept", () => {
  // new 0..10 (100) minus earlier 4..6 (4): the rest is 96, with no hole in any piece
  const r = overlapWithEarlier(shape(sq(0, 0, 10, 10)), [shape(sq(4, 4, 6, 6))]);
  assert.ok(r);
  assert.ok(close(r.overlapPx, 4));
  assert.equal(r.empty, false);
  assert.ok(r.pieces.length > 1);
  assert.ok(close(sumArea(r.pieces), 96));
});

test("several earlier areas are all cut away", () => {
  // new 0..10; earlier 0..4 and 6..10 leave the strip 4..6 (2 × 10 = 20)
  const r = overlapWithEarlier(shape(sq(0, 0, 10, 10)), [shape(sq(0, 0, 4, 10)), shape(sq(6, 0, 10, 10))]);
  assert.ok(r);
  assert.ok(close(r.overlapPx, 80));
  assert.ok(close(sumArea(r.pieces), 20));
});

test("a new area with a cutout keeps its total when trimmed", () => {
  // new 0..10 with its own hole 2..4 (area 96); earlier 6..8 covers 4 more → 92 left
  const r = overlapWithEarlier(shape(sq(0, 0, 10, 10), [sq(2, 2, 4, 4)]), [shape(sq(6, 6, 8, 8))]);
  assert.ok(r);
  assert.ok(close(r.overlapPx, 4));
  assert.ok(close(sumArea(r.pieces), 92));
});

test("a degenerate new ring is refused", () => {
  assert.equal(overlapWithEarlier(shape([[0, 0], [1, 1]]), [shape(sq(0, 0, 10, 10))]), null);
});

test("union of two overlapping squares is one area, overlap counted once", () => {
  const u = unionPieces([shape(sq(0, 0, 10, 10)), shape(sq(5, 5, 15, 15))]);
  assert.ok(u);
  assert.equal(u.pieces.length, 1);
  assert.ok(close(u.area, 175));   // 100 + 100 − 25
});

test("union of disjoint squares comes back as separate areas", () => {
  const u = unionPieces([shape(sq(0, 0, 10, 10)), shape(sq(20, 0, 30, 10))]);
  assert.ok(u);
  assert.equal(u.pieces.length, 2);
  assert.ok(close(u.area, 200));
});

test("union with an earlier cutout: the new area fills the hole", () => {
  // earlier 0..10 with a 4..6 hole, plus the new 0..10 square: the square fills the hole → 100
  const u = unionPieces([shape(sq(0, 0, 10, 10), [sq(4, 4, 6, 6)]), shape(sq(0, 0, 10, 10))]);
  assert.ok(u);
  assert.ok(close(u.area, 100));   // the new square fills the earlier hole, so the union is the full square
});
