// Split Segment: the geometry for cutting one Linear measurement in two. Pure, in
// any one coordinate space (the canvas passes sheet-local pixels). A split point
// lies exactly on the line, so the pieces add up to the original length.
import { flattenCurve } from "./curve.js";

export type Pt = [number, number];

export interface Hit {
  seg: number;      // index of the segment's first corner (wraps for closed lines)
  t: number;        // 0..1 along that segment
  point: Pt;        // the snapped point on the line
  dist: number;     // distance from the click to that point
}

const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Corner pairs of a line: open lines have n-1 segments; closed lines add the closing edge. */
function segmentsOf(pts: Pt[], closed: boolean): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([i, i + 1]);
  if (closed && pts.length > 2) out.push([pts.length - 1, 0]);
  return out;
}

/** The nearest point on the line to `p`, and where it sits. Null for a line with no segment. */
export function nearestOnLine(pts: Pt[], closed: boolean, p: Pt): Hit | null {
  let best: Hit | null = null;
  segmentsOf(pts, closed).forEach(([a, b], seg) => {
    const A = pts[a], B = pts[b];
    const dx = B[0] - A[0], dy = B[1] - A[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / len2));
    const point: Pt = [A[0] + dx * t, A[1] + dy * t];
    const d = dist(point, p);
    if (!best || d < best.dist) best = { seg, t, point, dist: d };
  });
  return best;
}

/**
 * Cut a line at a point on one of its segments. Returns the pieces, each an open
 * polyline. An open line gives two pieces. A closed line gives one open piece that
 * starts and ends at the split point, so its length is the full perimeter.
 * Returns null when the split would leave a piece with no length (the point is
 * on a corner, or too close to an end). The input is not changed.
 */
export function splitLineAt(pts: Pt[], closed: boolean, hit: Hit): Pt[][] | null {
  const segs = segmentsOf(pts, closed);
  const [a, b] = segs[hit.seg];
  const P = hit.point;
  const EPS = 1e-6;
  if (closed) {
    // one open piece: P → corners after the segment … back around … → P
    const n = pts.length;
    const order: Pt[] = [];
    for (let k = 1; k <= n; k++) order.push(pts[(b + k - 1) % n]);
    const piece = [P, ...order, P];
    if (dist(piece[0], piece[1]) < EPS || dist(piece[piece.length - 2], P) < EPS) return null;
    return [piece];
  }
  const left: Pt[] = [...pts.slice(0, a + 1), P];
  const right: Pt[] = [P, ...pts.slice(b)];
  if (dist(left[left.length - 2], P) < EPS || dist(P, right[1]) < EPS) return null;
  if (left.length < 2 || right.length < 2) return null;
  return [left, right];
}

/** Length of a polyline, in the same units as its points. */
export function lineLength(pts: Pt[], closed = false): number {
  let n = 0;
  for (let i = 0; i + 1 < pts.length; i++) n += dist(pts[i], pts[i + 1]);
  if (closed && pts.length > 2) n += dist(pts[pts.length - 1], pts[0]);
  return n;
}

/** Corners of a shape in its own pixel space (curves are flattened to straight pieces). */
export function shapeCornersPx(verts_norm: number[][], w: number, h: number, curved = false): Pt[] {
  const corners = verts_norm.map(([nx, ny]) => [nx * w, ny * h] as Pt);
  return curved ? (flattenCurve(corners) as Pt[]) : corners;
}

/**
 * The point that halves a line's total length, measured along its corners. For a
 * multi-segment line the midpoint is found by accumulated length, not by corner.
 * Null for a line with no length. Feed the result to splitLineAt.
 */
export function midpointHit(pts: Pt[]): Hit | null {
  const total = lineLength(pts);
  if (!(total > 0)) return null;
  const target = total / 2;
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = dist(a, b);
    if (len === 0) continue;
    if (acc + len >= target) {
      const t = (target - acc) / len;
      const point: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      return { seg: i, t, point, dist: 0 };
    }
    acc += len;
  }
  return null;
}
