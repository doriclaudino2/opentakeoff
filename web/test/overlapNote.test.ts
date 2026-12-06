// The "It's intentional" reason (shapeCommands overlapNote): it sits on origin.overlap,
// stamps nothing, and its inverse puts the previous state back in one undo step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyShapeCommand } from "../src/lib/shapeCommands.js";

const base = [{ id: "a1", measure_role: "floor_area", condition_id: "c1", origin: { method: "manual" } }];
const note = { reason: "Two crowns: one is the soffit, one the floor", overlap_sf: 75.2, ts: "2026-12-06T12:00:00Z" };

test("the reason lands on the area's origin", () => {
  const r = applyShapeCommand(base, { type: "overlapNote", id: "a1", note });
  assert.deepEqual(r.shapes[0].origin.overlap, note);
  assert.equal(r.shapes[0].origin.method, "manual");
  assert.equal(r.shapes[0].origin.reviewed, undefined);   // no review stamp
});

test("the inverse restores the previous state (no reason before)", () => {
  const r = applyShapeCommand(base, { type: "overlapNote", id: "a1", note });
  const undone = applyShapeCommand(r.shapes, r.inverse);
  assert.equal("overlap" in undone.shapes[0].origin, false);
});

test("note null removes an existing reason", () => {
  const with1 = applyShapeCommand(base, { type: "overlapNote", id: "a1", note });
  const removed = applyShapeCommand(with1.shapes, { type: "overlapNote", id: "a1", note: null });
  assert.equal("overlap" in removed.shapes[0].origin, false);
  const back = applyShapeCommand(removed.shapes, removed.inverse);
  assert.deepEqual(back.shapes[0].origin.overlap, note);
});

test("an unknown id changes nothing", () => {
  const r = applyShapeCommand(base, { type: "overlapNote", id: "nope", note });
  assert.equal(r.inverse, null);
  assert.deepEqual(r.shapes, base);
});
