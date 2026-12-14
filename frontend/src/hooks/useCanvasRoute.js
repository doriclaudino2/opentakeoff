// The canvas route (docs/detail-views/CONTRACT.md "Canvas route"):
//   /projects/:id/canvas?sheet=<sheet_id>&view=<vid>&z=<zoom>&x=<pan>&y=<pan>
// - opening the canvas with ?view= fits that Detail View; with ?sheet=&z= it restores that place; with no sheet it goes
//   back to the last place this browser had for the project (localStorage otp.canvas.last.<pid>);
// - the address follows the place on screen (replace, never a browser history step per pan);
// - Back / Forward walk the places visited (sheet + zoom), from buttons or Alt+← / Alt+→;
// - navigateTo({sheetId, rect?, z?, x?, y?, view?}) switches sheet and fits the rect with a margin.
// The canvas owns its transform (tfRef, written straight to the DOM); this hook only reads it and asks the canvas to
// set it through `setTransform`, once the target sheet has rendered. Pure parts: lib/detailViews/route.js.
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { fitBoxTransform } from "../lib/decisionFocus.js";
import { normSheetId, rectToBox } from "../lib/detailViews/geom.js";
import {
  canBack, canForward, cleanPlace, createHistory, currentPlace, historyKeyOf, parseCanvasQuery, placeToSearch,
  pushPlace, readLastPlace, replaceCurrent, samePlace, stepBack, stepForward, writeLastPlace,
} from "../lib/detailViews/route.js";
import { tx } from "../i18n/index.js";

const SAMPLE_MS = 600;         // how often the settled place is read back from the canvas
const RENDER_WAIT_MS = 6000;   // a sheet switch that never shows a render start applies anyway after this
const FIT = { pad: 0.08, margin: 40, maxScale: 8 };
const clampZoom = (z) => Math.max(0.02, Math.min(20, z));
const storage = () => { try { return window.localStorage; } catch { return null; } };

/**
 * @param o.projectId      the project id (route :id)
 * @param o.sheetKey       the single sheet on screen ("" in side-by-side mode: no one place to name)
 * @param o.sheetsReady    the sheet list has loaded (opening a sheet before that is refused by the canvas)
 * @param o.status         the canvas render status ("ready" once the sheet is drawn)
 * @param o.panels         the canvas panels [{key, xOffset, img:{w,h}}]
 * @param o.tfRef          the canvas transform ref {x, y, scale}
 * @param o.containerRef   the canvas container (its size frames a fit)
 * @param o.setTransform   (tf) => void, the canvas's own setter
 * @param o.openSheet      (sheetId) => boolean, opens a sheet (false: not a sheet of this project)
 * @param o.views          Detail Views [{id, sheet_id, rect}] for ?view=
 * @param o.viewsLoaded    the views list has answered (or failed): ?view= waits for it
 * @param o.notify         (message) => void
 */
