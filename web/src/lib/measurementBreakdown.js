// Readout-card tally: every linear run and wall of ONE condition, in draw
// order, so an estimator checks a total the way they build one — line by
// line — without opening the panel. Pure: reads committed shapes (their
// stored `computed` metrics), never re-measures.
//
// Height rule matches the readout's own selected-shape reading: an explicit
// per-wall override wins, then the shape's own height, then the condition's.

export function wallHeightFt(shape, cond) {
  if (shape?.height_override === true) return Number(shape.height_ft) || 0;
  return Number(shape?.height_ft) || Number(cond?.height_ft) || 0;
}

/** @returns {{n:number, id:string, role:"linear"|"wall", lf:number, h:number, sf:number, plan?:number, vert?:number}[]}
 *  A linear row's `lf` is the TOTAL the condition sums (#441); when the run
 *  carries a vertical, `plan` and `vert` split it so the line reads the way
 *  the estimator built it: 42′ across the plan + 10′ up and down. */
export function measurementBreakdown(shapes, conditionId, cond) {
  const rows = [];
  for (const s of shapes || []) {
    if (!s || s.condition_id !== conditionId) continue;
    const c = s.computed || {};
    if (s.measure_role === "linear") {
      const vert = Number(c.vertical_lf) || 0;
      rows.push({ n: rows.length + 1, id: s.id, role: "linear", lf: c.perimeter_lf || 0, h: 0, sf: 0, ...(vert > 0 ? { plan: Number(c.plan_lf) || 0, vert } : {}) });
    } else if (s.measure_role === "surface_area") {
      const lf = c.perimeter_lf || 0, h = wallHeightFt(s, cond);
      rows.push({ n: rows.length + 1, id: s.id, role: "wall", lf, h, sf: c.area_sf ?? lf * h });
    }
  }
  return rows;
}

/**
 * The Measurements list of the card: every measurement of ONE condition, in draw
 * order, numbered from 1. Area rows (floor areas) carry their SF and their
 * perimeter; linear and wall rows come from measurementBreakdown unchanged.
 * Deducts and counts are not listed here.
 */
export function conditionMeasurementRows(shapes, conditionId, cond) {
  const rows = [];
  for (const s of shapes || []) {
    if (!s || s.condition_id !== conditionId) continue;
    if (s.measure_role === "floor_area") {
      const c = s.computed || {};
      rows.push({ id: s.id, role: "area", sf: c.area_sf || 0, lf: c.perimeter_lf || 0, h: 0 });
    } else {
      const [row] = measurementBreakdown([s], conditionId, cond);
      if (row) rows.push(row);
    }
  }
  return rows.map((r, i) => ({ ...r, n: i + 1 }));
}
