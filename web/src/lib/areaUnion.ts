// Union Areas: merge overlapping or touching area rings into one polygon, using the
// same turf geometry engine as the cutouts (cutout.js). Pure, in one pixel space.
// Overlaps count once; shared edges disappear; holes that remain are returned.
import { polygon as turfPolygon, featureCollection } from "@turf/helpers";
import turfUnion from "@turf/union";
import { polyWithHolesMetrics } from "./geometry.js";

export type Pt = [number, number];
export type Ring = Pt[];

export interface UnionResult {
  outer: Ring;      // open ring, the exterior boundary
  holes: Ring[];    // open rings, any holes left by the union
  area: number;     // px²
  perim: number;    // px
}

const closeRing = (pts: Ring): number[][] => {
  if (!pts.length) return [];
  const [x0, y0] = pts[0], [xn, yn] = pts[pts.length - 1];
  return x0 === xn && y0 === yn ? pts : [...pts, [x0, y0]];
};
const openRing = (pts: number[][]): Ring => {
  if (pts.length > 1) {
    const [x0, y0] = pts[0], [xn, yn] = pts[pts.length - 1];
    if (x0 === xn && y0 === yn) return pts.slice(0, -1) as Ring;
  }
  return pts as Ring;
};

/**
 * Union of two or more open area rings (outer boundaries only).
 * Returns null when the rings do not touch, when the input is degenerate, or when the
 * union falls apart into separate pieces (the result would not be one measurement).
 */
export function unionAreaRings(rings: Ring[]): UnionResult | null {
  if (rings.length < 2) return null;
  let acc: any = null;
  try {
    for (const ring of rings) {
      if (ring.length < 3) return null;
      const poly = turfPolygon([closeRing(ring)]);
      acc = acc ? turfUnion(featureCollection([acc, poly])) : poly;
      if (!acc) return null;
    }
  } catch {
    return null;
  }
  const geom = acc?.geometry;
  if (!geom || geom.type !== "Polygon") return null;   // MultiPolygon: disjoint pieces
  const [outer, ...holes] = geom.coordinates.map(openRing);
  if (!outer || outer.length < 3) return null;
  const m = polyWithHolesMetrics(outer, holes);
  return { outer, holes, area: m.area, perim: m.perim };
}
