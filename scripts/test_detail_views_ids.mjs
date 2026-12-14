// Detail Views, the client's pure half: the id preview against the contract's id rule (docs/detail-views/CONTRACT.md),
// the geometry in the canvas frame, the session undo ops, the tree grouping and the HTTP wrappers' paths and methods.
// Run: node scripts/test_detail_views_ids.mjs   (or node --test scripts/test_detail_views_ids.mjs)
import assert from "node:assert/strict";
import {
  VIEW_ID_RE, isViewId, normalizeDetailNo, normalizeSheetNo, pageOfSheetId, parseViewId, previewViewId, sheetSegment,
  slugify, viewIdProblem, viewIdStem, viewLabel,
} from "../frontend/src/lib/detailViews/ids.js";
import { normRect, normSheetId, pointInRect, rectCenter, rectScreenSize, rectToBox, rectToStage, sameSheet, stageToNorm } from "../frontend/src/lib/detailViews/geom.js";
import { afterRedo, afterUndo, beforeOf, emptyStacks, opFor, recordStep, viewCreateBody } from "../frontend/src/lib/detailViews/undo.js";
import { groupViews } from "../frontend/src/lib/detailViews/group.js";

// ── slug: lowercase [a-z0-9] runs joined by "-", ≤ 60 chars, no trailing "-"
assert.equal(slugify("KITCHEN TYPE ISLAND 2 - PLAN"), "kitchen-type-island-2-plan");
assert.equal(slugify("  Great Room  "), "great-room");
assert.equal(slugify("Wall @ 3/8\" o.c."), "wall-3-8-o-c");
assert.equal(slugify(""), "");
assert.equal(slugify(null), "");
const long = slugify("A ".repeat(40) + "VERY LONG TITLE");
assert.ok(long.length <= 60 && !long.endsWith("-"), long);

// ── sheet segment: sheet number, else p<page> from the sheet id
assert.equal(pageOfSheetId("file.pdf#53"), 53);
assert.equal(pageOfSheetId("file.pdf"), 1);
assert.equal(normalizeSheetNo("a-853 "), "A853");
assert.equal(normalizeSheetNo("FP1.1"), "FP11");
assert.equal(normalizeSheetNo("COVER"), "");
assert.equal(sheetSegment("", "file.pdf#7"), "p7");
assert.equal(sheetSegment("A101", "file.pdf#7"), "A101");

// ── detail numbers: up to two digits and a letter, may be empty
assert.equal(normalizeDetailNo("3B"), "3B");
assert.equal(normalizeDetailNo(" 12 "), "12");
assert.equal(normalizeDetailNo(""), "");
assert.equal(normalizeDetailNo("123"), null);
assert.equal(normalizeDetailNo("3BB"), null);

// ── the id: the contract's examples, and the increment is the first free n
assert.equal(viewIdStem({ sheetNo: "A853", detailNo: "3", title: "KITCHEN TYPE ISLAND 2 - PLAN" }), "detailview-A853-3-kitchen-type-island-2-plan");
assert.equal(previewViewId({ sheetNo: "A853", detailNo: "3", title: "KITCHEN TYPE ISLAND 2 - PLAN" }), "detailview-A853-3-kitchen-type-island-2-plan-1");
assert.equal(previewViewId({ sheetNo: "A101", detailNo: "", title: "Great Room" }), "detailview-A101--great-room-1", "missing detail number → empty segment");
assert.equal(previewViewId({ sheetNo: "", sheetId: "set.pdf#12", detailNo: "4", title: "Base" }), "detailview-p12-4-base-1", "missing sheet number → p<page>");
assert.equal(previewViewId({ sheetNo: "A101", detailNo: "", title: "Great Room" }, ["detailview-A101--great-room-1", "detailview-A101--great-room-2"]),
  "detailview-A101--great-room-3");
assert.equal(previewViewId({ sheetNo: "A101", detailNo: "2", title: "" }), "detailview-A101-2-view-1", "no title → a valid slug");
for (const id of ["detailview-A853-3-kitchen-type-island-2-plan-1", "detailview-A853-3B-kitchen-type-island-2-elevation-1-1",
  "detailview-A101--great-room-1", "detailview-p12-4-base-1"]) assert.ok(VIEW_ID_RE.test(id), id);
