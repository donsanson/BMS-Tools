// The blocks of unit 23, step 3, around their values: inputs from the system, limits to test with, plain words, drawing.
// Their values are compared with the editor in program-tester.test.mjs (test/fixtures/menta-editor).
import test from "node:test";
import assert from "node:assert/strict";
import { candidatesFor, clockStarts, holdTimes } from "../src/tools/program-tester/candidates.js";
import { describeOutputs } from "../src/tools/program-tester/describe.js";
import { draw } from "../src/tools/program-tester/drawing.js";
import { explore } from "../src/tools/program-tester/explore.js";
import { explain } from "../src/tools/program-tester/explain.js";
import { createTracker, listGoals } from "../src/tools/program-tester/goals.js";
import { mutantsOf } from "../src/tools/program-tester/mutants.js";
import { outlineOf } from "../src/tools/program-tester/outline.js";
import { readAut } from "../src/tools/program-tester/programs.js";
import { createSimulator } from "../src/tools/program-tester/simulator.js";

/** A program from [name, type, setting, [numbers of the blocks before it]], numbered from 1. */
function programOf(blocks, constants = "") {
  const lines = blocks.map(([name, type, setting = ""], i) => {
    const text = type.startsWith("XP") ? `{${setting}}` : `(${setting})`;
    return `#${i + 1} "${name}" [${10 + i * 20},10,0,1] '','' = ${type} ${text}`;
  });
  const wires = blocks.flatMap(([, , , from = []], i) => from.map((source, pin) => `>${source}:0 = {{0,0;${i + 1},${pin}}}`));
  const text = ["[Aut]", "#0,11,5", "{400,90", ...lines, ...wires, "}", "[Const]", "{", constants, "}", "[Fin]"].join("\r\n");
  const program = readAut("Made_Up.aut", new TextEncoder().encode(text));
  assert.equal(program.problem, "");
  return program;
}
const outputOf = (blocks, values = {}, options = {}) => {
  const sim = createSimulator(programOf(blocks), options);
  sim.force(values);
  sim.step();
  return sim.read("Out");
};

test("restart, error and schedule blocks are inputs that a person sets; 0 until then, also without a name", () => {
  const program = programOf([
    ["", "RST"],
    ["", "ERROR"],
    ["Plan", "TSCHI", "3,,0"],
    ["", "XPR", "a?100:B+C", [1, 2, 3]],
    ["Out", "RO", "", [4]],
  ]);
  assert.deepEqual(
    program.inputs.map((i) => [i.name, i.digital]),
    [
      ["RST_1", true],
      ["ERROR_2", false],
      ["Plan", false],
    ],
  );
  const sim = createSimulator(program);
  sim.step();
  assert.equal(sim.read("Out").value, 0);
  sim.force({ ERROR_2: 16, Plan: -30.7 });
  sim.step();
  assert.equal(sim.read("Out").value, -14); // whole numbers
  sim.force({ RST_1: 1 });
  sim.step();
  assert.equal(sim.read("Out").value, 100);
});

test("whole-number inputs and outputs: II cuts what does not fit in 16 bits, IO passes its value on", () => {
  assert.equal(
    outputOf(
      [
        ["In", "II", "0"],
        ["", "XPR", "A", [1]],
        ["Out", "RO", "", [2]],
      ],
      { In: 40000 },
    ).value,
    32767,
  );
  assert.match(
    outputOf([
      ["In", "II", "0"],
      ["", "XPR", "A", [1]],
      ["Out", "RO", "", [2]],
    ]).reason,
    /no saved value/,
  );
  assert.equal(
    outputOf(
      [
        ["In", "PI"],
        ["Out", "IO", "", [1]],
      ],
      { In: 7 },
    ).value,
    7,
  );
});

test("PO shows its pulse in the next cycle, and adds up requests that are too short", () => {
  const sim = createSimulator(
    programOf([
      ["In", "RI"],
      ["Out", "PO", "0.5", [1]],
    ]),
  );
  const seen = [0.2, 0.2, -9, 0.2, 0, 4, 0, 0].map((In) => {
    sim.force({ In });
    sim.step();
    return sim.read("Out").value;
  });
  assert.deepEqual(seen, [0, 0, 0, 0, 1, 0, 1, 0]);
});

