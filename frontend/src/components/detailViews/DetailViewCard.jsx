// A Detail View's card: what is inside the box, computed by the server (GET /detail-views/{vid}/summary), never typed.
// TOTAL is the unique union of the view's own takeoffs and every sub-item; SUB-ITEMS lists each child view and each
// linked view (a detail mark inside this box) with its own tree. ASCII tree like the Company Brain viewer:
// category → type → physical ids, with counts. Draggable by its header; Go to, Edit box, Delete.
import { useState } from "react";
import { Icon } from "../../brand/icons.jsx";
import { viewLabel } from "../../lib/detailViews/ids.js";
import { normSheetId } from "../../lib/detailViews/geom.js";
import { tx } from "../../i18n/index.js";
import useDragPos from "./useDragPos.js";
import { isolateFromCanvas } from "./isolate.js";

function Node({ label, count, note, children, cls = "", open = true }) {
  return (
    <details className={`dv-tn ${cls}`} open={open}>
      <summary><span className="dv-tn-name">{label}</span>{count != null && <span className="dv-tn-ct">{count}</span>}{note && <span className="dv-tn-note">{note}</span>}</summary>
      {children && <div className="dv-tn-body">{children}</div>}
    </details>
  );
}

/** category → type → ids, from a {count, groups:[{category, count, types:[{label, count, multiplier, ids}]}]} block. */
function Groups({ block }) {
  const groups = block?.groups || [];
  if (!groups.length) return <p className="dv-muted">{tx("Nothing marked inside.")}</p>;
  return groups.map((g) => (
    <Node key={g.category} label={g.category} count={g.count}>
      {(g.types || []).map((t) => (
        <Node key={`${t.condition_id || ""}|${t.label}`} label={t.label || tx("(no tag)")} count={t.count} open={false}
          note={t.multiplier && t.multiplier !== 1 ? tx("×{{n}} on the estimate", { n: t.multiplier }) : ""}>
          {(t.ids || []).map((id) => <div key={id} className="dv-mk dv-mono">{id}</div>)}
        </Node>
      ))}
    </Node>
  ));
}

function SubItems({ items, onGo, depth = 0 }) {
  return items.map((s) => {
    const name = viewLabel({ sheet_no: s.sheet_no, detail_no: s.detail_no, title: s.title, id: s.view_id });
    // contract: a sub-item's `summary` IS its total ({count, groups}); its own sub-items sit beside it in `sub_items`
    const total = s.summary?.groups ? s.summary : s.summary?.total;
    const kids = s.sub_items || s.summary?.sub_items || [];
    return (
      <Node key={`${s.via}|${s.view_id}`} cls="dv-sub" open={depth === 0}
        label={<button type="button" className="dv-link" onClick={(e) => { e.preventDefault(); onGo(s.view_id); }} title={tx("Go to {{label}}", { label: s.view_id })}>{name}</button>}
        count={total?.count ?? null} note={s.via === "link" ? tx("linked") : tx("inside")}>
        <Groups block={total} />
        {kids.length > 0 && depth < 5 && <>
          <div className="dv-sec">{tx("Sub-items")}</div>
          <SubItems items={kids} onGo={onGo} depth={depth + 1} />
        </>}
      </Node>
    );
  });
}

export default function DetailViewCard({ dv, route, at }) {
  const c = dv.card;
  const { ref, pos, handle } = useDragPos(at);
  const [min, setMin] = useState(false);
  if (!c) return null;
  const view = dv.viewById[c.viewId] || c.summary?.view || { id: c.viewId };
  const s = c.summary;
  const subs = s?.sub_items || [];
  const go = (vid) => { const v = dv.viewById[vid]; if (v) route.goToView(v); };
  // "Go to" only takes you somewhere when the view is on another sheet than the one on screen
  const elsewhere = !!view.rect && normSheetId(view.sheet_id) !== normSheetId(route.place?.sheet || "");
  return (
    <div ref={ref} className="dv-win dv-card" data-min={min || undefined} role="dialog" aria-label={viewLabel(view)} style={{ left: pos.left, top: pos.top }}
      {...isolateFromCanvas} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") dv.closeCard(); }}>
      <div className="dv-win-head" {...handle} onDoubleClick={() => setMin((m) => !m)}>
        <b className="dv-card-title" title={view.id}>{viewLabel(view)}</b>
        {min && s && <span className="dv-head-ct">{s.total?.count ?? 0}</span>}
        <button type="button" className="ot-icon-btn dv-head-btn" aria-label={min ? tx("Expand") : tx("Minimize")} title={min ? tx("Expand") : tx("Minimize")}
          aria-expanded={!min} onClick={() => setMin((m) => !m)}><span aria-hidden="true" className="dv-min-glyph">{min ? "▢" : "–"}</span></button>
        <button type="button" className="ot-icon-btn dv-head-btn" aria-label={tx("Close")} title={tx("Close")} onClick={dv.closeCard}><Icon name="close" size={13} /></button>
      </div>
      {!min && <>
      <div className="dv-win-body dv-tree">
        <div className="dv-id dv-mono">{view.id}</div>
        {c.loading && !s && <p className="dv-muted" role="status">{tx("Reading what is inside…")}</p>}
        {c.error && <p className="dv-msg-warn" role="alert">{c.error}</p>}
        {s && <>
          <div className="dv-sec">{tx("Total")} <span className="dv-tn-ct">{s.total?.count ?? 0}</span></div>
          <Groups block={s.total} />
          {subs.length > 0 && <>
            <div className="dv-sec">{tx("Sub-items")}</div>
            <SubItems items={subs} onGo={go} />
          </>}
          {(s.unresolved_links || []).length > 0 && <>
            <div className="dv-sec">{tx("Details without a view")}</div>
            {s.unresolved_links.map((u, i) => (
              <div key={`${u.label}|${i}`} className="dv-mk"><span className="dv-mono">{u.label}</span>{" "}
                <span className="dv-muted">{u.status === "not_in_package" ? tx("not in this package") : tx("no view yet")}</span></div>
            ))}
          </>}
          {(s.not_marked || []).length > 0 && <>
            <div className="dv-sec">{tx("Not marked")}</div>
            {s.not_marked.map((n, i) => <div key={i} className="dv-mk">{typeof n === "string" ? n : (n?.label || n?.id || JSON.stringify(n))}</div>)}
          </>}
        </>}
      </div>
      <div className="dv-actions dv-win-foot">
        {elsewhere && <button type="button" className="ot-btn ot-btn-sm" onClick={() => route.goToView(view)}><Icon name="fit" size={13} /> {tx("Go to")}</button>}
        {!dv.readOnly && <button type="button" className="ot-btn ot-btn-sm" onClick={() => dv.startEditBox(view.id)} disabled={!dv.viewById[view.id]}>
          <Icon name="edit" size={13} /> {tx("Edit box")}</button>}
        <span className="dv-gap" />
        {!dv.readOnly && <button type="button" className="ot-btn ot-btn-sm ot-btn-danger" onClick={() => dv.remove(view.id)} disabled={!dv.viewById[view.id]}>
          <Icon name="trash" size={13} /> {tx("Delete")}</button>}
      </div>
      </>}
    </div>
  );
}
