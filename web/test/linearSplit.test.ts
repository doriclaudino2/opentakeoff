// Split Segment geometry (lib/linearSplit.ts): the snap point, the pieces, and
// the rule that the pieces add up to the original length.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nearestOnLine, splitLineAt, lineLength } from "../src/lib/linearSplit.ts";

const line: [number, number][] = [[0, 0], [100, 0], [100, 50]];   // open: 100 + 50 = 150
const square: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];  // closed: 400

test("the nearest point snaps onto the line", () => {
  const hit = nearestOnLine(line, false, [30, 7]);
  assert.ok(hit);
  assert.equal(hit.seg, 0);
  assert.deepEqual(hit.point, [30, 0]);
  assert.ok(Math.abs(hit.dist - 7) < 1e-9);
});

test("a click past the end snaps to the end corner", () => {
  const hit = nearestOnLine(line, false, [-20, 0]);
  assert.deepEqual(hit?.point, [0, 0]);
});

test("an open line splits into two pieces that add up to the original length", () => {
  const hit = nearestOnLine(line, false, [30, 0])!;
  const pieces = splitLineAt(line, false, hit);
  assert.ok(pieces);
  assert.equal(pieces.length, 2);
  assert.deepEqual(pieces[0], [[0, 0], [30, 0]]);
  assert.deepEqual(pieces[1], [[30, 0], [100, 0], [100, 50]]);
  const total = pieces.reduce((n, p) => n + lineLength(p), 0);
  assert.ok(Math.abs(total - lineLength(line)) < 1e-9);
});

test("a closed line becomes one open piece of the full perimeter", () => {
  const hit = nearestOnLine(square, true, [100, 40])!;
  const pieces = splitLineAt(square, true, hit);
  assert.ok(pieces);
  assert.equal(pieces.length, 1);
  assert.deepEqual(pieces[0][0], pieces[0][pieces[0].length - 1]);
  assert.ok(Math.abs(lineLength(pieces[0]) - 400) < 1e-9);
});

test("splitting again on a piece keeps the total length", () => {
  const first = splitLineAt(line, false, nearestOnLine(line, false, [30, 0])!)!;
  const second = nearestOnLine(first[1], false, [100, 20])!;
  const more = splitLineAt(first[1], false, second)!;
  const total = [first[0], ...more].reduce((n, p) => n + lineLength(p), 0);
  assert.ok(Math.abs(total - 150) < 1e-9);
});

test("a split at a corner or at an end is refused", () => {
  assert.equal(splitLineAt(line, false, nearestOnLine(line, false, [0, 0])!), null);
  assert.equal(splitLineAt(line, false, nearestOnLine(line, false, [100, 0])!), null);
});

test("an empty or one-point line has no segment to split", () => {
  assert.equal(nearestOnLine([[5, 5]], false, [5, 5]), null);
});

import { applyShapeCommand } from "../src/lib/shapeCommands.js";

test("swap puts the pieces where the original was, and its inverse restores it in one step", () => {
  const orig = { id: "L1", created_at: "t0", measure_role: "linear", sheet_id: "p", condition_id: "c", verts_norm: [[0, 0], [1, 0]] };
  const other = { id: "X", created_at: "t1", measure_role: "count" };
  const shapes = [other, orig];
  const pieces = [
    { measure_role: "linear", sheet_id: "p", condition_id: "c", verts_norm: [[0, 0], [0.5, 0]] },
    { measure_role: "linear", sheet_id: "p", condition_id: "c", verts_norm: [[0.5, 0], [1, 0]] },
  ];
  const after = applyShapeCommand(shapes, { type: "swap", ids: ["L1"], pieces });
  assert.equal(after.shapes.length, 3);
  assert.equal(after.shapes[0].id, "X");                       // earlier shape untouched, same place
  assert.ok(after.shapes.slice(1).every((s) => s.id !== "L1"));  // original gone
  assert.equal(after.shapes[1].condition_id, "c");               // pieces keep the condition
  assert.ok(after.shapes[1].id && after.shapes[1].created_at);   // pieces are minted

  const undone = applyShapeCommand(after.shapes, after.inverse);
  assert.deepEqual(undone.shapes.map((s) => s.id), ["X", "L1"]);
  assert.deepEqual(undone.shapes[1], orig);                      // verbatim
});

import { midpointHit } from "../src/lib/linearSplit.ts";

test("a 35 LF line splits into two 17.5 LF lines", () => {
  // 35 units as one run: 20 + 15 across two segments
  const run: [number, number][] = [[0, 0], [20, 0], [20, 15]];
  const pieces = splitLineAt(run, false, midpointHit(run)!)!;
  assert.equal(pieces.length, 2);
  assert.ok(Math.abs(lineLength(pieces[0]) - 17.5) < 1e-9);
  assert.ok(Math.abs(lineLength(pieces[1]) - 17.5) < 1e-9);
});

test("the midpoint is by accumulated length, not by corner", () => {
  const run: [number, number][] = [[0, 0], [10, 0], [10, 30]];   // total 40, half at 20
  const hit = midpointHit(run)!;
  assert.equal(hit.seg, 1);
  assert.deepEqual(hit.point, [10, 10]);
});

test("a zero-length line has no midpoint", () => {
  assert.equal(midpointHit([[3, 3], [3, 3]]), null);
});
