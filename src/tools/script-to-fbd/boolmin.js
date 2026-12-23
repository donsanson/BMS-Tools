// The shortest text of an on/off expression (truth table, Quine-McCluskey), and latches: a value that
// depends on its own previous value and is set by one condition and reset by another. Comparisons are
// taken as independent parts: that can miss a simplification, never make a wrong one.
import { AND, FALSE, NOT, OR, TRUE, isBinary, isExpr, isLeaf } from "./expr.js";
import { PySet } from "./pyset.js";
import { maxBy, minBy, sortedBy } from "./python.js";

const MAX_PARTS = 8;
const isBit = (x) => x.op === "num" && (x.a[0] === 0 || x.a[0] === 1);
const testsBit = (x, kinds) => (x.op === "=" || x.op === "<>") && isBinary(x.a[0], kinds) && isBit(x.a[1]);

/** The independent parts of an on/off expression, in the order of first use. */
function partsOf(e, kinds) {
  const parts = new Set();
  const walk = (x) => {
    if (isBit(x)) return;
    if (x.op === "and" || x.op === "or" || x.op === "not") x.a.forEach(walk);
    else if (x.op === "truth" && isBinary(x.a[0], kinds)) walk(x.a[0]);
    else if (x.op === "cond" && isBinary(x.a[1], kinds) && isBinary(x.a[2], kinds)) x.a.forEach(walk);
    else if (testsBit(x, kinds)) walk(x.a[0]);
    else parts.add(x);
  };
  walk(e);
  return [...parts];
}

function truth(x, at) {
  if (at.has(x)) return at.get(x);
  const v = (i) => truth(x.a[i], at);
  switch (x.op) {
    case "num":
      return x.a[0] !== 0;
    case "and":
      return v(0) && v(1);
    case "or":
      return v(0) || v(1);
    case "not":
      return !v(0);
    case "truth":
      return v(0);
    case "cond":
      return v(0) ? v(1) : v(2);
    case "=":
      return v(0) === (x.a[1].a[0] === 1);
    case "<>":
      return v(0) !== (x.a[1].a[0] === 1);
  }
  throw new Error(`no truth value for ${x.op}`);
}

const rows = (n) => Array.from({ length: 2 ** n }, (_, i) => (n ? i.toString(2).padStart(n, "0") : ""));

/** The rows (one digit per part) in which e is on. */
function onRows(e, parts, fixed = []) {
  const on = new PySet();
  for (const row of rows(parts.length)) if (truth(e, new Map([...fixed, ...parts.map((p, i) => [p, row[i] === "1"])]))) on.add(row);
  return on;
}

const covers = (p, m) => [...p].every((c, k) => c === "-" || c === m[k]);
const fixedDigits = (p) => p.length - p.split("-").length + 1;

/** A short list of terms that together cover exactly the rows `on` (rows in `free` may be covered too). */
export function minimise(on, free = new PySet()) {
  if (!on.size) return [];
  let cubes = new PySet(on.union(new PySet(free)));
  cubes = new PySet([...cubes]);
  const primes = new PySet();
  while (cubes.size) {
    const next = new PySet();
    const used = new PySet();
    const list = [...cubes];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i], list[j]];
        let at = -1;
        let count = 0;
        for (let k = 0; k < a.length && count < 2; k++)
          if (a[k] !== b[k]) {
            count++;
            at = k;
          }
        if (count !== 1 || a[at] === "-" || b[at] === "-") continue;
        next.add(`${a.slice(0, at)}-${a.slice(at + 1)}`);
        used.add(a);
        used.add(b);
      }
    primes.merge(cubes.minus(used));
    cubes = next;
  }
  const list = sortedBy([...primes], fixedDigits);
  const cover = [];
  let todo = [...new PySet(on)];
  for (const m of todo) {
    const of = list.filter((p) => covers(p, m));
    if (of.length === 1 && !cover.includes(of[0])) cover.push(of[0]);
  }
  todo = todo.filter((m) => !cover.some((p) => covers(p, m)));
  while (todo.length) {
    // most rows first, then the shortest term
    const best = maxBy(list, (p) => todo.filter((m) => covers(p, m)).length * 100 - fixedDigits(p));
    cover.push(best);
    todo = todo.filter((m) => !covers(best, m));
  }
  return cover;
}