test("DATE and MONTH follow the clock", () => {
  const blocks = [
    ["", "DATE"],
    ["", "MONTH"],
    ["", "XPR", "A*100+B", [1, 2]],
    ["Out", "RO", "", [3]],
  ];
  assert.equal(outputOf(blocks, {}, { start: new Date(2026, 1, 28) }).value, 2802);
});

test("settings that the editor calculates with by accident are refused by name", () => {
  const says = (type, setting, reason, from = [1]) =>
    assert.match(
      outputOf(
        [
          ["In", "RI"],
          ["", type, setting, from],
          ["Out", "RO", "", [2]],
        ],
        { In: 1 },
      ).reason,
      reason,
    );
  says("CURVE", "1,3,7", /two points/);
  says("CURVE", "1,3,7,1,2", /order of x/);
  says("CURVE", "1,3,7,4", /without a y/);
  says("VECTOR", "0,10,5", /two values/);
  says("SEQ", "17,0,0,0", /17 stages/);
  says("ALARM", "-1,0,3,'Text','','',''", /below 0/);
  says("OPT", "2,1,0", /not supported/, [1, 1, 1, 1, 1, 1]);
});

test("a constant counts in the times of an alarm, not in its texts", () => {
  const program = programOf(
    [
      ["In", "BI"],
      ["Al", "ALARM", "Wait,0,3,'Wait (2, long)','','',''", [1]],
      ["Out", "BO", "", [2]],
    ],
    "Wait~2~'0x10001'~0~1~''",
  );
  assert.equal(program.diagram.get(2).param, "2,0,3,'Wait (2, long)','','',''");
  const sim = createSimulator(program);
  sim.force({ In: 1 });
  const seen = [0, 1, 2, 3].map(() => (sim.step(), sim.read("Out").value));
  assert.deepEqual(seen, [0, 0, 1, 1]);
});

const NEW = {
  LIMIT: ["5,20", 1],
  MAX: ["", 2],
  MIN: ["", 2],
  PRCNT: ["5,20", 1],
  FILT: ["30", 1],
  AHYST: ["20,5", 1],
  SHI: ["0", 2],
  DATE: ["", 0],
  MONTH: ["", 0],
  RST: ["", 0],
  ERROR: ["", 0],
  TSCHI: ["3,,0", 0],
  II: ["0", 0],
  PI: ["", 0],
  NCYC: ["0,5", 0],
  OSC: ["20,5", 0],
  CURVE: ["1,5,0,20,100", 1],
  VECTOR: ["5,20,0,40,100", 1],
  POLY: ["1,2", 1],
  ENTH: ["", 2],
  SEQ: ["3,0,5000,2", 1],
  ALARM: ["20,5,3,'Text','','',''", 1],
  PIDI: ["5,60", 7],
};
const withBlock = (type) => {
  const [setting, pins] = NEW[type];
  return programOf([
    ["In", "RI"],
    [/^[IP]I$/.test(type) ? "In2" : "", type, setting, Array(pins).fill(1)],
    ["", "XPR", "A", [2]],
    ["Out", "RO", "", [3]],
  ]);
};
for (const type of Object.keys(NEW))
  test(`${type} is explained, described and drawn`, () => {
    const program = withBlock(type);
    const sim = createSimulator(program);
    sim.force(Object.fromEntries(program.inputs.map((i) => [i.name, 1])));
    sim.step();
    const { text, kind, value } = explain(program, sim, 2);
    assert.equal(typeof value, "number");
    assert.notEqual(kind, type);
    assert.doesNotMatch(text, /not supported/);
    assert.doesNotMatch(describeOutputs(program).get("Out"), /block 2|undefined|NaN/);
    assert.match(draw(program).svg, /data-block="2"/);
  });

test("the words of the new blocks say what they do", () => {
  const words = (type) => describeOutputs(withBlock(type)).get("Out");
  assert.equal(words("LIMIT"), "In, kept between 5 and 20");
  assert.equal(words("MAX"), "the higher of In and In");
  assert.equal(words("ALARM"), "In is On for 20 s, held 5 s after");
  assert.equal(words("OSC"), "5 s On in every 20 s");
  assert.equal(words("PIDI"), "the seconds to run a valve or damper that brings In to In");
  const pulses = programOf([
    ["In", "RI"],
    ["Out", "PO", "0.5", [1]],
  ]);
  assert.equal(describeOutputs(pulses).get("Out"), "a pulse of In seconds");
  assert.ok(candidatesFor(pulses).get("in").includes(0.5));
});

