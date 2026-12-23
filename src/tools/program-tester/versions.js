// Before / after (unit 20): the same test cases on two versions of a program,
// usually the backup before and after an upgrade.
import { runCase } from "./cases.js";

const key = (text) => text.toLowerCase();

/**
 * Pairs the programs of two backups: by path (case does not matter), then by a name
 * that is unique among the programs left on both sides.
 * @returns {{before?: object, after?: object}[]} in the order of `before`, then the ones only after
 */
export function matchPrograms(before, after) {
  const partner = new Map();
  const taken = new Set();
  const byPath = new Map(after.map((p) => [key(p.path), p]));
  for (const p of before) {
    const q = byPath.get(key(p.path));
    if (q && !taken.has(q)) {
      partner.set(p, q);
      taken.add(q);
    }
  }
  const count = (list) => {
    const n = new Map();
    for (const p of list) n.set(key(p.name), (n.get(key(p.name)) || 0) + 1);
    return n;
  };
  const leftBefore = before.filter((p) => !partner.has(p));
  const leftAfter = after.filter((p) => !taken.has(p));
  const [nb, na] = [count(leftBefore), count(leftAfter)];
  for (const p of leftBefore) {
    if (nb.get(key(p.name)) !== 1 || na.get(key(p.name)) !== 1) continue;
    const q = leftAfter.find((x) => key(x.name) === key(p.name));
    partner.set(p, q);
    taken.add(q);
  }
  return [
    ...before.map((p) => (partner.has(p) ? { before: p, after: partner.get(p) } : { before: p })),
    ...after.filter((q) => !taken.has(q)).map((q) => ({ after: q })),
  ];
}

const names = (list) => new Set(list.map((x) => key(x.name)));
const missing = (a, b) => [...a].filter((x) => !b.has(x));

/** Value of an output at a time, from its timeline. */
function valueAt(line, time) {
  let v = line[0]?.[1];
  for (const [t, value] of line) if (t <= time) v = value;
  return v;
}

/** The first place two runs of one case differ, or null. Change times may differ by `slack` seconds. */
function firstDifference(a, b, slack) {
  let first = null;
  for (const output of Object.keys(a.timeline)) {
    const [x, y] = [a.timeline[output], b.timeline[output]];
    for (let k = 0; k < Math.max(x.length, y.length); k++) {
      const same = x[k] && y[k] && x[k][1] === y[k][1] && (k === 0 || Math.abs(x[k][0] - y[k][0]) <= slack);
      if (same) continue;
      const time = Math.min(x[k]?.[0] ?? Infinity, y[k]?.[0] ?? Infinity);
      if (!first || time < first.time) first = { time, output, before: valueAt(x, time), after: valueAt(y, time) };
      break;
    }
  }
  return first;
}

/**
 * Runs the cases of both explorations on both versions.
 * @returns {{result: "Same" | "Different" | "Only before" | "Only after" | "Not testable", reason?: string, cases?: number,
 *   first?: {case: number, testCase: object, time: number, output: string, before: number | null, after: number | null}}}
 */
export function compareVersions(before, after, beforeExploration, afterExploration) {
  if (!after) return { result: "Only before" };
  if (!before) return { result: "Only after" };
  const why = [
    beforeExploration.testable ? "" : `before: ${beforeExploration.reason}`,
    afterExploration.testable ? "" : `after: ${afterExploration.reason}`,
  ].filter(Boolean);
  if (why.length) return { result: "Not testable", reason: why.join(" ") };

  const free = (p) => names([...p.inputs, ...p.settings]);
  const [ib, ia, ob, oa] = [free(before), free(after), names(before.outputs), names(after.outputs)];
  const onlyBefore = [...missing(ib, ia), ...missing(ob, oa)];
  const onlyAfter = [...missing(ia, ib), ...missing(oa, ob)];
  if (onlyBefore.length || onlyAfter.length) {
    const nameOf = (p, k) => [...p.inputs, ...p.settings, ...p.outputs].find((x) => key(x.name) === k).name;
    const parts = [
      onlyBefore.length ? `only before: ${onlyBefore.map((k) => nameOf(before, k)).join(", ")}` : "",
      onlyAfter.length ? `only after: ${onlyAfter.map((k) => nameOf(after, k)).join(", ")}` : "",
    ];
    return { result: "Different", reason: `Inputs, settings or outputs differ (${parts.filter(Boolean).join("; ")}).` };
  }

  // Every case also without its settings, so each version runs with its own saved settings.
  const settings = names(before.settings);
  const withoutSettings = (c) => ({
    ...c,
    steps: c.steps.map((s) => ({ ...s, set: Object.fromEntries(Object.entries(s.set).filter(([n]) => !settings.has(key(n)))) })),
  });
  const seen = new Set();
  const found = [...beforeExploration.cases, ...afterExploration.cases];
  const cases = [...found, ...found.map(withoutSettings)].filter((c) => {
    const text = JSON.stringify(c);
    return !seen.has(text) && seen.add(text);
  });
  // Only between different cycle times may a change come up to one cycle of the slower program later.
  const [cb, ca] = [before.cycle || 1, after.cycle || 1];
  const slack = cb === ca ? 0 : Math.max(cb, ca);
  const rename = (c, p) => {
    // the same names may be written in another case in the other version
    const proper = new Map([...p.inputs, ...p.settings].map((x) => [key(x.name), x.name]));
    return {
      ...c,
      steps: c.steps.map((s) => ({ ...s, set: Object.fromEntries(Object.entries(s.set).map(([n, v]) => [proper.get(key(n)), v])) })),
    };
  };
  for (const [i, c] of cases.entries()) {
    const d = firstDifference(runCase(before, rename(c, before), { goals: [] }), runCase(after, rename(c, after), { goals: [] }), slack);
    if (d) return { result: "Different", cases: cases.length, first: { case: i, testCase: c, ...d } };
  }
  const changed = before.settings
    .map((s) => [s, after.settings.find((x) => key(x.name) === key(s.name))])
    .filter(([s, t]) => s.saved !== t.saved)
    .map(([s, t]) => `${s.name} is ${s.saved ?? "not saved"} before, ${t.saved ?? "not saved"} after`);
  if (changed.length)
    return {
      result: "Different",
      cases: cases.length,
      reason: `Settings differ: ${changed.join("; ")}. The tested cases show no difference in the outputs.`,
    };
  return { result: "Same", cases: cases.length };
}
