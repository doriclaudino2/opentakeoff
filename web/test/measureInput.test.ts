// Reusable length parser (lib/measureInput.ts): every supported unit and form,
// the default unit, rejects, and the acceptance rule that equal lengths typed in
// different units or formats give identical results.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLengthFeet } from "../src/lib/measureInput.ts";
import { parseLenInput } from "../src/lib/units.ts";

const FT = (text: string, unit: "ft" | "m" = "ft") => parseLengthFeet(text, unit);
const close = (actual: number, expectedFeet: number) =>
  assert.ok(Math.abs(actual - expectedFeet) < 1e-9, `expected ${expectedFeet} ft, got ${actual}`);

test("metric units normalize to feet", () => {
  close(FT("250 mm"), 250 / 304.8);
  close(FT("25 cm"), 25 / 30.48);
  close(FT("2.5 m"), 2.5 / 0.3048);
  close(FT("1.2 km"), 1200 / 0.3048);
});

test("imperial units normalize to feet", () => {
  close(FT(`27"`), 27 / 12);
  close(FT("27 in"), 27 / 12);
  close(FT("3 1/2\""), 3.5 / 12);
  close(FT("10'"), 10);
  close(FT("10 ft"), 10);
  close(FT("2.25 ft"), 2.25);
  close(FT("5 yd"), 15);
  close(FT("0.5 mi"), 2640);
});

test("feet and inches in every spacing and mark", () => {
  close(FT(`2'3"`), 2.25);
  close(FT(`2' 3"`), 2.25);
  close(FT(`2' 3 1/2"`), 2 + 3.5 / 12);
  close(FT("2 ft 3 in"), 2.25);
  close(FT("2ft3in"), 2.25);
  close(FT("12-6"), 12.5);
});

test("fractions and mixed numbers", () => {
  close(FT("1/2 ft"), 0.5);
  close(FT("3/4\""), 0.75 / 12);
  close(FT("1 1/4 ft"), 1.25);
});

test("spaces are optional around the number and the unit", () => {
  close(FT("250mm"), 250 / 304.8);
  close(FT("  2.5   m  "), 2.5 / 0.3048);
  close(FT(`2'3"`), FT(`2' 3"`));
});

test("smart punctuation is read as the same marks", () => {
  close(FT("2’3”"), 2.25);
  close(FT("27″"), 27 / 12);
  close(FT("10′"), 10);
});

test("a bare number uses the default unit", () => {
  close(FT("12.5", "ft"), 12.5);
  close(FT("3.81", "m"), 3.81 / 0.3048);
});

test("equal lengths give identical feet, whatever the unit or format", () => {
  // 685.8 mm in every form: 27 in, 2'3", 2.25 ft, 0.6858 m, 68.58 cm
  const same = [`27"`, "27 in", `2'3"`, `2' 3"`, "2 ft 3 in", "2.25 ft", "2 1/4 ft", "0.6858 m", "68.58 cm", "685.8 mm"];
  const first = FT(same[0]);
  for (const text of same) assert.equal(FT(text), first, `${text} differs`);

  // 250 mm in every form
  const quarter = ["250 mm", "25 cm", "0.25 m", "0.00025 km"];
  for (const text of quarter) assert.equal(FT(text), FT(quarter[0]), `${text} differs`);
});

test("a calibration length gives the same scale whichever unit it is typed in", () => {
  // applyCalibration stores feet / pixels; identical feet means identical scale
  const px = 500;
  const scaleFrom = (text: string, unit: "ft" | "m") => FT(text, unit) / px;
  assert.equal(scaleFrom("10'", "ft"), scaleFrom("120\"", "ft"));
  assert.equal(scaleFrom("3.048 m", "m"), scaleFrom("10 ft", "ft"));
  assert.equal(scaleFrom("3048 mm", "m"), scaleFrom("10'", "ft"));
});

test("zero, negatives and invalid text are rejected (NaN)", () => {
  for (const bad of ["", "   ", "0", "0 mm", "0'", "-5", "-2.5 m", "1e3", "Infinity", "banana", "5 parsecs", "12'14\"", "3/0", "2 3 4", "1/2/3"]) {
    assert.ok(Number.isNaN(FT(bad)), `expected NaN for ${JSON.stringify(bad)}`);
  }
});

test("parseLenInput keeps its contract and now reads the same forms", () => {
  assert.equal(parseLenInput("12'6", "imperial"), 12.5);
  assert.ok(Math.abs(parseLenInput("2.5 m", "metric") - 2.5 / 0.3048) < 1e-9);
  assert.ok(Math.abs(parseLenInput("250 mm", "imperial") - 250 / 304.8) < 1e-9);
  assert.ok(Number.isNaN(parseLenInput("-5", "metric")));
});
