// Script logic against an independent oracle: each made-up script in test/fixtures/s2fb was
// converted into a Function Block diagram by the S2FB converter (script2fbd, `prep`). The
// diagram runs in the block simulator, whose blocks were compared with the Menta editor; the
// script runs in the script simulator. Both get the same inputs and must give the same outputs
// in every cycle. (The converter's SR outputs show a change one cycle later than the script and
// it merges some line steps; scripts that turn out that way are not used here.)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readDiagram } from "../src/tools/program-tester/diagram.js";
import { createSimulator } from "../src/tools/program-tester/simulator.js";

const DIR = "test/fixtures/s2fb";
const ROLE = { BI: "inputs", RI: "inputs", BO: "outputs", RO: "outputs", PVB: "settings", PVR: "settings", PVI: "settings" };

function scriptProgram(code) {
  const p = {
    path: "/script",
    name: "script",
    kind: "Script",
    cycle: 1,
    problem: "",
    from: "points",
    code,
    flowType: 0,
    functions: new Map(),
  };
  Object.assign(p, { values: new Map(), inputs: [], outputs: [], settings: [] });
  for (const [, kind, list] of code.matchAll(/^\s*numeric\s+(input|output)\s+(.+)$/gim))
    for (const name of list.split(",").map((x) => x.trim())) {
      const v = { name, saved: null, forced: null, point: "", digital: false };
      p.values.set(name.toLowerCase(), v);
      p[`${kind.toLowerCase()}s`].push(v);
    }
  return p;
}

function diagramProgram(text) {
  const diagram = readDiagram(text.includes("[Const]") ? text : `${text}\n[Const]\n`);
  const p = {
    path: "/s2fb",
    name: "s2fb",
    kind: "Function Block",
    cycle: 1,
    problem: "",
    inputs: [],
    outputs: [],
    settings: [],
    values: new Map(),
    diagram,
  };
  for (const b of diagram.values()) {
    if (!ROLE[b.type] || !b.name) continue;
    const v = { name: b.name, saved: null, forced: null, point: "", digital: ["BI", "BO", "PVB"].includes(b.type) };
    p.values.set(b.name.toLowerCase(), v);
    p[ROLE[b.type]].push(v);
  }
  return p;
}

export function compareWithConverter(code, autText, cycles = 2000) {
  const script = scriptProgram(code);
  const fb = diagramProgram(autText);
  const start = new Date(2026, 0, 5);
  const s = createSimulator(script, { start, fresh: true });
  const f = createSimulator(fb, { start });
  const numbers = [...new Set((code.match(/\b\d+(\.\d+)?\b/g) || []).map(Number))];
  const pool = [0, 1, -3, 2.5, 7, 12, 30, ...numbers.flatMap((n) => [n - 1, n, n + 1, n + 0.5])];
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const inputs = fb.inputs.map((i) => i.name);
  const binary = new Set(fb.inputs.filter((i) => i.digital).map((i) => i.name)); // a binary input carries 0 or 1
  const set = {};
  for (let c = 0; c < cycles; c++) {
    if (c % 3 === 0)
      for (const n of inputs)
        if (c === 0 || random() < 0.5) set[n] = binary.has(n) ? Math.round(random()) : pool[Math.floor(random() * pool.length)];
    s.force(set);
    f.force(set);
    s.step();
    f.step();
    for (const o of script.outputs) {
      const [a, b] = [s.read(o.name), f.read(o.name)];
      if ((a.reason ?? a.value) !== (b.reason ?? b.value) && !(Math.abs(a.value - b.value) <= 1e-5 * Math.max(1, Math.abs(b.value))))
        return `cycle ${c}, ${o.name}: script ${a.reason ?? a.value}, diagram ${b.reason ?? b.value}, inputs ${JSON.stringify(set)}`;
    }
  }
  return "";
}

for (const name of ["logic", "compare", "math", "nested", "steps"])
  test(`script ${name}: the script simulator equals the converter's diagram in every cycle`, () => {
    const code = readFileSync(`${DIR}/${name}.txt`, "utf8");
    assert.equal(compareWithConverter(code, readFileSync(`${DIR}/${name}.aut`, "latin1")), "");
  });
