// Detail Views on the canvas: the project's views and links (GET /detail-views), the "View" tool's two-click box, the
// create / edit popup, the summary card, the tree panel and a session Undo / Redo. The canvas calls `clickAt` from its
// tool dispatch and renders components/detailViews/*; everything else lives here. Contract: docs/detail-views/CONTRACT.md.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { detailViewsApi as dvApi } from "../lib/detailViews/api.js";
import { normRect, normSheetId, rectScreenSize, stageToNorm } from "../lib/detailViews/geom.js";
import { normalizeDetailNo, parseViewId, previewViewId, viewIdProblem } from "../lib/detailViews/ids.js";
import { afterRedo, afterUndo, beforeOf, emptyStacks, opFor, recordStep } from "../lib/detailViews/undo.js";
import { isStitchKey } from "../lib/stitches.js";
import { tx } from "../i18n/index.js";

export const DETAIL_VIEW_TOOL = "detailview";
const MIN_BOX_PX = 8;   // a box smaller than this on screen is a slip, not a view

/**
 * @param o.projectId
 * @param o.tool / o.setTool   the canvas tool state ("detailview" arms the box)
 * @param o.notify             (message, opts?) => void — the canvas's one-line message
 * @param o.readOnly           a read-only seat: views show, nothing is drawn or changed
 */
