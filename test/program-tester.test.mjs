import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { readDiagram, readNotes, readSheet } from "../src/tools/program-tester/diagram.js";
import { draw, route } from "../src/tools/program-tester/drawing.js";
import { wordsOf } from "../src/tools/program-tester/describe.js";
import { explain } from "../src/tools/program-tester/explain.js";
import { readPrograms } from "../src/tools/program-tester/programs.js";
import { compileFormula } from "../src/tools/program-tester/formula.js";
import { createSimulator } from "../src/tools/program-tester/simulator.js";

// ---------------- made-up diagrams ----------------
/** blocks = {id: [type, name, parameter, ...source ids]} */
function aut(blocks) {
  const lines = ["[Aut]", "#0,11,5", "{108,65"];
  const targets = {};
  for (const [id, [type, name, param, ...from]] of Object.entries(blocks)) {
    lines.push(`#${id}   "${name}" [1,2,0,0] '0x10001','','GUID-${id}' = ${type} ${param}`);
    from.forEach((src, pin) => (targets[src] ??= []).push(`{60,32;${id},${pin}}`));
  }
  for (const [src, to] of Object.entries(targets)) lines.push(`>${src}:0 = {{50,42${to.join("")}}}`);
  return [...lines, ":50165", "}", "[Const]", "{", "}", "[Fin]"].join("\r\n");
}
const program = (blocks, saved = {}, cycle = 1) => ({
  kind: "Function Block",
  cycle,
  diagram: readDiagram(aut(blocks)),
  values: new Map(Object.entries(saved).map(([k, v]) => [k.toLowerCase(), { saved: v, forced: null }])),
});
const read = (blocks, force, seconds = 0) => {
  const sim = createSimulator(program(blocks));
  sim.force(force);
  sim.run(seconds);
  return sim.read("OUT");
};

// ---------------- diagram ----------------
test("a diagram gives its blocks and wires; comments are left out", () => {
  const d = readDiagram(
    aut({
      1: ["BI", "Run", "(4,,0)"],
      2: ["NOT", "", "()", 1],
      3: ["BO", "OUT", "()", 2],
      4: ["COMENT", "", "{Arial,-11,400,0,0,0,0,0,0 :},0"],
    }),
  );
  assert.deepEqual([...d.keys()], [1, 2, 3]);
  assert.partialDeepStrictEqual(d.get(3), { id: 3, name: "OUT", type: "BO", param: "", x: 1, y: 2, inputs: [2] });
  assert.deepEqual(d.get(2).inputs, [1]);
});

test("one output wired to several blocks, in a branched line", () => {
  const text = aut({ 1: ["BI", "Run", "()"], 2: ["BO", "A", "()"], 3: ["BO", "B", "()"] }).replace(
    ":50165",
    ">1:0 = {{81,29{2,0}{81,42;81,64;77,64;3,0}}}\r\n:50165",
  );
  const d = readDiagram(text);
  assert.deepEqual([d.get(2).inputs, d.get(3).inputs], [[1], [1]]);
});

test("a diagram that cannot be read completely is refused", () => {
  const good = aut({ 1: ["BI", "Run", "()"], 2: ["BO", "OUT", "()", 1] });
  assert.throws(() => readDiagram(good.replace(/= BO \(\)/, "BO")), /line/i);
  assert.throws(() => readDiagram(good.replace("2,0}", "9,0}")), /block 9/i);
  assert.throws(() => readDiagram("nothing"), /diagram/i);
});

// ---------------- formulas ----------------
const f = (text, ...v) => compileFormula(text)(v);

test("formulas: order of operations, choice, line breaks, letters in alphabetical order", () => {
  assert.equal(f("2+3*4"), 14);
  assert.equal(f("(A+B)*C", 1, 2, 3), 9);
  assert.equal(f("A*-1", 5), -5);
  assert.equal(f("a?B:C", 1, 20, 30), 20);
  assert.equal(f("a?1:@!f?1:@g|h@", 0, 1, 0, 1), 1, "a, f, g, h are inputs 0 to 3");
  assert.deepEqual(compileFormula("h>C&a").letters, ["a", "C", "h"]);
  assert.equal(f("C=2&D=1&e&B=1@", 1, 2, 1, 1), 1, "B, C, D, e");
  assert.equal(f("ABS(A-B)>20", 5, 40), 1);
  assert.equal(f("A<(B-0.5)", 19.4, 20), 1);
  assert.equal(f("!b&!c", 0, 0), 1);
});

test("numbers are 32-bit: a limit of 0.4 compared with a stored 0.4 is equal", () => {
  assert.equal(f("A>0.4", Math.fround(0.4)), 0);
});

test("formulas follow the Menta help: bit operations and % on whole numbers, powers, functions", () => {
  assert.equal(f("A|B", 21.9, 22.3), 23, "21 | 22");
  assert.equal(f("A&B", 6, 3), 2);
  assert.equal(f("A^B", 6, 3), 5);
  assert.equal(f("A%4", 10.9), 2);
  assert.equal(f("2**3*2"), 16);
  assert.equal(f("-A**2", 3), 9, "a minus sign comes before a power");
  assert.equal(f("A**2**3", 2), 64, "powers from left to right");
  assert.equal(f("A<<2|1", 1), 5);
  assert.equal(f("INT(A)", -2.7), -2);
  assert.equal(f("SQRT(A)", 9), 3);
  assert.equal(f("1e+01*A", 2), 20);
});

test("formulas: whole numbers below 0 and above 32767, as in the simulation of the Menta editor", () => {
  assert.deepEqual([f("A%3", -3), f("A%3", -5), f("A%100", -8.2), f("A%-3", -8.2)], [1, 2, 28, 65528]);
  assert.deepEqual([f("A>>1", -3), f("A>>1", 60000), f("A>>0", -8.2)], [32766, 30000, -8]);
  assert.deepEqual([f("A<<14", -3), f("A<<1", 60000)], [16384, -11072]);
  assert.deepEqual([f("A|1", -8.2), f("A^1", -3), f("A&255", -5), f("A|0", 60000)], [-7, -4, 251, -5536]);
  assert.equal(f("A*9000", -5), -45000, "plain arithmetic does not wrap");
});

test("formulas refuse what gives no certain result, with the reason", () => {
  assert.throws(() => f("100/A", 0), /division by zero/);
  assert.throws(() => f("A%B", 5, 0.5), /division by zero/);
  assert.throws(() => f("SQRT(A)", -1), /SQRT/);
  assert.throws(() => compileFormula("FOO(A)"), /FOO/);
  assert.throws(() => compileFormula("A>Limit"), /Limit/);
  assert.throws(() => compileFormula("A+"), /formula/i);
  assert.throws(() => compileFormula("A$B"), /formula/i);
});

test("only the chosen branch of a choice is calculated", () => {
  assert.equal(f("A>0?B/A:0", 0, 5), 0);
});

