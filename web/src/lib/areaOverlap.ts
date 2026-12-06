// Overlap check for a new floor area against earlier floor areas in the same condition
// on the same sheet. Pure, in one pixel space. The turf difference engine does the work
// (the same one the cutouts use). "Trim mine" is the new ring with the earlier rings cut away.
import { polygon as turfPolygon, featureCollection } from "@turf/helpers";
import turfDifference from "@turf/difference";

export type Pt = [number, number];
export type Ring = Pt[];

export interface OverlapResult {
  overlapPx: number;     // px², area shared by the new ring and the earlier rings
  trimmed: Ring | null;  // open ring of the new area with the overlap removed; null when it cannot be one ring
  empty: boolean;        // true when nothing of the new area is left after the trim
}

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

/**
 * How much of `newRing` is already covered by `earlier`.
 * Returns null when the input is degenerate or the geometry engine fails.
 * Returns null too when there is no overlap, so the caller can skip the offer.
 */
export function overlapWithEarlier(newRing: Ring, earlier: Ring[]): OverlapResult | null {
  if (newRing.length < 3) return null;
  const total = ringArea(newRing);
  let remaining: any = turfPolygon([closeRing(newRing)]);
  try {
    for (const ring of earlier) {
      if (!remaining) break;
      if (ring.length < 3) continue;
      remaining = turfDifference(featureCollection([remaining, turfPolygon([closeRing(ring)])]));
    }
  } catch {
    return null;
  }
  if (!remaining) return { overlapPx: total, trimmed: null, empty: true };
  const geom = remaining.geometry;
  // a polygon's area is its outer ring minus any holes (a hole is a part cut out of it)
  const polyArea = (rings: number[][][]) =>
    ringArea(rings[0].slice(0, -1) as Ring) - rings.slice(1).reduce((s, h) => s + ringArea(h.slice(0, -1) as Ring), 0);
  const leftover = geom.type === "Polygon"
    ? polyArea(geom.coordinates)
    : geom.coordinates.reduce((sum: number, poly: number[][][]) => sum + polyArea(poly), 0);
  const overlapPx = Math.max(0, total - leftover);
  if (overlapPx <= 0) return null;
  // A trim that leaves holes, or splits the area in two, cannot be one floor area.
  const trimmed = geom.type === "Polygon" && geom.coordinates.length === 1
    ? (geom.coordinates[0].slice(0, -1) as Ring)
    : null;
  return { overlapPx, trimmed, empty: false };
}
