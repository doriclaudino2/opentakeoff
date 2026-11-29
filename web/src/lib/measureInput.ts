// Reusable length parser. A person types a measurement; this turns it into the
// app's internal unit, feet. Every accepted form goes through millimetres first,
// so equal lengths typed in different units give the same number (27" = 2'3" =
// 2.25 ft = 0.6858 m). Used by the calibration input and the check tool.

export type LengthUnit = "mm" | "cm" | "m" | "km" | "in" | "ft" | "yd" | "mi";

const MM_PER_UNIT: Record<LengthUnit, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  km: 1_000_000,
  in: 25.4,
  ft: 304.8,
  yd: 914.4,
  mi: 1_609_344,
};
const MM_PER_FT = MM_PER_UNIT.ft;
const MM_PER_IN = MM_PER_UNIT.in;

// Spelling and symbol → unit. Keys are lower case.
const UNIT_ALIASES: Record<string, LengthUnit> = {
  mm: "mm", millimeter: "mm", millimeters: "mm", millimetre: "mm", millimetres: "mm",
  cm: "cm", centimeter: "cm", centimeters: "cm", centimetre: "cm", centimetres: "cm",
  m: "m", meter: "m", meters: "m", metre: "m", metres: "m",
  km: "km", kilometer: "km", kilometers: "km", kilometre: "km", kilometres: "km",
  in: "in", inch: "in", inches: "in", '"': "in",
  ft: "ft", foot: "ft", feet: "ft", "'": "ft",
  yd: "yd", yds: "yd", yard: "yd", yards: "yd",
  mi: "mi", mile: "mi", miles: "mi",
};

// Longest first, so "mm" is tried before "m" and "inches" before "in".
const UNIT_ALTERNATION = Object.keys(UNIT_ALIASES)
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/[.*+?^${}()|[\]\\"']/g, (c) => "\\" + c))
  .join("|");

// A number: 12, 12.5, .5, 3/4, or a mixed number such as 3 1/2.
const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|\.\d+)`;
const INCH_MARK = String.raw`(?:"|inches|inch|in)`;

const SINGLE = new RegExp(`^(${NUM})\\s*(${UNIT_ALTERNATION})?$`, "i");
const FEET_INCHES = new RegExp(
  `^(${NUM})\\s*(?:'|ft|feet|foot)\\s*-?\\s*(${NUM})\\s*${INCH_MARK}?$`,
  "i",
);
// Hyphen form, typed without marks: 12-6 or 12-6". Feet must be a whole number.
const DASH_FEET_INCHES = new RegExp(`^(\\d+)\\s*-\\s*(${NUM})\\s*${INCH_MARK}?$`, "i");

// Smart punctuation (macOS/iOS, spec-doc pastes) becomes plain marks.
function normalizeMarks(s: string): string {
  return s
    .replace(/[‘’′]/g, "'")   // ‘ ’ ′
    .replace(/[“”″]/g, '"');  // “ ” ″
}

// "3 1/2" → 3.5, "1/4" → 0.25, "12.5" → 12.5. NaN when it cannot be read.
function numberOf(token: string): number {
  if (!token.includes("/")) return Number(token);
  const parts = token.trim().split(/\s+/);
  const frac = parts.length === 2 ? parts[1] : parts[0];
  const whole = parts.length === 2 ? Number(parts[0]) : 0;
  const [n, d] = frac.split("/").map(Number);
  if (!(d > 0)) return NaN;
  return whole + n / d;
}

/**
 * Parse one typed length into feet.
 *
 * @param raw the text the person typed
 * @param defaultUnit the unit used when the text has no unit (the selected unit system)
 * @returns feet, or NaN when the text is not a length above zero
 *
 * Accepted forms (spaces optional): 250 mm, 25 cm, 2.5 m, 1.2 km, 27", 27 in,
 * 3 1/2", 10', 10 ft, 2.25 ft, 2'3", 2' 3 1/2", 2 ft 3 in, 5 yd, 0.5 mi, 12-6.
 * Rejected: zero, negatives, scientific notation (1e3), unknown units, and
 * inch parts of 12 or more in a feet-inches form (14" after a foot mark is a typo).
 */
export function parseLengthFeet(raw: string, defaultUnit: LengthUnit): number {
  const s = normalizeMarks(String(raw ?? "")).trim().replace(/\s+/g, " ");
  if (!s) return NaN;

  let mm: number;
  let m = s.match(FEET_INCHES);
  if (m) {
    const ft = numberOf(m[1]);
    const inch = numberOf(m[2]);
    if (!(inch < 12)) return NaN;
    mm = ft * MM_PER_FT + inch * MM_PER_IN;
  } else if ((m = s.match(DASH_FEET_INCHES))) {
    const ft = Number(m[1]);
    const inch = numberOf(m[2]);
    if (!(inch < 12)) return NaN;
    mm = ft * MM_PER_FT + inch * MM_PER_IN;
  } else if ((m = s.match(SINGLE))) {
    const value = numberOf(m[1]);
    const unit: LengthUnit = m[2] ? UNIT_ALIASES[m[2].toLowerCase()] : defaultUnit;
    mm = value * MM_PER_UNIT[unit];
  } else {
    return NaN;
  }

  if (!Number.isFinite(mm)) return NaN;
  // round away floating-point noise (1.2 × 1e6 is not exact) so equal lengths match
  mm = Math.round(mm * 1e6) / 1e6;
  if (!(mm > 0)) return NaN;
  return mm / MM_PER_FT;
}