// ---------------- simulator: blocks ----------------
test("logic blocks", () => {
  const two = (type) => ({ 1: ["BI", "A", "()"], 2: ["BI", "B", "()"], 3: [type, "", "()", 1, 2], 4: ["BO", "OUT", "()", 3] });
  for (const [types, want] of [
    [
      ["AND", "Op&&"],
      [0, 0, 0, 1],
    ],
    [
      ["OR", "Op||"],
      [0, 1, 1, 1],
    ],
    [["Op^^"], [0, 1, 1, 0]],
  ])
    for (const t of types)
      assert.deepEqual(
        [0, 1, 2, 3].map((n) => read(two(t), { A: n >> 1, B: n & 1 }).value),
        want,
        t,
      );
  assert.equal(read({ 1: ["BI", "A", "()"], 2: ["NOT", "", "()", 1], 3: ["BO", "OUT", "()", 2] }, { A: 0 }).value, 1);
});

test("Op!! is the NOT of the operator blocks", () => {
  const not = { 1: ["BI", "A", "()"], 2: ["Op!!", "", "()", 1], 3: ["BO", "OUT", "()", 2] };
  assert.deepEqual(
    [0, 1].map((A) => read(not, { A }).value),
    [1, 0],
  );
  assert.equal(readDiagram(aut(not)).get(2).type, "NOT");
});

test("a limit in the diagram is used until its setting has a saved or forced value", () => {
  const blocks = { 1: ["RI", "Temp", "()"], 2: ["PVR", "Limit", "(26)"], 3: ["XPB", "", "{A>B}", 1, 2], 4: ["BO", "OUT", "()", 3] };
  assert.equal(read(blocks, { Temp: 30 }).value, 1);
  assert.equal(read(blocks, { Temp: 30, limit: 35 }).value, 0, "names are not case sensitive");
  const sim = createSimulator(program(blocks, { Limit: 35, Temp: 30 }));
  sim.run(0);
  assert.equal(sim.read("OUT").value, 0);
});

test("on-delay: the output follows after the time, and the change is logged", () => {
  const blocks = { 1: ["BI", "A", "()"], 2: ["DELAY", "", "(60,0)", 1], 3: ["BO", "OUT", "()", 2] };
  const sim = createSimulator(program(blocks));
  sim.force({ A: 0 });
  sim.run(0);
  sim.force({ A: 1 });
  const changes = sim.run(90);
  assert.deepEqual(changes, [{ time: 61, name: "OUT", value: 1 }], "input on in the cycle at 1 s, 60 s later on");
  assert.deepEqual(sim.read("OUT"), { value: 1, unproven: [] });
});

