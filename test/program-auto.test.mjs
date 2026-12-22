// Program Tester "Test all" (unit 20): made-up programs only.
import test from "node:test";
import assert from "node:assert/strict";
import { readDiagram } from "../src/tools/program-tester/diagram.js";
import { compileFormula } from "../src/tools/program-tester/formula.js";
import { createSimulator } from "../src/tools/program-tester/simulator.js";

// ---------------- made-up programs ----------------
/** blocks = {id: [type, name, parameter, ...source ids]} */
export function aut(blocks) {
  const lines = ["[Aut]", "#0,11,5", "{108,65"];
  const targets = {};
  for (const [id, [type, name, param, ...from]] of Object.entries(blocks)) {
    lines.push(`#${id}   "${name}" [1,2,0,0] '0x10001','','GUID-${id}' = ${type} ${param}`);
    from.forEach((src, pin) => (targets[src] ??= []).push(`{60,32;${id},${pin}}`));
  }
  for (const [src, to] of Object.entries(targets)) lines.push(`>${src}:0 = {{50,42${to.join("")}}}`);
  return [...lines, ":50165", "}", "[Const]", "{", "}", "[Fin]"].join("\r\n");
}

const ROLE = { BI: "inputs", RI: "inputs", BO: "outputs", RO: "outputs", PVB: "settings", PVR: "settings", PVI: "settings" };

/** A Function Block program as `readPrograms` gives it. */
export function fbProgram(blocks, { saved = {}, cycle = 1, path = "/Programs/Test" } = {}) {
  const diagram = readDiagram(aut(blocks));
  const p = {
    path,
    name: path.split("/").at(-1),
    kind: "Function Block",
    cycle,
    problem: "",
    from: "program",
    inputs: [],
    outputs: [],
    settings: [],
  };
  p.values = new Map();
  p.diagram = diagram;
  for (const b of diagram.values()) {
    const role = ROLE[b.type];
    if (!role || !b.name) continue;
    const value = { saved: saved[b.name] ?? null, forced: null };
    p.values.set(b.name.toLowerCase(), value);
    p[role].push(Object.assign(value, { name: b.name, point: "", digital: ["BI", "BO", "PVB"].includes(b.type) }));
  }
  return p;
}

/** A Script program as `readPrograms` gives it; `declared` = {name: role or [role, digital]}. */
export function scriptProgram(code, { saved = {}, digital = [], path = "/Programs/Script", functions = new Map(), flowType = 0 } = {}) {
  const p = { path, name: path.split("/").at(-1), kind: "Script", cycle: 1, problem: "", from: "points", code, flowType, functions };
  p.values = new Map();
  p.inputs = [];
  p.outputs = [];
  p.settings = [];
  const declaration = /^\s*(?:numeric|boolean)\s+(input|output|public)\s+(.+)$/gim;
  for (const [, kind, list] of code.matchAll(declaration))
    for (const name of list.split(",").map((x) => x.trim())) {
      const value = { saved: saved[name] ?? null, forced: null };
      p.values.set(name.toLowerCase(), value);
      p[{ input: "inputs", output: "outputs", public: "settings" }[kind.toLowerCase()]].push(
        Object.assign(value, { name, point: "", digital: digital.includes(name) }),
      );
    }
  return p;
}

// ---------------- Task 1: probes ----------------
test("formula probes report every comparison and choice", () => {
  const seen = [];
  const f = compileFormula("A>2&B<=C?1:0", { probe: (...x) => seen.push(x) });
  assert.equal(f([3, 1, 1]), 1);
  assert.deepEqual(seen, [
    [0, ">", 3, 2],
    [1, "<=", 1, 1],
    [2, "?", 1],
  ]);
  assert.deepEqual(
    f.decisions.map((d) => [d.index, d.kind]),
    [
      [0, ">"],
      [1, "<="],
      [2, "?"],
    ],
  );
});

test("a simulator passes the probes of its formulas with the block", () => {
  const seen = [];
  const p = fbProgram({ 1: ["RI", "A", "()"], 2: ["XPB", "", "{A>26}", 1], 3: ["BO", "OUT", "()", 2] });
  const sim = createSimulator(p, { probe: (...x) => seen.push(x) });
  sim.force({ A: 30 });
  sim.step();
  assert.deepEqual(seen, [[2, 0, ">", 30, 26]]);
});

test("a script reports the comparisons and the result of its If conditions with the line", () => {
  const seen = [];
  const p = scriptProgram("Numeric Input A, B\nNumeric Output OUT\nIf A > 3 and B < 2 Then\n  OUT = 1\nEndif", { saved: { A: 5, B: 1 } });
  const sim = createSimulator(p, { probe: (...x) => seen.push(x) });
  sim.step();
  assert.deepEqual(seen, [
    [3, 0, ">", 5, 3],
    [3, 1, "<", 1, 2],
    [3, -1, "if", 1],
  ]);
});

test("a script started fresh starts outputs at 0", () => {
  const code = "Numeric Input A\nNumeric Output OUT\nIf A > 3 Then\n  OUT = 1\nEndif";
  const p = scriptProgram(code, { saved: { A: 0, OUT: 5 } });
  const sim = createSimulator(p);
  sim.step();
  assert.equal(sim.read("OUT").value, 5);
  const fresh = createSimulator(p, { fresh: true });
  fresh.step();
  assert.equal(fresh.read("OUT").value, 0);
});

// ---------------- Task 2: goals ----------------
import { createTracker, listGoals } from "../src/tools/program-tester/goals.js";

const latch = () =>
  fbProgram({
    1: ["BI", "A", "()"],
    2: ["BI", "B", "()"],
    3: ["XPB", "", "{A&B}", 1, 2],
    4: ["DELAY", "", "(5,0)", 3],
    5: ["SR", "", "(0)", 4, 2],
    6: ["BO", "OUT", "()", 5],
  });

test("goals of a made-up Function Block program", () => {
  const ids = listGoals(latch()).map((g) => g.id);
  assert.deepEqual(
    ids.sort(),
    ["b3:off", "b3:on", "b4:interrupted:on", "b4:off", "b4:on", "b4:ran-out:on", "b5:off", "b5:on", "out:OUT:changes"].sort(),
  );
});

test("goals of a formula: each comparison true and false, each choice both ways", () => {
  const p = fbProgram({ 1: ["RI", "A", "()"], 2: ["XPR", "", "{A>26?1:A<3}", 1], 3: ["RO", "OUT", "()", 2] });
  const ids = listGoals(p).map((g) => g.id);
  for (const id of ["b2:0:true", "b2:0:false", "b2:1:branch-yes", "b2:1:branch-no", "b2:2:true", "b2:2:false"])
    assert.ok(ids.includes(id), id);
});

const SCRIPT = "Numeric Input A, B\nNumeric Output OUT\nIf A > 3 and B < 2 Then\n  OUT = 1\nElse\n  OUT = 0\nEndif";

test("goals of a script", () => {
  const ids = listGoals(scriptProgram(SCRIPT)).map((g) => g.id);
  assert.deepEqual(
    ids.sort(),
    ["l3:0:false", "l3:0:true", "l3:1:false", "l3:1:true", "l3:false", "l3:true", "l4:ran", "l6:ran", "out:OUT:changes"].sort(),
  );
});

test("the tracker marks the goals a run reached", () => {
  const p = latch();
  const tracker = createTracker(p, listGoals(p));
  const sim = createSimulator(p, { probe: tracker.probe });
  sim.force({ A: 1, B: 0 });
  for (let i = 0; i < 3; i++) tracker.observe(sim.step() && sim);
  sim.force({ A: 1, B: 1 });
  for (let i = 0; i < 10; i++) tracker.observe(sim.step() && sim);
  const r = tracker.reached;
  for (const id of ["b3:on", "b3:off", "b4:ran-out:on", "b4:on", "out:OUT:changes"]) assert.ok(r.has(id), id);
  assert.ok(!r.has("b4:interrupted:on"));
});

test("the tracker of a script sees conditions, comparisons and lines", () => {
  const p = scriptProgram(SCRIPT, { saved: { A: 5, B: 1 } });
  const tracker = createTracker(p, listGoals(p));
  const sim = createSimulator(p, { probe: tracker.probe, fresh: true });
  sim.step();
  tracker.observe(sim);
  sim.force({ B: 5 });
  sim.step();
  tracker.observe(sim);
  assert.deepEqual(
    [...tracker.reached].sort(),
    ["l3:0:true", "l3:1:false", "l3:1:true", "l3:false", "l3:true", "l4:ran", "l6:ran", "out:OUT:changes"].sort(),
  );
});

// ---------------- Task 3: candidates ----------------
import { candidatesFor, clockStarts, holdTimes, seeded } from "../src/tools/program-tester/candidates.js";

test("seeded series repeat", () => {
  const a = seeded("/Programs/Test");
  const b = seeded("/Programs/Test");
  const c = seeded("/Programs/Other");
  const first = [a(), a(), a()];
  assert.deepEqual(first, [b(), b(), b()]);
  assert.notDeepEqual(first, [c(), c(), c()]);
  assert.ok(first.every((x) => x >= 0 && x < 1));
});

test("candidates come from the numbers the program compares with", () => {
  const p = fbProgram(
    { 1: ["RI", "A", "()"], 2: ["BI", "RUN", "()"], 3: ["XPB", "", "{A>26&B}", 1, 2], 4: ["BO", "OUT", "()", 3] },
    { saved: { A: 20 } },
  );
  const c = candidatesFor(p);
  assert.deepEqual(c.get("a"), [0, 1, 20, 25, 25.9, 26, 26.1, 27, 100]);
  assert.deepEqual(c.get("run"), [0, 1]);
});

test("candidates of a script come from its conditions", () => {
  const c = candidatesFor(scriptProgram("Numeric Input T\nNumeric Output OUT\nIf T >= 18.5 Then\n  OUT = 2\nEndif"));
  assert.deepEqual(c.get("t"), [0, 1, 17.5, 18.4, 18.5, 18.6, 19.5, 100]);
});

