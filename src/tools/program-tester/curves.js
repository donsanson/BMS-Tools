// Function Block blocks that turn one value into another with their settings, without a memory. All were compared
// with the simulation of the Menta editor 7.1 (unit 23, step 3); where its help says something else, the editor counts.

const LIST = "list"; // a setting with any number of values

/** `make(settings)` → (inputs) → output. `params`: how many settings. */
export const CURVES = {
  LIMIT: {
    inputs: 1,
    params: 2,
    make:
      ([low, high]) =>
      ([v]) =>
        v < low ? low : v > high ? high : v,
  },
  MAX: { inputs: 2, params: 0, make: () => (v) => Math.max(...v) },
  MIN: { inputs: 2, params: 0, make: () => (v) => Math.min(...v) },
  PRCNT: {
    inputs: 1,
    params: 2,
    make:
      ([zero, full]) =>
      ([v]) =>
        zero === full ? zero : Math.min(Math.max((100 * (v - zero)) / (full - zero), 0), 100), // equal ends: as the editor does
  },
  CURVE: { inputs: 1, params: LIST, make: curve },
  VECTOR: { inputs: 1, params: LIST, make: vector },
  POLY: {
    inputs: 1,
    params: LIST,
    make:
      (factors) =>
      ([v]) =>
        factors.reduceRight((sum, factor) => sum * v + factor, 0),
  },
  ENTH: { inputs: 2, params: 0, make: () => enthalpy },
};

/** The corners of a CURVE setting `limit, x1, y1, x2, y2, …`; throws what is wrong with them. */
export function cornersOf([, ...numbers]) {
  if (numbers.length % 2) throw new Error("block CURVE has an x without a y");
  const corners = [];
  for (let i = 0; i < numbers.length; i += 2) corners.push([numbers[i], numbers[i + 1]]);
  // with one point the editor calculates with what happens to stand in its memory
  if (corners.length < 2) throw new Error("block CURVE needs two points or more");
  if (corners.some(([x], i) => i && x < corners[i - 1][0])) throw new Error("block CURVE needs its points in the order of x");
  return corners;
}

/** Straight lines between the points. Where two points have one x, the first counts up to that x, the second after it. */
function curve(settings) {
  const corners = cornersOf(settings);
  const isLimited = settings[0] !== 0;
  const [first, last] = [corners[0], corners.at(-1)];
  return ([v]) => {
    if (isLimited && v < first[0]) return first[1];
    if (isLimited && v > last[0]) return last[1];
    const found = corners.findIndex(([x], i) => i && v <= x);
    const i = found < 0 ? corners.length - 1 : found;
    const [[x1, y1], [x2, y2]] = [corners[i - 1], corners[i]];
    if (x1 === x2) return v <= x1 ? y1 : y2;
    return y1 + ((v - x1) * (y2 - y1)) / (x2 - x1);
  };
}

/** Values at equal distances from Xmin to Xmax, straight lines between them, the end values outside. */
function vector([low, high, ...values]) {
  if (values.length < 2) throw new Error("block VECTOR needs two values or more");
  return ([v]) => {
    if (v <= low) return values[0];
    if (v >= high) return values.at(-1);
    const at = ((v - low) / (high - low)) * (values.length - 1);
    const i = Math.min(Math.floor(at), values.length - 2);
    return values[i] + (at - i) * (values[i + 1] - values[i]);
  };
}

/** Moist air at normal pressure in kJ/kg, from °C and % (ASHRAE 2001, chapter 6, as the help of the editor gives it). */
function enthalpy([t, humidity]) {
  const T = t + 273.15;
  const saturated = Math.exp(
    -5.8002206e3 / T + 1.3914993 - 4.8640239e-2 * T + 4.1764768e-5 * T ** 2 - 1.4452093e-8 * T ** 3 + 6.5459673 * Math.log(T),
  );
  const steam = (humidity * saturated) / 100;
  const h = 1.006 * t + ((0.62198 * steam) / (101325 - steam)) * (2501 + 1.805 * t);
  if (!Number.isFinite(h)) throw new Error("ENTH has no result for this value");
  return h;
}
