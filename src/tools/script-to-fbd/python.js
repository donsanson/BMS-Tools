// The Python behaviour the desktop converter relies on, so this port gives the same text and makes the
// same choices: the seeded random generator of its self-test, and how numbers are written and rounded.

/** A calculation Python refuses (overflow, a root of a negative number ...). */
export class MathError extends Error {}

/** random.Random(seed): MT19937 with Python's seeding and draws. */
export class Random {
  constructor(seed) {
    const mt = (this.mt = new Uint32Array(624));
    mt[0] = 19650218;
    for (let i = 1; i < 624; i++) mt[i] = Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i;
    let i = 1;
    const next = () => {
      if (++i >= 624) {
        mt[0] = mt[623];
        i = 1;
      }
    };
    for (let k = 624; k; k--) {
      mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525)) + seed;
      next();
    }
    for (let k = 623; k; k--) {
      mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941)) - i;
      next();
    }
    mt[0] = 0x80000000;
    this.at = 624;
  }
  bits32() {
    const mt = this.mt;
    if (this.at >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.at = 0;
    }
    let y = mt[this.at++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    return (y ^ (y >>> 18)) >>> 0;
  }
  random() {
    const a = this.bits32() >>> 5;
    const b = this.bits32() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  }
  uniform(a, b) {
    return a + (b - a) * this.random();
  }
  choice(list) {
    const k = 32 - Math.clz32(list.length);
    let r;
    do r = this.bits32() >>> (32 - k);
    while (r >= list.length);
    return list[r];
  }
}

/** int(x) as a number; refuses what Python refuses. */
export function toInt(v) {
  if (!Number.isFinite(v)) throw new MathError(`cannot convert float ${Number.isNaN(v) ? "NaN" : "infinity"} to integer`);
  return Math.trunc(v) + 0;
}

/** a % b of whole numbers: the result has the sign of b. */
export function floorMod(a, b) {
  const r = a % b;
  return (r !== 0 && r < 0 !== b < 0 ? r + b : r) + 0;
}

/** repr(float) */
export function repr(v) {
  if (Number.isNaN(v)) return "nan";
  if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
  const [mantissa, e] = v.toExponential().split("e");
  const exp = Number(e);
  if (exp < -4 || exp >= 16) return `${mantissa}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  if (Object.is(v, -0)) return "-0.0";
  if (Number.isInteger(v)) return `${v}.0`;
  const digits = mantissa.replace(/[-.]/g, "");
  const sign = v < 0 ? "-" : "";
  return exp < 0 ? `${sign}0.${"0".repeat(-exp - 1)}${digits}` : `${sign}${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`;
}

/** A number as the converter writes it: 21, 0.5, 1e-05. */
export const fmtnum = (v) => (toInt(v) === v ? String(BigInt(v)) : repr(v));

/** f"{v:g}" */
export function general(v) {
  if (!Number.isFinite(v)) return repr(v);
  if (v === 0) return Object.is(v, -0) ? "-0" : "0";
  const [mantissa, e] = v.toExponential(5).split("e");
  const exp = Number(e);
  const trim = (s) => (s.includes(".") ? s.replace(/\.?0+$/, "") : s);
  if (exp < -4 || exp >= 6) return `${trim(mantissa)}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  return trim(v.toFixed(5 - exp));
}

/** f"{v:.nf}": exact halves go to the even digit. */
export function fixed(v, n) {
  const twice = v * 10 ** n * 2;
  const half = Number.isInteger(v * 2 ** (n + 1)) && Math.abs(twice % 2) === 1;
  return half ? ((2 * Math.round(twice / 4)) / 10 ** n).toFixed(n) : v.toFixed(n);
}

/** round(v, n) */
export const round = (v, n = 0) => Number(fixed(v, n));

/** sorted(list, key=...) for a key that is a number, a text or a list of numbers. */
export function sortedBy(list, key) {
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const order = (a, b) => (Array.isArray(a) ? a.map((x, i) => compare(x, b[i])).find((c) => c) || 0 : compare(a, b));
  return list
    .map((x) => [key(x), x])
    .sort((a, b) => order(a[0], b[0]))
    .map((p) => p[1]);
}

/** max(list, key=...) / min(list, key=...): the first of the best. */
export const maxBy = (list, key) => list.reduce((best, x) => (best === undefined || key(x) > key(best) ? x : best), undefined);
export const minBy = (list, key) => maxBy(list, (x) => -key(x));

/** str.splitlines() */
export function splitLines(text) {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/); // eslint-disable-line no-control-regex
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}