test("a short pulse does not pass an on-delay; an off-delay holds", () => {
  const on = createSimulator(program({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(10,0)", 1], 3: ["BO", "OUT", "()", 2] }));
  on.force({ A: 1 });
  on.run(9);
  on.force({ A: 0 });
  assert.deepEqual(on.run(30), []);
  assert.equal(on.read("OUT").value, 0);
  const off = createSimulator(program({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(0,5)", 1], 3: ["BO", "OUT", "()", 2] }));
  off.force({ A: 1 });
  off.run(3);
  off.force({ A: 0 });
  assert.deepEqual(off.run(10), [{ time: 9, name: "OUT", value: 0 }]);
});

test("time runs in the cycle of the program", () => {
  const sim = createSimulator(program({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(1,0)", 1], 3: ["BO", "OUT", "()", 2] }, {}, 0.1));
  sim.force({ A: 1 });
  assert.deepEqual(sim.run(2), [
    { time: 0, name: "OUT", value: 0 },
    { time: 1, name: "OUT", value: 1 },
  ]);
});

// ---------------- simulator: blocks with memory (compared with the Menta editor) ----------------
/** Outputs of one program, cycle by cycle: inputs = {name: [value per cycle]} */
function series(blocks, inputs, cycle = 1, options) {
  const sim = createSimulator(program(blocks, {}, cycle), options);
  const n = Object.values(inputs)[0].length;
  return Array.from({ length: n }, (_, i) => {
    sim.force(Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v[i]])));
    sim.step();
    return sim.read("OUT").value;
  });
}
const two = (type, param, kind = "BO") => ({
  1: ["RI", "A", "()"],
  2: ["RI", "B", "()"],
  3: [type, "", param, 1, 2],
  4: [kind, "OUT", "()", 3],
});

test("SR: the output follows in the next cycle; set and reset together toggle", () => {
  assert.deepEqual(series(two("SR", "(0)"), { A: [1, 0, 0, 1, 1, 1, 0], B: [0, 0, 1, 1, 1, 1, 0] }), [0, 1, 1, 0, 1, 0, 1]);
  assert.deepEqual(series(two("SR", "(1)"), { A: [0, 0], B: [1, 0] }), [1, 0]);
});

test("RAMP: starts at 0 and follows its input one cycle later, at most the increment per second", () => {
  const ramp = (increment) => ({ 1: ["RI", "A", "()"], 2: ["RAMP", "", `(${increment})`, 1], 3: ["RO", "OUT", "()", 2] });
  const cycles = [0, 1, 2, 4, 5, 6, 15, 16]; // read in the simulation of the Menta editor
  const at = (increment, input, cycle) => {
    const values = series(ramp(increment), { A: Array.from({ length: 17 }, (_, i) => input(i)) }, cycle);
    return cycles.map((i) => values[i]);
  };
  const step = (i) => (i < 4 ? 30 : i < 14 ? 100 : 35);
  assert.deepEqual(at(7, step), [0, 7, 14, 28, 35, 42, 91, 84]);
  assert.deepEqual(at(-7, step), [0, 7, 14, 28, 35, 42, 91, 84], "the sign of the increment does not count");
  assert.deepEqual(at(7, step, 0.5), [0, 3.5, 7, 14, 17.5, 21, 45.5, 42]);
  assert.deepEqual(
    at(3, (i) => -5 * i),
    [0, 0, -3, -9, -12, -15, -42, -45],
  );
  assert.deepEqual(
    at(7, (i) => (i < 1 ? 80 : 20)),
    [0, 7, 14, 20, 20, 20, 20, 20],
  );
  assert.deepEqual(at(0, step), [0, 0, 0, 0, 0, 0, 0, 0]);
});

test("RAMP is explained in plain words", () => {
  const p = program({ 1: ["RI", "A", "()"], 2: ["RAMP", "", "(1)", 1], 3: ["RO", "OUT", "()", 2] });
  const { label, text } = explain(p, createSimulator(p), 2);
  assert.match(`${label} ${text}`, /Ramp.*at most 1 per second/);
  assert.match(wordsOf(p.diagram, 3), /^A, changing by at most 1 per second$/);
});

test("a latch that reads its own output is not a loop", () => {
  const latch = {
    1: ["BI", "A", "()"],
    2: ["XPB", "", "{a&!b}", 1, 3],
    3: ["SR", "", "(0)", 2, 4],
    4: ["PVB", "", "(0)"],
    5: ["BO", "OUT", "()", 3],
  };
  assert.deepEqual(series(latch, { A: [1, 1, 0, 0] }), [0, 1, 1, 1]);
});

test("SHB, SHR and DEL blocks: last sampled value, one cycle later", () => {
  assert.deepEqual(series(two("SHR", "(7)", "RO"), { A: [1.5, 2.5, 3.5, 4.5], B: [0, 1, 0, 0] }), [7, 7, 2.5, 2.5]);
  assert.deepEqual(series(two("SHB", "(0)"), { A: [1, 0, 0], B: [1, 0, 0] }), [0, 1, 1]);
  const del = { 1: ["RI", "A", "()"], 2: ["DELR", "", "(9)", 1], 3: ["RO", "OUT", "()", 2] };
  assert.deepEqual(series(del, { A: [1, 2, 3] }), [9, 1, 2]);
});

test("TRIG: a pulse of one cycle on rise (0, 1), fall (2) or both (3)", () => {
  const trig = (mode) => ({ 1: ["BI", "A", "()"], 2: ["TRIG", "", `(${mode})`, 1], 3: ["BO", "OUT", "()", 2] });
  const A = [0, 1, 1, 0, 0];
  assert.deepEqual(series(trig(0), { A }), [0, 1, 0, 0, 0]);
  assert.deepEqual(series(trig(1), { A }), [0, 1, 0, 0, 0]);
  assert.deepEqual(series(trig(2), { A }), [0, 0, 0, 1, 0]);
  assert.deepEqual(series(trig(3), { A }), [0, 1, 0, 1, 0]);
  assert.deepEqual(series(trig(0), { A: [1, 1] }), [1, 0], "On in the first cycle counts as a rise");
  assert.equal(series(trig(4), { A })[0], undefined, "the help and the editor do not agree");
});

test("ACCUM adds per cycle and shows it one cycle later; INTEG the same, times the length of a cycle", () => {
  const sum = (type) => ({
    1: ["RI", "A", "()"],
    2: ["BI", "R", "()"],
    3: ["PVR", "", "(5)"],
    4: [type, "", "(0)", 1, 2, 3],
    5: ["RO", "OUT", "()", 4],
  });
  assert.deepEqual(series(sum("ACCUM"), { A: [2, 2, 2, 2], R: [0, 0, 1, 0] }, 0.5), [0, 2, 4, 5]);
  assert.deepEqual(series(sum("INTEG"), { A: [2, 2, 2, 2], R: [0, 0, 1, 0] }, 0.5), [0, 1, 2, 5]);
});

test("RT: running time in whole hours, minutes or seconds, with reset", () => {
  assert.deepEqual(series(two("RT", "(2)", "RO"), { A: [1, 1, 0, 1, 1], B: [0, 0, 0, 0, 1] }), [0, 1, 2, 2, 3]);
  const sim = createSimulator(program(two("RT", "(0)", "RO")));
  sim.force({ A: 1, B: 0 });
  sim.run(3590);
  assert.equal(sim.read("OUT").value, 0);
  sim.run(20);
  assert.equal(sim.read("OUT").value, 1);
});

test("clock blocks follow the start time that was set", () => {
  const clock = (type) => ({ 1: [type, "", "()"], 2: ["RO", "OUT", "()", 1] });
  const at = (type, seconds) => {
    const sim = createSimulator(program(clock(type)), { start: new Date(2026, 11, 20, 23, 59, 30) }); // a Sunday
    sim.run(seconds);
    return sim.read("OUT").value;
  };
  assert.deepEqual([at("WDAY", 0), at("HOUR", 0), at("MINUTE", 0), at("SECOND", 5)], [7, 23, 59, 35]);
  assert.deepEqual([at("WDAY", 60), at("HOUR", 60)], [1, 0]);
  assert.equal(at("TCYC", 0), 1);
});

/**
 * Values that the simulation of the Menta editor 7.1 showed for a made-up
 * diagram: measured value, setpoint and mode change by themselves, G = 4.
 * Pins: MV, SP, Mode, TSg, G, Ti, Td, DZ (checked on real programs).
 */
const CONTROLLERS = {
  // name: [ControlInt, UMin, UMax, StrokeTime], Ti, Td, DZ, tracking (own output or N + 40), changing modes
  P: ["(1,0,100,0)", 0, 0, 0],
  PD: ["(1,0,100,0)", 0, 2, 0],
  PI: ["(1,0,100,0)", 30, 0, 0],
  PID: ["(1,0,100,0)", 30, 2, 0],
  INTERVAL: ["(3,0,100,0)", 30, 2, 0],
  DEADZONE: ["(1,0,100,0)", 30, 0, 1.5],
  TRAVEL: ["(1,0,100,60)", 30, 2, 0],
  MODES: ["(1,10,90,0)", 30, 0, 0, "own", "modes"],
  MODES_TRAVEL: ["(1,10,90,60)", 30, 2, 0, "own", "modes"],
  TRACKING: ["(1,0,100,0)", 30, 0, 0, "other"],
  EVERY_CYCLE: ["(0,0,100,0)", 30, 0, 0],
  INTERVAL_MODES: ["(3,0,100,60)", 30, 2, 0, "own", "modes"],
};
const IN_EDITOR = {
  // cycle length: {cycle number: values in the order above}
  1: {
    0: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    1: [58, 0, 8.26667, 0, 0, 8.26667, 0, 10, 10, 48.2667, 8.26667, 0],
    2: [50.1473, 34.442, 0.418901, 100, 0, 8.26667, 1.66667, 10, 11.3333, 33.1522, 0.418901, 0],
    4: [37.8047, 27.0958, 0, 92.0193, 18.455, 0, 0, 10, 10, 37.2391, 0, 5],
    9: [47.0255, 59.7845, 12.0435, 100, 27.8231, 5.76315, 7.47104, 90, 90, 54.2804, 12.0435, 100],
    14: [80.2963, 88.5625, 48.437, 100, 86.3391, 34.4152, 15.2816, 90, 90, 58.143, 48.437, 100],
    15: [81.9749, 85.3321, 51.1814, 97.8354, 86.3391, 37.1596, 13.6149, 90, 88.6667, 56.7444, 51.1814, 100],
    17: [89.5199, 82.5313, 61.4775, 92.756, 96.3587, 47.4557, 13.6149, 10, 10, 53.8231, 61.4775, 0],
    25: [46.2554, 45.9266, 21.0959, 59.0341, 43.7674, 21.9695, 7.00695, 10, 12.6667, 63.7108, 21.0959, 1.3131],
    28: [60.1092, 73.3299, 35.3601, 86.8479, 73.1858, 28.9168, 12.007, 24.2642, 16.6667, 73.9473, 35.3601, 6.3131],
  },
  0.5: {
    1: [58, 0, 8.26667, 0, 0, 8.26667, 0, 10, 10, 48.2667, 8.13333, 0],
    2: [58, 0, 8.26667, 0, 0, 8.26667, 0, 10, 10, 41, 0.283112, 0],
    7: [36.1769, 39.1836, 1.0426, 100, 15.5791, 1.0426, 5, 10, 11.3333, 47.0426, 1.83626, 0],
    12: [62.5736, 93.67, 27.7593, 100, 15.5791, 17.0099, 8.33333, 90, 90, 51, 36.1049, 100],
    25: [46.2554, 40.4061, 15.8018, 40.5521, 24.8185, 19.9694, 3.33333, 10, 11.3333, 60.9505, 16.6206, 0],
  },
};

test("PIDA: the same values as the simulation of the Menta editor, cycle by cycle", () => {
  const blocks = {
    1: ["DELR", "", "(0)", 2], // 0, 1, 2, …
    2: ["XPR", "", "{A+1}", 1],
    3: ["XPR", "", "{20+6*SIN(A/3)}", 1],
    4: ["XPR", "", "{A<15?22:25}", 1],
    5: ["PVI", "", "(1)"],
    6: ["XPI", "", "{A<4?1:A<8?0:A<12?2:A<16?1:A<19?3:1}", 1],
    7: ["XPR", "", "{A+40}", 1],
    8: ["PVR", "", "(4)"],
  };
  let id = 9;
  for (const [name, [param, ti, td, dz, tracking, modes]] of Object.entries(CONTROLLERS)) {
    blocks[id] = ["PVR", "", `(${ti})`];
    blocks[id + 1] = ["PVR", "", `(${td})`];
    blocks[id + 2] = ["PVR", "", `(${dz})`];
    blocks[id + 3] = ["PIDA", "", param, 3, 4, modes ? 6 : 5, tracking === "other" ? 7 : id + 3, 8, id, id + 1, id + 2];
    blocks[id + 4] = ["RO", name, "()", id + 3];
    id += 5;
  }
  for (const [cycle, expected] of Object.entries(IN_EDITOR)) {
    const sim = createSimulator(program(blocks, {}, Number(cycle)));
    for (let n = 0; n <= 28; n++) {
      sim.step();
      Object.keys(CONTROLLERS).forEach((name, i) => {
        const wanted = expected[n]?.[i];
        const { value } = sim.read(name);
        if (wanted !== undefined)
          assert.ok(Math.abs(value - wanted) < 1e-3, `${name}, cycle ${n} of ${cycle} s: ${value}, the editor shows ${wanted}`);
      });
    }
  }
});

test("PIDA: the followed value stays within the limits while the controller is off or waits", () => {
  const follow = (param, mode) => ({
    1: ["RI", "A", "()"],
    2: ["PVR", "", "(0)"],
    3: ["PVI", "", `(${mode})`],
    4: ["PIDA", "", param, 2, 2, 3, 1, 2, 2, 2, 2],
    5: ["RO", "OUT", "()", 4],
  });
  const A = [-5, 31, 112, 0];
  assert.deepEqual(series(follow("(1,0,100,0)", 0), { A }), [0, 0, 31, 100]);
  assert.deepEqual(series(follow("(1,0,100,0)", 5), { A }), [0, 0, 31, 100]);
  assert.deepEqual(series(follow("(9,0,100,0)", 1), { A }), [0, 0, 31, 100]);
});

// ---------------- simulator: never guess ----------------
test("an unsupported block is named, and only the outputs behind it are not calculated", () => {
  const sim = createSimulator(
    program({ 1: ["BI", "A", "()"], 2: ["PIDP", "", "(0)", 1, 1], 3: ["BO", "OUT", "()", 2], 4: ["BO", "OTHER", "()", 1] }),
  );
  sim.force({ A: 1 });
  sim.run(1);
  assert.match(sim.read("OUT").reason, /PIDP/);
  assert.equal("value" in sim.read("OUT"), false);
  assert.equal(sim.read("OTHER").value, 1);
});

test("missing values, open inputs, loops, division by zero and a missing time give a reason", () => {
  assert.match(read({ 1: ["BI", "A", "()"], 2: ["BO", "OUT", "()", 1] }, {}).reason, /"A" has no saved value/);
  assert.match(read({ 2: ["BO", "OUT", "()"] }, {}).reason, /not connected/);
  assert.match(read({ 1: ["NOT", "", "()", 1], 2: ["BO", "OUT", "()", 1] }, {}).reason, /loop/);
  const ratio = { 1: ["RI", "A", "()"], 2: ["XPR", "", "{100/A}", 1], 3: ["RO", "OUT", "()", 2] };
  assert.match(read(ratio, { A: 0 }).reason, /division by zero.*100\/A/);
  assert.equal(read(ratio, { A: 4 }).value, 25);
  assert.equal(read({ 1: ["RI", "A", "()"], 2: ["XPI", "", "{A}", 1], 3: ["RO", "OUT", "()", 2] }, { A: 2.5 }).value, 2);
  assert.match(read({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(Wait,0)", 1], 3: ["BO", "OUT", "()", 2] }, { A: 1 }).reason, /Wait/);
  assert.match(read({ 1: ["BI", "A", "()"], 2: ["XPB", "", "{a&b}", 1], 3: ["BO", "OUT", "()", 2] }, { A: 1 }).reason, /inputs/);
});

test("outputs and unknown names cannot be forced", () => {
  const sim = createSimulator(program({ 1: ["BI", "A", "()"], 2: ["BO", "OUT", "()", 1] }));
  assert.throws(() => sim.force({ OUT: 1 }), /OUT/);
  assert.throws(() => sim.force({ A: 1, Nope: 1 }), /Nope/);
  assert.throws(() => sim.force({ A: NaN }), /number/);
  sim.run(0);
  assert.match(sim.read("OUT").reason, /no saved value/, "nothing is forced when one name is wrong");
});

// ---------------- compared with the Menta editor ----------------
// test/fixtures/menta-editor: made-up diagrams with every value that the simulation of the Menta editor 7.1
// showed for their named blocks, cycle by cycle (null = not read). It shows six digits.
const EDITOR = "test/fixtures/menta-editor";
for (const file of readdirSync(EDITOR))
  for (const { cycle, steps, diagram: lines, values } of JSON.parse(readFileSync(`${EDITOR}/${file}`, "utf8")))
    test(`${file}, cycle ${cycle} s: every value as in the simulation of the Menta editor`, () => {
      const text = lines.join("\r\n");
      const diagram = readDiagram(text);
      const sim = createSimulator({ kind: "Function Block", cycle, diagram, values: new Map() });
      const ids = new Map([...diagram.values()].filter((b) => b.name).map((b) => [b.name, b.id]));
      const constant = (name) => Number(new RegExp(`^${name}~([^~]*)~`, "m").exec(text)?.[1]);
      let compared = 0;
      for (let at = 0; at <= steps.at(-1); at++) {
        sim.step();
        const i = steps.indexOf(at);
        if (i < 0) continue;
        for (const [name, seen] of Object.entries(values)) {
          const want = seen[i];
          if (want === null) continue;
          const got = ids.has(name) ? sim.block(ids.get(name)) : constant(name);
          assert.ok(Math.abs(got - want) <= 2e-4 + 2e-5 * Math.abs(want), `${name} in cycle ${at}: ${got}, the editor shows ${want}`);
          compared++;
        }
      }
      assert.ok(compared > 15);
    });

test("a setting may be the name of a constant; the value saved in the backup counts", () => {
  const text = aut({ 1: ["BI", "A", "()"], 2: ["DELAY", "", "(start_Wait,0)", 1], 3: ["BO", "OUT", "()", 2] });
  const withConstant = text.replace("[Const]\r\n{\r\n", "[Const]\r\n{\r\nStart_Wait~4~'s'~1~1~''\r\n");
  assert.equal(readDiagram(withConstant).get(2).param, "4,0");
  assert.match(readDiagram(withConstant).get(2).constants, /start_Wait = 4/);
  assert.equal(readDiagram(withConstant, { saved: (name) => (name === "Start_Wait" ? 9 : null) }).get(2).param, "9,0");
  const p = { kind: "Function Block", cycle: 1, diagram: readDiagram(text), values: new Map() };
  const sim = createSimulator(p);
  sim.force({ A: 1 });
  sim.run(0);
  assert.match(sim.read("OUT").reason, /setting \(start_Wait,0\)/, "a constant that is not in the file is never guessed");
});

test("a negative time of a PIDP is refused: the editor and its help do not say what it means", () => {
  const pins = { mv: 20, sp: 22, mode: 1, g: 2, ti: -5, td: 0, dz: 0, ts: 0 };
  const blocks = Object.fromEntries(Object.values(pins).map((v, i) => [i + 1, [i === 2 ? "PVI" : "PVR", "", `(${v})`]]));
  Object.assign(blocks, { 9: ["PIDP", "", "(1,0,100,0)", 1, 2, 3, 4, 5, 6, 7, 8], 10: ["RO", "OUT", "()", 9] });
  const sim = createSimulator(program(blocks));
  sim.run(2);
  assert.match(sim.read("OUT").reason, /PIDP.*negative/);
});

// ---------------- diagrams as exports hold them ----------------
const page = (...lines) => ["[Aut]", "#0,11,5", "{100,80", ...lines, ":12345", "}", "[Const]"].join("\r\n");
const block = (id, type, name, param, x, y) => `#${id} "${name}" [${x},${y},0,1] '','' = ${type} ${param}`;
const MACRO = page(
  block(1, "BI", "Run", "()", 5, 10),
  block(2, "HFB", "Pump", "{}", 40, 10),
  "{",
  block(1, "HFDI", "In", "()", 5, 5),
  block(3, "HFDO", "Out", "()", 50, 5),
  block(4, "HFDO", "Off", "()", 50, 25),
  block(5, "NOT", "", "()", 30, 25),
  ">1:0 = {{3,0}{20,6;20,27;5,0}}",
  ">5:0 = {{4,0}}",
  "}",
  block(3, "BO", "Cmd", "()", 90, 10),
  block(4, "BO", "Alarm", "()", 90, 30),
  ">1:0 = {{2,0}}",
  ">2:0 = {{3,0}}",
  ">2:1 = {{70,20;70,34;4,0}}",
);

test("a loose line on the sheet connects nothing and is no error", () => {
  const d = readDiagram(page(block(1, "BI", "A", "()", 5, 5), block(2, "BO", "B", "()", 50, 5), ">1:0 = {{2,0}}", ">0 = 7,3,N {{102,3.}}"));
  assert.deepEqual(d.get(2).inputs, [1]);
  assert.throws(() => readDiagram(page(block(1, "BO", "B", "()", 5, 5), ">0 = 7,3,N {{102,3;1,0}}")), /wire/, "it ends on a block");
});

test("a macro block has a page of its own that starts again at block 1: never mixed up", () => {
  const flat = readDiagram(MACRO);
  assert.deepEqual(
    [...flat.values()].map((b) => [b.id, b.type, b.name, b.inputs]),
    [
      [1, "BI", "Run", []],
      [3, "BO", "Cmd", [1]],
      [4, "BO", "Alarm", [2005]],
      [2005, "NOT", "", [1]],
    ],
    "its blocks belong to the program: block 5 in macro block 2 is 2005",
  );
  const one = block(1, "BI", "A", "()", 5, 5);
  assert.throws(() => readDiagram(page(one, one)), /Block 1 is there twice/);
  const { diagram, pages } = readSheet(MACRO);
  assert.deepEqual(
    pages.map((x) => [x.title, [...x.blocks.values()].map((b) => b.type).join(" ")]),
    [
      ["", "BI HFB BO BO"],
      ["Pump", "HFDI HFDO HFDO NOT"],
    ],
  );
  const { svg } = draw({ name: "x", diagram, pages });
  assert.equal(svg.match(/class="pt-wire"/g).length, 6);
  assert.ok(!svg.includes("NaN"));
  assert.match(svg, />Pump</, "the page of the macro has its name above it");
  const shown = [...svg.matchAll(/data-block="(\d+)"/g)].map((m) => Number(m[1]));
  assert.ok(shown.every((id) => diagram.has(id)));
  assert.equal(shown.filter((id) => id === 1).length, 4, "Run, the macro, its input and its first output show one value");
});

// ---------------- programs of a backup ----------------
function snapshot(values, content) {
  const program = { id: 1, path: "/Application/P1", name: "P1", category: "Application" };
  const task = { id: 2, path: "/System/Tasks/Task 3" };
  const point = { id: 3, path: "/Application/AI1" };
  const result = { id: 4, path: "/Application/BV1", type: "server.point.BV" };
  const all = { 1: values, 2: { Period: 500 }, 3: { Value: 21.5 }, 4: { Value: true } };
  return {
    byId: new Map([
      [1, program],
      [2, task],
      [3, point],
    ]),
    objects: new Map([
      [program.path, program],
      [task.path, task],
      [point.path, point],
      [result.path, result],
    ]),
    content: new Map([[1, content]]),
    bindings: [
      { subject: program.path, property: "Task", target: task.path },
      { subject: program.path, property: "Temp", target: point.path, targetProperty: "Value" },
      { subject: result.path, property: "Value", target: program.path, targetProperty: "Out" },
    ],
    propNames: (o) => new Set(Object.keys(all[o.id])),
    effective: (o, n) => (n in all[o.id] ? { defined: true, value: all[o.id][n] } : { defined: false }),
  };
}

test("a Function Block program: inputs, outputs, settings, saved and forced values, cycle", () => {
  const text = aut({
    1: ["RI", "Temp", "()"],
    2: ["PVR", "Limit", "(26)"],
    3: ["PVB", "", "(1)"],
    4: ["XPB", "", "{A>B&c}", 1, 2, 3],
    5: ["BO", "OUT", "()", 4],
  });
  const snap = snapshot(
    { TEMP: 20, "TEMP [Forced]": 30, Limit: 25, OUT: true },
    { kind: "Function Block", files: { AutFile: new TextEncoder().encode(text) } },
  );
  const [p] = readPrograms(snap);
  assert.equal(p.problem, "");
  assert.equal(p.cycle, 0.5);
  assert.deepEqual(p.inputs, [{ name: "Temp", saved: 20, forced: 30, point: "/Application/AI1/Value", digital: false }]);
  assert.deepEqual(p.outputs, [{ name: "OUT", saved: 1, forced: null, point: "/Application/BV1/Value", digital: true }]);
  assert.deepEqual(p.settings, [{ name: "Limit", saved: 25, forced: null, point: "", digital: false }]);
  const sim = createSimulator(p);
  sim.run(0);
  assert.equal(sim.read("OUT").value, 1, "the forced 30 counts, not the saved 20");
});

test("inputs that were all saved as 0 are no readings: the bound points count", () => {
  const files = {
    AutFile: new TextEncoder().encode(aut({ 1: ["RI", "Temp", "()"], 2: ["RI", "Loose", "()"], 3: ["RO", "OUT", "()", 1] })),
  };
  const [p] = readPrograms(snapshot({ Temp: 0, Loose: 0, OUT: 5 }, { kind: "Function Block", files }));
  assert.equal(p.from, "points");
  assert.deepEqual(
    p.inputs.map((i) => i.saved),
    [21.5, null],
  );
  const sim = createSimulator(p);
  sim.run(0);
  assert.equal(sim.read("OUT").value, 21.5);
});

test("a Script program: inputs and outputs from its code; a missing diagram is a problem", () => {
  const code = "Numeric Input Temp, Run ' comment, with comma\nNumeric Output OUT\nNumeric Public Limit\nNumeric Local\nOUT = Run";
  const [s] = readPrograms(snapshot({ Temp: 1, Run: false, OUT: 0, Limit: 4 }, { kind: "Script", text: code, files: {} }));
  assert.deepEqual(
    [s.inputs, s.outputs, s.settings].map((l) => l.map((x) => x.name)),
    [["Temp", "Run"], ["OUT"], ["Limit"]],
  );
  assert.equal(s.code, code);
  assert.deepEqual([s.flowType, s.isFunction, s.from], [0, false, "points"]);
  assert.partialDeepStrictEqual(s.outputs[0], { saved: 1, digital: true, point: "/Application/BV1/Value" });
  assert.match(readPrograms(snapshot({}, { kind: "Function Block", files: {} }))[0].problem, /diagram/);
});

// ---------------- scripts ----------------
const script = (code, saved = {}, more = {}) => ({
  kind: "Script",
  problem: "",
  code,
  cycle: 1,
  flowType: 0,
  functions: new Map(),
  values: new Map(Object.entries(saved).map(([k, v]) => [k.toLowerCase(), { saved: v, forced: null }])),
  ...more,
});
const result = (code, force = {}, seconds = 0, more) => {
  const sim = createSimulator(script(code, {}, more));
  sim.force(force);
  sim.run(seconds);
  return sim.read("OUT");
};
const IO = "Numeric Input A, B\nNumeric Output OUT\n";

test("script expressions: order of operations, words, names in any case", () => {
  for (const [text, want] of [
    ["2 + 3 * 4", 14],
    ["-2 ^ 2 + a", 5],
    ["A = 1 and B = 0 or A = 5", 1],
    ["(A = 1) & not B", 1],
    ["A is On and B is not On", 1],
    ["A <> B", 1],
    ["-On", -1],
    ["Round(2.5) + Round(-2.5)", 0],
    ["maximum(A, B, 7) - minimum(A, 3)", 6],
    ["sqrt(9) * 3.6", 10.8],
    ["7 mod 4", 3],
  ])
    assert.ok(Math.abs(result(`${IO}OUT = ${text}`, { A: 1, B: 0 }).value - want) < 1e-9, text);
});

test("If, Else If, Else, one-line If, several targets, continuation", () => {
  const code = `${IO}Numeric X
If A > 10 Then
  OUT = 1
Else If A > 5 then
  OUT = 2
Else
  OUT and X = 3
Endif
if B = On then OUT = OUT + ~
  10 else OUT = OUT + X`;
  assert.equal(result(code, { A: 11, B: 1 }).value, 11);
  assert.equal(result(code, { A: 6, B: 0 }).value, 2);
  assert.equal(result(code, { A: 1, B: 0 }).value, 6);
});

test("one line per cycle: Goto runs its target in the next cycle, TS counts from there", () => {
  const code = `${IO}First:\n OUT = 1\n goto Second\n OUT = 99\nSecond:\n OUT = 2\n if TS >= 3 then goto First`;
  const sim = createSimulator(script(code));
  sim.force({ A: 0, B: 0 });
  assert.deepEqual(sim.run(6), [
    { time: 0, name: "OUT", value: 1 },
    { time: 1, name: "OUT", value: 2 },
    { time: 5, name: "OUT", value: 1 },
    { time: 6, name: "OUT", value: 2 },
  ]);
  assert.deepEqual(sim.read("OUT").unproven, ["Goto", "TS"]);
});

test("script functions: result, optional arguments, change of an argument", () => {
  const functions = new Map([["fct", "Arg 1 V\nArg 2 Extra\nNumeric R\nR = V * 2\nIf passed(2) then Extra = V\nReturn (R)"]]);
  assert.equal(result(`${IO}Function Fct\nOUT = Fct(A) + 1`, { A: 4, B: 0 }, 0, { functions }).value, 9);
  assert.equal(result(`${IO}Function Fct\nNumeric L\nOUT = Fct(A, L)\nOUT = L`, { A: 4, B: 0 }, 0, { functions }).value, 4);
  assert.throws(() => createSimulator(script(`${IO}Function Gone\nOUT = Gone(A)`)), /Gone/);
});

test("a script shows where an output got its value and which conditions were true", () => {
  const sim = createSimulator(script(`${IO}If A > B then\n OUT = A * 2\nEndif`));
  sim.force({ A: 4, B: 3 });
  sim.step();
  assert.deepEqual(sim.setBy("OUT"), { line: 4, value: 8, used: [["A", 4]] });
  assert.deepEqual(
    [...sim.trace],
    [
      [3, { condition: true }],
      [4, { value: 8 }],
    ],
  );
});

test("a script never guesses: no value, division by zero, unknown words, statements and flow type", () => {
  assert.match(result(`${IO}OUT = A`).reason, /line 3: input "A" has no saved value/);
  assert.match(result(`${IO}OUT = 1 / A`, { A: 0, B: 0 }).reason, /line 3: division by zero/);
  assert.match(result(`${IO}OUT = Foo(A)`, { A: 0, B: 0 }).reason, /Foo/);
  assert.match(result(`${IO}OUT = Hello`, { A: 0, B: 0 }).reason, /Hello/);
  assert.match(result(`${IO}goto Nowhere`, { A: 0, B: 0 }).reason, /Nowhere/);
  assert.throws(() => createSimulator(script(`${IO}While A\nOUT = 1`)), /Line 3.*While/);
  assert.throws(() => createSimulator(script(`${IO}If A then\nOUT = 1`)), /Endif/);
  assert.throws(() => createSimulator(script(`${IO}OUT = A`, {}, { flowType: 1 })), /FallThru/);
  assert.throws(() => createSimulator(script("Arg 1 X\nReturn (X)")), /function/);
});

test("an output keeps the value of its point until the script sets it", () => {
  const sim = createSimulator(script(`${IO}OUT = OUT + 1`, { A: 0, B: 0, OUT: 41 }));
  sim.step();
  assert.equal(sim.read("OUT").value, 42);
});

test("script arrays: a size in the declaration, elements from 1, a whole array in Average, Sum, Maximum, Minimum", () => {
  const code = `${IO}Numeric V[3], i\nV[1] = A\nV[2] = B\nV[A + 2] = 4\nOUT = Sum(V) * 100 + Average(V) * 10 + Maximum(V, 9) - Minimum(V) + V[2] / 1000`;
  assert.ok(Math.abs(result(code, { A: 1, B: 2 }).value - (700 + 70 / 3 + 9 - 1 + 0.002)) < 1e-9);
  assert.equal(result(`${IO}Numeric V[2]\nOUT = Average(V) + V[2]`, { A: 0, B: 0 }).value, 0);
});

test("script arrays never guess: an index outside the array or not whole, an array without index", () => {
  assert.match(result(`${IO}Numeric V[3]\nV[A] = 1`, { A: 4, B: 0 }).reason, /line 4: index 4 of V is outside 1 to 3/);
  assert.match(result(`${IO}Numeric V[3]\nOUT = V[A]`, { A: 1.5, B: 0 }).reason, /index 1.5 of V is outside 1 to 3/);
  assert.match(result(`${IO}Numeric V[3]\nOUT = V + 1`, { A: 0, B: 0 }).reason, /V is a list of 3 values/);
  assert.throws(() => createSimulator(script(`${IO}Numeric V[0]`)), /Line 3/);
});

test("For … Next runs in one cycle, also with Step; a loop that is not closed is refused", () => {
  assert.equal(result(`${IO}Numeric i\nOUT = 0\nFor i = 1 to A\n  OUT = OUT + i\nNext i`, { A: 4, B: 0 }).value, 10);
  assert.equal(result(`${IO}Numeric i\nOUT = 0\nFor i = 10 To 1 Step -3\n  OUT = OUT * 100 + i\nNext`, { A: 0, B: 0 }).value, 10070401);
  assert.equal(result(`${IO}Numeric i\nFor i = 1 to 3\nNext i\nOUT = i`, { A: 0, B: 0 }).value, 4);
  assert.throws(() => createSimulator(script(`${IO}Numeric i\nFor i = 1 to 3\nOUT = i`)), /Line 4: For without Next/);
  assert.throws(() => createSimulator(script(`${IO}Next i`)), /Line 3: Next without For/);
  assert.throws(() => createSimulator(script(`${IO}Numeric i\nFor i = 1 to 3\nIf A Then\nNext i\nEndif`)), /Line 6/);
  assert.match(result(`${IO}Numeric i\nFor i = 1 to 3 step 0\nNext i`, { A: 0, B: 0 }).reason, /Step 0/);
});

test("Second, Minute, Hour, Day, Month and Year read the clock of the cycle", () => {
  const sim = createSimulator(
    script(`${IO}OUT = Year * 10000000000 + Month * 100000000 + Day * 1000000 + Hour * 10000 + Minute * 100 + Second`),
    {
      start: new Date(2026, 11, 31, 23, 59, 58),
    },
  );
  sim.force({ A: 0, B: 0 });
  sim.run(3);
  assert.equal(sim.read("OUT").value, 20270101000001);
});

test("Wait pauses the script; after the time it goes on with the next statement, also inside If and For", () => {
  const sim = createSimulator(script(`${IO}OUT = OUT + 1\nWait 3\nOUT = OUT + 10`));
  sim.force({ A: 0, B: 0 });
  assert.deepEqual(
    sim.run(8).map((c) => [c.time, c.value]),
    [
      [0, 1],
      [3, 11],
      [4, 12],
      [7, 22],
      [8, 23],
    ],
  );
  assert.deepEqual(sim.read("OUT").unproven, ["Wait"]);
  const inner = createSimulator(
    script(`${IO}Numeric i\nIf A = 1 Then\n  For i = 1 to 2\n    OUT = OUT + i\n    Wait 2\n  Next i\n  OUT = OUT * 10\nEndif`),
  );
  inner.force({ A: 1, B: 0 });
  inner.step();
  inner.force({ A: 0 }); // the If already chose its branch: the rest of it runs
  assert.deepEqual(
    inner.run(5).map((c) => [c.time, c.value]),
    [
      [2, 3],
      [4, 30],
    ],
  );
  assert.match(result(`${IO}Wait A`, { A: -1, B: 0 }).reason, /Wait/);
});

test("a made-up average of the last minute, written as in real programs", () => {
  const code = `Numeric Input X\nNumeric Output OUT\nNumeric V[60], i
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
Goto Step1`;
  const sim = createSimulator(script(code), { start: new Date(2026, 0, 5) });
  sim.force({ X: 6 });
  sim.run(30);
  sim.force({ X: 12 });
  assert.deepEqual(sim.run(32), [{ time: 60, name: "OUT", value: 9 }]);
});

// ---------------- drawing and explanation ----------------
test("wires keep their corners, also in branches; notes are read", () => {
  const text = [
    "[Aut]",
    '#1 "IN" [10,10,0,1] = RI ()',
    '#2 "OUT1" [60,10,0,1] = RO ()',
    '#3 "OUT2" [60,30,0,1] = RO ()',
    '#4 "" [5,2,0,0] = COMENT {Arial,-13 :First line@Second},0',
    ">1:0 = {{40,16{50,16;50,14;2,0}{40,34;3,0}}}",
    ">2:0 = {{80,14.}}",
    "[Const]",
  ].join("\r\n");
  const diagram = readDiagram(text);
  assert.deepEqual(diagram.get(2).routes[0], [
    [40, 16],
    [50, 16],
    [50, 14],
  ]);
  assert.deepEqual(diagram.get(3).routes[0], [
    [40, 16],
    [40, 34],
  ]);
  assert.deepEqual(readNotes(text), [{ x: 5, y: 2, lines: ["First line", "Second"] }]);
  for (const id of [2, 3]) {
    const points = route(diagram, diagram.get(id), 0);
    for (let i = 1; i < points.length; i++)
      assert.ok(points[i][0] === points[i - 1][0] || points[i][1] === points[i - 1][1], "no slanted wire");
  }
  const { svg } = draw({ name: "A<b>", diagram, notes: readNotes(text) });
  assert.equal(svg.match(/data-block=/g).length, 3);
  assert.equal(svg.match(/class="pt-wire"/g).length, 2);
  assert.ok(!svg.includes("<b>"));
});

test("explain: from an output back to the inputs, with a hint for & and | between numbers", () => {
  const diagram = readDiagram(
    [
      "[Aut]",
      '#1 "T1" [1,1,0,1] = RI ()',
      '#2 "T2" [1,9,0,1] = RI ()',
      '#3 "" [30,1,0,1] = XPB {(A|B)<20.5}',
      '#4 "" [30,1,0,1] = XPB {A<20|B<20}',
      '#5 "LOW" [60,1,0,1] = BO ()',
      ">1:0 = {{20,7;3,0}{20,8;4,0}}",
      ">2:0 = {{20,15;3,1}{20,16;4,1}}",
      ">3:0 = {{50,7;5,0}}",
      "[Const]",
    ].join("\n"),
  );
  const p = { kind: "Function Block", diagram, inputs: [{ name: "T1", point: "/A/T1/Value" }], values: new Map() };
  const sim = createSimulator(p);
  sim.force({ T1: 19, T2: 25 });
  sim.step();
  const out = explain(p, sim, 5);
  assert.deepEqual([out.label, out.kind, out.value, out.sources], ["LOW", "Output", 0, [{ item: 3, pin: "" }]]);
  const formula = explain(p, sim, 3);
  assert.equal(formula.text, "(A|B)<20.5");
  assert.match(formula.hint, /A and B as whole numbers/);
  assert.deepEqual(
    formula.sources.map((s) => s.pin),
    ["A", "B"],
  );
  assert.equal(explain(p, sim, 4).hint, "");
  assert.equal(explain(p, sim, 1).text, "/A/T1/Value");
  diagram.get(3).param = "C+2*B";
  assert.deepEqual(
    explain(p, sim, 3).sources.map((s) => s.pin),
    ["B", "C"],
    "letters go to the inputs in alphabetical order",
  );
});

test("explain a script variable: its line, and what that line read", () => {
  const p = script(`${IO}Numeric X\nX = A + 1\nOUT = X * 2 ' note`);
  Object.assign(p, { inputs: [{ name: "A", point: "" }], outputs: [{ name: "OUT" }], settings: [] });
  const sim = createSimulator(p);
  sim.force({ A: 1 });
  sim.step();
  const out = explain(p, sim, "OUT");
  assert.deepEqual([out.value, out.text, out.line, out.sources], [4, "OUT = X * 2", 5, [{ item: "X", pin: "" }]]);
  assert.deepEqual(explain(p, sim, "X").sources, [{ item: "A", pin: "" }]);
  assert.deepEqual([explain(p, sim, "a").label, explain(p, sim, "a").kind], ["A", "Input"]);
});

test("explain a script array: its values, the line that set it last, and that an output read it", () => {
  const p = script(`${IO}Numeric V[3]\nV[2] = A\nOUT = Average(V) + V[2]`);
  Object.assign(p, { inputs: [{ name: "A", point: "" }], outputs: [{ name: "OUT" }], settings: [] });
  const sim = createSimulator(p);
  sim.force({ A: 3 });
  sim.step();
  assert.deepEqual(explain(p, sim, "OUT").sources, [{ item: "V", pin: "" }]);
  const v = explain(p, sim, "V");
  assert.deepEqual([v.kind, v.value, v.text, v.sources], ["Variable", "3 values: 0, 3, 0", "V[2] = A", [{ item: "A", pin: "" }]]);
});

test("Select Case runs the first Case that matches, as the If chain it is", () => {
  const code = `${IO}Select Case A
Case 0
  OUT = 1
Case 1, 2
  If B = 1 Then
    OUT = 21
  Else
    OUT = 20
  Endif
Case 3 To 5, 9
  OUT = 3
Case Is > (B + 6)
  OUT = 4
Case Else
  OUT = 5
End Select
OUT = OUT + 100`;
  const at = (A, B = 0) => result(code, { A, B }).value;
  assert.deepEqual(
    [0, 1, 2, 3, 4.5, 5, 9, 7, 6, -1].map((A) => at(A)),
    [101, 120, 120, 103, 103, 103, 103, 104, 105, 105],
  );
  assert.equal(at(2, 1), 121);
  assert.equal(at(7, 1), 105);
  assert.equal(result(`${IO}OUT = 7\nSelect Case A\nCase 1\nOUT = 1\nEnd Select`, { A: 2, B: 0 }).value, 7, "no Case matches");
});

test("a Case with a function in a function is split at the right commas", () => {
  const code = `${IO}Select Case A\nCase Maximum(1, Maximum(2, 3)), 5\nOUT = 1\nCase Else\nOUT = 2\nEnd Select`;
  assert.deepEqual(
    [1, 3, 5].map((A) => result(code, { A, B: 0 }).value),
    [2, 1, 1],
  );
});

test("Select Case that is not written correctly is refused with its line", () => {
  const refused = (lines, why) => assert.throws(() => result(IO + lines, { A: 1, B: 0 }), why);
  refused("Select Case A\nOUT = 1\nCase 1\nEnd Select", /before the first Case/);
  refused("Select Case A\nIf B = 1 Then OUT = 1\nCase 1\nOUT = 1\nEnd Select", /before the first Case/);
  refused("Select Case A\nCase Else\nOUT = 1\nCase 1\nOUT = 2\nEnd Select", /Case after Case Else/);
  refused("Select Case A\nCase 1\nOUT = 1\nEndif", /Endif without If/);
  refused("Select Case A\nCase 1\nOUT = 1\nElse\nOUT = 2\nEnd Select", /Else without If/);
  refused("If A = 1 Then\nCase 1\nOUT = 1\nEndif", /Case without Select Case/);
  refused("If A = 1 Then\nOUT = 1\nEnd Select", /End Select without Select Case/);
  refused("Select Case A\nCase 1\nOUT = 1", /Select Case without End Select/);
});

test("Turn takes On or Off before or after the names", () => {
  assert.equal(result(`${IO}Turn OUT On`, { A: 0, B: 0 }).value, 1);
  assert.equal(result(`${IO}OUT = 5\nTurn OUT Off`, { A: 0, B: 0 }).value, 0);
});

test("waitFromNext counts a Wait from the cycle after it is reached", () => {
  const cycles = (options) => {
    const sim = createSimulator(script(`${IO}Wait 3\nOUT = 1`), { fresh: true, ...options });
    sim.force({ A: 0, B: 0 });
    let n = 0;
    while (sim.read("OUT").value !== 1 && n < 10) {
      sim.step();
      n++;
    }
    return n;
  };
  assert.deepEqual([cycles({}), cycles({ waitFromNext: true })], [4, 5]);
});
