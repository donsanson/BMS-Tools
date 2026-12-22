// "Test all" search (unit 20): makes test cases for one program until every
// goal of its logic was reached, nothing new is found, or the budget is used.
// Deterministic: the random series is seeded with the program's path.
import { candidatesFor, clockStarts, comparedNumbers, FIRST_DAY, holdTimes, seeded } from "./candidates.js";
import { runCase } from "./cases.js";
import { listGoals } from "./goals.js";
import { compileFormula } from "./formula.js";
import { NEXT_CYCLE, TIMED } from "./memory.js";
import { createSimulator, upstream } from "./simulator.js";
import { comparisonsOf, parseScript } from "./script-parser.js";
import { statementsOf } from "./goals.js";
import { mutantsOf } from "./mutants.js";

/** Most program cycles one program may use. */
export const MOST_CYCLES = 200_000;
/** Most runs of a case for one program (short cases cost little time in cycles, but each run costs a start). */
export const MOST_RUNS = 5_000;
/** Most cases kept for one program. */
export const MOST_CASES = 1_000;
/** All combinations of the candidate values are tried up to this many, for programs without memory. */
export const MOST_COMBINATIONS = 4_096;
/** The search stops after this many cases in a row that reach nothing new. */
const PATIENCE = 300;
const MOST_STEPS = 6;
const MAGNITUDES = [1, 10, 100, 1e3, 1e4, 1e5, 1e6];
const HALVINGS = 30;
/** Most cases kept near the limits of one comparison. */
const MOST_BOUNDARIES = 10;
/** Most runs the directed search spends on one goal. */
const MOST_RUNS_PER_GOAL = 300;
/** Combinations of the inputs feeding one block that are tried for its On or Off. */
const MOST_LOCAL = 1_024;
/** Most On / Off inputs of one condition whose combinations are tried (2^12 = 4,096 quick evaluations). */
const MOST_TRUTH = 12;
/** Values outside the candidates each analog input is also tried at: below zero, and far above (at least this, else ten times its highest candidate). */
const OUTSIDE_BELOW = -100;
const OUTSIDE_ABOVE = 1_000;
/** Most combinations tried to find where a condition and its faulty copy disagree (evaluations, not runs). */
const MOST_DISAGREE = 65_536;
/** Reasons that do not depend on values: the block cannot run at all. */
const CANNOT_RUN = /not supported|not connected|inputs connected|depends on itself/;
const SOURCES = new Set(["BI", "RI", "PVB", "PVR", "PVI"]);
const FORMULAS = new Set(["XPB", "XPR", "XPI"]);

const key = (name) => name.toLowerCase();

/** Why a program cannot be tested, or "" when it can. */
function whyNot(program, candidates) {
  if (program.isFunction) return "A script function is tested through the programs that call it.";
  if (program.kind !== "Script" && !program.diagram) return program.problem || "This program has no diagram.";
  let sim;
  try {
    sim = createSimulator(program, { start: FIRST_DAY(), fresh: true });
  } catch (e) {
    return e.message;
  }
  if (program.kind === "Script") return "";
  sim.force(Object.fromEntries(program.inputs.map((p) => [p.name, candidates.get(key(p.name))[0]])));
  sim.step();
  for (const id of program.diagram.keys()) {
    const v = sim.block(id);
    if (typeof v === "string" && CANNOT_RUN.test(v)) return v[0].toUpperCase() + v.slice(1) + ".";
  }
  return "";
}

const hasMemory = (program) =>
  program.kind === "Script" || [...program.diagram.values()].some((b) => b.type in NEXT_CYCLE || b.type in TIMED);

/**
 * @param {object} program from `readPrograms`
 * @param {{mostCycles?: number, patience?: number}} [options] `patience`: random cases in a row
 *   without anything new before the search stops
 * @returns {{testable: false, reason: string} | {testable: true, goals: import("./goals.js").Goal[], reached: Set<string>,
 *   proof: Map<string, number>,
 *   cases: import("./cases.js").Case[], allCombinations: boolean, cycles: number, runs: number,
 *   problems: {case: number, time: number, output: string, reason: string}[]}}
 */
