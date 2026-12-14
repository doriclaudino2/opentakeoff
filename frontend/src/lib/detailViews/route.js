// The canvas route's pure half (docs/detail-views/CONTRACT.md "Canvas route"):
//   /projects/:id/canvas?sheet=<sheet_id>&view=<vid>&z=<zoom>&x=<pan>&y=<pan>
// A "place" is {sheet, view?, z?, x?, y?}: z is the canvas transform's scale, x/y its pan in screen px (tfRef in
// pages/TakeoffCanvas.jsx). The React half (hooks/useCanvasRoute.js) reads and writes the URL, the Back/Forward stack
// and localStorage through these functions. No DOM here: scripts/test_canvas_route.mjs imports this file directly.
import { normSheetId } from "./geom.js";

export const ROUTE_KEYS = ["sheet", "view", "z", "x", "y"];
export const HISTORY_MAX = 50;
export const lastPlaceKey = (projectId) => `otp.canvas.last.${projectId}`;

const num = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round = (v, d) => { const k = 10 ** d; return Math.round(v * k) / k; };

/** A place from a query string (or URLSearchParams). A zoom that is not > 0 drops z/x/y together. */
export function parseCanvasQuery(search) {
  const q = search instanceof URLSearchParams ? search : new URLSearchParams(String(search ?? ""));
  const place = { sheet: q.get("sheet") || "", view: q.get("view") || "" };
  const z = num(q.get("z")), x = num(q.get("x")), y = num(q.get("y"));
  if (z != null && z > 0) Object.assign(place, { z, x: x ?? 0, y: y ?? 0 });
  return place;
}

/** A place rounded for the URL and for comparison: z to 4 decimals, x/y to whole px, the sheet's page-one form. */
export function cleanPlace(place) {
  if (!place?.sheet) return null;
  const out = { sheet: normSheetId(place.sheet) };
  if (place.view) out.view = String(place.view);
  if (num(place.z) > 0) Object.assign(out, { z: round(place.z, 4), x: Math.round(num(place.x) ?? 0), y: Math.round(num(place.y) ?? 0) });
  return out;
}

/** The query string with this place written in; every other parameter (focus, review, compare…) is kept as it was. */
export function placeToSearch(search, place) {
  const q = new URLSearchParams(search instanceof URLSearchParams ? search.toString() : String(search ?? ""));
  for (const k of ROUTE_KEYS) q.delete(k);
  const p = cleanPlace(place);
  if (p) {
    q.set("sheet", p.sheet);
    if (p.view) q.set("view", p.view);
    if (p.z) { q.set("z", String(p.z)); q.set("x", String(p.x)); q.set("y", String(p.y)); }
  }
  return q.toString();
}

/** Same sheet, view and transform (to the URL's rounding). */
export function samePlace(a, b) {
  const p = cleanPlace(a), r = cleanPlace(b);
  if (!p || !r) return !p && !r;
  return p.sheet === r.sheet && (p.view || "") === (r.view || "") && (p.z || 0) === (r.z || 0) && (p.x || 0) === (r.x || 0) && (p.y || 0) === (r.y || 0);
}

// ── Back / Forward: a browser-style stack. `idx` is the place on screen; Back moves left, Forward right; a new place
// pushed after a Back drops what was ahead of it. Immutable: every step returns a new object.
export const createHistory = () => ({ stack: [], idx: -1 });
export const canBack = (h) => h.idx > 0;
export const canForward = (h) => h.idx >= 0 && h.idx < h.stack.length - 1;
export const currentPlace = (h) => (h.idx >= 0 ? h.stack[h.idx] : null);

export function pushPlace(h, place, max = HISTORY_MAX) {
  const p = cleanPlace(place);
  if (!p) return h;
  if (samePlace(currentPlace(h), p)) return replaceCurrent(h, p);
  const stack = [...h.stack.slice(0, h.idx + 1), p];
  const drop = Math.max(0, stack.length - max);
  return { stack: stack.slice(drop), idx: stack.length - 1 - drop };
}
/** The place on screen moved (a pan, a zoom): update it without adding a step. */
export function replaceCurrent(h, place) {
  const p = cleanPlace(place);
  if (!p) return h;
  if (h.idx < 0) return { stack: [p], idx: 0 };
  const stack = h.stack.slice();
  stack[h.idx] = p;
  return { stack, idx: h.idx };
}
export const stepBack = (h) => (canBack(h) ? { stack: h.stack, idx: h.idx - 1 } : h);
export const stepForward = (h) => (canForward(h) ? { stack: h.stack, idx: h.idx + 1 } : h);

// ── last place per project (localStorage `otp.canvas.last.<pid>`); storage is passed in so tests use a plain object
export function readLastPlace(storage, projectId) {
  try { return cleanPlace(JSON.parse(storage?.getItem(lastPlaceKey(projectId)) || "null")); } catch { return null; }
}
export function writeLastPlace(storage, projectId, place) {
  const p = cleanPlace(place);
  if (!p) return;
  try { storage?.setItem(lastPlaceKey(projectId), JSON.stringify(p)); } catch { /* storage off: the URL still holds it */ }
}

/** Alt+← / Alt+→ (no Ctrl, Cmd or Shift), never while typing in a field: "back" | "forward" | "". */
export function historyKeyOf(e) {
  if (!e || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return "";
  const t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "") || t.isContentEditable)) return "";
  return e.key === "ArrowLeft" ? "back" : e.key === "ArrowRight" ? "forward" : "";
}
