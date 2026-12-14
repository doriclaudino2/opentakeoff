// The "View" popup: after a box is drawn with the View tool, the canvas asks the server what the drawing says inside it
// (/suggest) and this popup shows the id it will get — detailview-<sheet>-<detail>-<title>-<n> — with the title, the
// detail number and the kind, for the person to check. Create / Cancel / Undo / Redo / ×. The same popup confirms a
// redrawn box (Edit box): the id never changes then, so it is shown but not editable.
import { useEffect, useRef } from "react";
import { Icon } from "../../brand/icons.jsx";
import { VIEW_KINDS } from "../../lib/detailViews/ids.js";
import { tx } from "../../i18n/index.js";
import useDragPos from "./useDragPos.js";
import { isolateFromCanvas } from "./isolate.js";

const KIND_LABEL = () => ({ building: tx("Building"), floor: tx("Floor"), unit: tx("Unit"), room: tx("Room"), assembly: tx("Assembly"), detail: tx("Detail") });

function message(d) {
  switch (d.msg) {
    case "suggested": return tx("Suggested from the drawing: check it.");
    case "no_detail": return tx("Type the detail number: in Detail, or in the id after the sheet number.");
    case "no_title": return tx("No title found on the drawing here: type it.");
    case "suggest_failed": return tx("Could not read the drawing here: type the title and the detail number.");
    case "edit_box": return tx("New box for this view. OK saves it.");
    case "empty": case "prefix": case "format": return tx("The id reads detailview-<sheet>-<detail>-<title>-<n>.");
    case "no_increment": return tx("End the id with its number: -1, -2…");
    case "taken": return tx("That id is taken: change the title or the number at the end.");
    case "bad_detail": return tx("A detail number is up to two digits and a letter: 3, 12, 3B.");
    case "server": return d.error || tx("The server refused the view.");
    default: return d.suggesting ? tx("Reading the drawing…") : "";
  }
}

export default function DetailViewPopup({ dv, at }) {
  const d = dv.draft;
  const { ref, pos, handle } = useDragPos(at);
  const firstRef = useRef(null);
  useEffect(() => { firstRef.current?.focus(); firstRef.current?.select?.(); }, [d?.rect]);
  if (!d) return null;
  const editing = d.mode === "edit";
  const kinds = KIND_LABEL();
  const warn = ["empty", "prefix", "format", "no_increment", "taken", "bad_detail", "server", "suggest_failed"].includes(d.msg);
  const onKey = (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); dv.submitDraft(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dv.cancelDraft(); }
  };
  return (
    <div ref={ref} className="dv-win dv-popup" role="dialog" aria-label={tx("View")} style={{ left: pos.left, top: pos.top }}
      {...isolateFromCanvas} onKeyDown={(e) => { onKey(e); e.stopPropagation(); }}>
      <div className="dv-win-head" {...handle}>
        <b>{tx("View")}</b>
        <span className={`dv-msg${warn ? " dv-msg-warn" : ""}`} role="status">{message(d)}</span>
        <button type="button" className="ot-icon-btn" aria-label={tx("Close")} title={tx("Close")} onClick={dv.cancelDraft}><Icon name="close" size={13} /></button>
      </div>
      <div className="dv-win-body">
        <label className="dv-field dv-field-wide">{tx("Id")}
          <input ref={editing ? null : firstRef} className="ot-input dv-mono" value={d.id || ""} readOnly={editing} spellCheck={false}
            aria-describedby="dv-id-hint" onChange={(e) => dv.setDraftField("id", e.target.value)} />
        </label>
        <span id="dv-id-hint" className="dv-hint">{editing ? tx("A view keeps its id.") : tx("The server makes the final id; a taken one gets the next number.")}</span>
        <div className="dv-row">
          <label className="dv-field">{tx("Detail")}
            <input className="ot-input dv-mono" value={d.detailNo || ""} size={4} spellCheck={false} placeholder="3B"
              onChange={(e) => dv.setDraftField("detailNo", e.target.value)} />
          </label>
          <label className="dv-field dv-grow">{tx("Title")}
            <input ref={editing ? firstRef : null} className="ot-input" value={d.title || ""} onChange={(e) => dv.setDraftField("title", e.target.value)} />
          </label>
          <label className="dv-field">{tx("Kind")}
            <select className="ot-input" value={d.kind || "detail"} onChange={(e) => dv.setDraftField("kind", e.target.value)}>
              {VIEW_KINDS.map((k) => <option key={k} value={k}>{kinds[k]}</option>)}
            </select>
          </label>
        </div>
        <div className="dv-actions">
          <button type="button" className="ot-btn ot-btn-primary ot-btn-sm" disabled={dv.busy || d.suggesting} onClick={dv.submitDraft}>
            {editing ? tx("OK") : tx("Create")}</button>
          <button type="button" className="ot-btn ot-btn-sm" onClick={dv.cancelDraft}>{tx("Cancel")}</button>
          <span className="dv-gap" />
          <button type="button" className="ot-btn ot-btn-sm" disabled={!dv.canUndo || dv.busy} onClick={dv.undo} title={tx("Undo the last view change")}>
            <Icon name="undo" size={13} /> {tx("Undo")}</button>
          <button type="button" className="ot-btn ot-btn-sm" disabled={!dv.canRedo || dv.busy} onClick={dv.redo} title={tx("Redo the view change")}>
            <Icon name="redo" size={13} /> {tx("Redo")}</button>
        </div>
      </div>
    </div>
  );
}