export default function useCanvasRoute(o) {
  const live = useRef(o);
  live.current = o;
  const [searchParams] = useSearchParams();
  const search = searchParams.toString();
  const navigate = useNavigate();
  const location = useLocation();
  const locRef = useRef(location);
  locRef.current = location;

  const pendingRef = useRef(null);      // the navigation waiting for its sheet to render
  const histRef = useRef(createHistory());
  const lastPlaceRef = useRef(null);    // the place last recorded (URL, history, storage)
  const writtenRef = useRef(null);      // the query string this hook wrote last (its own echo is not a navigation)
  const initRef = useRef({ done: false, want: null });
  const [tick, setTick] = useState(0);  // re-render: history buttons, a new pending navigation
  const bump = () => setTick((n) => n + 1);

  const writeUrl = useCallback((place) => {
    const cur = new URLSearchParams(window.location.search).toString();
    const next = placeToSearch(cur, place);
    if (next === cur) return;
    writtenRef.current = next;
    const loc = locRef.current;
    navigate({ pathname: loc.pathname, search: next ? `?${next}` : "", hash: loc.hash }, { replace: true, state: loc.state });
  }, [navigate]);

  const record = useCallback((place, mode) => {
    const p = cleanPlace(place);
    if (!p) return;
    histRef.current = mode === "push" ? pushPlace(histRef.current, p) : replaceCurrent(histRef.current, p);
    lastPlaceRef.current = p;
    writeUrl(p);
    writeLastPlace(storage(), live.current.projectId, p);
    bump();
  }, [writeUrl]);

  // the place on screen, read back from the canvas once it has settled; a sheet change is a new step, a pan or zoom
  // updates the step in place (and drops ?view=: the view is no longer what is framed)
  const sample = useCallback(() => {
    const L = live.current;
    if (pendingRef.current || !initRef.current.done || L.status !== "ready" || !L.sheetKey) return;
    const t = L.tfRef.current;
    if (!t || !(t.scale > 0)) return;
    const cur = cleanPlace({ sheet: L.sheetKey, z: t.scale, x: t.x, y: t.y });
    const last = lastPlaceRef.current;
    if (last && samePlace({ ...last, view: "" }, cur)) return;
    record(cur, !last || last.sheet !== cur.sheet ? "push" : "replace");
  }, [record]);

  // apply the pending navigation once its sheet is on screen and drawn
  const tryApply = useCallback(() => {
    const p = pendingRef.current;
    const L = live.current;
    if (!p || !L.sheetsReady) return;
    if (normSheetId(L.sheetKey) !== p.sheetId) {
      if (p.tries >= 4) { pendingRef.current = null; if (!p.quiet) L.notify?.(tx("Could not open that sheet.")); return; }
      if (p.tries === 0 || (L.status === "ready" && Date.now() - p.openedAt > 1500)) {
        p.tries += 1; p.openedAt = Date.now(); p.needRender = true;
        if (!L.openSheet(p.sheetId)) { pendingRef.current = null; if (!p.quiet) L.notify?.(tx("That sheet is not in this project.")); }
      }
      return;
    }
    if (L.status !== "ready") { p.needRender = false; return; }
    if (p.needRender && Date.now() - p.openedAt < RENDER_WAIT_MS) return;   // the old sheet's "ready": wait for the new render
    const panel = L.panels.find((pp) => normSheetId(pp.key) === p.sheetId);
    const el = L.containerRef.current;
    if (!panel?.img?.w || !el) return;
    let tf = null;
    if (p.rect) tf = fitBoxTransform(rectToBox(p.rect), panel.img, panel.xOffset, el.clientWidth, el.clientHeight, FIT);
    else if (p.z > 0) tf = { scale: clampZoom(p.z), x: p.x ?? 0, y: p.y ?? 0 };
    pendingRef.current = null;
    if (tf) L.setTransform(tf);
    const t = tf || L.tfRef.current;
    record({ sheet: p.sheetId, view: p.view, z: t.scale, x: t.x, y: t.y }, p.mode);
  }, [record]);

  /** Go to a sheet, framing a rect (normalized [[x0,y0],[x1,y1]]) or a z/x/y transform. mode: push | replace | history. */
  const navigateTo = useCallback((target, { mode = "push", quiet = false } = {}) => {
    const sheetId = normSheetId(target?.sheetId);
    if (!sheetId) return false;
    if (mode === "push") sample();   // the place being left is recorded as it is now, not as it was 600 ms ago
    pendingRef.current = { sheetId, rect: target.rect || null, z: Number(target.z) || 0, x: Number(target.x) || 0, y: Number(target.y) || 0,
      view: target.view || "", mode, quiet, tries: 0, openedAt: Date.now(), needRender: false };
    bump();
    return true;
  }, [sample]);
  const goToView = useCallback((view, opts) => (view ? navigateTo({ sheetId: view.sheet_id, rect: view.rect, view: view.id }, opts) : false), [navigateTo]);

  const back = useCallback(() => {
    sample();
    const h = histRef.current;
    if (!canBack(h)) return;
    histRef.current = stepBack(h);
    const p = currentPlace(histRef.current);
    navigateTo({ sheetId: p.sheet, z: p.z, x: p.x, y: p.y, view: p.view }, { mode: "history" });
  }, [sample, navigateTo]);
  const forward = useCallback(() => {
    sample();
    const h = histRef.current;
    if (!canForward(h)) return;
    histRef.current = stepForward(h);
    const p = currentPlace(histRef.current);
    navigateTo({ sheetId: p.sheet, z: p.z, x: p.x, y: p.y, view: p.view }, { mode: "history" });
  }, [sample, navigateTo]);

  // every render the pending navigation gets another look (the sheet, its render status and its panel size are props)
  const panelsSig = (o.panels || []).map((p) => `${p.key}:${p.img?.w || 0}`).join("|");
  useEffect(() => { tryApply(); }, [tick, o.sheetsReady, o.sheetKey, o.status, panelsSig, tryApply]);

  // opening the canvas: ?view= (once the views have answered), else ?sheet=&z=, else the last place in this browser
  useEffect(() => {
    const init = initRef.current;
    if (init.done) return;
    if (!init.want) init.want = parseCanvasQuery(window.location.search);
    const want = init.want;
    if (want.view && !o.viewsLoaded) return;
    init.done = true;
    writtenRef.current = search;   // the address the canvas opened on is handled here, not as an in-app link below
    if (want.view) {
      const v = (o.views || []).find((x) => x.id === want.view);
      if (v) { goToView(v, { mode: "replace" }); return; }
      o.notify?.(tx("That detail view is not in this project."));
    }
    if (want.sheet && want.z) navigateTo({ sheetId: want.sheet, z: want.z, x: want.x, y: want.y }, { mode: "replace", quiet: true });
    else if (!want.sheet) {
      const last = readLastPlace(storage(), o.projectId);
      if (last) navigateTo({ sheetId: last.sheet, z: last.z, x: last.x, y: last.y }, { mode: "replace", quiet: true });
    }
    // ?sheet= alone: the canvas opens it itself (wantSheetRef); the sampler records it once drawn
  }, [o.viewsLoaded, o.views, o.projectId, goToView, navigateTo]); // eslint-disable-line react-hooks/exhaustive-deps

  // an in-app link to the canvas while it is open (the assistant's "open sheet", a summary's "go to"): follow it
  useEffect(() => {
    if (!initRef.current.done || search === writtenRef.current) return;
    const want = parseCanvasQuery(search);
    const cur = lastPlaceRef.current;
    if (want.view && want.view !== cur?.view) {
      const v = (live.current.views || []).find((x) => x.id === want.view);
      if (v) goToView(v);
      return;
    }
    if (want.sheet && (normSheetId(want.sheet) !== cur?.sheet || (want.z && !samePlace({ ...want, view: "" }, { ...cur, view: "" })))) {
      navigateTo({ sheetId: want.sheet, z: want.z, x: want.x, y: want.y });
    }
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  // the settled place, read back from the canvas; a pending navigation also gets another look here
  useEffect(() => {
    const t = setInterval(() => { tryApply(); sample(); }, SAMPLE_MS);
    return () => clearInterval(t);
  }, [tryApply, sample]);

  // Alt+← / Alt+→: Back / Forward (the browser's own history step is held back: the address only replaces)
  useEffect(() => {
    const onKey = (e) => {
      const which = historyKeyOf(e);
      if (!which) return;
      e.preventDefault();
      if (which === "back") back(); else forward();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [back, forward]);

  return {
    navigateTo, goToView, back, forward,
    canBack: canBack(histRef.current), canForward: canForward(histRef.current),
    place: lastPlaceRef.current,
  };
}
