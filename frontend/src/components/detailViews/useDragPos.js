// A floating Detail Views window (the popup, the card) moves by its header: press and drag. The place is clamped to
// the window so a header can never be dragged out of reach.
import { useCallback, useEffect, useRef, useState } from "react";

const clampPos = (p, w = 360, h = 120) => ({
  left: Math.max(4, Math.min((typeof window !== "undefined" ? window.innerWidth : 1200) - Math.min(w, 200), p.left)),
  top: Math.max(4, Math.min((typeof window !== "undefined" ? window.innerHeight : 800) - Math.min(h, 60), p.top)),
});

export default function useDragPos(initial) {
  const [pos, setPos] = useState(() => clampPos(initial || { left: 80, top: 120 }));
  const drag = useRef(null);
  const ref = useRef(null);
  const onPointerDown = useCallback((e) => {
    if (e.button !== 0 || e.target.closest?.("button, input, select, textarea, a")) return;
    const r = ref.current?.getBoundingClientRect();
    drag.current = { dx: e.clientX - (r?.left ?? 0), dy: e.clientY - (r?.top ?? 0) };
    e.preventDefault();
  }, []);
  useEffect(() => {
    const move = (e) => {
      const d = drag.current;
      if (!d) return;
      const r = ref.current?.getBoundingClientRect();
      setPos(clampPos({ left: e.clientX - d.dx, top: e.clientY - d.dy }, r?.width, r?.height));
    };
    const up = () => { drag.current = null; };
    // CAPTURE phase: the windows stop their events from bubbling into the canvas (isolate.js), so a bubbling listener
    // here never heard the pointerup and the window kept following the mouse after the drag
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true); window.removeEventListener("blur", up);
    };
  }, []);
  return { ref, pos, setPos: (p) => setPos(clampPos(p)), handle: { onPointerDown } };
}
