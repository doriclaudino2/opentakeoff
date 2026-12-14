// Detail Views drawn on the sheet, inside the canvas stage (the element that carries the pan/zoom transform), so they
// move with the drawing on every frame. Stage px: a panel's image px plus its xOffset (pages/TakeoffCanvas.jsx).
// - a view is a dashed blue box with a small tab naming it; clicking either opens its card (Select tool only);
// - a link is a chip at the printed detail mark (3B/A853): linked → go to the view and fit it; no view yet → grey, with
//   a tooltip; not in this package → off;
// - while the View tool has its first corner, a live box follows the cursor.
// Presses on these stop at the layer: the canvas treats any left press as a click of the armed tool.
import { useEffect, useRef } from "react";
import { normSheetId, rectToStage } from "../../lib/detailViews/geom.js";
import { isStitchKey } from "../../lib/stitches.js";
import { tx } from "../../i18n/index.js";
import "../../styles/detailViews.css";
import { textWidth } from "./isolate.js";

const CHIP_H = 19;
// sized from the real text (the fonts of .dv-tab / .dv-chip in detailViews.css) + 6 px padding each side, so a label
// never spills out of its box as white text on the paper
const TAB_FONT = '600 12px "Inter Tight", system-ui, sans-serif', CHIP_FONT = '700 12px "Space Mono", ui-monospace, monospace';
const tabWidth = (label) => textWidth(label, TAB_FONT, 7.4) + 12;
const chipWidth = (label) => textWidth(label, CHIP_FONT, 8) + 12;
// views that share an edge (details drawn side by side) are drawn inset by this many SCREEN px, so they never touch
const INSET_PX = 4;
const tabText = (v) => {
  const head = [v.detail_no, v.sheet_no].filter(Boolean).join("/");
  const title = String(v.title || "").trim();
  const text = [head, title].filter(Boolean).join(" · ") || v.id;
  return text.length > 48 ? `${text.slice(0, 47)}…` : text;
};
const stopPress = (e) => { if (e.button === 0) e.stopPropagation(); };

export default function DetailViewsLayer({ dv, route, panels, stage, scale, interactive, containerRef, toStage, notify }) {
  const previewRef = useRef(null);
  const anchor = dv.anchor;

  // the live box from the first corner to the cursor (DOM-direct: no React render per move)
  useEffect(() => {
    const el = containerRef?.current, box = previewRef.current;
    if (!el || !box || !anchor) { if (box) box.style.display = "none"; return undefined; }
    const [ax, ay] = anchor.p;
    const onMove = (e) => {
      const [qx, qy] = toStage(e.clientX, e.clientY);
      box.setAttribute("x", Math.min(ax, qx)); box.setAttribute("y", Math.min(ay, qy));
      box.setAttribute("width", Math.abs(qx - ax)); box.setAttribute("height", Math.abs(qy - ay));
      box.style.display = "block";
    };
    el.addEventListener("pointermove", onMove);
    return () => { el.removeEventListener("pointermove", onMove); box.style.display = "none"; };
  }, [anchor, containerRef, toStage]);

  if (!stage?.w) return null;
  const k = 1 / (scale || 1);
  const selected = dv.card?.viewId || "";
  const follow = async (link) => {
    if (link.status === "not_in_package") return;
    const view = await dv.targetOf(link);
    if (view) route.goToView(view);
    else notify?.(tx("No view yet for {{label}}. Open {{sheet}} and box the detail with the View tool (B).", { label: link.label, sheet: link.target_sheet_no }));
  };

  return (
    <svg className="dv-layer" width={stage.w} height={stage.h} viewBox={`0 0 ${stage.w} ${stage.h}`} aria-hidden={!interactive}
      style={{ position: "absolute", top: 0, left: 0, overflow: "visible", pointerEvents: "none" }}>
      {panels.filter((p) => p.img?.w && !isStitchKey(p.key)).map((p) => {
        const key = normSheetId(p.key);
        const views = dv.views.filter((v) => normSheetId(v.sheet_id) === key);
        const links = dv.links.filter((l) => normSheetId(l.from_sheet_id) === key);
        return (
          <g key={p.key} data-dv-sheet={p.key}>
            {views.map((v) => {
              const r0 = rectToStage(v.rect, p);
              if (!r0) return null;
              const g = Math.min(INSET_PX * k, r0.w / 4, r0.h / 4);
              const r = { x: r0.x + g, y: r0.y + g, w: r0.w - 2 * g, h: r0.h - 2 * g };
              const on = v.id === selected;
              const label = tabText(v);
              const open = (e) => { e.stopPropagation(); dv.openCard(v.id, { x: e.clientX, y: e.clientY }); };
              return (
                <g key={v.id} className="dv-view" data-selected={on || undefined} data-auto={(v.source === "auto" && !v.edited) || undefined} data-view-id={v.id}>
                  <rect className="dv-rect" x={r.x} y={r.y} width={r.w} height={r.h} strokeWidth={(on ? 3 : 2) * k} strokeDasharray={`${8 * k} ${6 * k}`} />
                  {interactive && <rect className="dv-hit" x={r.x} y={r.y} width={r.w} height={r.h} strokeWidth={10 * k}
                    style={{ pointerEvents: "stroke" }} onPointerDown={stopPress} onClick={open}><title>{label}</title></rect>}
                  <g transform={`translate(${r.x},${r.y}) scale(${k})`} className="dv-tab"
                    style={{ pointerEvents: interactive ? "all" : "none" }} onPointerDown={stopPress} onClick={interactive ? open : undefined}>
                    <rect x={0} y={-CHIP_H - 2} width={tabWidth(label)} height={CHIP_H} rx={2} />
                    <text x={6} y={-7}>{label}</text>
                    <title>{tx("{{label}} — click for what is inside", { label: v.id })}</title>
                  </g>
                </g>
              );
            })}
            {links.map((l) => {
              const r = rectToStage(l.from_rect, p);
              if (!r) return null;
              const off = l.status === "not_in_package";
              const tip = l.status === "resolved" ? tx("Go to {{label}}", { label: l.label })
                : off ? tx("{{label}}: {{sheet}} is not in this package", { label: l.label, sheet: l.target_sheet_no })
                  : tx("{{label}}: no view of this detail yet", { label: l.label });
              return (
                <g key={l.id} className="dv-chip" data-status={l.status} data-link-id={l.id}
                  transform={`translate(${r.x + r.w + 3 * k},${r.y}) scale(${k})`}
                  style={{ pointerEvents: interactive && !off ? "all" : "none", cursor: off ? "default" : "pointer" }}
                  onPointerDown={stopPress} onClick={(e) => { e.stopPropagation(); follow(l); }}
                  role={interactive && !off ? "button" : undefined} aria-label={tip}>
                  <rect x={0} y={0} width={chipWidth(`${l.label}${l.status === "resolved" ? " ↗" : ""}`)} height={CHIP_H} rx={3} />
                  <text x={6} y={14}>{l.label}{l.status === "resolved" ? " ↗" : ""}</text>
                  <title>{tip}</title>
                </g>
              );
            })}
          </g>
        );
      })}
      {anchor && <path className="dv-anchor" d={`M ${anchor.p[0] - 6 * k} ${anchor.p[1]} h ${12 * k} M ${anchor.p[0]} ${anchor.p[1] - 6 * k} v ${12 * k}`} strokeWidth={2 * k} />}
      <rect ref={previewRef} className="dv-rect dv-preview" strokeWidth={2 * k} strokeDasharray={`${8 * k} ${6 * k}`} style={{ display: "none" }} />
    </svg>
  );
}