export function explore(program, { mostCycles = MOST_CYCLES, patience = PATIENCE } = {}) {
  const candidates = candidatesFor(program);
  const reason = whyNot(program, candidates);
  if (reason) return { testable: false, reason };

  const goals = listGoals(program);
  const random = seeded(program.path);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const holds = holdTimes(program);
  const clocks = clockStarts(program);
  const cycle = program.cycle || 1;
  const free = [...program.inputs, ...program.settings].map((p) => p.name);
  const valuesOf = (name) => candidates.get(key(name));

  const reached = new Set();
  const seen = new Set(); // reasons of outputs without a certain value
  const cases = [];
  const adds = []; // per kept case: the goals and reasons it was the first to show
  const problems = [];
  const values = new Map(); // output → values seen in any case: an output "changes" once it had two
  let cycles = 0;
  let runs = 0;

  const length = (c) => c.steps.reduce((n, s) => n + Math.max(1, Math.round(s.hold / cycle)), 0);
  const fits = (c) => runs < MOST_RUNS && cycles + length(c) <= mostCycles;
  const spent = () => cycles >= mostCycles || runs >= MOST_RUNS || cases.length >= MOST_CASES;
  const full = () => reached.size === goals.length || spent();
  let attempting = false;
  const tried = new Map(); // input → values set in any run
  const note = (c) => {
    for (const step of c.steps)
      for (const [name, v] of Object.entries(step.set)) {
        if (!tried.has(name)) tried.set(name, new Set());
        tried.get(name).add(v);
      }
  };
  // A trial run (directed search, boundaries, faults) that shows a new problem keeps its
  // case, so every problem the search met is reported with a case that shows it.
  const run = (c, listen) => {
    const r = runCase(program, c, { goals, listen });
    cycles += r.cycles;
    runs++;
    note(c);
    if (!attempting && cases.length < MOST_CASES && r.problems.some((p) => !seen.has(p.reason))) keep(c, [], r.problems);
    return r;
  };
  /** Keeps a case with the goals and the new problems it was the first to show. */
  function keep(c, fresh, shown, extra = {}) {
    const reasons = shown.filter((p) => !seen.has(p.reason));
    for (const id of fresh) reached.add(id);
    for (const p of reasons) {
      seen.add(p.reason);
      problems.push({ case: cases.length, time: p.time, output: p.output, reason: p.reason, ...extra });
    }
    cases.push(structuredClone(c));
    adds.push({ goals: fresh, reasons: reasons.map((p) => p.reason) });
  }

  /** Runs a case and keeps it when it shows something new. @returns {boolean} kept */
  function attempt(c, { always = false } = {}) {
    if (!fits(c)) return false;
    attempting = true;
    const r = run(c);
    attempting = false;
    for (const check of r.checks)
      for (const [name, v] of Object.entries(check.outputs)) {
        if (v === null) continue;
        if (!values.has(name)) values.set(name, new Set());
        values.get(name).add(v);
        if (values.get(name).size > 1) r.reached.add(`out:${name}:changes`);
      }
    const fresh = [...r.reached].filter((id) => !reached.has(id));
    const reasons = r.problems.filter((p) => !seen.has(p.reason));
    if (!always && !fresh.length && !reasons.length) return false;
    keep(c, fresh, r.problems);
    return true;
  }

  const allInputs = (choose) => Object.fromEntries(program.inputs.map((p) => [p.name, choose(p)]));
  const someFree = (set = {}) => {
    const count = 1 + Math.floor(random() * 3);
    for (let i = 0; i < count && free.length; i++) {
      const name = pick(free);
      set[name] = pick(valuesOf(name));
    }
    return set;
  };
  const newCase = () => {
    const steps = [{ set: someFree(allInputs((p) => pick(valuesOf(p.name)))), hold: pick(holds) }];
    const count = 1 + Math.floor(random() * MOST_STEPS);
    while (steps.length < count) steps.push({ set: someFree(), hold: pick(holds) });
    return { clock: pick(clocks), steps };
  };
  const vary = (original) => {
    const c = structuredClone(original);
    const what = Math.floor(random() * 5);
    const step = pick(c.steps);
    if (what === 0 && free.length) {
      const name = pick(free);
      step.set[name] = pick(valuesOf(name));
    } else if (what === 1) step.hold = pick(holds);
    else if (what === 2 && c.steps.length < MOST_STEPS) c.steps.push({ set: someFree(), hold: pick(holds) });
    else if (what === 3 && c.steps.length > 1) c.steps.splice(1 + Math.floor(random() * (c.steps.length - 1)), 1);
    else c.clock = pick(clocks);
    return c;
  };

  // Seeds: every input at its saved value, at its highest and lowest candidate, and On / Off
  // inputs and numbers at opposite ends (an enable with a reset, a run with a value).
  const longest = holds.at(-1);
  const highest = (p) => valuesOf(p.name).at(-1);
  const lowest = (p) => valuesOf(p.name)[0];
  const seeds = [
    (p) => (Number.isFinite(p.saved) ? p.saved : 0),
    highest,
    lowest,
    (p) => (p.digital ? lowest(p) : highest(p)),
    (p) => (p.digital ? highest(p) : lowest(p)),
  ].map((choose) => ({ clock: FIRST_DAY(), steps: [{ set: allInputs(choose), hold: longest }] }));

  // 1. A program without memory and with few combinations: all of them. All are kept when
  // they fit in MOST_CASES (before / after then compares every combination); otherwise only
  // those that show something new.
  let allCombinations = false;
  const count = free.reduce((n, name) => n * valuesOf(name).length, 1);
  if (!hasMemory(program) && count <= MOST_COMBINATIONS) {
    allCombinations = true;
    for (let i = 0; i < count; i++) {
      let rest = i;
      const set = {};
      for (const name of free) {
        const values = valuesOf(name);
        set[name] = values[rest % values.length];
        rest = Math.floor(rest / values.length);
      }
      attempt({ clock: FIRST_DAY(), steps: [{ set, hold: cycle }] }, { always: count <= MOST_CASES });
    }
  } else {
    // 2. Seeds, then random cases and variations of kept ones.
    // The first seed is always kept (within the budget), so every program has a case.
    attempt({ ...seeds[0], steps: [{ ...seeds[0].steps[0], hold: Math.min(longest, mostCycles * cycle) }] }, { always: true });
    for (const seed of seeds.slice(1)) attempt(seed);
    // At most half the cycles go to random cases: the directed search needs the rest.
    for (let idle = 0; idle < patience && !full() && cycles < mostCycles / 2;) {
      const c = cases.length && random() < 0.5 ? vary(pick(cases)) : newCase();
      idle = attempt(c) ? 0 : idle + 1;
    }
  }

  // 3. Directed search: comparisons not yet true or false, the On of formulas whose
  // comparisons must hold together, delays not yet interrupted.
  for (const g of goals) {
    if (full()) break;
    if (reached.has(g.id)) continue;
    if ((g.kind === "true" || g.kind === "false") && g.where.index >= 0) direct(g);
    else if (g.kind === "true" && program.kind === "Script") chase(g);
    else if (g.kind === "on" && FORMULAS.has(program.diagram?.get(g.where.block)?.type)) chase(g);
    else if (g.kind === "interrupted") interrupt(g);
    if (!reached.has(g.id) && (g.kind === "on" || g.kind === "off") && !full()) combine(g);
  }

  /**
   * Every combination of the inputs that feed a block, set in the first seed: their
   * candidates, or only 0, 1, 100, the saved value and the compared numbers when those
   * are too many. Skipped above `MOST_LOCAL` combinations.
   */
  function combine(goal) {
    const exact = new Set([0, 1, 100, ...comparedNumbers(program)]);
    const names = namesFor(goal.where.block);
    let lists = names.map(valuesOf);
    const size = () => lists.reduce((n, l) => n * l.length, 1);
    if (size() > MOST_LOCAL)
      lists = names.map((name, i) => {
        const saved = program.values.get(key(name))?.saved;
        return lists[i].filter((v) => exact.has(v) || v === saved);
      });
    if (size() > MOST_LOCAL) return;
    const total = size();
    for (let i = 0; i < total; i++) {
      if (full()) return;
      const c = structuredClone(seeds[0]);
      let rest = i;
      names.forEach((name, n) => {
        c.steps[0].set[name] = lists[n][rest % lists[n].length];
        rest = Math.floor(rest / lists[n].length);
      });
      if (!fits(c)) return;
      if (run(c).reached.has(goal.id)) {
        attempt(c);
        return;
      }
    }
  }

  /**
   * Inputs and settings the If condition on a line depends on: named in it, or in the
   * assignments of the variables it names, at any depth. All of them when there are none.
   */
  function namesInCondition(line) {
    const namesOf = (node, into = new Set()) => {
      if (node && typeof node === "object") {
        if (node.op === "name") into.add(key(node.name));
        for (const n of Object.values(node)) if (typeof n === "object") namesOf(n, into);
      }
      return into;
    };
    const from = new Map(); // variable → names its assignments use
    for (const s of statementsOf(parseScript(program.code).lines))
      if (s.kind === "set")
        for (const target of s.names) {
          if (!from.has(key(target))) from.set(key(target), new Set());
          namesOf(s.value, from.get(key(target)));
        }
    const named = namesOf(ifAt(line)?.when);
    for (const name of named) for (const more of from.get(name) || []) named.add(more);
    const found = free.filter((name) => named.has(key(name)));
    return found.length ? found : free;
  }

  /** The If or Else If branch on a line of a script. */
  function ifAt(line) {
    for (const s of statementsOf(parseScript(program.code).lines))
      if (s.kind === "if") for (const b of s.branches) if (b.line === line) return b;
    return undefined;
  }

  function isDigital(name) {
    return [...program.inputs, ...program.settings].find((p) => p.name === name)?.digital;
  }

  /** Inputs and settings a decision depends on. */
  function namesFor(where) {
    if (program.kind === "Script") return namesInCondition(where);
    return [...upstream(program.diagram, program.diagram.get(where))].filter((b) => SOURCES.has(b.type) && b.name).map((b) => b.name);
  }

  function direct(goal) {
    const where = goal.where.block ?? goal.where.line;
    const prefix = program.kind === "Script" ? "l" : "b";
    const opposite = `${prefix}${where}:${goal.where.index}:${goal.kind === "true" ? "false" : "true"}`;
    const base = cases[adds.findIndex((a) => a.goals.includes(opposite))] ?? cases[0];
    const found = base && seek(goal, base);
    if (found) attempt(found);
  }

  /** Makes every comparison of a formula or a script condition true, one after the other, keeping the earlier ones. */
  function chase(goal) {
    const script = program.kind === "Script";
    const at = script ? goal.where.line : goal.where.block;
    let indexes;
    try {
      indexes = script
        ? [...comparisonsOf(ifAt(at)?.when).keys()]
        : compileFormula(program.diagram.get(at).param)
            .decisions.filter((d) => d.kind !== "?")
            .map((d) => d.index);
    } catch {
      return;
    }
    for (let base of seeds) {
      if (script) base = solveTruth(ifAt(at)?.when, base) ?? base;
      for (const index of indexes) {
        if (full()) return;
        const where = script ? { line: at, index } : { block: at, index };
        base = seek({ id: `${script ? "l" : "b"}${at}:${index}:true`, kind: "true", where }, base) ?? base;
      }
      if (attempt(base) && reached.has(goal.id)) return;
    }
  }

  /**
   * Inputs used as On / Off in a condition (joined by and, or, not) set so that the
   * condition is true, found by trying their combinations on the condition itself; the
   * other inputs keep their value in `base`. The simulator then has the last word.
   * @returns {object | null} a case like `base`
   */
  function solveTruth(condition, base) {
    const byKey = new Map(free.map((name) => [key(name), name]));
    const atoms = new Set();
    const collect = (n) => {
      if (n?.op === "name" && byKey.has(key(n.name))) atoms.add(byKey.get(key(n.name)));
      else if (n?.op === "and" || n?.op === "or") [n.a, n.b].forEach(collect);
      else if (n?.op === "not" || n?.op === "truth") collect(n.a);
    };
    collect(condition);
    const names = [...atoms];
    if (!names.length || names.length > MOST_TRUTH) return null;
    const values = { ...base.steps[0].set };
    for (let i = 0; i < 2 ** names.length; i++) {
      names.forEach((name, j) => (values[name] = (i >> j) & 1));
      if (truthOf(condition, values, byKey) !== 1) continue;
      const c = structuredClone(base);
      for (const step of c.steps) for (const name of names) delete step.set[name];
      for (const name of names) c.steps[0].set[name] = values[name];
      return c;
    }
    return null;
  }

  /** A case where the delay ran out, cut one cycle short, then the values of a seed again. */
  function interrupt(goal) {
    const { block, direction } = goal.where;
    const times = program.diagram.get(block).param.split(",").map(Number);
    const time = direction === "on" ? times[0] : times[1];
    const ranOut = adds.findIndex((a) => a.goals.includes(`b${block}:ran-out:${direction}`));
    if (ranOut < 0) return;
    for (let j = 0; j < cases[ranOut].steps.length; j++)
      for (const seed of seeds) {
        if (full()) return;
        const c = structuredClone(cases[ranOut]);
        c.steps = c.steps.slice(0, j + 1);
        c.steps[j].hold = Math.max(cycle, time - cycle);
        c.steps.push({ set: { ...seed.steps[0].set }, hold: 2 * cycle });
        if (attempt(c) && reached.has(goal.id)) return;
      }
  }

  /**
   * A case like `base` that reaches a comparison goal, found by changing one input: its
   * candidate values, then larger and larger steps, then halving where the two sides of the
   * comparison change places. @returns {object | null}
   */
  function seek(goal, base) {
    const where = goal.where.block ?? goal.where.line;
    const until = runs + MOST_RUNS_PER_GOAL;
    for (const name of namesFor(where)) {
      const digital = isDigital(name);
      const at = (x) => {
        const c = structuredClone(base);
        for (const s of c.steps) delete s.set[name];
        c.steps[0].set[name] = x;
        return c;
      };
      const measure = (x) => {
        const c = at(x);
        if (!fits(c) || runs >= until) return null;
        let diff = NaN;
        const r = run(c, (w, index, _, a, b) => {
          if (w === where && index === goal.where.index) diff = a - b;
        });
        return r.reached.has(goal.id) ? { hit: c } : { side: Math.sign(diff) };
      };
      const x0 = base.steps[0].set[name] ?? 0;
      const first = measure(x0);
      if (!first) return null;
      if (first.hit) return first.hit;
      for (const x of valuesOf(name)) {
        const m = measure(x);
        if (!m) return null;
        if (m.hit) return m.hit;
      }
      if (digital) continue;
      for (const size of MAGNITUDES)
        for (const sign of [1, -1]) {
          const x = x0 + sign * size;
          const m = measure(x);
          if (!m) return null;
          if (m.hit) return m.hit;
          if (Number.isNaN(m.side) || Number.isNaN(first.side) || m.side === first.side) continue;
          let [low, high] = [x0, x];
          for (let i = 0; i < HALVINGS; i++) {
            const middle = (low + high) / 2;
            const h = measure(middle);
            if (!h) return null;
            if (h.hit) return h.hit;
            if (h.side === first.side) low = middle;
            else high = middle;
          }
        }
    }
    return null;
  }

  // 4. Shorter cases: leave out steps while the case still shows what it was kept for.
  if (!allCombinations)
    cases.forEach((c, i) => {
      const shows = (candidate) => {
        if (!fits(candidate)) return false;
        const r = run(candidate);
        const reasons = new Set(r.problems.map((p) => p.reason));
        return adds[i].goals.every((id) => r.reached.has(id)) && adds[i].reasons.every((x) => reasons.has(x));
      };
      for (let j = c.steps.length - 1; j >= 1; j--) {
        const shorter = { ...c, steps: c.steps.filter((_, k) => k !== j) };
        if (shows(shorter)) c.steps = shorter.steps;
      }
    });

  // 5. Boundaries: each comparison also with the other candidates of its inputs (just
  // below, at and above the numbers it compares with), starting from every kept case, the
  // ones that showed the comparison first; a case that changes the outputs is kept, so a
  // limit that moves between two versions shows.
  if (!allCombinations)
    for (const g of goals) {
      if (spent()) break;
      if (g.kind !== "true" || !(g.where.index >= 0) || !reached.has(g.id)) continue;
      const opposite = g.id.replace(/:true$/, ":false");
      const showed = (i) => adds[i]?.goals.includes(g.id) || adds[i]?.goals.includes(opposite);
      const bases = [...cases.keys()].sort((a, b) => showed(b) - showed(a)).map((i) => cases[i]);
      const names = namesFor(g.where.block ?? g.where.line).filter((name) => !isDigital(name));
      const until = runs + MOST_RUNS_PER_GOAL;
      let kept = 0;
      for (const base of bases) {
        if (kept >= MOST_BOUNDARIES || runs >= until || !fits(base)) break;
        const seen = new Set([JSON.stringify(run(base).timeline)]);
        for (const name of names)
          for (const v of valuesOf(name)) {
            const c = structuredClone(base);
            for (const s of c.steps) delete s.set[name];
            c.steps[0].set[name] = v;
            if (kept >= MOST_BOUNDARIES || runs >= until || !fits(c) || cases.length >= MOST_CASES) break;
            const timeline = JSON.stringify(run(c).timeline);
            if (seen.has(timeline)) continue;
            seen.add(timeline);
            cases.push(c);
            kept++;
          }
      }
    }

  // 6. Sweep: every input and setting at each of its candidates, from the first case, so no
  // value is left out because the goals were reached without it (the backup's values are
  // often all 0). Then below zero and far above: a problem seen only there is marked
  // `outside` (the input may never take such a value).
  for (const name of free) {
    if (spent()) break;
    const base = cases[0];
    const at = (v) => {
      const c = structuredClone(base);
      for (const step of c.steps) delete step.set[name];
      c.steps[0].set[name] = v;
      return c;
    };
    for (const v of valuesOf(name)) {
      if (spent()) break;
      if (!tried.get(name)?.has(v)) attempt(at(v));
    }
    if (isDigital(name)) continue;
    for (const v of [OUTSIDE_BELOW, Math.max(OUTSIDE_ABOVE, 10 * valuesOf(name).at(-1))]) {
      const c = at(v);
      if (spent() || !fits(c)) break;
      const r = runCase(program, c, { goals });
      cycles += r.cycles;
      runs++;
      note(c);
      if (r.problems.some((p) => !seen.has(p.reason)) && cases.length < MOST_CASES)
        keep(c, [], r.problems, { outside: { name, value: v } });
    }
  }

  const faults = catchFaults();
  // 7. Proof: the first kept case that reaches each goal, so a person can replay it.
  // An output "changes" also when two cases show different values: then the case that showed
  // a value no earlier case did proves it, as in attempt().
  const proof = new Map();
  const shown = new Map(); // output → values of the cases before
  for (const [i, c] of cases.entries()) {
    if (proof.size === reached.size) break;
    const r = runCase(program, c, { goals });
    for (const check of r.checks)
      for (const [name, v] of Object.entries(check.outputs)) {
        if (v === null) continue;
        if (!shown.has(name)) shown.set(name, new Set());
        shown.get(name).add(v);
        if (shown.get(name).size > 1) r.reached.add(`out:${name}:changes`);
      }
    for (const id of r.reached) if (reached.has(id) && !proof.has(id)) proof.set(id, i);
  }
  const triedValues = new Map([...tried].map(([name, set]) => [name, [...set].sort((a, b) => a - b)]));
  return { testable: true, goals, reached, cases, allCombinations, cycles, runs, problems, faults, proof, tried: triedValues };

  /**
   * 6. Faults: every faulty copy (mutants.js) is run on the kept cases until one shows a
   * different output. For a copy none shows, cases are searched: a kept case with a longer
   * last hold, two kept cases one after the other (the first sets a state, the second
   * uses it), then changes to those. A case that catches a copy is kept. This phase has a
   * budget of its own, so the cases above are not cut short by it.
   */
  function catchFaults() {
    const copies = mutantsOf(program);
    let faultRuns = 0;
    let faultCycles = 0;
    const affordable = (c) => faultRuns < MOST_RUNS && faultCycles + 2 * length(c) <= mostCycles;
    const timeline = (p, c) => {
      const r = runCase(p, c);
      faultRuns++;
      faultCycles += r.cycles;
      return JSON.stringify(r.timeline);
    };
    const own = new Map();
    const ownOf = (c) => {
      if (!own.has(c)) own.set(c, timeline(program, c));
      return own.get(c);
    };
    const catches = (copy, c) => {
      try {
        return timeline(copy.program, c) !== ownOf(c);
      } catch {
        return false; // a copy the simulator cannot run is not a fault of the cases
      }
    };
    let open = copies.filter((copy) => !cases.some((c) => affordable(c) && catches(copy, c)));
    const missed = [];
    const longer = (c) => ({ ...c, steps: c.steps.map((s, k) => (k === c.steps.length - 1 ? { ...s, hold: longest } : s)) });
    const joined = (a, b) => ({ clock: a.clock, steps: [...a.steps, ...b.steps] });
    const changes = (i) => {
      const lines = JSON.parse(ownOf(cases[i]));
      return Object.values(lines).some((line) => line.length > 1);
    };
    while (open.length && !allCombinations) {
      const copy = open.shift();
      const where = copy.block === undefined ? `l${copy.line}:` : `b${copy.block}:`;
      const shows = (i) => !!adds[i]?.goals.some((id) => id.startsWith(where));
      const all = [...cases.keys()];
      const firsts = all.filter(changes);
      const seconds = [...all.filter(shows), ...all.filter((i) => !shows(i))];
      function* tries() {
        for (const i of seconds) yield longer(cases[i]);
        for (const i of firsts)
          for (const j of seconds)
            if (i !== j && cases[i].steps.length + cases[j].steps.length <= MOST_STEPS) {
              yield joined(cases[i], cases[j]);
              yield joined(cases[i], longer(cases[j]));
            }
      }
      const until = faultRuns + MOST_RUNS_PER_GOAL;
      let found = copy.line === undefined ? null : distinguish(copy);
      const iterator = tries();
      for (let attempts = 0; !found && faultRuns < until && attempts < 10 * MOST_RUNS_PER_GOAL; attempts++) {
        const next = iterator.next();
        const c = next.done ? vary(joined(cases[pick(firsts.length ? firsts : all)], cases[pick(seconds)])) : next.value;
        if (c.steps.length > MOST_STEPS || !affordable(c)) {
          if (next.done && !affordable(c)) break;
          continue;
        }
        if (catches(copy, c)) found = c;
      }
      if (!found) {
        missed.push(copy);
        continue;
      }
      if (cases.length >= MOST_CASES) {
        missed.push(copy);
        continue;
      }
      cases.push(found);
      adds.push({ goals: [], reasons: [] });
      open = open.filter((other) => !catches(other, found));
    }
    missed.push(...open);

    /**
     * A case for a faulty copy of a script: the inputs of the changed condition set so that
     * the condition and its copy disagree (tried on the conditions, at most MOST_DISAGREE
     * combinations of the candidates), the rest as in the first seed. @returns {object | null}
     */
    function distinguish(copy) {
      const conditionIn = (code) => {
        for (const st of statementsOf(parseScript(code).lines))
          if (st.kind === "if") for (const b of st.branches) if (b.line === copy.line) return b.when;
        return undefined;
      };
      const [mine, theirs] = [conditionIn(program.code), conditionIn(copy.program.code)];
      const byKey = new Map(free.map((name) => [key(name), name]));
      const names = new Set();
      const collect = (n) => {
        if (!n || typeof n !== "object") return;
        if (n.op === "name" && byKey.has(key(n.name))) names.add(byKey.get(key(n.name)));
        for (const v of Object.values(n)) if (typeof v === "object") collect(v);
      };
      collect(mine);
      const list = [...names];
      const lists = list.map(valuesOf);
      const total = lists.reduce((n, l) => n * l.length, 1);
      if (!list.length || total > MOST_DISAGREE) return null;
      const values = { ...seeds[0].steps[0].set };
      for (let i = 0; i < total; i++) {
        let rest = i;
        list.forEach((name, j) => {
          values[name] = lists[j][rest % lists[j].length];
          rest = Math.floor(rest / lists[j].length);
        });
        const [a, b] = [truthOf(mine, values, byKey), truthOf(theirs, values, byKey)];
        if (Number.isNaN(a) || Number.isNaN(b) || !a === !b) continue;
        const c = structuredClone(seeds[0]);
        Object.assign(c.steps[0].set, Object.fromEntries(list.map((name) => [name, values[name]])));
        return affordable(c) && catches(copy, c) ? c : null;
      }
      return null;
    }
    const strip = ({ id, block, line, text }) => ({ id, block, line, text });
    return { total: copies.length, caught: copies.length - missed.length, missed: missed.map(strip) };
  }
}

