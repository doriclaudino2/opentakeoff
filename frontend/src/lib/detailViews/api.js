// Detail Views HTTP client (docs/detail-views/CONTRACT.md "HTTP"): router prefix /api/projects/{pid}/detail-views.
// Every call goes through the app's one request helper (frontend/src/api.js `request`: session cookie, error detail,
// read timeout), so errors carry .status and .detail like every other call in the app.
import { request } from "../../api.js";

const enc = encodeURIComponent;
const json = (method, body) => ({ method, body: JSON.stringify(body ?? {}) });

/** The wrappers over any sender with request()'s signature (path, init) → Promise<json>. */
export function makeDetailViewsApi(send) {
  const base = (pid) => `/projects/${enc(pid)}/detail-views`;
  return {
    /** → {views, links, auto_map} */
    list: (pid) => send(base(pid)),
    /** {sheet_id, rect, title?, detail_no?, kind?, parent_id?, id?} → the created view */
    create: (pid, body) => send(base(pid), json("POST", body)),
    /** any of {rect, title, detail_no, kind, parent_id, not_marked} → the updated view (its id never changes) */
    update: (pid, vid, patch) => send(`${base(pid)}/${enc(vid)}`, json("PATCH", patch)),
    /** → {deleted: vid}; links that pointed to it become unresolved */
    remove: (pid, vid) => send(`${base(pid)}/${enc(vid)}`, { method: "DELETE" }),
    /** → {view, total, own, sub_items, not_marked, unresolved_links} */
    summary: (pid, vid) => send(`${base(pid)}/${enc(vid)}/summary`),
    /** {sheet_id, rect} → {sheet_no, detail_no, title, suggested_id, words, confidence} */
    suggest: (pid, sheetId, rect) => send(`${base(pid)}/suggest`, json("POST", { sheet_id: sheetId, rect })),
    /** {from_sheet_id, from_rect, target_sheet_no, target_detail_no, label?} → the link */
    link: (pid, body) => send(`${base(pid)}/links`, json("POST", body)),
    /** sheetIds omitted = every sheet → {created, updated, links, scanned_sheets} (idempotent) */
    autolink: (pid, sheetIds) => send(`${base(pid)}/autolink`, json("POST", sheetIds?.length ? { sheet_ids: sheetIds } : {})),
    /** Map every titled detail of the set to a view, then link the marks, in the background → the map's state */
    buildMap: (pid, force = false) => send(`${base(pid)}/build`, json("POST", force ? { force: true } : {})),
    /** → {state: never|running|linking|done|failed, sheets_done, sheets_total, views_*, links_*} */
    mapStatus: (pid) => send(`${base(pid)}/build`),
    /** → {view}, or a 404 error when no view has that sheet and detail number */
    resolve: (pid, sheetNo, detailNo) => send(`${base(pid)}/resolve?${new URLSearchParams({ sheet_no: sheetNo || "", detail_no: detailNo || "" })}`),
  };
}

export const detailViewsApi = makeDetailViewsApi((path, init) => request(path, init));
export default detailViewsApi;
