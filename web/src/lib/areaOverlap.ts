// Overlap check and merge for floor areas. Pure, in one pixel space. The turf engine
// (the same one the cutouts use) does the boolean work.
//
// Results are always floor areas WITHOUT holes. A cutout is removed by cutting the shape
// into pieces around it (top, bottom, left, right, and the middle minus the hole), so a
// shape with a hole becomes several areas. "Trim mine" and "Union both" both use this.
import { polygon as turfPolygon, featureCollection } from "@turf/helpers";
import turfDifference from "@turf/difference";
import turfUnion from "@turf/union";

export type Pt = [number, number];
export type Ring = Pt[];
/** A floor area: an outer ring and the cutouts inside it. */
export interface Shape2 { outer: Ring; holes: Ring[] }
/** A polygon as turf keeps it: closed rings, outer first, then holes. */
type Poly = number[][][];

export interface OverlapResult {
  overlapPx: number;   // px², area shared by the new shape and the earlier ones
  pieces: Ring[];      // open rings: the new shape minus the overlap, as areas without holes
  empty: boolean;      // true when nothing of the new shape is left
}

export interface UnionResult {
  pieces: Ring[];      // open rings: the union, as areas without holes
  area: number;        // px², area of the union
}

const BIG = 1e7;
const MIN_PIECE_PX2 = 1;   // slivers under 1 px² are dropped, they are seam noise

/** Shoelace area of an open ring, in px². */
export function ringArea(ring: Ring): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2;
}

const closeRing = (ring: Ring): number[][] => [...ring, ring[0]];
const openRing = (ring: number[][]): Ring => ring.slice(0, -1) as Ring;
const polyArea = (p: Poly): number =>
  ringArea(openRing(p[0])) - p.slice(1).reduce((s, h) => s + ringArea(openRing(h)), 0);
const toPoly = (s: Shape2): Poly => [closeRing(s.outer), ...s.holes.map(closeRing)];

/** A turf geometry (Polygon or MultiPolygon, or null) as a list of polygons. */
function geomPolys(geom: any): Poly[] {
  if (!geom) return [];
  if (geom.type === "Polygon") return [geom.coordinates as Poly];
  if (geom.type === "MultiPolygon") return geom.coordinates as Poly[];
  return [];
}

/** a − b, for one polygon a and one polygon b. */
function diffPoly(a: Poly, b: Poly): Poly[] {
  return geomPolys(turfDifference(featureCollection([turfPolygon(a), turfPolygon(b)]))?.geometry);
}

/** The part of polygon p that lies inside the rectangle (x0,y0)-(x1,y1). */
function clipRect(p: Poly, x0: number, y0: number, x1: number, y1: number): Poly[] {
  const rect: Poly = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
  const big: Poly = [[[-BIG, -BIG], [BIG, -BIG], [BIG, BIG], [-BIG, BIG], [-BIG, -BIG]]];
  const outside = turfDifference(featureCollection([turfPolygon(big), turfPolygon(rect)]));
  if (!outside) return [p];   // the rectangle covers everything
  return geomPolys(turfDifference(featureCollection([turfPolygon(p), outside]))?.geometry);
}

/**
 * Remove every hole. A hole is cut out by splitting the polygon into the four bands around
 * the hole's box, plus the part of the box outside the hole. None of those pieces has a hole
 * from this cut, so the loop only ends when no polygon has a hole left.
 */
export function cutHoles(polys: Poly[]): Poly[] {
  const out: Poly[] = [];
  const stack = [...polys];
  while (stack.length) {
    const p = stack.pop() as Poly;
    if (p.length < 2) { out.push(p); continue; }
    const hole = p[1];
    const rest: Poly = [p[0], ...p.slice(2)];
    const xs = hole.map((v) => v[0]), ys = hole.map((v) => v[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const bands = [
      clipRect(rest, -BIG, -BIG, BIG, minY),
      clipRect(rest, -BIG, maxY, BIG, BIG),
      clipRect(rest, -BIG, minY, minX, maxY),
      clipRect(rest, maxX, minY, BIG, maxY),
      clipRect(rest, minX, minY, maxX, maxY).flatMap((c) => diffPoly(c, [hole])),
    ];
    for (const list of bands) stack.push(...list);
  }
  return out.filter((p) => polyArea(p) >= MIN_PIECE_PX2);
}

const toRings = (polys: Poly[]): Ring[] =>
  polys.map((p) => openRing(p[0])).filter((r) => r.length >= 3);

/**
 * How much of `newShape` is already covered by the earlier shapes, and what is left of it.
 * Returns null when the input is degenerate, the engine fails, or nothing overlaps.
 */
export function overlapWithEarlier(newShape: Shape2, earlier: Shape2[]): OverlapResult | null {
  if (newShape.outer.length < 3) return null;
  const total = polyArea(toPoly(newShape));
  let remaining: Poly[] = [toPoly(newShape)];
  try {
    for (const e of earlier) {
      if (e.outer.length < 3) continue;
      const eb = toPoly(e);
      remaining = remaining.flatMap((p) => diffPoly(p, eb));
    }
  } catch {
    return null;
  }
  const leftover = remaining.reduce((s, p) => s + polyArea(p), 0);
  const overlapPx = Math.max(0, total - leftover);
  if (overlapPx <= 0) return null;
  const pieces = toRings(cutHoles(remaining));
  return { overlapPx, pieces, empty: pieces.length === 0 };
}

/**
 * The union of several floor areas (holes included) as areas without holes. Disjoint
 * shapes come back as separate pieces. Null when the engine fails or nothing is left.
 */
export function unionPieces(shapes: Shape2[]): UnionResult | null {
  if (!shapes.length) return null;
  try {
    let acc: any = null;
    for (const s of shapes) {
      if (s.outer.length < 3) return null;
      const f = turfPolygon(toPoly(s));
      acc = acc ? turfUnion(featureCollection([acc, f])) : f;
    }
    const polys = cutHoles(geomPolys(acc?.geometry));
    const pieces = toRings(polys);
    if (!pieces.length) return null;
    return { pieces, area: polys.reduce((s, p) => s + polyArea(p), 0) };
  } catch {
    return null;
  }
}
