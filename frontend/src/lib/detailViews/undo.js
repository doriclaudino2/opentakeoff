// Undo / Redo for Detail Views edits in this session (the popup's Undo and Redo buttons). Each step is one server change;
// undoing it sends the opposite change, so the file on the server stays the record. Pure: the hook runs the ops.
//
//   {kind: "create", view}             undo → delete it     redo → create it again (same id)
//   {kind: "delete", view}             undo → create again  redo → delete
//   {kind: "update", id, before, after} undo → patch before redo → patch after

export const UNDO_MAX = 30;

/** The POST body that recreates a view exactly (same id, so links resolve to it again). */
export function viewCreateBody(view) {
  const body = { id: view.id, sheet_id: view.sheet_id, rect: view.rect };
  for (const k of ["title", "detail_no", "kind", "parent_id"]) if (view[k] != null && view[k] !== "") body[k] = view[k];
  return body;
}

/** The server op for one step in one direction: {op: "create"|"update"|"delete", id, body?}. */
export function opFor(step, direction) {
  const undo = direction === "undo";
  if (step.kind === "create" || step.kind === "delete") {
    const create = (step.kind === "create") !== undo;   // redo a create / undo a delete → create
    return create ? { op: "create", id: step.view.id, body: viewCreateBody(step.view) } : { op: "delete", id: step.view.id };
  }
  if (step.kind === "update") return { op: "update", id: step.id, body: undo ? step.before : step.after };
  return null;
}

export const emptyStacks = () => ({ undo: [], redo: [] });
/** A new change: it goes on the undo stack and clears redo. */
export const recordStep = (s, step) => ({ undo: [...s.undo, step].slice(-UNDO_MAX), redo: [] });
/** After an undo ran: the step moves to redo. */
export const afterUndo = (s) => (s.undo.length ? { undo: s.undo.slice(0, -1), redo: [...s.redo, s.undo.at(-1)] } : s);
/** After a redo ran: the step moves back to undo. */
export const afterRedo = (s) => (s.redo.length ? { undo: [...s.undo, s.redo.at(-1)], redo: s.redo.slice(0, -1) } : s);

/** The fields a patch changed, as they were before it (for an update step's `before`). */
export function beforeOf(view, patch) {
  const out = {};
  for (const k of Object.keys(patch || {})) out[k] = view?.[k] ?? null;
  return out;
}