test("test values stand at the limits of the new blocks", () => {
  const near = (type) => candidatesFor(withBlock(type)).get("in");
  for (const type of ["LIMIT", "PRCNT", "AHYST", "CURVE", "VECTOR"])
    for (const v of [5, 20, 4.9, 20.1]) assert.ok(near(type).includes(v), `${type} ${v}`);
  for (const v of [25, 27, 27.1, 50, 75, 77.1]) assert.ok(near("SEQ").includes(v), `SEQ ${v}`); // On 2 % above 25, 50 and 75
});

test("cases last as long as the times of the new blocks", () => {
  for (const [type, time] of [
    ["ALARM", 20],
    ["OSC", 20],
    ["FILT", 90],
    ["SEQ", 15],
    ["PIDI", 60],
  ])
    assert.ok(holdTimes(withBlock(type)).at(-1) >= time, type);
});

test("a program that reads the date or the month starts shortly before the days it compares with", () => {
  const starts = (type, text) =>
    clockStarts(
      programOf([
        ["", type],
        ["", "XPB", text, [1]],
        ["Out", "BO", "", [2]],
      ]),
    );
  const after = (d) => new Date(d.getTime() + 5000);
  assert.ok(starts("DATE", "A=17").some((d) => after(d).getDate() === 17 && d.getDate() === 16));
  assert.ok(starts("MONTH", "A>10").some((d) => after(d).getMonth() === 10 && d.getMonth() === 9));
});

test("the two times of an alarm are goals, and a longer time is one of the faults", () => {
  const program = programOf([
    ["In", "BI"],
    ["Al", "ALARM", "2,1,3,'A, b','','',''", [1]],
    ["Out", "BO", "", [2]],
  ]);
  const goals = listGoals(program);
  const tracker = createTracker(program, goals);
  const sim = createSimulator(program);
  for (const v of [1, 0, 1, 1, 1, 0, 0, 0]) {
    sim.force({ In: v });
    sim.step();
    tracker.observe(sim);
  }
  for (const id of ["b2:ran-out:on", "b2:ran-out:off", "b2:interrupted:on", "b2:on", "b2:off"]) assert.ok(tracker.reached.has(id), id);
  assert.deepEqual(
    mutantsOf(program).map((f) => f.program.diagram.get(2).param),
    ["3,1,3,'A, b','','',''", "2,2,3,'A, b','','',''"],
  );
  assert.match(outlineOf(program).timing.join(" "), /2 s/);
});

test("the words of an output are made at once, also when its branches meet again and again", () => {
  const blocks = [["In", "RI"]];
  for (let n = 1; n <= 40; n++) blocks.push(["", "MAX", "", [n, n]]); // written out: 2^40 parts
  blocks.push(["Out", "RO", "", [41]]);
  const program = programOf(blocks);
  const started = Date.now();
  assert.match(describeOutputs(program).get("Out"), /^the higher of the higher of .*…$/);
  assert.ok(Date.now() - started < 1000);
});

test("the texts of the goals are made once per program, not once per test case", () => {
  const blocks = [["In", "RI"]];
  for (let n = 1; n <= 20; n++) blocks.push(["", "MAX", "", [n, n]]);
  for (let n = 1; n <= 40; n++) blocks.push(["", "XPB", `A>${n}`, [21]], [`Out${n}`, "BO", "", [20 + 2 * n]]);
  // Processor time, the best of three: other work on the computer must not decide the result.
  let best = Infinity;
  for (let i = 0; i < 3 && best >= 1500; i++) {
    const before = process.cpuUsage();
    const { goals, reached } = explore(programOf(blocks), { mostCycles: 2000 });
    const { user, system } = process.cpuUsage(before);
    assert.equal(reached.size, goals.length);
    best = Math.min(best, (user + system) / 1000);
  }
  assert.ok(best < 1500, `${best} ms`);
});