// every preview the rule builds passes the contract regex
for (const f of [{ sheetNo: "AB12C", detailNo: "12A", title: "x" }, { sheetNo: "", sheetId: "a.pdf", detailNo: "", title: "!!!" }]) {
  assert.ok(isViewId(previewViewId(f)), previewViewId(f));
}

// ── parse and check a typed id
assert.deepEqual(parseViewId("detailview-A853-3B-kitchen-elevation-2"), { sheetNo: "A853", page: null, detailNo: "3B", slug: "kitchen-elevation", n: 2 });
assert.deepEqual(parseViewId("detailview-p7--great-room-1"), { sheetNo: "", page: 7, detailNo: "", slug: "great-room", n: 1 });
assert.equal(parseViewId("detailview-A101-great-room"), null);
assert.equal(viewIdProblem(""), "empty");
assert.equal(viewIdProblem("view-A101-3-x-1"), "prefix");
assert.equal(viewIdProblem("detailview-A101--great-room"), "no_increment", "the reference viewer's form without -<n>");
assert.equal(viewIdProblem("detailview-A101-333-great-room-1"), "format");
assert.equal(viewIdProblem("detailview-A101--great-room-1", ["detailview-A101--great-room-1"]), "taken");
assert.equal(viewIdProblem("detailview-A101-3-great-room-1"), "");

// ── the card's title line
assert.equal(viewLabel({ sheet_no: "A853", detail_no: "3", title: "KITCHEN TYPE ISLAND 2 - PLAN" }), "A853 - view 3 — kitchen type island 2 plan");
assert.equal(viewLabel({ sheet_no: "A101", detail_no: "", title: "Great Room" }), "A101 — great room");
assert.equal(viewLabel({ sheet_id: "x.pdf#4", id: "detailview-p4--view-1" }), "p4");
assert.equal(viewLabel({ id: "detailview-p4--view-1" }), "detailview-p4--view-1");

// ── geometry in the canvas frame
assert.equal(normSheetId("a.pdf#1"), "a.pdf");
assert.equal(normSheetId("a.pdf#2"), "a.pdf#2");
assert.ok(sameSheet("a.pdf", "a.pdf#1"));
assert.ok(!sameSheet("a.pdf", "a.pdf#2"));
assert.deepEqual(normRect([0.75, 0.88], [0.4, 0.3]), [[0.4, 0.3], [0.75, 0.88]], "corners in any order");
assert.deepEqual(normRect([-0.2, 0.5], [0.5, 1.4]), [[0, 0.5], [0.5, 1]], "clamped to the sheet");
assert.equal(normRect([0.3, 0.3], [0.3, 0.6]), null, "zero width");
const panel = { key: "b.pdf#2", xOffset: 1000, img: { w: 2000, h: 1000 } };
assert.deepEqual(stageToNorm([1500, 250], panel), [0.25, 0.25]);
assert.deepEqual(rectToStage([[0.25, 0.25], [0.75, 0.5]], panel), { x: 1500, y: 250, w: 1000, h: 250 });
assert.deepEqual(rectScreenSize([[0, 0], [0.01, 0.01]], panel, 0.5), { w: 10, h: 5 });
assert.deepEqual(rectToBox([[0.1, 0.2], [0.3, 0.4]]), [0.1, 0.2, 0.3, 0.4]);
assert.deepEqual(rectCenter([[0.2, 0.2], [0.4, 0.6]]), [0.30000000000000004, 0.4]);
assert.ok(pointInRect([0.5, 0.5], [[0.4, 0.4], [0.6, 0.6]]));
assert.ok(!pointInRect([0.7, 0.5], [[0.4, 0.4], [0.6, 0.6]]));