/**
 * The value of a script condition for given input values, as the script simulator gives
 * it: 1 or 0, or NaN when it depends on something else (a variable, the clock, a function).
 */
function truthOf(n, values, byKey) {
  const t = (x) => truthOf(x, values, byKey);
  if (!n || typeof n !== "object") return NaN;
  if (n.op === "number") return n.value;
  if (n.op === "name") return byKey.has(key(n.name)) ? (values[byKey.get(key(n.name))] ?? NaN) : NaN;
  if (n.op === "negative") return -t(n.a);
  if (n.op === "not" || n.op === "truth") {
    const a = t(n.a);
    return Number.isNaN(a) ? NaN : Number((a === 0) === (n.op === "not"));
  }
  if (n.op === "and" || n.op === "or") {
    const decides = n.op === "and" ? (v) => v === 0 : (v) => !Number.isNaN(v) && v !== 0;
    const a = t(n.a);
    if (decides(a)) return Number(n.op === "or");
    const b = t(n.b);
    if (decides(b)) return Number(n.op === "or");
    return Number.isNaN(a) || Number.isNaN(b) ? NaN : Number(n.op === "and");
  }
  const a = t(n.a);
  const b = t(n.b);
  if (Number.isNaN(a) || Number.isNaN(b)) return NaN;
  const ops = {
    "+": a + b,
    "-": a - b,
    "*": a * b,
    "=": Number(a === b),
    "<>": Number(a !== b),
    "<": Number(a < b),
    ">": Number(a > b),
    "<=": Number(a <= b),
    ">=": Number(a >= b),
  };
  return n.op in ops ? ops[n.op] : NaN;
}
