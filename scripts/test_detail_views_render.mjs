// Detail Views components render from the contract's shapes (docs/detail-views/CONTRACT.md) with a stand-in for the
// canvas state: the box layer (views, link chips by status), the View popup, the summary card (TOTAL / SUB-ITEMS tree)
// and the Detail views panel. Bundled with the frontend's own rolldown, rendered with react-dom/server; no backend.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const fe = path.join(root, "frontend");
const cache = path.join(fe, "node_modules/.cache");   // inside frontend/ so react and react-dom resolve
fs.mkdirSync(cache, { recursive: true });
const dir = fs.mkdtempSync(path.join(cache, "detail-views-"));
const entry = path.join(dir, "entry.jsx");
const comp = (f) => JSON.stringify(path.join(fe, "src/components/detailViews", f));
fs.writeFileSync(entry, `import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import DetailViewsLayer from ${comp("DetailViewsLayer.jsx")};
import DetailViewPopup from ${comp("DetailViewPopup.jsx")};
import DetailViewCard from ${comp("DetailViewCard.jsx")};
import DetailViewsTree from ${comp("DetailViewsTree.jsx")};
import { DetailViewsNavButtons } from ${comp("DetailViewsHud.jsx")};
export const render = (name, props) => renderToStaticMarkup(createElement({ DetailViewsLayer, DetailViewPopup, DetailViewCard, DetailViewsTree, DetailViewsNavButtons }[name], props));
`);
try {
  // rolldown's own CLI through node: .bin/rolldown is a shell script that Windows cannot spawn
  execFileSync(process.execPath, [path.join(fe, "node_modules/rolldown/bin/cli.mjs"), entry, "-f", "esm", "--module-types", ".css=empty", "-o", path.join(dir, "out.mjs")], { cwd: fe, stdio: "pipe" });
} catch (e) {
  console.error(String(e.stderr || e)); throw e;
}
const { render } = await import(pathToFileURL(path.join(dir, "out.mjs")).href);

const view = { id: "detailview-A853-3-kitchen-type-island-2-plan-1", sheet_id: "set.pdf#53", sheet_no: "A853", rect: [[0.4, 0.3], [0.75, 0.88]],
  title: "KITCHEN TYPE ISLAND 2 - PLAN", detail_no: "3", kind: "detail", parent_id: null, not_marked: [] };
const elev = { ...view, id: "detailview-A853-3B-kitchen-type-island-2-elevation-1-1", detail_no: "3B", title: "KITCHEN TYPE ISLAND 2 - ELEVATION 1", rect: [[0.05, 0.1], [0.3, 0.4]] };
const room = { ...view, id: "detailview-A101--great-room-1", sheet_id: "set.pdf#3", sheet_no: "A101", detail_no: "", title: "GREAT ROOM", kind: "room" };
const links = [
  { id: "lnk-1", from_sheet_id: "set.pdf#53", from_rect: [[0.48, 0.52], [0.52, 0.58]], label: "3B/A853", target_sheet_no: "A853", target_detail_no: "3B", target_view_id: elev.id, status: "resolved", source: "autolink" },
  { id: "lnk-2", from_sheet_id: "set.pdf#53", from_rect: [[0.6, 0.6], [0.62, 0.62]], label: "5/A854", target_sheet_no: "A854", target_detail_no: "5", target_view_id: null, status: "unresolved", source: "autolink" },
  { id: "lnk-3", from_sheet_id: "set.pdf#53", from_rect: [[0.7, 0.6], [0.72, 0.62]], label: "3B/A855", target_sheet_no: "A855", target_detail_no: "3B", target_view_id: null, status: "not_in_package", source: "autolink" },
];
const block = (n, ids) => ({ count: n, groups: [{ category: "Kitchen", count: n, types: [{ label: "Base cabinet", condition_id: "cnd-1", count: n, multiplier: 2, ids }] }] });
const summary = { view, total: block(3, ["U108-K-B1", "U108-K-B2", "U108-K-B3"]), own: block(1, ["U108-K-B1"]),
  // the backend's shape (contract): a sub-item's summary IS its total; its own sub-items sit beside it
  sub_items: [{ view_id: elev.id, title: elev.title, sheet_no: "A853", detail_no: "3B", via: "link", summary: block(2, ["U108-K-B2", "U108-K-B3"]), sub_items: [] }],
  not_marked: [], unresolved_links: [{ label: "3B/A855", status: "not_in_package" }] };
const noop = () => {};
const dv = (over = {}) => ({
  views: [view, elev, room], links, loaded: true, error: "", viewById: { [view.id]: view, [elev.id]: elev, [room.id]: room },
  anchor: null, draft: null, card: null, treeOpen: true, busy: false, readOnly: false, canUndo: true, canRedo: false,
  openCard: noop, closeCard: noop, setDraftField: noop, submitDraft: noop, cancelDraft: noop, undo: noop, redo: noop,
  startEditBox: noop, remove: noop, autolink: noop, setTreeOpen: noop, toggleTree: noop, targetOf: async () => null, ...over,
});
const route = { goToView: noop, back: noop, forward: noop, canBack: true, canForward: false };