test("hold times come from the delays and the cycle", () => {
  const p = fbProgram({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(5,30)", 1], 3: ["BO", "OUT", "()", 2] }, { cycle: 1 });
  assert.deepEqual(holdTimes(p), [1, 4, 5, 29, 30, 60]);
  assert.deepEqual(holdTimes(fbProgram({ 1: ["BI", "A", "()"], 2: ["BO", "OUT", "()", 1] }, { cycle: 2 })), [2, 20]);
  const hours = fbProgram({ 1: ["BI", "A", "()"], 2: ["PVB", "", "(0)"], 3: ["RT", "", "(0)", 1, 2], 4: ["RO", "H", "()", 3] });
  assert.deepEqual(holdTimes(hours), [1, 3599, 3600, 7200]);
});

test("clock starts: Monday 5 January 2026 without a clock, more with one", () => {
  const plain = clockStarts(fbProgram({ 1: ["BI", "A", "()"], 2: ["BO", "OUT", "()", 1] }));
  assert.deepEqual(plain, [new Date(2026, 0, 5)]);
  const p = fbProgram({ 1: ["HOUR", "", "()"], 2: ["XPB", "", "{A>=7}", 1], 3: ["BO", "OUT", "()", 2] });
  const starts = clockStarts(p).map((d) => d.getTime());
  assert.deepEqual(
    starts,
    [new Date(2026, 0, 5), new Date(2026, 0, 5, 0, 59, 55), new Date(2026, 0, 5, 6, 59, 55)].map((d) => d.getTime()),
    "the hour alone: Monday only, just before the first change of the hour and before 7:00",
  );
  const week = clockStarts(fbProgram({ 1: ["WDAY", "", "()"], 2: ["XPB", "", "{A>=6}", 1], 3: ["BO", "OUT", "()", 2] })).map((d) =>
    d.getTime(),
  );
  for (let day = 5; day <= 11; day++) assert.ok(week.includes(new Date(2026, 0, day).getTime()), `day ${day}`);
});

test("the text of a case says when it starts, unless that is Monday 00:00:00", () => {
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nOUT = A");
  const steps = [{ set: { A: 1 }, hold: 2 }];
  assert.equal(caseText(p, { clock: new Date(2026, 0, 5), steps }), "A = 1 for 2 s");
  assert.equal(caseText(p, { clock: new Date(2026, 0, 6, 7, 59, 55), steps }), "From Tue 07:59:55: A = 1 for 2 s");
});

// ---------------- Task 4: running a case ----------------
import { runCase } from "../src/tools/program-tester/cases.js";
import { FIRST_DAY } from "../src/tools/program-tester/candidates.js";

const onDelay = () => fbProgram({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(5,0)", 1], 3: ["BO", "OUT", "()", 2] });

test("a case sets inputs, holds and records the output changes", () => {
  const r = runCase(onDelay(), { clock: FIRST_DAY(), steps: [{ set: { A: 1 }, hold: 10 }] });
  assert.deepEqual(r.checks, [
    { time: 5, outputs: { OUT: 1 } },
    { time: 9, outputs: { OUT: 1 } },
  ]);
  assert.equal(r.cycles, 10);
  assert.ok(r.reached.has("b2:ran-out:on"));
  assert.ok(!r.reached.has("b2:interrupted:on"));
  assert.deepEqual(r.problems, []);
});

test("a second step starts after the hold of the first", () => {
  const r = runCase(onDelay(), {
    clock: FIRST_DAY(),
    steps: [
      { set: { A: 1 }, hold: 3 },
      { set: { A: 0 }, hold: 2 },
    ],
  });
  assert.deepEqual(r.checks, [
    { time: 2, outputs: { OUT: 0 } },
    { time: 4, outputs: { OUT: 0 } },
  ]);
  assert.ok(r.reached.has("b2:interrupted:on"));
});

test("an input without a saved value still runs", () => {
  const p = fbProgram({ 1: ["BI", "A", "()"], 2: ["BO", "OUT", "()", 1] });
  assert.equal(runCase(p, { clock: FIRST_DAY(), steps: [{ set: { A: 1 }, hold: 2 }] }).checks.at(-1).outputs.OUT, 1);
});

test("a setting not set by the case keeps the backup value", () => {
  const blocks = { 1: ["RI", "T", "()"], 2: ["PVR", "SP", "(0)"], 3: ["XPB", "", "{A>B}", 1, 2], 4: ["BO", "OUT", "()", 3] };
  const testCase = { clock: FIRST_DAY(), steps: [{ set: { T: 25 }, hold: 1 }] };
  assert.equal(runCase(fbProgram(blocks, { saved: { SP: 30 } }), testCase).checks.at(-1).outputs.OUT, 0);
  assert.equal(runCase(fbProgram(blocks, { saved: { SP: 20 } }), testCase).checks.at(-1).outputs.OUT, 1);
});

test("an output without a certain value is a problem with its time", () => {
  const p = fbProgram({ 1: ["RI", "A", "()"], 2: ["XPR", "", "{100/A}", 1], 3: ["RO", "OUT", "()", 2] });
  const r = runCase(p, {
    clock: FIRST_DAY(),
    steps: [
      { set: { A: 4 }, hold: 2 },
      { set: { A: 0 }, hold: 2 },
    ],
  });
  assert.deepEqual(r.checks.at(-1).outputs, { OUT: null });
  assert.match(r.checks.at(-1).reason, /division by zero/);
  assert.deepEqual(
    r.problems.map((x) => [x.time, x.output]),
    [[2, "OUT"]],
  );
});

test("a script case starts its outputs at 0", () => {
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A > 3 Then\n  OUT = 1\nEndif", { saved: { OUT: 1 } });
  const r = runCase(p, {
    clock: FIRST_DAY(),
    steps: [
      { set: { A: 0 }, hold: 1 },
      { set: { A: 5 }, hold: 1 },
    ],
  });
  assert.deepEqual(r.checks, [
    { time: 0, outputs: { OUT: 0 } },
    { time: 1, outputs: { OUT: 1 } },
  ]);
});

// ---------------- Task 5: search ----------------
import { explore, MOST_CASES, MOST_RUNS } from "../src/tools/program-tester/explore.js";
import { parseScript } from "../src/tools/program-tester/script-parser.js";

const open = (x) => x.goals.filter((g) => !x.reached.has(g.id)).map((g) => g.id);

test("every goal of a small latch program is reached", () => {
  const x = explore(latch());
  assert.equal(x.testable, true);
  assert.deepEqual(open(x), []);
  assert.equal(x.allCombinations, false);
});

test("a limit behind a formula is found", () => {
  const x = explore(fbProgram({ 1: ["RI", "A", "()"], 2: ["XPB", "", "{A*0.001>0.5}", 1], 3: ["BO", "OUT", "()", 2] }));
  assert.ok(x.reached.has("b2:0:true"));
  assert.ok(x.reached.has("b2:0:false"));
  assert.deepEqual(open(x), []);
});

test("a contradiction is not reached", () => {
  const x = explore(fbProgram({ 1: ["RI", "A", "()"], 2: ["XPB", "", "{A>5&A<3}", 1], 3: ["BO", "OUT", "()", 2] }));
  assert.deepEqual(open(x).sort(), ["b2:on", "out:OUT:changes"]);
});

test("small logic without memory gets all combinations", () => {
  const p = fbProgram({
    1: ["BI", "A", "()"],
    2: ["BI", "B", "()"],
    3: ["BI", "C", "()"],
    4: ["XPB", "", "{A&B|C}", 1, 2, 3],
    5: ["BO", "OUT", "()", 4],
  });
  const x = explore(p);
  assert.equal(x.allCombinations, true);
  assert.equal(x.cases.length, 8);
  assert.deepEqual(open(x), []);
});

test("same program twice gives the same cases", () => {
  assert.equal(JSON.stringify(explore(latch()).cases), JSON.stringify(explore(latch()).cases));
});

test("no value in any cycle ends, with the problem and its case", () => {
  const x = explore(fbProgram({ 1: ["RI", "A", "()"], 2: ["XPR", "", "{100/(A-A)}", 1], 3: ["RO", "OUT", "()", 2] }));
  assert.equal(x.testable, true);
  assert.ok(x.cycles <= 200_000);
  assert.equal(x.problems.length, 1);
  assert.match(x.problems[0].reason, /division by zero/);
  assert.ok(x.cases[x.problems[0].case]);
});

test("a 2 h delay is still handled", () => {
  const x = explore(fbProgram({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(7200,0)", 1], 3: ["BO", "OUT", "()", 2] }));
  assert.ok(x.reached.has("b2:ran-out:on"));
  assert.ok(x.cycles <= 200_000);
});

test("a script is searched like a diagram", () => {
  const x = explore(scriptProgram(SCRIPT));
  assert.deepEqual(open(x), []);
});

test("programs that cannot run are not testable, with the reason", () => {
  assert.match(
    explore(fbProgram({ 1: ["BI", "A", "()"], 2: ["FOO", "", "()", 1], 3: ["BO", "OUT", "()", 2] })).reason,
    /FOO is not supported/,
  );
  assert.match(explore(scriptProgram(SCRIPT, { flowType: 1 })).reason, /FallThru/);
  assert.match(explore({ ...scriptProgram(SCRIPT), isFunction: true }).reason, /function/);
  assert.match(explore({ ...latch(), diagram: null, problem: "" }).reason, /no diagram/);
});

test("a runtime counter in hours is run long enough to count", () => {
  const p = fbProgram({ 1: ["BI", "A", "()"], 2: ["PVB", "", "(0)"], 3: ["RT", "", "(0)", 1, 2], 4: ["RO", "H", "()", 3] });
  assert.ok(explore(p).reached.has("out:H:changes"));
});

test("an output of plain arithmetic changes", () => {
  const p = scriptProgram("Numeric Input P, K\nNumeric Output FLOW\nFLOW = K * sqrt(P) * 3.6", { saved: { K: 127.7 } });
  assert.ok(explore(p).reached.has("out:FLOW:changes"));
});

test("every program keeps at least one case", () => {
  const p = fbProgram({ 1: ["BI", "A", "()"], 2: ["PVB", "", "(0)"], 3: ["RT", "", "(0)", 1, 2], 4: ["RO", "H", "()", 3] });
  assert.ok(explore(p, { mostCycles: 100 }).cases.length >= 1);
});

test("a script is read once for all its cases", () => {
  assert.equal(parseScript(SCRIPT), parseScript(SCRIPT));
});

test("the search of a script with many inputs stays within the runs", () => {
  const names = Array.from({ length: 30 }, (_, i) => `I${i}`);
  const code = `Numeric Input ${names.join(", ")}\nNumeric Output OUT\nIf I0 * 0 > 1 Then\n  OUT = 1\nEndif`;
  const x = explore(scriptProgram(code));
  assert.ok(x.runs <= MOST_RUNS);
  // the search itself under 500; the sweep adds at most each input's candidates and 2 outside values
  const sweep = names.length * 7;
  assert.ok(x.runs < 500 + sweep, `runs ${x.runs}`);
});

test("a schedule on one day, hour and minute is reached", () => {
  const p = fbProgram({
    1: ["WDAY", "", "()"],
    2: ["PVR", "", "(7)"],
    3: ["HOUR", "", "()"],
    4: ["PVR", "", "(3)"],
    5: ["MINUTE", "", "()"],
    6: ["PVR", "", "(0)"],
    7: ["XPB", "", "{A=B&C=D&E=F}", 1, 2, 3, 4, 5, 6],
    8: ["BI", "EN", "()"],
    9: ["XPB", "", "{a?0:b}", 7, 8],
    10: ["BO", "OUT", "()", 9],
  });
  const x = explore(p);
  for (const id of ["b7:on", "b7:1:true", "b9:0:branch-yes"]) assert.ok(x.reached.has(id), id);
});

test("a PID loop is held long enough to reach its limits", () => {
  const p = fbProgram({ 1: ["RI", "Y", "()"], 2: ["PIDA", "", "(1,0,100,60)", 1, 1, 1, 1, 1, 1, 1, 1], 3: ["RO", "U", "()", 2] });
  assert.deepEqual(holdTimes(p), [1, 59, 60, 120]);
});

test("equalities that must hold together are chased one by one", () => {
  const p = fbProgram({
    1: ["RI", "R", "()"],
    2: ["RI", "P1", "()"],
    3: ["RI", "P2", "()"],
    4: ["BI", "S", "()"],
    5: ["XPB", "", "{C=2&D=1&e&B=1}", 1, 2, 3, 4],
    6: ["DELAY", "", "(50,0)", 5],
    7: ["BO", "OUT", "()", 6],
  });
  const x = explore(p);
  for (const id of ["b5:on", "b6:ran-out:on", "b6:interrupted:on", "out:OUT:changes"]) assert.ok(x.reached.has(id), id);
});

test("numbers in constant blocks and settings count as compared numbers", () => {
  const p = fbProgram(
    {
      1: ["RI", "T", "()"],
      2: ["PVR", "", "(20.5)"],
      3: ["PVR", "SP", "(0)"],
      4: ["XPB", "", "{A<B|A>C}", 1, 2, 3],
      5: ["BO", "OUT", "()", 4],
    },
    { saved: { SP: 30 } },
  );
  const t = candidatesFor(p).get("t");
  for (const v of [19.5, 20.4, 20.5, 20.6, 21.5, 29, 30, 31]) assert.ok(t.includes(v), String(v));
});

test("a runtime counter with a reset input counts in a seed", () => {
  const p = fbProgram({
    1: ["RI", "T", "()"],
    2: ["PVR", "", "(0.6)"],
    3: ["XPB", "", "{A>B}", 1, 2],
    4: ["BI", "RST", "()"],
    5: ["RT", "", "(0)", 3, 4],
    6: ["RO", "H", "()", 5],
  });
  assert.ok(explore(p, { patience: 0 }).reached.has("out:H:changes"));
});

test("a SECOND block makes a minute a time scale", () => {
  const p = fbProgram({ 1: ["SECOND", "", "()"], 2: ["XPB", "", "{A=0}", 1], 3: ["BO", "OUT", "()", 2] });
  assert.ok(holdTimes(p).includes(60));
});

test("an On built from other formulas is found by trying the inputs it depends on", () => {
  const p = fbProgram(
    {
      1: ["RI", "PRIO", "()"],
      2: ["RI", "NEED", "()"],
      3: ["BI", "CMD", "()"],
      4: ["BI", "FAIL", "()"],
      5: ["XPB", "", "{(A=1&B=1)|(A=2&B=2)}", 1, 2],
      6: ["XPB", "", "{a&!b&c}", 3, 4, 5],
      7: ["DELAY", "", "(5,0)", 6],
      8: ["BO", "OUT", "()", 7],
    },
    { saved: { PRIO: 2, NEED: 1 } },
  );
  const x = explore(p, { patience: 0 });
  for (const id of ["b6:on", "b7:ran-out:on", "out:OUT:changes"]) assert.ok(x.reached.has(id), id);
});

test("a script condition on a variable is reached through the inputs it is calculated from", () => {
  const code = "Numeric Input MAN, FAIL\nNumeric Output OUT\nNumeric P\nP = MAN\nIf P = 2 and FAIL = 1 Then\n  OUT = 1\nEndif";
  const x = explore(scriptProgram(code), { patience: 0 });
  for (const id of ["l5:0:true", "l5:true", "l6:ran"]) assert.ok(x.reached.has(id), id);
});

// ---------------- Task 6: findings and behaviour ----------------
import { findingsOf } from "../src/tools/program-tester/findings.js";
import { describeOutputs, formulaWords } from "../src/tools/program-tester/describe.js";

const findingsFor = (p) => findingsOf(p, explore(p));

test("an unused input is found", () => {
  const p = fbProgram({ 1: ["BI", "A", "()"], 2: ["BI", "SPARE", "()"], 3: ["BO", "OUT", "()", 1], 4: ["NOT", "", "()", 2] });
  const f = findingsFor(p);
  assert.ok(f.some((x) => x.level === "Check" && /^SPARE is not connected to any output/.test(x.text)));
  assert.ok(!f.some((x) => /^A /.test(x.text)));
});

test("a connected input that changes nothing is Info", () => {
  const p = fbProgram({ 1: ["BI", "A", "()"], 2: ["PVB", "", "(0)"], 3: ["XPB", "", "{a&b}", 1, 2], 4: ["BO", "OUT", "()", 3] });
  const f = findingsFor(p).find((x) => /^A /.test(x.text));
  assert.equal(f.level, "Info");
  assert.match(f.text, /^A did not change an output in the tested cases/);
});

test("a script input that is never read is not connected", () => {
  const code = "Numeric Input A, SPARE\nNumeric Output OUT\nOUT = A";
  const f = findingsFor(scriptProgram(code)).map((x) => [x.level, x.text]);
  assert.deepEqual(
    f.filter(([, t]) => /SPARE|^A /.test(t)),
    [["Check", "SPARE is not connected to any output."]],
  );
});

test("a division by zero is a finding with its case", () => {
  const p = fbProgram({ 1: ["RI", "A", "()"], 2: ["XPR", "", "{100/A}", 1], 3: ["RO", "OUT", "()", 2] });
  const f = findingsFor(p).find((x) => /division by zero/.test(x.text));
  assert.equal(f.level, "Fail");
  assert.equal(typeof f.case, "number");
  assert.match(f.text, /^Program error: .*: OUT has no defined value\. Guard this in the program\.$/);
});

test("& between numbers is a finding", () => {
  const p = fbProgram({ 1: ["RI", "A", "()"], 2: ["RI", "B", "()"], 3: ["XPB", "", "{A&B}", 1, 2], 4: ["BO", "OUT", "()", 3] });
  assert.ok(findingsFor(p).some((f) => /& and \| join/.test(f.text)));
});

test("goals not reached are findings; a PID limit only Info", () => {
  const p = fbProgram({ 1: ["RI", "A", "()"], 2: ["XPB", "", "{A>5&A<3}", 1], 3: ["BO", "OUT", "()", 2] });
  const f = findingsFor(p);
  assert.ok(f.some((x) => x.level === "Check" && x.text === "Not reached: A is above 5 and A is below 3 (block 2) is true."));
  assert.ok(f.some((x) => x.level === "Check" && /^OUT never changed/.test(x.text)));
});

test("a program that cannot be tested is one finding with the reason", () => {
  const f = findingsFor({ ...scriptProgram(SCRIPT), flowType: 1 });
  assert.equal(f.length, 1);
  assert.match(f[0].text, /^Cannot be tested: .*FallThru/);
});

test("behaviour line of a delay, NOT and AND", () => {
  const p = fbProgram({
    1: ["BI", "Run", "()"],
    2: ["BI", "Fire", "()"],
    3: ["NOT", "", "()", 2],
    4: ["AND", "", "()", 1, 3],
    5: ["DELAY", "", "(60,0)", 4],
    6: ["BO", "Fan", "()", 5],
  });
  assert.equal(describeOutputs(p).get("Fan"), "On once Run is On and Fire is Off has lasted 60 s, Off as soon as it stops");
});

test("behaviour of a formula names what is wired to its letters", () => {
  const p = fbProgram({ 1: ["RI", "T", "()"], 2: ["PVR", "", "(26)"], 3: ["XPB", "", "{A>B}", 1, 2], 4: ["BO", "OUT", "()", 3] });
  assert.equal(describeOutputs(p).get("OUT"), "On when T is above 26");
});

test("behaviour of a script lists the lines that set the output", () => {
  assert.equal(describeOutputs(scriptProgram(SCRIPT)).get("OUT"), "line 4: OUT = 1 | line 6: OUT = 0");
});

// ---------------- Task 7: before / after ----------------
import { compareVersions, matchPrograms } from "../src/tools/program-tester/versions.js";

test("a case gives each output's timeline and the end of each hold", () => {
  const r = runCase(onDelay(), {
    clock: FIRST_DAY(),
    steps: [
      { set: { A: 1 }, hold: 10 },
      { set: { A: 0 }, hold: 3 },
    ],
  });
  assert.deepEqual(r.timeline, {
    OUT: [
      [0, 0],
      [5, 1],
      [10, 0],
    ],
  });
  assert.deepEqual(r.ends, [9, 12]);
});

const PLANT = {
  1: ["BI", "A", "()"],
  2: ["BI", "B", "()"],
  3: ["RI", "T", "()"],
  4: ["PVR", "SP", "(0)"],
  5: ["XPB", "", "{A<B}", 3, 4],
  6: ["AND", "", "()", 1, 5],
  7: ["NOT", "", "()", 2],
  8: ["SR", "", "(0)", 6, 7],
  9: ["DELAY", "", "(5,0)", 8],
  10: ["BO", "OUT", "()", 9],
};
const planted = (change = {}, saved = { SP: 20 }) => fbProgram({ ...PLANT, ...change }, { saved });
const compare = (before, after) => compareVersions(before, after, explore(before), explore(after));

test("identical programs are Same", () => {
  assert.equal(compare(planted(), planted()).result, "Same");
});

for (const [name, change, saved] of [
  ["AND becomes OR", { 6: ["OR", "", "()", 1, 5] }],
  ["< becomes >", { 5: ["XPB", "", "{A>B}", 3, 4] }],
  ["NOT removed", { 8: ["SR", "", "(0)", 6, 2] }],
  ["set and reset swapped", { 8: ["SR", "", "(0)", 7, 6] }],
  ["delay 5 s longer", { 9: ["DELAY", "", "(10,0)", 8] }],
  ["setting changed", {}, { SP: 30 }],
])
  test(`a planted change is Different: ${name}`, () => {
    const r = compare(planted(), planted(change, saved));
    assert.equal(r.result, "Different");
    assert.equal(r.first.output, "OUT");
    assert.notEqual(r.first.before, r.first.after);
  });

test("a different cycle time alone is Same", () => {
  const before = fbProgram({ 1: ["BI", "A", "()"], 2: ["NOT", "", "()", 1], 3: ["BO", "OUT", "()", 2] }, { cycle: 1 });
  const after = fbProgram({ 1: ["BI", "A", "()"], 2: ["NOT", "", "()", 1], 3: ["BO", "OUT", "()", 2] }, { cycle: 2 });
  assert.equal(compare(before, after).result, "Same");
});

test("programs are matched by path, then by a unique name", () => {
  const a = fbProgram(PLANT, { path: "/Server 1/Programs/Fan" });
  const b = fbProgram(PLANT, { path: "/server 1/programs/fan" });
  const c = fbProgram(PLANT, { path: "/Old/Pump" });
  const d = fbProgram(PLANT, { path: "/New/Pump" });
  const e = fbProgram(PLANT, { path: "/Old/Only" });
  const pairs = matchPrograms([a, c, e], [b, d]);
  assert.deepEqual(
    pairs.map((x) => [x.before?.path, x.after?.path]),
    [
      ["/Server 1/Programs/Fan", "/server 1/programs/fan"],
      ["/Old/Pump", "/New/Pump"],
      ["/Old/Only", undefined],
    ],
  );
});

test("a program on one side only, or not testable, says so", () => {
  const p = planted();
  assert.equal(compareVersions(p, undefined, explore(p)).result, "Only before");
  assert.equal(compareVersions(undefined, p, undefined, explore(p)).result, "Only after");
  const broken = fbProgram({ ...PLANT, 6: ["FOO", "", "()", 1, 5] });
  const r = compare(p, broken);
  assert.equal(r.result, "Not testable");
  assert.match(r.reason, /after: .*FOO/);
});

test("renamed inputs or outputs are Different with the names", () => {
  const renamed = fbProgram({ ...PLANT, 1: ["BI", "A2", "()"] }, { saved: { SP: 20 } });
  const r = compare(planted(), renamed);
  assert.equal(r.result, "Different");
  assert.match(r.reason, /A2/);
});

test("a changed setting that changes no output is still Different, with the values", () => {
  const before = fbProgram({ 1: ["BI", "A", "()"], 2: ["PVR", "GAIN", "(0)"], 3: ["BO", "OUT", "()", 1] }, { saved: { GAIN: 5 } });
  const after = fbProgram({ 1: ["BI", "A", "()"], 2: ["PVR", "GAIN", "(0)"], 3: ["BO", "OUT", "()", 1] }, { saved: { GAIN: 7 } });
  const r = compare(before, after);
  assert.equal(r.result, "Different");
  assert.match(r.reason, /GAIN is 5 before, 7 after/);
});

test("cases near a limit are kept, so a changed limit shows", () => {
  const x = explore(planted());
  assert.ok(x.cases.some((c) => c.steps[0].set.T === 20 && c.steps[0].set.A === 1));
});

// ---------------- Task 8: test sheet ----------------
import { checkSheet, HEADER, readSheetRows, sheetRows } from "../src/tools/program-tester/sheet.js";

const cellsOf = (rows) => [HEADER, ...rows.map((r) => [r.program, r.case, r.time, r.set, r.expected, "", ""])];

test("the report's rows read back give PASS everywhere", () => {
  const p = planted();
  const rows = sheetRows(p, explore(p));
  assert.ok(rows.length > 4);
  assert.match(rows[0].set, /^A = (On|Off); B = (On|Off); T = /);
  const { cases, problems } = readSheetRows(cellsOf(rows), [p]);
  assert.deepEqual(problems, []);
  const results = checkSheet(p, cases.get(p.path));
  assert.ok(results.length > 0);
  assert.deepEqual([...new Set(results.map((r) => r.result))], ["PASS"]);
});

test("one changed expected value gives one FAIL with the text", () => {
  const p = onDelay();
  const rows = sheetRows(p, explore(p));
  const i = rows.findIndex((r) => /OUT = On/.test(r.expected));
  rows[i].expected = "OUT = Off";
  const { cases } = readSheetRows(cellsOf(rows), [p]);
  const results = checkSheet(p, cases.get(p.path));
  const fails = results.filter((r) => r.result === "FAIL");
  assert.equal(fails.length, 1);
  assert.equal(fails[0].row, i + 2);
  assert.equal(fails[0].text, "OUT is On, expected Off");
});

test("hand-edited values are read", () => {
  const p = fbProgram({
    1: ["BI", "A", "()"],
    2: ["RI", "T", "()"],
    3: ["XPR", "", "{a*B}", 1, 2],
    4: ["RO", "OUT", "()", 3],
    5: ["BO", "ON", "()", 1],
  });
  const cells = [
    ["Some title"],
    HEADER,
    ["/Programs/Test", 1, 0, " A =  on ; T = 26,5", "OUT = 26,5; ON = 1"],
    ["/Programs/Test", 1, "2", "A = OFF", " out = 0 ;ON=off"],
    ["/Programs/Test", 1, 4, "", "OUT = 0"],
  ];
  const { cases, problems } = readSheetRows(cells, [p]);
  assert.deepEqual(problems, []);
  assert.deepEqual(
    checkSheet(p, cases.get(p.path)).map((r) => r.result),
    ["PASS", "PASS", "PASS"],
  );
});

test("unknown programs and names are problems, with the row", () => {
  const p = onDelay();
  const cells = [
    HEADER,
    ["/Programs/Nothing", 1, 0, "A = On", "OUT = Off"],
    ["/Programs/Test", 1, 0, "X = On", "OUT = Off"],
    ["/Programs/Test", 2, 0, "A = On", "Y = Off"],
    ["/Programs/Test", 3, 0, "A = maybe", ""],
  ];
  const { problems } = readSheetRows(cells, [p]);
  assert.deepEqual(problems, [
    "Row 2: there is no program /Programs/Nothing in this backup.",
    "Row 3: X is not an input or setting of /Programs/Test.",
    "Row 4: Y is not an output of /Programs/Test.",
    'Row 5: "maybe" is not a value (On, Off or a number).',
  ]);
});

test("a case on another clock time names it in its first row", () => {
  const p = fbProgram({ 1: ["HOUR", "", "()"], 2: ["PVR", "", "(7)"], 3: ["XPB", "", "{A>=B}", 1, 2], 4: ["BO", "OUT", "()", 3] });
  const x = explore(p);
  const rows = sheetRows(p, x);
  assert.ok(rows.some((r) => /^Clock = (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d\d:\d\d:\d\d/.test(r.set)));
  const { cases } = readSheetRows(cellsOf(rows), [p]);
  assert.deepEqual([...new Set(checkSheet(p, cases.get(p.path)).map((r) => r.result))], ["PASS"]);
});

// ---------------- Task 9: whole backup and report ----------------
import { relinkResult, testBackup } from "../src/tools/program-tester/test-all.js";
import { buildTestWorkbook, caseText, coverageRows, readTestSheet, testReportName } from "../src/tools/program-tester/test-report.js";
import { nodeEnv } from "../scripts/node-env.mjs";

const madeUpBackup = () => [
  planted(),
  fbProgram({ 1: ["BI", "A", "()"], 2: ["FOO", "", "()", 1], 3: ["BO", "OUT", "()", 2] }, { path: "/Programs/Unknown block" }),
  { ...scriptProgram(SCRIPT, { path: "/Programs/Fall" }), flowType: 1 },
  { ...fbProgram(PLANT, { path: "/Programs/No diagram" }), diagram: null, problem: "The diagram could not be read." },
  scriptProgram(SCRIPT, { path: "/Programs/Script" }),
];

test("a made-up backup: programs that cannot be tested are listed with the reason, the others tested", async () => {
  const seen = [];
  const r = await testBackup(madeUpBackup(), { onProgress: (p) => seen.push(p.done) });
  assert.equal(r.programs.length, 5);
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);
  const cannot = r.programs.filter((x) => !x.exploration.testable);
  assert.deepEqual(
    cannot.map((x) => x.program.path),
    ["/Programs/Unknown block", "/Programs/Fall", "/Programs/No diagram"],
  );
  for (const x of cannot) assert.match(x.findings[0].text, /^Cannot be tested: /);
  assert.ok(r.programs[0].behaviour.get("OUT"));
  assert.equal(r.stopped, false);
});

test("a run can be stopped", async () => {
  let n = 0;
  const r = await testBackup(madeUpBackup(), { onProgress: () => n++, shouldStop: () => n >= 2 });
  assert.equal(r.stopped, true);
  assert.equal(r.programs.length, 2);
});

test("with a before backup each program gets before / after", async () => {
  const before = [planted({}, { SP: 30 }), fbProgram(PLANT, { path: "/Programs/Gone", saved: { SP: 20 } })];
  const r = await testBackup([planted()], { before });
  assert.deepEqual(
    r.programs.map((x) => [x.program.path, x.versions.result]),
    [
      ["/Programs/Test", "Different"],
      ["/Programs/Gone", "Only before"],
    ],
  );
});

test("results copied back from the background worker point at the page's own programs again", async () => {
  const programs = [planted()];
  const before = [planted({}, { SP: 30 }), fbProgram(PLANT, { path: "/Programs/Gone", saved: { SP: 20 } })];
  const copy = structuredClone(await testBackup(structuredClone(programs), { before: structuredClone(before) }));
  assert.notEqual(copy.programs[0].program, programs[0]);
  const r = relinkResult(copy, programs, before);
  assert.equal(r.programs[0].program, programs[0]);
  assert.equal(r.programs[1].program, before[1]);
  assert.equal(r.programs[0].versions.result, "Different");
});

const env = await nodeEnv();

test("the workbook has its six sheets and its Test sheet reads back as PASS", async () => {
  const programs = [planted(), onDelay()].map((p, i) => ({ ...p, path: `/Programs/P${i}` }));
  const result = await testBackup(programs);
  const bytes = await buildTestWorkbook(result, env.ExcelJS, { backup: "site.xbk", server: "Server 1", date: new Date(2026, 11, 22) });
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  assert.deepEqual(
    wb.worksheets.map((w) => w.name),
    ["Summary", "Findings", "Not reached", "Differences", "Logic", "Coverage", "Behaviour", "Test sheet"],
  );
  const coverage = [];
  wb.getWorksheet("Coverage").eachRow((row, n) => n > 1 && coverage.push(row.values.slice(1)));
  const goals = result.programs.reduce((n, x) => n + x.exploration.goals.length, 0);
  assert.equal(coverage.length, goals, "one row per goal");
  assert.ok(coverage.every(([, , res, kase]) => (res === "Reached") === Number.isInteger(kase)));
  const logic = [];
  wb.getWorksheet("Logic").eachRow((row, n) => n > 1 && logic.push(row.values.slice(1, 3).join(" | ")));
  assert.ok(logic.includes("/Programs/P0 | Reads"), logic.join("\n"));
  assert.ok(
    logic.some((l) => l.startsWith("/Programs/P0 | In short")),
    "In short row",
  );
  const triedRows = [];
  wb.getWorksheet("Logic").eachRow((row) => triedRows.push(row.values.slice(1, 4).join(" | ")));
  assert.ok(
    triedRows.some((l) => /^\/Programs\/P0 \| Values tried \| \w+: -100, 0, /.test(l)),
    triedRows.join("\n"),
  );
  const summary = [];
  wb.getWorksheet("Summary").eachRow((row) => summary.push(row.values.slice(1).join(" | ")));
  const faults = result.programs.reduce((n, x) => n + x.exploration.faults.total, 0);
  assert.ok(
    summary.includes(
      `Faulty copies caught | ${faults} of ${faults} | A small change to one block (a delay one cycle longer, a comparison turned round, AND for OR, …) shows at an output in some case.`,
    ),
    summary.join("\n"),
  );
  const again = await testBackup(programs, { sheet: await readTestSheet(bytes, env.ExcelJS) });
  assert.deepEqual(again.sheetProblems, []);
  const results = again.programs.flatMap((x) => x.sheet);
  assert.ok(results.length > 3);
  assert.deepEqual([...new Set(results.map((x) => x.result))], ["PASS"]);
  assert.equal(testReportName({ server: "Server 1", date: new Date(2026, 11, 22) }), "Program test Server 1 2026-12-22.xlsx");
});

test("a loaded sheet's results are written into the report's Test sheet", async () => {
  const programs = [onDelay()];
  const first = await testBackup(programs);
  const bytes = await buildTestWorkbook(first, env.ExcelJS, { backup: "a.xbk", date: new Date(2026, 11, 22) });
  const cells = await readTestSheet(bytes, env.ExcelJS);
  const at = cells.findIndex((r) => /OUT = On/.test(r[4] ?? ""));
  cells[at][4] = "OUT = Off";
  const second = await testBackup(programs, { sheet: cells });
  const out = await buildTestWorkbook(second, env.ExcelJS, { backup: "a.xbk", date: new Date(2026, 11, 22) });
  const back = await readTestSheet(out, env.ExcelJS);
  assert.equal(back[at][5], "FAIL");
  assert.equal(back[at][6], "OUT is On, expected Off");
});

// ---------------- Faults: small faulty copies the cases must catch ----------------
import { mutantsOf } from "../src/tools/program-tester/mutants.js";

const RESET_BY_DELAY = {
  1: ["BI", "S", "()"],
  2: ["BI", "M", "()"],
  3: ["BI", "B", "()"],
  4: ["DELAY", "", "(50,0)", 3],
  5: ["OR", "", "()", 2, 4],
  6: ["SR", "", "(0)", 1, 5],
  7: ["BO", "OUT", "()", 6],
};

test("faulty copies: one per logic block, a delay one cycle longer, each comparison turned round", () => {
  const p = fbProgram({ ...PLANT, 9: ["DELAY", "", "(5,2)", 8] });
  assert.deepEqual(
    mutantsOf(p).map((m) => `${m.block}: ${m.text}`),
    [
      "5: {A<B} with < turned round",
      "6: AND changed to OR",
      "7: NOT left out",
      "8: set and reset swapped",
      "9: on delay 5 s made 6 s",
      "9: off delay 2 s made 3 s",
    ],
  );
  for (const m of mutantsOf(p)) assert.notEqual(m.program.diagram.get(m.block), p.diagram.get(m.block));
});

test("a delay that resets a latch is caught: the cases set the latch first, with the other reset off", () => {
  const x = explore(fbProgram(RESET_BY_DELAY), { patience: 0 });
  assert.deepEqual(x.faults.missed, []);
  assert.equal(x.faults.caught, x.faults.total);
});

test("a change no output can show is an Info finding", () => {
  const p = fbProgram({ 1: ["BI", "A", "()"], 2: ["OR", "", "()", 1, 1], 3: ["BO", "OUT", "()", 2] });
  const x = explore(p);
  assert.deepEqual(
    x.faults.missed.map((m) => m.text),
    ["OR changed to AND"],
  );
  assert.ok(
    findingsOf(p, x).some(
      (f) => f.level === "Info" && f.text === "Block 2: OR changed to AND does not show at any output in the tested cases.",
    ),
  );
});

test("with the same cycle a change one cycle later is Different (slack only between cycle times)", () => {
  const delay = (on) => fbProgram({ 1: ["BI", "A", "()"], 2: ["DELAY", "", `(${on},0)`, 1], 3: ["BO", "OUT", "()", 2] }, { cycle: 5 });
  const both = { testable: true, cases: [{ clock: FIRST_DAY(), steps: [{ set: { A: 1 }, hold: 30 }] }] };
  const r = compareVersions(delay(10), delay(15), both, both);
  assert.equal(r.result, "Different");
  assert.deepEqual([r.first.time, r.first.before, r.first.after], [10, 1, 0]);
});

// ---------------- Final review: steps at their absolute time ----------------
const wire = (cycle) => fbProgram({ 1: ["BI", "A", "()"], 2: ["BO", "OUT", "()", 1] }, { cycle });
const delay5 = (cycle) => fbProgram({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(5,0)", 1], 3: ["BO", "OUT", "()", 2] }, { cycle });
const sheetOf = (p, rows) => readSheetRows([HEADER, ...rows.map((r) => [p.path, 1, ...r])], [p]).cases.get(p.path);

test("a sheet whose first row is a check after 0 s keeps every row at its time", () => {
  const p = delay5(1);
  const rows = [
    [2, "", "OUT = no value"],
    [3, "A = On", ""],
    [7, "", "OUT = Off"],
    [8, "", "OUT = On"],
  ];
  assert.deepEqual(
    checkSheet(p, sheetOf(p, rows)).map((r) => r.result),
    ["PASS", "PASS", "PASS"],
  );
});

test("Set times off the cycle grid start in the last cycle at or before them, without drift", () => {
  const p = wire(5);
  const rows = [
    [0, "A = Off", ""],
    [7, "A = On", ""],
    [14, "A = Off", ""],
    [16, "", "OUT = Off"],
    [21, "A = On", "OUT = On"],
    [25, "", "OUT = On"],
  ];
  assert.deepEqual(
    checkSheet(p, sheetOf(p, rows)).map((r) => r.result),
    ["PASS", "PASS", "PASS"],
  );
});

test("a different cycle time alone is Same also for short steps on a timer", () => {
  const steps = [1, 0, 1, 0].map((a) => ({ set: { A: a }, hold: 1 }));
  const c = { clock: FIRST_DAY(), steps: [...steps, { set: { A: 1 }, hold: 20 }] };
  const x = { testable: true, cases: [c] };
  assert.equal(compareVersions(delay5(1), delay5(2), x, x).result, "Same");
});

test('"no value" in a Set cell is a problem of the sheet, not a crash', () => {
  const p = onDelay();
  const { problems } = readSheetRows([HEADER, [p.path, 1, 0, "A = no value", ""]], [p]);
  assert.deepEqual(problems, ['Row 2: "no value" cannot be set: give On, Off or a number.']);
});

test("a program that throws is a finding, and the run goes on", async () => {
  const bad = onDelay();
  bad.path = "/Programs/Bad";
  Object.defineProperty(bad, "outputs", {
    get() {
      throw new Error("boom");
    },
  });
  const r = await testBackup([bad, planted()]);
  assert.equal(r.programs.length, 2);
  assert.deepEqual(r.programs[0].findings, [{ level: "Check", text: "Could not be tested: boom" }]);
  assert.ok(r.programs[1].exploration.testable);
});

test("sheet rows of a program that cannot be tested say so", async () => {
  const fall = { ...scriptProgram(SCRIPT, { path: "/Programs/Fall" }), flowType: 1 };
  const r = await testBackup([fall], { sheet: [HEADER, ["/Programs/Fall", 1, 0, "", "OUT = 1"]] });
  assert.deepEqual(r.programs[0].sheet, [{ row: 2, result: "Not tested", text: "The flow type FallThru is not supported yet." }]);
});

test("the Summary names the before backup and the test sheet", async () => {
  const result = await testBackup([onDelay()]);
  const bytes = await buildTestWorkbook(result, env.ExcelJS, {
    backup: "a.xbk",
    before: "b.xbk",
    sheet: "s.xlsx",
    date: new Date(2026, 11, 22),
  });
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const summary = [];
  wb.getWorksheet("Summary").eachRow((row) => summary.push(row.values.slice(1).join(" | ")));
  assert.ok(summary.includes("Compared with | b.xbk"), summary.join("\n"));
  assert.ok(summary.includes("Test sheet loaded | s.xlsx"), summary.join("\n"));
});

test("shift operators get no faulty copy; every copy compiles", () => {
  const p = fbProgram({ 1: ["RI", "A", "()"], 2: ["XPR", "", "{(a>>2)+(a<<1)}", 1], 3: ["RO", "OUT", "()", 2] });
  assert.deepEqual(mutantsOf(p), []);
});

test("no program keeps more than MOST_CASES cases", () => {
  const p = fbProgram({
    1: ["RI", "A", "()"],
    2: ["RI", "B", "()"],
    3: ["RI", "C", "()"],
    4: ["XPB", "", "{A>2&B>3&C>4}", 1, 2, 3],
    5: ["BO", "OUT", "()", 4],
  });
  const x = explore(p);
  assert.ok(x.cases.length <= MOST_CASES, `${x.cases.length} cases`);
  assert.equal(x.reached.size, x.goals.length);
});

// ---------------- unit 20: arrays, For, clock words and Wait in scripts ----------------
const AVERAGE = `Numeric Input X, Trig
Numeric Output OUT, DAY_TOTAL
Numeric V[60], Total, i
Init:
Total = 0
Goto Step1
Step1:
V[1] = X
For i = 1 to 59
  If Second = i Then
    V[Second+1] = X
  Endif
Next i
If Second = 59 Then Goto Step2
Step2:
OUT = Average(V)
Total = Total + OUT
If (Trig = 1) Then Goto Step3
Goto Step1
Step3:
DAY_TOTAL = Total
Total = 0
Wait 1
Goto Step1`;

test("a script that reads Second holds for a minute and more; a Wait time is a hold time", () => {
  const times = holdTimes(scriptProgram(AVERAGE));
  for (const t of [1, 59, 60, 120]) assert.ok(times.includes(t), String(t));
  assert.ok(holdTimes(scriptProgram("Numeric Input A\nNumeric Output OUT\nOUT = A\nWait 5")).includes(5));
});

test("a script that compares Hour or Minute starts cases just before those times", () => {
  const starts = clockStarts(scriptProgram("Numeric Input A\nNumeric Output OUT\nIf Hour = 7 and Minute >= 30 Then\n  OUT = 1\nEndif")).map(
    (d) => d.getTime(),
  );
  assert.ok(starts.includes(new Date(2026, 0, 5, 7, 30, -5).getTime()));
  assert.ok(!starts.includes(new Date(2026, 0, 11).getTime()), "no weekday read: Monday only");
});

test("Test all covers a script with arrays, For, Second and Wait", () => {
  const x = explore(scriptProgram(AVERAGE));
  assert.equal(x.testable, true, x.reason);
  const open = x.goals.filter((g) => !x.reached.has(g.id)).map((g) => g.text);
  assert.deepEqual(open, []);
  assert.ok(
    x.goals.some((g) => g.text === "line 23 runs"),
    "the Wait line is a goal",
  );
});

test("a script function names the programs that test it, or says that none calls it", async () => {
  const code = "Arg 1 X\nReturn (X * 2)";
  const fct = Object.assign(scriptProgram(code, { path: "/Programs/Double" }), { isFunction: true });
  const caller = scriptProgram("Numeric Input A\nNumeric Output OUT\nFunction Dbl\nOUT = Dbl(A)", {
    path: "/Programs/Caller",
    functions: new Map([["dbl", code]]),
  });
  const alone = Object.assign(scriptProgram("Arg 1 Y\nReturn (Y)", { path: "/Programs/Unused" }), { isFunction: true });
  const r = await testBackup([fct, caller, alone]);
  assert.deepEqual(r.programs[0].findings, [
    { level: "Info", text: "A script function: it is tested inside the programs that call it: Caller." },
  ]);
  assert.deepEqual(r.programs[2].findings, [
    { level: "Check", text: "A script function that no program of this backup calls: it never runs." },
  ]);
});

test("a script that compares the clock with a variable gets a case across the change of the hour, minute or day", () => {
  const code = "Numeric Input A\nNumeric Output OUT\nNumeric last\nIf last <> Hour or last <> Minute or last <> Day Then\n  OUT = 1\nEndif";
  const starts = clockStarts(scriptProgram(code)).map((d) => d.getTime());
  for (const d of [new Date(2026, 0, 5, 0, 59, 55), new Date(2026, 0, 5, 0, 0, 55), new Date(2026, 0, 5, 23, 59, 55)])
    assert.ok(starts.includes(d.getTime()), String(d));
});

test("a script that measures time with Date, itself or in a function it calls, also holds 1 and 10 minutes", () => {
  const functions = new Map([["delay", "Arg 1 T\nIf Date - T > 60 Then Return (1)\nReturn (0)"]]);
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nDatetime T\nFunction Delay\nOUT = Delay(T)", { functions });
  for (const t of [60, 600, 1200]) assert.ok(holdTimes(p).includes(t), String(t));
});

// ---------------- unit 20: what was tested, and what the program does ----------------
import { outlineOf } from "../src/tools/program-tester/outline.js";

const ALARM = `' =====================================
' Description   :  Alarm check and reset
' =====================================
Numeric Input Run, Fail, Reset
Numeric Output Alarm
Numeric Count
Function Delay
Check:
 If Run and not Fail Then
  Goto Normal
 Else
  Goto Failed
 Endif
Normal:
 Alarm = Off
 If Fail Then Goto Failed
Failed:
 Alarm = On
 Count = Count + 1
 Wait 5
 If Reset Then Goto Check`;

const ALARM_FUNCTIONS = new Map([["delay", "'Returns On after a delay\nArg 1 X\nReturn (X)"]]);

test("every reached goal names the first kept case that reaches it", () => {
  const p = scriptProgram(ALARM, { functions: ALARM_FUNCTIONS });
  const x = explore(p);
  assert.equal(x.testable, true, x.reason);
  assert.equal(x.proof.size, x.reached.size);
  for (const [id, index] of x.proof) {
    assert.ok(runCase(p, x.cases[index], { goals: x.goals }).reached.has(id), id);
    for (let i = 0; i < index; i++) assert.ok(!runCase(p, x.cases[i], { goals: x.goals }).reached.has(id), `${id} earlier`);
  }
});

test("the outline of a script: purpose, what it reads and writes, each step and where it goes", () => {
  const functions = new Map([["delay", "'Returns On after a delay\nArg 1 X\nReturn (X)"]]);
  const o = outlineOf(scriptProgram(ALARM, { functions }));
  assert.equal(o.purpose, "Alarm check and reset");
  assert.deepEqual(o.reads, ["Run", "Fail", "Reset"]);
  assert.deepEqual(o.writes, ["Alarm"]);
  assert.equal(
    o.summary,
    "Reads Run, Fail and Reset, and sets Alarm. Steps: Check goes to Normal or Failed; Normal goes to Failed; Failed goes to Check.",
  );
  assert.deepEqual(o.steps, [
    { name: "Check", text: "When Run is On and Fail is Off: goes to Normal. Otherwise: goes to Failed." },
    { name: "Normal", text: "Sets Alarm to Off. When Fail is On: goes to Failed. Otherwise stays here and runs again next cycle." },
    {
      name: "Failed",
      text: "Sets Alarm to On. Adds 1 to Count. Waits 5 s. When Reset is On: goes to Check. Otherwise stays here and runs again next cycle.",
    },
  ]);
  assert.deepEqual(o.timing, ["Wait 5 s in Failed"]);
  assert.deepEqual(o.functions, ["Delay: Returns On after a delay"]);
});

test("the outline of a script without steps, and of a diagram", () => {
  const o = outlineOf(scriptProgram("Numeric Input A\nNumeric Output OUT\nIf TS > 60 and A > 2 Then OUT = A * 2 Else OUT = 0"));
  assert.equal(o.purpose, "");
  assert.equal(o.summary, "Reads A, and sets OUT, every cycle.");
  assert.deepEqual(o.steps, [
    {
      name: "Every cycle",
      text: "When the time in this step is above 60 s and A is above 2: sets OUT to A * 2. Otherwise: sets OUT to 0.",
    },
  ]);
  assert.deepEqual(o.timing, ["TS (time in the step) compared with 60 s"]);
  const fb = outlineOf(
    fbProgram({
      1: ["BI", "A", "()"],
      2: ["DELAY", "", "(30,5)", 1],
      3: ["SR", "", "()", 2, 1],
      4: ["HOUR", "", "()"],
      5: ["BO", "OUT", "()", 3],
    }),
  );
  assert.deepEqual([fb.reads, fb.writes, fb.steps], [["A"], ["OUT"], []]);
  assert.equal(fb.summary, "Reads A, and sets OUT, through 5 blocks.");
  assert.deepEqual(fb.timing, [
    "Block 2 waits 30 s before turning On and 5 s before turning Off",
    "Block 3 remembers its state",
    "Block 4 reads the clock's hour",
  ]);
});

test("Test all keeps the outline; the rows of What was tested name the line, the result and the proving case", async () => {
  const p = scriptProgram(ALARM, { functions: ALARM_FUNCTIONS });
  const r = await testBackup([p]);
  assert.equal(r.programs[0].outline.purpose, "Alarm check and reset");
  const rows = coverageRows(r.programs[0].program, r.programs[0].exploration);
  assert.equal(rows.length, r.programs[0].exploration.goals.length);
  const check = rows.find((x) => x.goal.startsWith("the condition on line 9 is true"));
  assert.equal(check.goal, "the condition on line 9 is true: If Run and not Fail Then");
  assert.equal(check.result, "Reached");
  assert.equal(check.case, r.programs[0].exploration.proof.get("l9:true") + 1);
  assert.equal(check.caseText, caseText(p, r.programs[0].exploration.cases[check.case - 1]));
});

test("a condition of many On / Off inputs that is checked only in the first cycle is still made true", () => {
  const code = `Numeric Input A, B, C, D, E, F, G, H
Numeric Output OUT
Datetime T
First:
 If (A and not B and (Not C) and D and not E and not F and not G and not H) Then
  Goto Yes
 Else
  Goto No
 Endif
Yes:
 OUT = 1
 If Date - T > 600 Then OUT = 3
No:
 OUT = 2`;
  const x = explore(scriptProgram(code));
  assert.ok(x.reached.has("l5:true"), "line 5 true");
  assert.ok(x.reached.has("l11:ran"), "line 11 runs");
});

test("an output that changes only between two cases is proved by the case that showed the second value", () => {
  const p = fbProgram({ 1: ["BI", "A", "()"], 2: ["BO", "OUT", "()", 1] });
  const x = explore(p);
  assert.ok(x.reached.has("out:OUT:changes"));
  const at = x.proof.get("out:OUT:changes");
  const value = (i) => runCase(p, x.cases[i]).checks.at(-1).outputs.OUT;
  assert.ok(at > 0 && [...Array(at).keys()].every((i) => value(i) !== value(at)), "a value no earlier case showed");
});

// ---------------- unit 20: a verdict per program; faulty programs fail ----------------
import { exitCodeOf, verdictOf } from "../src/tools/program-tester/verdict.js";

test("an error of the program's own logic is a Fail finding with the case and the time", () => {
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nOUT = 10 / A");
  const f = findingsOf(p, explore(p)).find((x) => x.level === "Fail");
  assert.ok(f, "a Fail finding");
  assert.match(f.text, /^Program error: line 3: division by zero: OUT has no defined value\. Guard this in the program\.$/);
  assert.ok(Number.isInteger(f.case) && Number.isFinite(f.time));
  const list = scriptProgram("Numeric Input A\nNumeric Output OUT\nNumeric V[3]\nOUT = V[A]");
  assert.ok(findingsOf(list, explore(list)).some((x) => x.level === "Fail" && /outside 1 to 3/.test(x.text)));
  const whole = scriptProgram("Numeric Input A\nNumeric Output OUT\nNumeric V[3]\nOUT = V + A");
  assert.ok(findingsOf(whole, explore(whole)).some((x) => x.level === "Fail" && /is a list of 3 values/.test(x.text)));
  const notList = scriptProgram("Numeric Input A\nNumeric Output OUT\nNumeric V\nOUT = V[A]");
  assert.ok(findingsOf(notList, explore(notList)).some((x) => x.level === "Fail" && /V is not a list/.test(x.text)));
});

test("a cycle longer than the simulator's limit is Check: a big loop may be right", () => {
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nNumeric I\nFor I = 1 To 20000\n OUT = A\nNext I");
  const levels = findingsOf(p, explore(p, { mostCycles: 200 }))
    .filter((x) => /does not come to an end/.test(x.text))
    .map((x) => x.level);
  assert.ok(levels.length && levels.every((l) => l === "Check"), levels.join());
});

test("a name the tester does not know is Check, not Fail: it cannot tell its own gap from a program error", () => {
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A.offline = 1 Then OUT = 1 Else OUT = 0");
  const levels = findingsOf(p, explore(p))
    .filter((x) => /not known/.test(x.text))
    .map((x) => x.level);
  assert.ok(levels.length && levels.every((l) => l === "Check"), levels.join());
});

test("verdicts: Fail on a program error, a difference from before or a failed sheet row; Check; Pass; Not tested", () => {
  const tested = { testable: true };
  const v = (x) => verdictOf({ program: { isFunction: false }, behaviour: new Map(), findings: [], exploration: tested, ...x });
  assert.deepEqual(v({}), { verdict: "Pass", reasons: [] });
  assert.equal(v({ findings: [{ level: "Info", text: "i" }] }).verdict, "Pass");
  assert.deepEqual(v({ findings: [{ level: "Check", text: "c" }] }), { verdict: "Check", reasons: ["c"] });
  assert.deepEqual(
    v({
      findings: [
        { level: "Fail", text: "f" },
        { level: "Check", text: "c" },
      ],
    }),
    { verdict: "Fail", reasons: ["f"] },
  );
  assert.equal(v({ versions: { result: "Different", reason: "r" } }).verdict, "Fail");
  assert.equal(v({ exploration: undefined, versions: { result: "Only before" } }).verdict, "Fail");
  assert.equal(v({ versions: { result: "Only after" } }).verdict, "Check");
  assert.equal(v({ sheet: [{ result: "PASS" }, { result: "FAIL", text: "row 4" }] }).verdict, "Fail");
  assert.deepEqual(v({ exploration: { testable: false, reason: "Block II is not supported yet." } }), {
    verdict: "Not tested",
    reasons: ["Block II is not supported yet."],
  });
  assert.equal(
    v({ program: { isFunction: true }, exploration: { testable: false }, findings: [{ level: "Info", text: "in A" }] }).verdict,
    "In callers",
  );
  assert.equal(
    v({ program: { isFunction: true }, exploration: { testable: false }, findings: [{ level: "Check", text: "none" }] }).verdict,
    "Check",
  );
});

test("Test all gives each program its verdict: a good one passes, a faulty one fails, an unsupported one is not tested", async () => {
  const good = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A > 1 Then OUT = 1 Else OUT = 0", { path: "/P/Good" });
  const bad = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A > 1 Then OUT = 1 / (A - 2) Else OUT = 0", { path: "/P/Bad" });
  const odd = scriptProgram("Numeric Input A\nNumeric Output OUT\nEnable State\nOUT = A", { path: "/P/Odd" });
  const r = await testBackup([good, bad, odd]);
  assert.deepEqual(
    r.programs.map((x) => [x.program.path, x.verdict.verdict]),
    [
      ["/P/Good", "Pass"],
      ["/P/Bad", "Fail"],
      ["/P/Odd", "Not tested"],
    ],
  );
});

test("the report leads with the overall result and the verdict of every program; the exit code follows the verdicts", async () => {
  const good = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A > 1 Then OUT = 1 Else OUT = 0", { path: "/P/Good" });
  const bad = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A > 1 Then OUT = 1 / (A - 2) Else OUT = 0", { path: "/P/Bad" });
  const r = await testBackup([good, bad]);
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(await buildTestWorkbook(r, env.ExcelJS, { backup: "b.xbk", server: "S", date: new Date(2026, 11, 22) }));
  const summary = [];
  wb.getWorksheet("Summary").eachRow((row) => summary.push(row.values.slice(1).join(" | ")));
  assert.ok(summary.includes("Result | FAIL | 1 program fails: see Findings."), summary.join("\n"));
  for (const line of ["Pass | 1", "Fail | 1", "Check | 0", "Not tested | 0"]) assert.ok(summary.includes(line), line);
  assert.ok(
    summary.some(
      (l) => l.startsWith("What Pass means | ") && /does not prove/.test(l) && /Test sheet/.test(l) && /before the upgrade/.test(l),
    ),
    "what Pass means",
  );
  assert.ok(
    summary.some((l) => l.startsWith("/P/Bad | ") && l.includes(" | Fail")),
    "per-program verdict",
  );
  assert.equal(exitCodeOf(r), 1);
  assert.equal(exitCodeOf(await testBackup([good])), 0);
});

test("faulty copies of a script: each comparison turned round, And for Or, Not left out; text in comments and strings kept", () => {
  const code = `Numeric Input A, B
Numeric Output OUT
' If A < 1 here is a comment
If A < 5 And Not B Then
  OUT = 1
Else
  OUT = 0
Endif`;
  const texts = mutantsOf(scriptProgram(code)).map((m) => m.text);
  assert.deepEqual(texts, ["Line 4: < turned round to >", "Line 4: And changed to Or", "Line 4: Not left out"]);
  for (const m of mutantsOf(scriptProgram(code))) assert.match(m.program.code, /' If A < 1 here is a comment/);
});

test("the cases of a script catch its faulty copies", () => {
  const p = scriptProgram("Numeric Input A, B\nNumeric Output OUT\nIf A > 5 And B Then OUT = 1 Else OUT = 0");
  const { faults } = explore(p);
  assert.equal(faults.total, 2);
  assert.equal(faults.caught, 2);
});

test("a program changed by the upgrade fails with the output, the case and the time of the first difference", async () => {
  const before = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A > 5 Then OUT = 1 Else OUT = 0", { path: "/P/X" });
  const after = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A < 5 Then OUT = 1 Else OUT = 0", { path: "/P/X" });
  const r = await testBackup([after], { before: [before] });
  const v = r.programs[0].verdict;
  assert.equal(v.verdict, "Fail");
  assert.match(v.reasons[0], /^Different from before the upgrade: OUT is \S+ before and \S+ after at \d+ s: the case is in Differences\.$/);
});

test("a fault in a script that no case shows is an Info finding on its line", () => {
  // both branches set the same value: the condition decides nothing, so no case can show the fault
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A = 1 Then OUT = 2 Else OUT = 2");
  const x = explore(p);
  assert.equal(x.faults.total, 1);
  assert.deepEqual(
    x.faults.missed.map((f) => [f.line, f.text]),
    [[3, "Line 3: = changed to <>"]],
  );
  const f = findingsOf(p, x).find((y) => /does not show/.test(y.text));
  assert.equal(f.text, "Line 3: = changed to <> does not show at any output in the tested cases.");
  assert.deepEqual(f.where, { line: 3 });
});

test("faulty copies of a script say which of several equal words or comparisons on a line was changed", () => {
  const code = "Numeric Input A, B, C\nNumeric Output OUT\nIf A Or B Or C Then OUT = 1 Else OUT = 0";
  assert.deepEqual(
    mutantsOf(scriptProgram(code)).map((m) => m.text),
    ["Line 3: the 1st Or changed to And", "Line 3: the 2nd Or changed to And"],
  );
});

test("a faulty copy of a long On / Off condition is caught by a case made for it", () => {
  const names = "ABCDEFGHIJKLMN".split("");
  const code = `Numeric Input ${names.join(", ")}\nNumeric Output OUT\nIf ${names.join(" Or ")} Then OUT = 1 Else OUT = 0`;
  const p = scriptProgram(code, { digital: names });
  const { faults } = explore(p);
  assert.equal(faults.total, 13);
  assert.deepEqual(faults.missed, []);
});

// ---------------- review findings ----------------
test("review: a program that could not be compared with before is Check, never Pass", async () => {
  const after = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A < 5 Then OUT = 1 Else OUT = 0", { path: "/P/X" });
  const before = scriptProgram("Numeric Input A\nNumeric Output OUT\nEnable State\nIf A > 5 Then OUT = 1 Else OUT = 0", { path: "/P/X" });
  const r = await testBackup([after], { before: [before] });
  const v = r.programs[0].verdict;
  assert.equal(v.verdict, "Check");
  assert.match(v.reasons.join(), /^Not compared with before the upgrade: /);
  assert.equal(exitCodeOf(r), 1);
});

test("review: an unknown name with a place is Check (not known), not a Fail", () => {
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nOUT = Foo[1] + A");
  const f = findingsOf(p, explore(p)).filter((x) => /Foo/.test(x.text));
  assert.ok(f.length && f.every((x) => x.level === "Check" && /not known/.test(x.text)), f.map((x) => x.text).join());
});

test("review: a list given to a script function is not supported yet (Check), not a program error", () => {
  const F = "Arg 1 X\nReturn (X)";
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nNumeric V[3]\nFunction F\nOUT = F(V) + A", {
    functions: new Map([["f", F]]),
  });
  const f = findingsOf(p, explore(p)).filter((x) => /V/.test(x.text) && /list/.test(x.text));
  assert.ok(f.length && f.every((x) => x.level === "Check" && /not supported yet/.test(x.text)), f.map((x) => x.text).join());
});

test("review: != gets a faulty copy (changed to =)", () => {
  const texts = mutantsOf(scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A != 5 Then OUT = 1 Else OUT = 0")).map((m) => m.text);
  assert.deepEqual(texts, ["Line 3: != changed to ="]);
});

test("review: a stopped run says why it is CHECK; Pass allows Info goals", async () => {
  const good = scriptProgram("Numeric Input A\nNumeric Output OUT\nIf A > 1 Then OUT = 1 Else OUT = 0", { path: "/P/Good" });
  const r = await testBackup([good]);
  r.stopped = true;
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(await buildTestWorkbook(r, env.ExcelJS, { backup: "b.xbk", server: "S", date: new Date(2026, 11, 22) }));
  const summary = [];
  wb.getWorksheet("Summary").eachRow((row) => summary.push(row.values.slice(1).join(" | ")));
  assert.ok(summary.includes("Result | CHECK | The run was stopped: not every program was tested."), summary.join("\n"));
  assert.ok(summary.some((l) => l.startsWith("What Pass means | ") && /apart from those listed for information/.test(l)));
  assert.ok(summary.some((l) => l.startsWith("Values tried | ") && /0, 1, 100/.test(l) && /below zero/.test(l)));
});

test("review: an error met only in a later phase of the search is still a Fail", () => {
  const code = "Numeric Input A\nNumeric Output OUT\nNumeric N\nN = N + 1\nIf A > 5 Then\n OUT = 1\nElse\n OUT = 10 / (A - 4.9)\nEndif";
  const p = scriptProgram(code);
  const x = explore(p, { patience: 0 });
  assert.ok(
    findingsOf(p, x).some((f) => f.level === "Fail" && /division by zero/.test(f.text)),
    findingsOf(p, x)
      .map((f) => `${f.level} ${f.text}`)
      .join("\n"),
  );
});

test("review: the command line refuses --before or --sheet without a file", async () => {
  const { spawnSync } = await import("node:child_process");
  for (const args of [
    ["x.xbk", "--before"],
    ["x.xbk", "--before", "--sheet", "s.xlsx"],
    ["x.xbk", "--sheet"],
  ]) {
    const r = spawnSync(process.execPath, ["scripts/test-programs.mjs", ...args], { encoding: "utf8" });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stdout, /^Usage: /, args.join(" "));
  }
});

test("conditions in plain words: comparisons, groups of On and Off, any of, else when", () => {
  const code = `Numeric Input A, B, C, D, E, T
Numeric Output OUT
If A and not B and not C and not D Then
 OUT = 1
Else If A Or B Or C Then
 OUT = 2
Else If T >= 20 and T <> E Then
 OUT = OUT - 2
Else
 OUT = 0
Endif`;
  assert.deepEqual(outlineOf(scriptProgram(code)).steps, [
    {
      name: "Every cycle",
      text:
        "When A is On and B, C and D are all Off: sets OUT to 1. Else when any of A, B or C is On: sets OUT to 2. " +
        "Else when T is at least 20 and T is not E: takes 2 from OUT. Otherwise: sets OUT to 0.",
    },
  ]);
});

// ---------------- every input over all its values ----------------
test("sweep: an error at a value no goal needed is still found (OUT = 10 / (A - 1) at A = 1)", () => {
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nOUT = 10 / (A - 1)");
  const fail = findingsOf(p, explore(p)).find((f) => f.level === "Fail");
  assert.ok(fail && /division by zero/.test(fail.text), "a Fail");
});

test("sweep: each input is tried at every candidate, and below zero and far above", () => {
  const p = scriptProgram("Numeric Input A, B\nNumeric Output OUT\nIf B Then OUT = A * 2 Else OUT = 0", { digital: ["B"] });
  const x = explore(p);
  assert.deepEqual(x.tried.get("A"), [-100, 0, 1, 100, 1000]);
  assert.deepEqual(x.tried.get("B"), [0, 1]);
});

test("sweep: a problem met only outside the candidates is Check (the input's range), not Fail", () => {
  const p = scriptProgram("Numeric Input A\nNumeric Output OUT\nOUT = Sqrt(A)");
  const f = findingsOf(p, explore(p)).filter((x) => /no value|no certain value|outside/.test(x.text));
  assert.ok(f.length, "a finding");
  assert.ok(
    f.every((x) => x.level === "Check"),
    f.map((x) => `${x.level} ${x.text}`).join("\n"),
  );
  assert.match(f[0].text, /only when A is -100, outside the values the program compares with: check the range of A\.$/);
});

// ---------------- function blocks in plain words ----------------
test("plain words: what each kind of block does to an output", () => {
  const one = (blocks, out = "OUT") => describeOutputs(fbProgram(blocks)).get(out);
  assert.equal(
    one({ 1: ["BI", "Status", "()"], 2: ["RI", "Temp", "()"], 3: ["XPR", "", "{A?B:0}", 1, 2], 4: ["RO", "OUT", "()", 3] }),
    "Temp when Status is On, else 0",
  );
  assert.equal(
    one({ 1: ["BI", "Start", "()"], 2: ["BI", "Stop", "()"], 3: ["SR", "", "(0)", 1, 2], 4: ["BO", "OUT", "()", 3] }),
    "On when Start is On, Off when Stop is On (both On: changes over), else as it was",
  );
  assert.equal(
    one({ 1: ["RI", "Value", "()"], 2: ["BI", "Sample", "()"], 3: ["SHR", "", "(0)", 1, 2], 4: ["RO", "OUT", "()", 3] }),
    "Value, taken when Sample is On and kept until the next time",
  );
  assert.equal(
    one({
      1: ["RI", "In", "()"],
      2: ["BI", "Reset", "()"],
      3: ["PVR", "", "(0)"],
      4: ["ACCUM", "", "(0)", 1, 2, 3],
      5: ["RO", "OUT", "()", 4],
    }),
    "a running total that adds In every cycle, back to 0 when Reset is On",
  );
  assert.equal(
    one({ 1: ["BI", "Run", "()"], 2: ["TRIG", "", "(0)", 1], 3: ["BO", "OUT", "()", 2] }),
    "On for one cycle the moment Run is On",
  );
  assert.equal(one({ 1: ["SECOND", "", "()"], 2: ["XPB", "", "{A=0}", 1], 3: ["BO", "OUT", "()", 2] }), "On when the clock's second is 0");
  assert.equal(
    one({ 1: ["BI", "Run", "()"], 2: ["BI", "Reset", "()"], 3: ["RT", "", "(0)", 1, 2], 4: ["RO", "OUT", "()", 3] }),
    "the hours that Run is On, back to 0 when Reset is On",
  );
  assert.equal(one({ 1: ["TCYC", "", "()"], 2: ["RO", "OUT", "()", 1] }), "the cycle time");
  assert.equal(
    one({ 1: ["RI", "A", "()"], 2: ["RI", "B", "()"], 3: ["XPB", "", "{(A>1|A<0)&B>2}", 1, 2], 4: ["BO", "OUT", "()", 3] }),
    "On when (A is above 1 or A is below 0) and B is above 2",
  );
  assert.equal(one({ 1: ["RI", "A", "()"], 2: ["RI", "B", "()"], 3: ["XPR", "", "{A&B}", 1, 2], 4: ["RO", "OUT", "()", 3] }), "A & B");
  assert.equal(one({ 1: ["RI", "X", "()"], 2: ["DELR", "", "(0)", 1], 3: ["RO", "OUT", "()", 2] }), "X, one cycle later");
  assert.equal(
    one({ 1: ["RI", "A", "()"], 2: ["RI", "B", "()"], 3: ["XPR", "", "{SQRT(ABS(A))+B%2}", 1, 2], 4: ["RO", "OUT", "()", 3] }),
    "the square root of the size of A + B % 2",
  );
  assert.equal(
    one({ 1: ["BI", "A", "()"], 2: ["BI", "B", "()"], 3: ["OR", "", "()", 1, 2], 4: ["NOT", "", "()", 3], 5: ["BO", "OUT", "()", 4] }),
    "On when not (A is On or B is On)",
  );
});

test("plain words: goals of a diagram say what the block decides, with its number", () => {
  const p = fbProgram({
    1: ["BI", "Status", "()"],
    2: ["RI", "Temp", "()"],
    3: ["XPB", "", "{A>20}", 2],
    4: ["DELAY", "", "(30,0)", 3],
    5: ["XPR", "", "{A?B:0}", 1, 2],
    6: ["BO", "Hot", "()", 4],
    7: ["RO", "OUT", "()", 5],
  });
  const texts = listGoals(p).map((g) => g.text);
  for (const t of [
    "Temp is above 20 (block 3) is true",
    "Temp is above 20 (block 3) is false",
    "Temp is above 20, compared in block 3, is true",
    "Temp is above 20 for 30 s (block 4) is true",
    "the 30 s wait of block 4 before turning On runs out",
    "the 30 s wait of block 4 before turning On is interrupted",
    "Status is On, the choice in block 5, is yes",
    "Status is On, the choice in block 5, is no",
  ])
    assert.ok(texts.includes(t), `${t}\n---\n${texts.join("\n")}`);
});

test("plain words: the formula reader accepts exactly the formulas the simulator accepts", () => {
  for (const f of ["A?B:0", "(A+B)/C", "!A&B", "A**2", "SQRT(A)", "A<<2", "-A%3", "A=B?1:A>2?2:3", "A+", "FOO(A)", "A?B", "((A)"]) {
    let simulator = "ok";
    let words = "ok";
    try {
      compileFormula(f);
    } catch {
      simulator = "refused";
    }
    try {
      formulaWords(f, (l) => l, false);
    } catch {
      words = "refused";
    }
    assert.equal(words, simulator, f);
  }
});

test("plain words: a block with memory or time inside another is said short", () => {
  const one = (blocks, out = "OUT") => describeOutputs(fbProgram(blocks)).get(out);
  assert.equal(
    one({
      1: ["RI", "Level", "()"],
      2: ["XPB", "", "{A>90}", 1],
      3: ["XPB", "", "{A<85}", 1],
      4: ["SR", "", "(0)", 2, 3],
      5: ["DELAY", "", "(30,0)", 4],
      6: ["BO", "OUT", "()", 5],
    }),
    "On once Level is above 90 (latched until Level is below 85) has lasted 30 s, Off as soon as it stops",
  );
  assert.equal(
    one({
      1: ["RI", "P", "()"],
      2: ["PVR", "", "(0)"],
      3: ["SECOND", "", "()"],
      4: ["XPB", "", "{A=0}", 3],
      5: ["TRIG", "", "(0)", 4],
      6: ["ACCUM", "", "(0)", 1, 4, 2],
      7: ["SHR", "", "(0)", 6, 5],
      8: ["RO", "OUT", "()", 7],
    }),
    "the running total of P (block 6), taken the moment the clock's second is 0 and kept until the next time",
  );
  assert.equal(
    one({
      1: ["BI", "A", "()"],
      2: ["RI", "T", "()"],
      3: ["XPB", "", "{A>20}", 2],
      4: ["DELAY", "", "(60,5)", 3],
      5: ["XPB", "", "{A|B}", 1, 4],
      6: ["BO", "OUT", "()", 5],
    }),
    "On when A is On or (T is above 20 for 60 s, held 5 s after)",
  );
  assert.equal(
    one({ 1: ["BI", "A", "()"], 2: ["BI", "B", "()"], 3: ["XPB", "", "{A?0:!B}", 1, 2], 4: ["BO", "OUT", "()", 3] }),
    "Off when A is On, else B is Off",
  );
  assert.equal(one({ 1: ["RI", "T", "()"], 2: ["II", "", "(0,3,,0)", 1], 3: ["RO", "OUT", "()", 2] }), "block 2 (II)");
  assert.equal(
    one({
      1: ["RI", "V", "()"],
      2: ["BI", "A", "()"],
      3: ["BI", "B", "()"],
      4: ["TRIG", "", "(3)", 2],
      5: ["TRIG", "", "(1)", 3],
      6: ["XPB", "", "{A|B}", 4, 5],
      7: ["SHR", "", "(0)", 1, 6],
      8: ["RO", "OUT", "()", 7],
    }),
    "V, taken the moment A changes or the moment B is On and kept until the next time",
  );
});

// ---------------- simulator gaps found by the review (S2FB and a fresh reviewer) ----------------
const runFor = (p, cycles, force) => {
  const sim = createSimulator(p, { fresh: true });
  if (force) sim.force(force);
  sim.run(cycles);
  return sim;
};

test("a Public the script writes keeps the script's value from cycle to cycle; a forced value holds", () => {
  const p = () => scriptProgram("Numeric Public C\nNumeric Output Y\nC = C + 1\nY = C", { saved: { C: 0 } });
  assert.equal(runFor(p(), 4).read("Y").value, 5); // run(4): the cycles at 0, 1, 2, 3 and 4 s
  assert.equal(runFor(p(), 3, { C: 10 }).read("Y").value, 11);
  // a first-start flag runs its block once
  const flag = scriptProgram("Numeric Public F\nNumeric Output N\nIf F = 0 Then\nN = N + 1\nF = 1\nEndif", { saved: { F: 0 } });
  assert.equal(runFor(flag, 5).read("N").value, 1);
});

test("a Boolean variable or output holds 1 for any value that is not 0; a Numeric output on a digital point keeps its number", () => {
  assert.equal(runFor(scriptProgram("Boolean Output Y\nY = 5"), 1).read("Y").value, 1);
  const b = scriptProgram("Boolean B\nNumeric Output Y\nB = 5\nIf B = On Then\nY = 1\nElse\nY = 2\nEndif");
  assert.equal(runFor(b, 1).read("Y").value, 1);
  assert.equal(runFor(scriptProgram("Numeric Output Y\nY = 100", { digital: ["Y"] }), 1).read("Y").value, 100);
  assert.equal(runFor(scriptProgram("Numeric Output Y\nY = -3"), 1).read("Y").value, -3);
});

test("a function does not write back into an Input of the caller", () => {
  const functions = new Map([["bump", "Arg 1 V\nV = V + 1\nReturn (V)"]]);
  const p = scriptProgram("Numeric Input A\nNumeric Output Y, Z\nFunction Bump\nY = Bump(A)\nZ = A", { saved: { A: 4 }, functions });
  const sim = runFor(p, 1);
  assert.equal(sim.read("Y").value, 5);
  assert.equal(sim.read("Z").value, 4);
});

test("an Else If after the Else is refused with its line", () => {
  assert.throws(
    () => parseScript("Numeric Output Y\nIf 1 Then\nY = 1\nElse\nY = 2\nElse If 2 Then\nY = 3\nEndif"),
    /Line 6.*Else If after Else/,
  );
  assert.throws(() => parseScript("Numeric Output Y\nIf 1 Then\nY = 1\nElse\nY = 2\nElse\nY = 3\nEndif"), /Line 6.*Else after Else/);
});

test("MOD of whole numbers from 0 up is calculated; a negative or non-whole one has no certain value (the controller's rule is not known)", () => {
  const mod = (a) => runFor(scriptProgram("Numeric Input A\nNumeric Output Y\nY = A mod 3", { saved: { A: a } }), 1).read("Y");
  assert.equal(mod(7).value, 1);
  assert.equal(mod(0).value, 0);
  assert.match(mod(-7).reason, /MOD of -7 by 3: the controller's rule for a negative or non-whole number is not known/);
  assert.match(mod(7.5).reason, /not known/);
  assert.match(mod(7.5).reason, /^(?!.*division by zero)/);
});
