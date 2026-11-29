// The card's Measurements list: area rows with SF and perimeter, linear rows, in draw order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { conditionMeasurementRows } from "../src/lib/measurementBreakdown.js";

const cond = { id: "c1", height_ft: 0 };
const area = (id: string, cid = "c1") => ({ id, condition_id: cid, measure_role: "floor_area", computed: { area_sf: 100, perimeter_lf: 40.5 } });
const line = (id: string, cid = "c1") => ({ id, condition_id: cid, measure_role: "linear", computed: { perimeter_lf: 40.5 } });

test("area rows carry SF and perimeter; linear rows follow; numbered in draw order", () => {
  const rows = conditionMeasurementRows([area("a"), line("l"), area("b")], "c1", cond);
  assert.deepEqual(rows.map((r) => [r.n, r.id, r.role]), [[1, "a", "area"], [2, "l", "linear"], [3, "b", "area"]]);
  assert.equal(rows[0].sf, 100);
  assert.equal(rows[0].lf, 40.5);
});

test("other conditions and deducts are not listed", () => {
  const deduct = { id: "d", condition_id: "c1", measure_role: "deduct", computed: { area_sf: 10 } };
  assert.deepEqual(conditionMeasurementRows([area("x", "c2"), deduct], "c1", cond), []);
});
