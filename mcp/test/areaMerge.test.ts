// propose_area_merge (Session.proposeAreaMerge): a trim or union of floor areas is held as a
// pending proposal; no shape changes until the estimator accepts; undo_last takes it back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Session } from "../src/session.ts";

const PLAN = fileURLToPath(new URL("../../demo/sample-plan.pdf", import.meta.url));
const KEY = "sample-plan.pdf";
const SQ = (x: number, y: number, w = 100): [number, number][] => [[x, y], [x + w, y], [x + w, y + w], [x, y + w]];

async function scaled() {
  const s = new Session();
  await s.loadPlan(PLAN);
  s.setScale(KEY, { upp: 1 / 36 });
  return s;
}
const journalOf = (s: Session) => (s as any).journal as { op: string }[];

test("trim: a pending proposal with pieces; the shapes do not change", async () => {
  const s = await scaled();
  const a = s.measurePolygon(KEY, SQ(0, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const b = s.measurePolygon(KEY, SQ(50, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const before = JSON.stringify(s.shapes);
  const r = s.proposeAreaMerge({ kind: "trim", target: a, others: [b], rationale: "crown measured twice" });
  assert.equal(r.kind, "trim");
  assert.ok(r.pieces >= 1);
  assert.equal(s.areaMergeProposals.length, 1);
  assert.equal(JSON.stringify(s.shapes), before);   // nothing changed yet
  assert.ok(journalOf(s).some((e) => e.op === "area_merge_proposal"));
});

test("union: the pieces cover the target and the other area together", async () => {
  const s = await scaled();
  const a = s.measurePolygon(KEY, SQ(0, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const b = s.measurePolygon(KEY, SQ(50, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const r = s.proposeAreaMerge({ kind: "union", target: a, others: [b], rationale: "same room, two traces" });
  assert.equal(r.kind, "union");
  assert.equal(r.pieces, 1);
  assert.ok(r.overlap_sf > 0);
});

test("a target with no overlap cannot be trimmed", async () => {
  const s = await scaled();
  const a = s.measurePolygon(KEY, SQ(0, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const b = s.measurePolygon(KEY, SQ(400, 400), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  assert.throws(() => s.proposeAreaMerge({ kind: "trim", target: a, others: [b], rationale: "x" }), /does not overlap/);
});

test("another condition is refused", async () => {
  const s = await scaled();
  const a = s.measurePolygon(KEY, SQ(0, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const b = s.measurePolygon(KEY, SQ(50, 0), { condition: "RB-1", role: "floor_area" }).shape_id!;
  assert.throws(() => s.proposeAreaMerge({ kind: "union", target: a, others: [b], rationale: "x" }), /same condition/);
});

test("rationale is required", async () => {
  const s = await scaled();
  const a = s.measurePolygon(KEY, SQ(0, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const b = s.measurePolygon(KEY, SQ(50, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  assert.throws(() => s.proposeAreaMerge({ kind: "union", target: a, others: [b], rationale: "  " }), /rationale is required/);
});

test("a second proposal on the same target replaces the first; undo_last restores the first", async () => {
  const s = await scaled();
  const a = s.measurePolygon(KEY, SQ(0, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const b = s.measurePolygon(KEY, SQ(50, 0), { condition: "CPT-1", role: "floor_area" }).shape_id!;
  const first = s.proposeAreaMerge({ kind: "trim", target: a, others: [b], rationale: "first" });
  const second = s.proposeAreaMerge({ kind: "union", target: a, others: [b], rationale: "second" });
  assert.equal(second.replaced_proposal_id, first.proposal_id);
  assert.equal(s.areaMergeProposals.length, 1);
  s.undoLast(1);
  assert.equal(s.areaMergeProposals[0].id, first.proposal_id);
  s.undoLast(1);
  assert.equal(s.areaMergeProposals.length, 0);
});
