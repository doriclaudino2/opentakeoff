// The Detail Views windows over the canvas (the popup, the card, the tree panel), portalled to the page so the canvas's
// drawing handlers never see their clicks, and the Back / Forward / Detail views buttons that sit in the canvas's
// view-controls cluster.
import { createPortal } from "react-dom";
import { Icon } from "../../brand/icons.jsx";
import { normSheetId, rectToStage } from "../../lib/detailViews/geom.js";
import { tx } from "../../i18n/index.js";
import DetailViewCard from "./DetailViewCard.jsx";
import DetailViewPopup from "./DetailViewPopup.jsx";
import DetailViewsTree from "./DetailViewsTree.jsx";
import "../../styles/detailViews.css";

const POPUP_W = 420;

/** Where the popup first shows: beside the drawn box (right of it, else left), in page px. */
function besideRect(sheetId, rect, panels, tfRef, containerRef) {
  const panel = (panels || []).find((p) => normSheetId(p.key) === normSheetId(sheetId));
  const el = containerRef?.current, t = tfRef?.current;
  const r = panel && rect ? rectToStage(rect, panel) : null;
  if (!r || !el || !t) return { left: 120, top: 140 };
  const b = el.getBoundingClientRect();
  const right = b.left + t.x + (r.x + r.w) * t.scale + 12, leftOf = b.left + t.x + r.x * t.scale - POPUP_W - 12;
  const left = right + POPUP_W < window.innerWidth ? right : leftOf > 4 ? leftOf : Math.max(4, window.innerWidth - POPUP_W - 8);
  return { left, top: Math.max(60, b.top + t.y + r.y * t.scale) };
}

export default function DetailViewsHud({ dv, route, panels, tfRef, containerRef }) {
  if (typeof document === "undefined") return null;
  const d = dv.draft, c = dv.card;
  return createPortal(<>
    {dv.treeOpen && <DetailViewsTree dv={dv} route={route} />}
    {d && <DetailViewPopup key={`${d.mode}|${d.viewId || ""}|${JSON.stringify(d.rect)}`} dv={dv} at={besideRect(d.sheetId, d.rect, panels, tfRef, containerRef)} />}
    {c && <DetailViewCard key={c.viewId} dv={dv} route={route} at={c.pos ? { left: c.pos.x + 16, top: c.pos.y - 24 } : { left: 340, top: 120 }} />}
  </>, document.body);
}

/** Back, Forward and the Detail views panel toggle, for the canvas's view-controls cluster (className cv-corner-btn). */
export function DetailViewsNavButtons({ dv, route }) {
  return <>
    <button type="button" className="cv-corner-btn" onClick={route.back} disabled={!route.canBack}
      aria-label={tx("Back")} title={tx("Back to the previous place (Alt+←)")}><Icon name="chevronLeft" size={16} /></button>
    <button type="button" className="cv-corner-btn" onClick={route.forward} disabled={!route.canForward}
      aria-label={tx("Forward")} title={tx("Forward (Alt+→)")}><Icon name="chevronRight" size={16} /></button>
    <button type="button" className="cv-corner-btn" onClick={dv.toggleTree} aria-pressed={dv.treeOpen}
      aria-label={tx("Detail views")} title={tx("Detail views — every boxed detail, and Auto-link details")}><Icon name="list" size={16} /></button>
  </>;
}
