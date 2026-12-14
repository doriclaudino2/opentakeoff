// Detail Views geometry in the canvas frame: a rect is normalized [[x0,y0],[x1,y1]], 0..1 of the sheet, origin top-left,
// y down — the frame of shape `verts_norm` (docs/detail-views/CONTRACT.md). Stage px is the canvas's own frame: panel
// image px plus the panel's xOffset (pages/TakeoffCanvas.jsx "panels"). Pure functions for the Node suite.

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Page one is "file.pdf" on the canvas and "file.pdf#1" elsewhere: compare sheet ids through this. */
export const normSheetId = (k) => String(k ?? "").replace(/#1$/, "");
export const sameSheet = (a, b) => !!a && !!b && normSheetId(a) === normSheetId(b);

/** Two corners in any order → [[x0,y0],[x1,y1]] with x0<x1, y0<y1, clamped to the sheet. null when degenerate. */
export function normRect(a, b) {
  if (!a || !b) return null;
  const x0 = clamp01(Math.min(a[0], b[0])), x1 = clamp01(Math.max(a[0], b[0]));
  const y0 = clamp01(Math.min(a[1], b[1])), y1 = clamp01(Math.max(a[1], b[1]));
  if (![x0, y0, x1, y1].every(Number.isFinite) || x1 - x0 <= 0 || y1 - y0 <= 0) return null;
  return [[x0, y0], [x1, y1]];
}

/** A stage-px point → normalized on a panel {xOffset, img:{w,h}}. */
export function stageToNorm(p, panel) {
  if (!p || !panel?.img?.w || !panel?.img?.h) return null;
  return [(p[0] - panel.xOffset) / panel.img.w, p[1] / panel.img.h];
}

/** A normalized rect → stage px {x, y, w, h} on a panel. */
export function rectToStage(rect, panel) {
  if (!rect || !panel?.img?.w) return null;
  const [[x0, y0], [x1, y1]] = rect;
  return { x: panel.xOffset + x0 * panel.img.w, y: y0 * panel.img.h, w: (x1 - x0) * panel.img.w, h: (y1 - y0) * panel.img.h };
}

/** [[x0,y0],[x1,y1]] → [x0,y0,x1,y1] (lib/decisionFocus.js fitBoxTransform takes either). */
export const rectToBox = (rect) => (rect ? [rect[0][0], rect[0][1], rect[1][0], rect[1][1]] : null);

/** A rect's size on screen in px at a zoom (for "too small to be a view"). */
export function rectScreenSize(rect, panel, scale) {
  const s = rectToStage(rect, panel);
  return s ? { w: s.w * scale, h: s.h * scale } : { w: 0, h: 0 };
}

export const rectCenter = (rect) => [(rect[0][0] + rect[1][0]) / 2, (rect[0][1] + rect[1][1]) / 2];
export const pointInRect = (p, rect) => p[0] >= rect[0][0] && p[0] <= rect[1][0] && p[1] >= rect[0][1] && p[1] <= rect[1][1];