// ── session undo / redo: each step's opposite server change
const view = { id: "detailview-A101--great-room-1", sheet_id: "a.pdf#3", rect: [[0.1, 0.1], [0.2, 0.2]], title: "GREAT ROOM", detail_no: "", kind: "room", parent_id: null, created_at: "x" };
assert.deepEqual(viewCreateBody(view), { id: view.id, sheet_id: "a.pdf#3", rect: view.rect, title: "GREAT ROOM", kind: "room" }, "server fields only, empties dropped");
assert.deepEqual(opFor({ kind: "create", view }, "undo"), { op: "delete", id: view.id });
assert.equal(opFor({ kind: "create", view }, "redo").op, "create");
assert.equal(opFor({ kind: "create", view }, "redo").body.id, view.id, "redo recreates the same id, so links resolve again");
assert.equal(opFor({ kind: "delete", view }, "undo").op, "create");
assert.deepEqual(opFor({ kind: "delete", view }, "redo"), { op: "delete", id: view.id });
const upd = { kind: "update", id: view.id, before: beforeOf(view, { rect: [[0, 0], [1, 1]], title: "X" }), after: { rect: [[0, 0], [1, 1]], title: "X" } };
assert.deepEqual(upd.before, { rect: view.rect, title: "GREAT ROOM" });
assert.deepEqual(opFor(upd, "undo"), { op: "update", id: view.id, body: upd.before });
assert.deepEqual(opFor(upd, "redo"), { op: "update", id: view.id, body: upd.after });
let st = recordStep(emptyStacks(), { kind: "create", view });
st = recordStep(st, upd);
assert.equal(st.undo.length, 2);
st = afterUndo(st);
assert.deepEqual([st.undo.length, st.redo.length], [1, 1]);
st = afterRedo(st);
assert.deepEqual([st.undo.length, st.redo.length], [2, 0]);
st = afterUndo(st);
st = recordStep(st, { kind: "delete", view });
assert.equal(st.redo.length, 0, "a new change clears redo");

// ── the panel's grouping: kind order, sheets and details in number order
const g = groupViews([
  { id: "v3", kind: "detail", sheet_no: "A853", detail_no: "3B" },
  { id: "v1", kind: "room", sheet_no: "A101", detail_no: "" },
  { id: "v2", kind: "detail", sheet_no: "A853", detail_no: "3" },
  { id: "v4", kind: "detail", sheet_no: "A10", detail_no: "1" },
  { id: "v5", kind: "nonsense", sheet_no: "A10", detail_no: "12" },
]);
assert.deepEqual(g.map((x) => [x.kind, x.count]), [["room", 1], ["detail", 4]]);
assert.deepEqual(g[1].sheets.map((s) => s.sheetNo), ["A10", "A853"]);
assert.deepEqual(g[1].sheets[0].views.map((v) => v.id), ["v4", "v5"]);
assert.deepEqual(g[1].sheets[1].views.map((v) => v.id), ["v2", "v3"]);

// ── HTTP wrappers: every contract endpoint, through the app's request helper (fetch stubbed)
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined });
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
};
const { detailViewsApi: api } = await import("../frontend/src/lib/detailViews/api.js");
const pid = "p 1";
await api.list(pid);
await api.create(pid, { sheet_id: "a.pdf#3", rect: view.rect });
await api.update(pid, "detailview-A101--great-room-1", { title: "X" });
await api.remove(pid, "detailview-A101--great-room-1");
await api.summary(pid, "detailview-A101--great-room-1");
await api.suggest(pid, "a.pdf#3", view.rect);
await api.link(pid, { from_sheet_id: "a.pdf#3", from_rect: view.rect, target_sheet_no: "A853", target_detail_no: "3B" });
await api.autolink(pid);
await api.autolink(pid, ["a.pdf#3"]);
await api.resolve(pid, "A853", "3B");
const base = "/api/projects/p%201/detail-views";
assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [
  `GET ${base}`, `POST ${base}`, `PATCH ${base}/detailview-A101--great-room-1`, `DELETE ${base}/detailview-A101--great-room-1`,
  `GET ${base}/detailview-A101--great-room-1/summary`, `POST ${base}/suggest`, `POST ${base}/links`, `POST ${base}/autolink`, `POST ${base}/autolink`,
  `GET ${base}/resolve?sheet_no=A853&detail_no=3B`,
]);
assert.deepEqual(calls[5].body, { sheet_id: "a.pdf#3", rect: view.rect });
assert.deepEqual(calls[7].body, {}, "autolink with no sheets = every sheet");
assert.deepEqual(calls[8].body, { sheet_ids: ["a.pdf#3"] });
// a 404 (backend without the endpoints) surfaces as an error with its status, so the layer can stay quiet
globalThis.fetch = async () => new Response(JSON.stringify({ detail: "Not Found" }), { status: 404, headers: { "Content-Type": "application/json" } });
const err = await api.list(pid).then(() => null, (e) => e);
assert.equal(err.status, 404);

console.log("detail views ids, geometry, undo, grouping, api: ok");
