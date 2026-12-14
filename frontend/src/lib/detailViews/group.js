// The Detail views panel's grouping (components/detailViews/DetailViewsTree.jsx): by kind, then sheet. Pure.
import { VIEW_KINDS } from "./ids.js";

/** [{kind, count, sheets:[{sheetNo, views:[...]}]}] in kind order, sheets and views sorted by number. */
export function groupViews(views) {
  const byKind = new Map();
  for (const v of views) {
    const kind = VIEW_KINDS.includes(v.kind) ? v.kind : "detail";
    if (!byKind.has(kind)) byKind.set(kind, new Map());
    const sheets = byKind.get(kind), sheet = v.sheet_no || v.sheet_id || "";
    if (!sheets.has(sheet)) sheets.set(sheet, []);
    sheets.get(sheet).push(v);
  }
  const cmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
  return VIEW_KINDS.filter((k) => byKind.has(k)).map((kind) => {
    const sheets = [...byKind.get(kind)].sort(([a], [b]) => cmp(a, b))
      .map(([sheetNo, list]) => ({ sheetNo, views: list.sort((a, b) => cmp(a.detail_no || "", b.detail_no || "") || cmp(a.id, b.id)) }));
    return { kind, count: sheets.reduce((n, s) => n + s.views.length, 0), sheets };
  });
}
