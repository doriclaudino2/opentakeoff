// The Detail Views side panel: every view of the project grouped by kind, then by sheet, with counts; a click goes to the
// view and fits it. "Auto-link details" reads the printed detail marks (3B over A853) on every sheet and links each one to
// its view (POST /autolink, idempotent): marks with no view yet stay listed as unlinked, never dropped.
import { useMemo } from "react";
import { Icon } from "../../brand/icons.jsx";
import { groupViews } from "../../lib/detailViews/group.js";
import { viewLabel } from "../../lib/detailViews/ids.js";
import { tx } from "../../i18n/index.js";
import { isolateFromCanvas } from "./isolate.js";

const KIND_TITLE = () => ({ building: tx("Buildings"), floor: tx("Floors"), unit: tx("Units"), room: tx("Rooms"), assembly: tx("Assemblies"), detail: tx("Details") });

/** The automatic detail map's line: progress while it runs, the last pass's counts after. */
function MapState({ s }) {
  if (!s || s.state === "never" || s.state === "unavailable") return null;
  if (s.state === "running" || s.state === "linking") {
    return <p className="dv-muted dv-tree-stats" role="status">{s.state === "linking" ? tx("Linking the detail marks…")
      : tx("Mapping details: {{done}} of {{total}} sheets read…", { done: s.sheets_done ?? 0, total: s.sheets_total ?? "…" })}</p>;
  }
  if (s.state === "failed") return <p className="dv-msg-warn" role="alert">{tx("The detail map stopped: {{error}}", { error: s.error || "" })}</p>;
  return <p className="dv-muted dv-tree-stats">{tx("Detail map: {{views}} views found on {{sheets}} sheets ({{kept}} kept as drawn by hand) in {{secs}} s.",
    { views: s.views_auto ?? 0, sheets: s.sheets_done ?? 0, kept: s.views_kept ?? 0, secs: s.seconds ?? 0 })}</p>;
}

export default function DetailViewsTree({ dv, route }) {
  const groups = useMemo(() => groupViews(dv.views), [dv.views]);
  const titles = KIND_TITLE();
  const links = dv.links || [];
  const linked = links.filter((l) => l.status === "resolved").length;
  const noView = links.filter((l) => l.status === "unresolved").length;
  const outside = links.filter((l) => l.status === "not_in_package").length;
  const selected = dv.card?.viewId;
  return (
    <aside className="dv-win dv-tree-panel" aria-label={tx("Detail views")} {...isolateFromCanvas}>
      <div className="dv-win-head">
        <b>{tx("Detail views")}</b> <span className="dv-tn-ct">{dv.views.length}</span>
        <span className="dv-gap" />
        <button type="button" className="ot-icon-btn" aria-label={tx("Close")} title={tx("Close")} onClick={() => dv.setTreeOpen(false)}><Icon name="close" size={13} /></button>
      </div>
      <div className="dv-actions dv-tree-tools">
        {!dv.readOnly && <button type="button" className="ot-btn ot-btn-sm ot-btn-primary" disabled={dv.busy || dv.mapRunning} onClick={() => dv.mapAll(false)}
          title={tx("Read every detail title printed in the set, draw a view around each one, then link every detail mark to its view")}>
          <Icon name="fit" size={13} /> {tx("Map all details")}</button>}
        {!dv.readOnly && <button type="button" className="ot-btn ot-btn-sm" disabled={dv.busy} onClick={dv.autolink}
          title={tx("Read the detail marks printed on every sheet and link each one to its view")}><Icon name="target" size={13} /> {tx("Auto-link details")}</button>}
        {!dv.readOnly && <button type="button" className="ot-icon-btn" disabled={!dv.canUndo || dv.busy} onClick={dv.undo} aria-label={tx("Undo")} title={tx("Undo the last view change")}><Icon name="undo" size={14} /></button>}
        {!dv.readOnly && <button type="button" className="ot-icon-btn" disabled={!dv.canRedo || dv.busy} onClick={dv.redo} aria-label={tx("Redo")} title={tx("Redo the view change")}><Icon name="redo" size={14} /></button>}
      </div>
      <MapState s={dv.autoMap} />
      {links.length > 0 && <p className="dv-muted dv-tree-stats">
        {tx("{{linked}} details linked · {{noView}} without a view · {{outside}} not in this package", { linked, noView, outside })}</p>}
      {dv.error && <p className="dv-msg-warn" role="alert">{dv.error}</p>}
      <div className="dv-win-body dv-tree">
        {!dv.loaded && <p className="dv-muted" role="status">{tx("Loading…")}</p>}
        {dv.loaded && !dv.views.length && <p className="dv-muted">{tx("No detail views yet. Press B (or Mark up → Detail view) and click two corners around a detail.")}</p>}
        {groups.map((g) => (
          <details key={g.kind} className="dv-tn" open>
            <summary><span className="dv-tn-name">{titles[g.kind]}</span><span className="dv-tn-ct">{g.count}</span></summary>
            <div className="dv-tn-body">
              {g.sheets.map((s) => (
                <details key={s.sheetNo} className="dv-tn" open={g.sheets.length <= 6}>
                  <summary><span className="dv-tn-name dv-mono">{s.sheetNo}</span><span className="dv-tn-ct">{s.views.length}</span></summary>
                  <div className="dv-tn-body">
                    {s.views.map((v) => (
                      <button key={v.id} type="button" className="dv-link dv-tree-item" data-selected={v.id === selected || undefined} title={v.id}
                        onClick={() => { route.goToView(v); dv.openCard(v.id); }}>{viewLabel(v)}{v.source === "auto" && <span className="dv-auto-badge" title={v.edited ? tx("Found in the drawing, then corrected by hand") : tx("Found in the drawing: check the box, Edit box corrects it")}>{v.edited ? tx("auto, edited") : tx("auto")}</span>}</button>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          </details>
        ))}
      </div>
    </aside>
  );
}
