// Area merge proposals (lib/areaMerge.ts): sanitize what is read from a file, and the swap
// that accepting one makes. A missing area means no swap, never a guess.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeAreaMerges, areaMergeSwap, type AreaMergeProposal } from "../src/lib/areaMerge.ts";

const good: AreaMergeProposal = {
  id: "amp-1", kind: "trim", sheet_id: "A1", condition_id: "c1", target_id: "a", other_ids: [],
  pieces: [{ verts_norm: [[0, 0], [0.5, 0], [0.5, 0.5]], computed: { area_sf: 10, perimeter_lf: 12 } }],
  overlap_sf: 5, rationale: "crown measured twice", proposed_at: "2026-12-06T12:00:00Z",
};
const union = (other_ids: string[]): AreaMergeProposal => ({ ...good, kind: "union", other_ids });
const shapes = [
  { id: "a", sheet_id: "A1", condition_id: "c1", measure_role: "floor_area", verts_norm: [[0, 0], [1, 0], [1, 1]], origin: { method: "manual" }, created_at: "t" },
  { id: "b", sheet_id: "A1", condition_id: "c1", measure_role: "floor_area", verts_norm: [[0, 0], [1, 0], [1, 1]], origin: { method: "manual" }, created_at: "t" },
];

test("sanitize keeps well-formed proposals and drops damaged ones", () => {
  const kept = sanitizeAreaMerges([good, { ...good, id: "bad", kind: "split" }, { ...good, id: "nopieces", pieces: [] }, null]);
  assert.deepEqual(kept.map((p) => p.id), ["amp-1"]);
  assert.deepEqual(sanitizeAreaMerges("not a list"), []);
});

test("trim: the target is swapped for its pieces, no other shape leaves", () => {
  const s = areaMergeSwap(shapes, good);
  assert.ok(s);
  assert.deepEqual(s.ids, ["a"]);
  assert.equal(s.pieces.length, 1);
  assert.equal("id" in s.pieces[0], false);          // a new id is minted on insert
  assert.equal(s.pieces[0].origin.method, "manual"); // target's origin kept
});

test("union: the target and the other areas are swapped for the pieces", () => {
  const u = union(["b"]);
  const s = areaMergeSwap(shapes, u);
  assert.ok(s);
  assert.deepEqual(s.ids, ["a", "b"]);
  assert.equal(s.pieces[0].origin.method, "manual");
});

test("a missing area means no swap at all", () => {
  assert.equal(areaMergeSwap(shapes, union(["gone"])), null);
  assert.equal(areaMergeSwap(shapes.slice(1), good), null);
});
