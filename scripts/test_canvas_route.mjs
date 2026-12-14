// The canvas route's pure half (frontend/src/lib/detailViews/route.js): ?sheet=&view=&z=&x=&y= read and written without
// touching other parameters, the Back / Forward stack, the last place per project, and the Alt+arrow keys.
// Run: node scripts/test_canvas_route.mjs   (or node --test scripts/test_canvas_route.mjs)
import assert from "node:assert/strict";
import {
  HISTORY_MAX, canBack, canForward, cleanPlace, createHistory, currentPlace, historyKeyOf, lastPlaceKey, parseCanvasQuery,
  placeToSearch, pushPlace, readLastPlace, replaceCurrent, samePlace, stepBack, stepForward, writeLastPlace,
} from "../frontend/src/lib/detailViews/route.js";

// ── reading the query
assert.deepEqual(parseCanvasQuery("?sheet=set.pdf%2353&view=detailview-A853-3-x-1&z=1.5&x=-120&y=40"),
  { sheet: "set.pdf#53", view: "detailview-A853-3-x-1", z: 1.5, x: -120, y: 40 });
assert.deepEqual(parseCanvasQuery("sheet=a.pdf"), { sheet: "a.pdf", view: "" });
assert.deepEqual(parseCanvasQuery("sheet=a.pdf&z=0&x=5&y=5"), { sheet: "a.pdf", view: "" }, "a zoom that is not > 0 drops the transform");
assert.deepEqual(parseCanvasQuery("sheet=a.pdf&z=abc"), { sheet: "a.pdf", view: "" });
assert.deepEqual(parseCanvasQuery("z=2"), { sheet: "", view: "", z: 2, x: 0, y: 0 });
assert.deepEqual(parseCanvasQuery(new URLSearchParams("sheet=b.pdf#2")), { sheet: "b.pdf#2", view: "" });

// ── writing it: rounded, page one in its canvas form, other parameters kept
assert.deepEqual(cleanPlace({ sheet: "a.pdf#1", z: 1.234567, x: 10.6, y: -3.2 }), { sheet: "a.pdf", z: 1.2346, x: 11, y: -3 });
assert.equal(cleanPlace({ sheet: "" }), null);
assert.equal(placeToSearch("focus=abc&review=1&sheet=old.pdf&z=3", { sheet: "a.pdf#4", z: 0.5, x: 1, y: 2 }),
  "focus=abc&review=1&sheet=a.pdf%234&z=0.5&x=1&y=2");
assert.equal(placeToSearch("sheet=a.pdf&view=v&z=1&x=0&y=0&compare=1", { sheet: "a.pdf" }), "compare=1&sheet=a.pdf", "no transform → no z/x/y, no stale view");
assert.equal(placeToSearch("ai_takeoff=1", null), "ai_takeoff=1");
assert.deepEqual(parseCanvasQuery(placeToSearch("", { sheet: "set.pdf#53", view: "detailview-A853-3-x-1", z: 2, x: 3, y: 4 })),
  { sheet: "set.pdf#53", view: "detailview-A853-3-x-1", z: 2, x: 3, y: 4 }, "round trip");

// ── comparing places
assert.ok(samePlace({ sheet: "a.pdf#1", z: 1.00001, x: 3.2, y: 4 }, { sheet: "a.pdf", z: 1, x: 3, y: 4 }));
assert.ok(!samePlace({ sheet: "a.pdf", z: 1, x: 3, y: 4 }, { sheet: "a.pdf", z: 1, x: 30, y: 4 }));
assert.ok(!samePlace({ sheet: "a.pdf", view: "v" }, { sheet: "a.pdf" }));
assert.ok(samePlace(null, null));

// ── Back / Forward
let h = createHistory();
assert.ok(!canBack(h) && !canForward(h));
h = pushPlace(h, { sheet: "a.pdf", z: 1, x: 0, y: 0 });
h = pushPlace(h, { sheet: "b.pdf#2", z: 2, x: 10, y: 10 });
h = replaceCurrent(h, { sheet: "b.pdf#2", z: 3, x: 5, y: 5 });   // a zoom on b updates the step, adds none
h = pushPlace(h, { sheet: "c.pdf", view: "v1", z: 1, x: 0, y: 0 });
assert.equal(h.stack.length, 3);
assert.ok(canBack(h) && !canForward(h));
h = stepBack(h);
assert.deepEqual(currentPlace(h), { sheet: "b.pdf#2", z: 3, x: 5, y: 5 });
assert.ok(canForward(h));
h = stepForward(h);
assert.equal(currentPlace(h).view, "v1");
h = stepBack(stepBack(h));
assert.equal(currentPlace(h).sheet, "a.pdf");
assert.equal(stepBack(h), h, "no step before the first");
h = pushPlace(h, { sheet: "d.pdf", z: 1, x: 0, y: 0 });
assert.deepEqual(h.stack.map((p) => p.sheet), ["a.pdf", "d.pdf"], "a new place after Back drops what was ahead");
assert.ok(!canForward(h));
assert.equal(pushPlace(h, { sheet: "d.pdf", z: 1, x: 0, y: 0 }).stack.length, 2, "the same place twice is one step");
assert.equal(pushPlace(h, { sheet: "" }), h);
let big = createHistory();
for (let i = 0; i < HISTORY_MAX + 7; i++) big = pushPlace(big, { sheet: `s${i}.pdf` });
assert.equal(big.stack.length, HISTORY_MAX);
assert.equal(currentPlace(big).sheet, `s${HISTORY_MAX + 6}.pdf`);
assert.equal(big.stack[0].sheet, "s7.pdf", "the oldest steps go first");
assert.deepEqual(replaceCurrent(createHistory(), { sheet: "a.pdf" }), { stack: [{ sheet: "a.pdf" }], idx: 0 });

// ── last place per project
const mem = new Map();
const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
assert.equal(lastPlaceKey("p1"), "otp.canvas.last.p1");
assert.equal(readLastPlace(storage, "p1"), null);
writeLastPlace(storage, "p1", { sheet: "a.pdf#2", z: 1.5, x: 10.4, y: 2 });
assert.deepEqual(readLastPlace(storage, "p1"), { sheet: "a.pdf#2", z: 1.5, x: 10, y: 2 });
assert.equal(readLastPlace(storage, "p2"), null, "per project");
mem.set("otp.canvas.last.p3", "{not json");
assert.equal(readLastPlace(storage, "p3"), null);
writeLastPlace({ setItem: () => { throw new Error("quota"); } }, "p1", { sheet: "a.pdf" });   // never throws
assert.equal(readLastPlace(null, "p1"), null);

// ── Alt+← / Alt+→
const key = (o) => ({ key: "ArrowLeft", altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, target: { tagName: "DIV" }, ...o });
assert.equal(historyKeyOf(key()), "back");
assert.equal(historyKeyOf(key({ key: "ArrowRight" })), "forward");
assert.equal(historyKeyOf(key({ altKey: false })), "");
assert.equal(historyKeyOf(key({ shiftKey: true })), "");
assert.equal(historyKeyOf(key({ ctrlKey: true })), "");
assert.equal(historyKeyOf(key({ target: { tagName: "INPUT" } })), "", "never while typing");
assert.equal(historyKeyOf(key({ target: { tagName: "DIV", isContentEditable: true } })), "");
assert.equal(historyKeyOf(key({ key: "ArrowUp" })), "");

console.log("canvas route: ok");
