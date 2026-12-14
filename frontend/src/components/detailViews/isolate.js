// The Detail Views windows (card, popup, panel) are portalled to <body>, but React still bubbles their events up the
// COMPONENT tree — into the canvas container's own handlers, whose onPointerDown takes pointer capture for panning and
// so swallowed the window's pointerup / click (the card's × and Edit box did nothing). Every window root spreads these
// props: its events stay in the window. Handlers on children (the header drag, the buttons) still run first.
const stop = (e) => e.stopPropagation();

export const isolateFromCanvas = {
  onPointerDown: stop, onPointerUp: stop, onPointerMove: stop, onPointerCancel: stop,
  onMouseDown: stop, onMouseUp: stop, onClick: stop, onDoubleClick: stop, onContextMenu: stop,
  onWheel: stop, onTouchStart: stop, onTouchEnd: stop, onKeyDown: stop, onKeyUp: stop,
};

// Text width for an SVG label (the tab and chip sizes): measured with a canvas when there is a document, else estimated
// (server render in the tests). The estimate errs wide so a label never spills out of its box onto the paper.
let ctx = null;
export function textWidth(text, font, approxCharPx = 7) {
  const s = String(text ?? "");
  if (typeof document !== "undefined") {
    try {
      ctx = ctx || document.createElement("canvas").getContext("2d");
      if (ctx) { ctx.font = font; return Math.ceil(ctx.measureText(s).width); }
    } catch { /* no canvas: estimate */ }
  }
  return Math.ceil(s.length * approxCharPx);
}
