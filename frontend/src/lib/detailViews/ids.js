// Detail Views: the client-side id preview (docs/detail-views/CONTRACT.md "Id rule"). The server builds the real id and
// is authoritative; this module only shows the person what the id will look like while they type, and checks an id
// they typed by hand before it is sent.
//
//   detailview-<sheet_no>-<detail_no>-<slug(title)>-<n>
//
// Pure functions, no DOM, no i18n: the Node suite (scripts/test_detail_views_ids.mjs) imports this file directly.

export const VIEW_ID_PREFIX = "detailview-";
/** The contract's regex: sheet number (or p<page>), detail number (may be empty), slug, increment. */
export const VIEW_ID_RE = /^detailview-([A-Z]{1,3}\d{1,4}[A-Z]?|p\d+)-([0-9]{0,2}[A-Za-z]?)-([a-z0-9][a-z0-9-]*?)-(\d+)$/;
export const VIEW_KINDS = ["building", "floor", "unit", "room", "assembly", "detail"];
const SHEET_NO_RE = /^[A-Z]{1,3}\d{1,4}[A-Z]?$/;
const DETAIL_NO_RE = /^[0-9]{0,2}[A-Za-z]?$/;
const SLUG_MAX = 60;

/** lowercase, runs of [a-z0-9] joined by "-", at most 60 characters, never a trailing "-". */
export function slugify(title) {
  const runs = String(title ?? "").toLowerCase().match(/[a-z0-9]+/g) || [];
  return runs.join("-").slice(0, SLUG_MAX).replace(/-+$/, "");
}

/** The page number a sheet id names: "file.pdf#53" → 53, "file.pdf" → 1. */
export function pageOfSheetId(sheetId) {
  const m = /#(\d+)$/.exec(String(sheetId ?? ""));
  return m ? Math.max(1, parseInt(m[1], 10)) : 1;
}

/** "A-853", "a853 " → "A853"; anything that is not a sheet number after cleaning → "". */
export function normalizeSheetNo(sheetNo) {
  const s = String(sheetNo ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return SHEET_NO_RE.test(s) ? s : "";
}

/** The detail number as the id carries it ("3", "3B", ""), or null when it cannot be one. */
export function normalizeDetailNo(detailNo) {
  const s = String(detailNo ?? "").trim().replace(/\s+/g, "");
  return DETAIL_NO_RE.test(s) ? s : null;
}

/** The sheet segment of an id: the sheet number, else p<page> from the sheet id. */
export function sheetSegment(sheetNo, sheetId) {
  return normalizeSheetNo(sheetNo) || `p${pageOfSheetId(sheetId)}`;
}

/** The id without its increment: detailview-<sheet>-<detail>-<slug>. An empty title gives the slug "view". */
export function viewIdStem({ sheetNo, sheetId, detailNo, title }) {
  const detail = normalizeDetailNo(detailNo) ?? "";
  return `${VIEW_ID_PREFIX}${sheetSegment(sheetNo, sheetId)}-${detail}-${slugify(title) || "view"}`;
}

/** The id the server would build: the first increment n ≥ 1 not already taken by an id in `existingIds`. */
export function previewViewId(fields, existingIds = []) {
  const stem = viewIdStem(fields);
  const taken = new Set(existingIds);
  let n = 1;
  while (taken.has(`${stem}-${n}`)) n += 1;
  return `${stem}-${n}`;
}

export const isViewId = (id) => VIEW_ID_RE.test(String(id ?? ""));

/** {sheetNo, detailNo, slug, n} from a valid id, else null. sheetNo is "" when the id uses p<page>. */
export function parseViewId(id) {
  const m = VIEW_ID_RE.exec(String(id ?? ""));
  if (!m) return null;
  return { sheetNo: m[1].startsWith("p") ? "" : m[1], page: m[1].startsWith("p") ? parseInt(m[1].slice(1), 10) : null,
    detailNo: m[2], slug: m[3], n: parseInt(m[4], 10) };
}

/**
 * What is wrong with an id typed by hand, as a code the UI turns into words, or "" when it is fine:
 * "empty" · "prefix" (does not start with detailview-) · "no_increment" (missing the -<n> at the end) · "format" · "taken".
 */
export function viewIdProblem(id, existingIds = []) {
  const s = String(id ?? "").trim();
  if (!s) return "empty";
  if (!s.startsWith(VIEW_ID_PREFIX)) return "prefix";
  if (!VIEW_ID_RE.test(s)) return /-\d+$/.test(s) ? "format" : "no_increment";
  if (existingIds.includes(s)) return "taken";
  return "";
}

/** The title line a view shows on its card and in lists: "A853 - view 3 — kitchen type island 2 plan". */
export function viewLabel(view) {
  if (!view) return "";
  const sheet = view.sheet_no || (view.sheet_id ? `p${pageOfSheetId(view.sheet_id)}` : "");
  const detail = view.detail_no ? ` - view ${view.detail_no}` : "";
  const title = String(view.title || "").trim().toLowerCase().replace(/\s+-\s+/g, " ").replace(/\s+/g, " ");
  return `${sheet}${detail}${title ? ` — ${title}` : ""}`.trim() || String(view.id || "");
}