export default function useDetailViews({ projectId, tool, setTool, notify, readOnly }) {
  const [data, setData] = useState({ views: [], links: [], loaded: false, error: "" });
  const [autoMap, setAutoMap] = useState(null);    // the automatic detail map's state (GET /build)
  const [anchor, setAnchor] = useState(null);      // first corner {p:[sx,sy] stage px, panelKey}
  const [draft, setDraft] = useState(null);        // the popup (create or edit)
  const [card, setCard] = useState(null);          // {viewId, loading, summary, error}
  const [treeOpen, setTreeOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);   // the view whose box is being drawn again
  const [stacks, setStacks] = useState(emptyStacks);
  const [busy, setBusy] = useState(false);
  const pid = projectId;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const say = (m, opts) => notifyRef.current?.(m, opts);

  const refresh = useCallback(async () => {
    try {
      const r = await dvApi.list(pid);
      setData({ views: r?.views || [], links: r?.links || [], loaded: true, error: "" });
      if (r?.auto_map) setAutoMap(r.auto_map);
    } catch (e) {
      // a backend without the endpoints (404) is not an error to show: the layer simply has nothing to draw
      setData((d) => ({ ...d, loaded: true, error: e?.status === 404 ? "" : String(e?.message || e) }));
    }
  }, [pid]);
  useEffect(() => { setData({ views: [], links: [], loaded: false, error: "" }); setCard(null); setDraft(null); setStacks(emptyStacks()); refresh(); }, [refresh]);

  // leaving the tool drops a half-drawn box and an Edit box in progress
  useEffect(() => { if (tool !== DETAIL_VIEW_TOOL) { setAnchor(null); setEditTarget(null); } }, [tool]);

  const viewById = useMemo(() => Object.fromEntries(data.views.map((v) => [v.id, v])), [data.views]);
  const existingIds = useMemo(() => data.views.map((v) => v.id), [data.views]);

  /** Open a view's card (`at`: the screen point it was clicked at, where the card first shows). */
  const openCard = useCallback((vid, at = null) => {
    if (!vid) { setCard(null); return; }
    setCard((c) => ({ viewId: vid, loading: true, summary: c?.viewId === vid ? c.summary : null, error: "", pos: at || c?.pos || null }));
    dvApi.summary(pid, vid)
      .then((summary) => setCard((c) => (c?.viewId === vid ? { ...c, loading: false, summary } : c)))
      .catch((e) => setCard((c) => (c?.viewId === vid ? { ...c, loading: false, error: String(e?.message || e) } : c)));
  }, [pid]);
  const reloadCard = () => { if (card?.viewId) openCard(card.viewId); };

  /** The tool's click (stage px) on a panel {key, xOffset, img}. scale = the canvas zoom (for the size check). */
  const clickAt = (p, panel, scale = 1) => {
    if (readOnly || !panel?.img?.w) return;
    if (isStitchKey(panel.key)) { say(tx("A detail view goes on one sheet: open the sheet on its own first.")); return; }
    if (!anchor) { setAnchor({ p, panelKey: panel.key }); return; }
    setAnchor(null);
    if (anchor.panelKey !== panel.key) { say(tx("Both corners go on the same sheet. Click two opposite corners of the detail.")); return; }
    const rect = normRect(stageToNorm(anchor.p, panel), stageToNorm(p, panel));
    const size = rect ? rectScreenSize(rect, panel, scale) : { w: 0, h: 0 };
    if (!rect || size.w < MIN_BOX_PX || size.h < MIN_BOX_PX) { say(tx("That box is too small. Click two opposite corners of the detail.")); return; }
    const target = editTarget && viewById[editTarget];
    setEditTarget(null);
    setTool("select");
    if (target) {
      if (normSheetId(target.sheet_id) !== normSheetId(panel.key)) { say(tx("Draw the new box on the view's own sheet.")); return; }
      setDraft({ mode: "edit", viewId: target.id, sheetId: target.sheet_id, rect, id: target.id, title: target.title || "", detailNo: target.detail_no || "",
        kind: target.kind || "detail", sheetNo: target.sheet_no || "", msg: "edit_box" });
      return;
    }
    const sheetId = panel.key;
    const fresh = { mode: "create", sheetId, rect, sheetNo: "", title: "", detailNo: "", kind: "detail", idEdited: false, suggesting: true, msg: "" };
    fresh.id = previewViewId({ sheetId, detailNo: "", title: "" }, existingIds);
    setDraft(fresh);
    dvApi.suggest(pid, sheetId, rect).then((s) => setDraft((d) => {
      if (!d || d.rect !== rect) return d;
      const next = { ...d, suggesting: false, sheetNo: s?.sheet_no || "", title: d.title || s?.title || "", detailNo: d.detailNo || s?.detail_no || "", confidence: s?.confidence };
      if (!d.idEdited) next.id = s?.suggested_id || previewViewId({ sheetNo: next.sheetNo, sheetId, detailNo: next.detailNo, title: next.title }, existingIds);
      next.msg = !s?.title ? "no_title" : !s?.detail_no ? "no_detail" : "suggested";
      return next;
    })).catch(() => setDraft((d) => (d && d.rect === rect ? { ...d, suggesting: false, msg: "suggest_failed" } : d)));
  };

  /** A popup field changed: title / detail number recompute the id preview until the person types the id themselves. */
  const setDraftField = (field, value) => setDraft((d) => {
    if (!d) return d;
    const next = { ...d, [field]: value, msg: d.msg === "suggested" || d.msg === "edit_box" ? d.msg : "" };
    if (d.mode !== "create") return next;
    if (field === "id") {
      next.idEdited = true;
      const parsed = parseViewId(value);
      if (parsed) next.detailNo = parsed.detailNo;   // the detail number typed into the id is the view's detail number
    } else if (!d.idEdited && (field === "title" || field === "detailNo")) {
      next.id = previewViewId({ sheetNo: next.sheetNo, sheetId: next.sheetId, detailNo: next.detailNo, title: next.title }, existingIds);
    }
    return next;
  });

  const runOp = (op) => (op.op === "create" ? dvApi.create(pid, op.body)
    : op.op === "update" ? dvApi.update(pid, op.id, op.body) : dvApi.remove(pid, op.id));

  /** The popup's Create (new view) or OK (edit). */
  const submitDraft = async () => {
    const d = draft;
    if (!d || busy) return;
    const detail = normalizeDetailNo(d.detailNo);
    if (detail === null) { setDraft({ ...d, msg: "bad_detail" }); return; }
    setBusy(true);
    try {
      if (d.mode === "create") {
        const problem = d.idEdited ? viewIdProblem(d.id.trim(), existingIds) : "";
        if (problem) { setDraft({ ...d, msg: problem }); return; }
        const body = { sheet_id: d.sheetId, rect: d.rect, kind: d.kind || "detail" };
        if (d.title.trim()) body.title = d.title.trim();
        if (detail) body.detail_no = detail;
        if (d.idEdited) body.id = d.id.trim();
        const view = await dvApi.create(pid, body);
        setStacks((s) => recordStep(s, { kind: "create", view }));
        setDraft(null);
        await refresh();
        say(tx("Detail view {{id}} created.", { id: view?.id || "" }));
        if (view?.id) openCard(view.id);
      } else {
        const view = viewById[d.viewId];
        const patch = { rect: d.rect };
        if ((d.title || "") !== (view?.title || "")) patch.title = d.title.trim();
        if ((detail || "") !== (view?.detail_no || "")) patch.detail_no = detail || null;
        if ((d.kind || "detail") !== (view?.kind || "detail")) patch.kind = d.kind;
        const before = beforeOf(view, patch);
        await dvApi.update(pid, d.viewId, patch);
        setStacks((s) => recordStep(s, { kind: "update", id: d.viewId, before, after: patch }));
        setDraft(null);
        await refresh();
        say(tx("Detail view {{id}} updated.", { id: d.viewId }));
        openCard(d.viewId);
      }
    } catch (e) {
      setDraft((cur) => (cur ? { ...cur, msg: "server", error: String(e?.message || e) } : cur));
    } finally { setBusy(false); }
  };

  const remove = async (vid) => {
    const view = viewById[vid];
    if (!view || readOnly) return;
    if (!window.confirm(tx("Delete the detail view {{id}}? Details that point to it stay, and show as not linked yet.", { id: vid }))) return;
    try {
      await dvApi.remove(pid, vid);
      setStacks((s) => recordStep(s, { kind: "delete", view }));
      setCard((c) => (c?.viewId === vid ? null : c));
      await refresh();
      say(tx("Detail view {{id}} deleted.", { id: vid }));
    } catch (e) { say(tx("Could not delete the view: {{message}}", { message: String(e?.message || e) })); }
  };

  const step = async (direction) => {
    const list = direction === "undo" ? stacks.undo : stacks.redo;
    const last = list.at(-1);
    if (!last || busy) return;
    setBusy(true);
    try {
      await runOp(opFor(last, direction));
      setStacks((s) => (direction === "undo" ? afterUndo(s) : afterRedo(s)));
      await refresh();
      reloadCard();
    } catch (e) { say(tx("Could not change the view: {{message}}", { message: String(e?.message || e) })); }
    finally { setBusy(false); }
  };

  /** The card's Edit box: arm the tool; the next two clicks draw the view's new box, then the popup confirms it. */
  const startEditBox = (vid) => {
    if (readOnly || !viewById[vid]) return;
    setCard(null);
    setEditTarget(vid);
    setTool(DETAIL_VIEW_TOOL);
    say(tx("Click two opposite corners of the new box for {{id}}.", { id: vid }));
  };
  const autolink = async () => {
    if (busy || readOnly) return;
    setBusy(true);
    try {
      const r = await dvApi.autolink(pid);
      await refresh();
      say(tx("Auto-link read {{sheets}} sheets: {{created}} new links, {{updated}} updated.",
        { sheets: Array.isArray(r?.scanned_sheets) ? r.scanned_sheets.length : (r?.scanned_sheets ?? 0), created: r?.created ?? 0, updated: r?.updated ?? 0 }));
    } catch (e) { say(tx("Auto-link failed: {{message}}", { message: String(e?.message || e) })); }
    finally { setBusy(false); }
  };

  // while the map runs in the background: its progress every 2 s, the views every few seconds, all of them at the end
  const mapRunning = autoMap?.state === "running" || autoMap?.state === "linking";
  useEffect(() => {
    if (!mapRunning) return undefined;
    let n = 0;
    const timer = setInterval(async () => {
      n += 1;
      try {
        const s = await dvApi.mapStatus(pid);
        setAutoMap(s);
        if (s?.state === "done" || s?.state === "failed" || n % 3 === 0) refresh();
      } catch { /* keep polling: the server may be busy reading */ }
    }, 2000);
    return () => clearInterval(timer);
  }, [mapRunning, pid, refresh]);
  const mapAll = async (force = false) => {
    if (busy || readOnly || mapRunning) return;
    try {
      setAutoMap(await dvApi.buildMap(pid, force));
      say(tx("Mapping every detail of the set in the background."));
    } catch (e) { say(tx("Detail map failed: {{message}}", { message: String(e?.message || e) })); }
  };

  /** A link's target view: by id when the list has it, else the server's resolve (a view drawn since the last read). */
  const targetOf = async (link) => {
    if (link?.target_view_id && viewById[link.target_view_id]) return viewById[link.target_view_id];
    try {
      const r = await dvApi.resolve(pid, link.target_sheet_no, link.target_detail_no);
      if (r?.view) { refresh(); return r.view; }
    } catch { /* 404: no view yet */ }
    return null;
  };

  return {
    ...data, autoMap, mapRunning, mapAll, viewById, anchor, draft, card, treeOpen, editTarget, busy, readOnly: !!readOnly,
    canUndo: stacks.undo.length > 0, canRedo: stacks.redo.length > 0,
    armed: tool === DETAIL_VIEW_TOOL,
    refresh, clickAt, setDraftField, submitDraft, cancelDraft: () => setDraft(null),
    openCard, closeCard: () => setCard(null), moveCard: (pos) => setCard((c) => (c ? { ...c, pos } : c)),
    setTreeOpen, toggleTree: () => setTreeOpen((v) => !v),
    remove, undo: () => step("undo"), redo: () => step("redo"), startEditBox, autolink, targetOf,
  };
}
