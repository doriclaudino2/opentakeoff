// Area to Perimeter: the outer boundary of an existing area, as a closed loop
// of stage points. The canvas hands this loop to the Linear commit, so the
// perimeter is a normal Linear measurement. Pure, so it can be tested alone.
import { flattenCurve } from "./curve.js";

export type Pt = [number, number];

/** The part of a sheet panel this needs: its image size and its stage offset. */
export interface PanelFrame {
  img: { w: number; h: number };
  xOffset: number;
}

/** The part of an area shape this needs. verts_norm are 0–1 of the sheet image. */
export interface AreaShape {
  verts_norm: number[][];
  curved?: boolean;
}

/**
 * Closed stage-space loop of an area's outer boundary. The first point repeats
 * at the end, so a Linear measurement over it gives the full perimeter.
 * A curved area is flattened to straight segments first. Returns [] when the
 * area has fewer than three corners. The shape is not changed.
 */
export function areaBoundaryStagePoints(shape: AreaShape, panel: PanelFrame): Pt[] {
  const corners: Pt[] = (shape.verts_norm || []).map(([nx, ny]) => [nx * panel.img.w, ny * panel.img.h] as Pt);
  if (corners.length < 3) return [];
  const flat: Pt[] = shape.curved ? (flattenCurve(corners) as Pt[]) : corners;
  const loop: Pt[] = flat.map(([x, y]) => [x + panel.xOffset, y] as Pt);
  return [...loop, loop[0]];
}
