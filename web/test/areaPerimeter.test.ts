// Area to Perimeter: the boundary loop (lib/areaPerimeter.ts). The loop must be
// closed, keep the sheet's stage offset, leave the area untouched, and measure
// the same length as the area's own outline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { areaBoundaryStagePoints } from "../src/lib/areaPerimeter.ts";

const panel = { img: { w: 1000, h: 800 }, xOffset: 40 };
// a 500 × 400 px rectangle on the sheet, in normalized (0–1) coordinates
const rect = { verts_norm: [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]] };

const pathLength = (pts: number[][]) =>
  pts.slice(1).reduce((n, [x, y], i) => n + Math.hypot(x - pts[i][0], y - pts[i][1]), 0);

test("the loop is closed and sits at the panel's stage offset", () => {
  const loop = areaBoundaryStagePoints(rect, panel);
  assert.deepEqual(loop, [[40, 0], [540, 0], [540, 400], [40, 400], [40, 0]]);
  assert.deepEqual(loop[0], loop[loop.length - 1]);
});

test("the loop measures the same length as the area outline", () => {
  const loop = areaBoundaryStagePoints(rect, panel);
  assert.equal(pathLength(loop), 1800);   // 500 + 400 + 500 + 400 px
});

test("the area is not changed", () => {
  const before = JSON.stringify(rect);
  areaBoundaryStagePoints(rect, panel);
  assert.equal(JSON.stringify(rect), before);
});

test("an area with fewer than three corners gives no loop", () => {
  assert.deepEqual(areaBoundaryStagePoints({ verts_norm: [[0, 0], [1, 1]] }, panel), []);
  assert.deepEqual(areaBoundaryStagePoints({ verts_norm: [] }, panel), []);
});

test("a curved area is flattened into a closed loop of straight segments", () => {
  const curved = { ...rect, curved: true };
  const loop = areaBoundaryStagePoints(curved, panel);
  assert.ok(loop.length >= 5);
  assert.deepEqual(loop[0], loop[loop.length - 1]);
});

import { nextPerimeterLabel } from "../src/lib/areaPerimeter.ts";

test("the first perimeter is area-to-perimeter-0001", () => {
  assert.equal(nextPerimeterLabel([]), "area-to-perimeter-0001");
  assert.equal(nextPerimeterLabel(["Kitchen", null, undefined]), "area-to-perimeter-0001");
});

test("each new perimeter takes the next free number, ignoring other names", () => {
  assert.equal(nextPerimeterLabel(["area-to-perimeter-0001", "Kitchen"]), "area-to-perimeter-0002");
  assert.equal(nextPerimeterLabel(["area-to-perimeter-0002", "area-to-perimeter-0007"]), "area-to-perimeter-0008");
  assert.equal(nextPerimeterLabel(["area-to-perimeter-12"]), "area-to-perimeter-0001");
});