// ── the layer: one dashed box per view on the panel's sheet, a chip per link, in stage px
{
  const panels = [{ key: "set.pdf#53", xOffset: 0, img: { w: 1000, h: 800 } }];
  const html = render("DetailViewsLayer", { dv: dv(), route, panels, stage: { w: 1000, h: 800 }, scale: 0.5, interactive: true, containerRef: { current: null }, toStage: () => [0, 0] });
  assert.equal((html.match(/class="dv-rect"/g) || []).length, 2, "two views on A853; the A101 view is on another sheet");
  // the rect in stage px (400,240 350×464), drawn inset by 4 SCREEN px (8 stage px at zoom 0.5) so side-by-side views
  // never touch (float noise allowed)
  assert.match(html, /x="408" y="248" width="334" height="448(\.0+\d*)?"/, "the rect in stage px, inset 4 screen px");
  assert.match(html, /stroke-dasharray="16 12"/, "dashes stay screen-sized at zoom 0.5");
  assert.match(html, /data-status="resolved"[^>]*>.*3B\/A853 ↗/s);
  assert.match(html, /data-status="unresolved"/);
  assert.match(html, /data-status="not_in_package"[^>]*style="pointer-events:none/, "a detail outside the package takes no click");
  assert.match(html, /A855 is not in this package/);
  const quiet = render("DetailViewsLayer", { dv: dv(), route, panels, stage: { w: 1000, h: 800 }, scale: 1, interactive: false, containerRef: { current: null }, toStage: () => [0, 0] });
  assert.ok(!quiet.includes("dv-hit"), "no click targets while a drawing tool is armed");
}

// ── the popup: id, title, detail number and kind; Create / Cancel / Undo / Redo / ×
{
  const draft = { mode: "create", sheetId: "set.pdf#3", rect: [[0.1, 0.1], [0.3, 0.3]], sheetNo: "A101", title: "Great Room", detailNo: "", kind: "detail",
    id: "detailview-A101--great-room-1", idEdited: false, suggesting: false, msg: "no_detail" };
  const html = render("DetailViewPopup", { dv: dv({ draft }), at: { left: 100, top: 100 } });
  assert.match(html, /value="detailview-A101--great-room-1"/);
  assert.match(html, /Type the detail number/);
  for (const b of ["Create", "Cancel", "Undo", "Redo"]) assert.ok(html.includes(`> ${b}</button>`) || html.includes(`>${b}</button>`), b);
  assert.match(html, /aria-label="Close"/);
  assert.match(html, /<button[^>]*disabled=""[^>]*title="Redo the view change"/, "nothing to redo yet");
  const edit = render("DetailViewPopup", { dv: dv({ draft: { ...draft, mode: "edit", viewId: room.id, id: room.id, msg: "edit_box" } }), at: { left: 0, top: 0 } });
  assert.match(edit, /readOnly=""|readonly=""/, "an edited view keeps its id");
  assert.match(edit, />OK<\/button>/);
}

// ── the card: title line, TOTAL tree, SUB-ITEMS, details without a view, Edit box
{
  const html = render("DetailViewCard", { dv: dv({ card: { viewId: view.id, loading: false, summary } }), route, at: { left: 0, top: 0 } });
  assert.match(html, /A853 - view 3 — kitchen type island 2 plan/);
  assert.match(html, /Total/);
  assert.match(html, /Kitchen/);
  assert.match(html, /Base cabinet/);
  assert.match(html, /U108-K-B3/);
  assert.match(html, /×2 on the estimate/, "the multiplier is reported, counts are not multiplied");
  assert.match(html, /Sub-items/);
  assert.match(html, /A853 - view 3B — kitchen type island 2 elevation 1/);
  // the linked sub-item shows its own total (regression: it read summary.total and printed "Nothing marked inside.")
  const sub = html.slice(html.indexOf("A853 - view 3B"));
  assert.ok(!sub.slice(0, 600).includes("Nothing marked inside."), "the 3B sub-item has two cabinets, not nothing");
  assert.match(html, /3B\/A855.*not in this package/s);
  assert.match(html, /Edit box/);
  assert.match(html, /Delete/);
  const ro = render("DetailViewCard", { dv: dv({ readOnly: true, card: { viewId: view.id, loading: true, summary: null } }), route, at: { left: 0, top: 0 } });
  assert.match(ro, /Reading what is inside/);
  assert.ok(!ro.includes("Edit box"), "a read-only seat reads the card, never edits");
}

// ── the panel: grouped by kind then sheet, counts, Auto-link details, link stats
{
  const html = render("DetailViewsTree", { dv: dv(), route });
  assert.match(html, /Detail views/);
  assert.match(html, /Auto-link details/);
  assert.ok(html.indexOf("Rooms") < html.indexOf("Details<"), "kind order: rooms before details");
  assert.match(html, /1 details linked · 1 without a view · 1 not in this package/);
  assert.match(html, /A101 — great room/);
  const empty = render("DetailViewsTree", { dv: dv({ views: [], links: [], viewById: {} }), route });
  assert.match(empty, /No detail views yet/);
}

// ── Back / Forward / panel buttons
{
  const html = render("DetailViewsNavButtons", { dv: dv(), route });
  assert.match(html, /aria-label="Back"/);
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="Forward"/);
  assert.match(html, /aria-pressed="true"[^>]*aria-label="Detail views"/);
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("detail views render: ok");
process.exit(0);   // pdf.js (reached through lib/stitches.js → lib/sheets.js) keeps a handle open after the bundle loads