const sumOfProducts = (cover, parts) =>
  cover
    .map((p) => [...p].reduce((t, c, k) => (c === "-" ? t : AND(t, c === "1" ? parts[k] : NOT(parts[k]))), TRUE))
    .reduce((r, t) => (r === null ? t : OR(r, t)), null) ?? FALSE;
/** From the terms of the rows that are off. */
const productOfSums = (cover, parts) =>
  cover
    .map((p) => [...p].reduce((t, c, k) => (c === "-" ? t : OR(t, c === "1" ? NOT(parts[k]) : parts[k])), FALSE))
    .reduce((r, t) => (r === null ? t : AND(r, t)), null) ?? TRUE;

const size = (x) => (isLeaf(x) ? 1 : (x.op === "not" ? 1.5 : 1) + x.a.filter(isExpr).reduce((s, a) => s + size(a), 0));

const COMPARE = {
  "<": (x, c) => x < c,
  ">": (x, c) => x > c,
  "<=": (x, c) => x <= c,
  ">=": (x, c) => x >= c,
  "=": (x, c) => x === c,
  "<>": (x, c) => x !== c,
};
export const FLIPPED = { "<": ">", ">": "<", "<=": ">=", ">=": "<=", "=": "=", "<>": "<>" };

/** Rows that cannot happen because several parts compare the same value with numbers. */
function impossibleRows(parts) {
  const groups = new Map();
  parts.forEach((p, i) => {
    if (!COMPARE[p.op]) return;
    const [l, r] = p.a;
    if ((l.op === "num") === (r.op === "num")) return;
    const [key, c, op] = r.op === "num" ? [l, r.a[0], p.op] : [r, l.a[0], FLIPPED[p.op]];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push([i, op, c]);
  });
  const several = [...groups.values()].filter((g) => g.length > 1);
  const bad = new PySet();
  if (!several.length) return bad;
  const points = several.map((g) => {
    const cs = [...new Set(g.map((x) => x[2]))].sort((a, b) => a - b);
    return [cs[0] - 1, cs[cs.length - 1] + 1, ...cs, ...cs.slice(1).map((y, i) => (cs[i] + y) / 2)];
  });
  for (const row of rows(parts.length))
    if (several.some((g, k) => !points[k].some((t) => g.every(([i, op, c]) => COMPARE[op](t, c) === (row[i] === "1"))))) bad.add(row);
  return bad;
}

/** The shortest of: the expression itself, a sum of products, a product of sums. */
export function shortest(e, kinds) {
  const parts = partsOf(e, kinds);
  if (parts.length > MAX_PARTS) return e;
  const none = new PySet();
  const on = onRows(e, parts);
  const off = new PySet(rows(parts.length)).minus(on);
  return minBy([e, sumOfProducts(minimise(on.minus(none)), parts), productOfSums(minimise(off.minus(none)), parts)], size);
}

/** {set, reset} when e is a latch of `previous` (its own last value), otherwise null. */
export function latchOf(e, previous, kinds) {
  const all = partsOf(e, kinds);
  if (!all.includes(previous) || all.length > MAX_PARTS) return null;
  const parts = all.filter((p) => p !== previous);
  const never = impossibleRows(parts);
  const set = onRows(e, parts, [[previous, false]]).minus(never);
  const keep = onRows(e, parts, [[previous, true]]).minus(never);
  const every = new PySet(rows(parts.length)).minus(never);
  if (!set.isSubsetOf(keep) || !set.size || keep.size === every.size) return null; // toggles, never set or never reset
  const free = new PySet(never);
  return {
    set: sumOfProducts(minimise(set, free), parts),
    reset: minBy([sumOfProducts(minimise(every.minus(keep), free), parts), productOfSums(minimise(keep, free), parts)], size),
  };
}
