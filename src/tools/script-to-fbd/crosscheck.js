// The proof that does not rely on the converter: the .aut text is read back and runs in the Program Tester's
// block simulator (its blocks were compared with the Menta editor), next to the script in its script
// simulator. Both get the same inputs, and every output must be equal in every cycle.
import { readDiagram } from "../program-tester/diagram.js";
import { createSimulator, upstream } from "../program-tester/simulator.js";
import { isInputBlock } from "./graph.js";
import { Random } from "./python.js";

export const CYCLES = 3000;
const START = new Date(2026, 0, 5);

/** The diagram with its named constants (DELAY(Wait_Time,0)) filled in. */
function diagramOf(aut) {
  const diagram = readDiagram(aut);
  const constants = new Map(
    [...aut.slice(aut.indexOf("[Const]"), aut.indexOf("[InitialBindings]")).matchAll(/^(\w+)~([^~]+)~/gm)].map((m) => [m[1], m[2]]),
  );
  for (const b of diagram.values())
    if (b.type === "DELAY") b.param = b.param.replace(/[A-Za-z]\w*/g, (name) => constants.get(name) ?? name);
  return diagram;
}

const onOff = (v) => Number(v !== 0);
// the diagram calculates with 32 bits, the script simulator with 64
const equal = (a, b) => Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * @param {object} program a converted program of convertFiles
 * @returns {{problem: string, cycles: number, compared: number, unknown: string, onlyDiagram: string, rounding: object|null, still: string[],
 *   difference: null | {cycle: number, output: string, script: number, diagram: number, inputs: object}}}
 *   problem: why it could not run; compared: cycles in which every output could be compared; unknown: the first
 *   reason why a simulator had no value; onlyDiagram: the first reason for a value the script has and the diagram
 *   has not; rounding: a difference that is gone when the same .aut calculates with 64 bits; still: outputs that kept one value all the time
 */
export function crossCheck(program, cycles = CYCLES) {
  const result = compare(program, cycles, Math.fround);
  if (!result.difference) return result;
  // the same .aut and inputs with all digits: equal in every cycle means that only the rounding differs
  const precise = compare(program, cycles, (v) => v);
  return precise.difference ? result : { ...precise, rounding: result.difference };
}

function compare({ info, aut, P, settle }, cycles, real) {
  const result = { problem: "", cycles, compared: 0, unknown: "", onlyDiagram: "", rounding: null, still: [], difference: null };
  const { outs } = P;
  const ins = new Map([...P.ins].filter(([, b]) => isInputBlock(b))); // without the settings: those keep the value of the script
  let blocks;
  const start = () => {
    blocks ??= diagramOf(aut);
    const common = { cycle: 1, problem: "", values: new Map() };
    const script = { ...common, kind: "Script", code: info.code, flowType: 0, functions: info.functions };
    return [
      createSimulator(script, { start: START, fresh: true, waitFromNext: true }),
      createSimulator({ ...common, kind: "Function Block", diagram: blocks }, { start: START, real }),
    ];
  };
  let script, diagram;
  try {
    [script, diagram] = start();
  } catch (e) {
    return { ...result, problem: e.message };
  }
  const random = new Random(2026);
  const numbers = (info.code.match(/(?<![\w.])\d+(\.\d+)?/g) || []).map(Number);
  const pool = [...new Set([0, 1, -3, 2.5, 7, 12, 30, ...numbers.flatMap((n) => [n - 1, n, n + 1, n + 0.5])])];
  const inputs = [...P.decls].filter(([k, d]) => (d.role === "in" || ins.has(k)) && !P.feedback.has(k));
  const isPublic = [...outs.keys()].some((k) => P.decls.get(k).role === "pub");
  const valuesOf = () => new Map(script.variables().map((v) => [v.name.toLowerCase(), v.value]));
  const seen = new Map([...outs.keys()].map((k) => [k, new Set()]));
  const set = {};
  // a value as the script declares it: a Numeric gets numbers, also when the diagram has a binary input for it
  const valueFor = (k, d, all) => {
    if (d.kind === "bool") return all ?? +(random.random() < 0.5);
    if (all !== null) return all;
    return ins.get(k)?.type === "BI" && random.random() < 0.5 ? 0 : random.choice(pool);
  };
  const block = (k, b) => (b.type === "BI" ? onOff(set[P.decls.get(k).name]) : set[P.decls.get(k).name]);
  let tooLarge = null; // output block -> the blocks it depends on
  const grewTooLarge = (b) => {
    tooLarge ??= new Map();
    if (!tooLarge.has(b))
      tooLarge.set(b, [
        ...upstream(
          blocks,
          [...blocks.values()].find((q) => q.name === b.name && q.type === b.type),
        ),
      ]);
    return tooLarge.get(b).some((q) => {
      const v = diagram.block(q.id);
      return typeof v === "number" && !Number.isFinite(v);
    });
  };
  let change = 0; // cycle of the next change of the inputs
  for (let cycle = 0; cycle < cycles; cycle++) {
    if (cycle === change) {
      change = cycle + settle;
      // now and then all on or all off: a condition that needs many inputs at once comes up as well
      const all = random.random() < 0.1 ? +(random.random() < 0.5) : null;
      for (const [k, d] of inputs) if (cycle === 0 || random.random() < 0.5) set[d.name] = valueFor(k, d, all);
    }
    const before = P.feedback.size ? valuesOf() : null;
    for (const [k, of] of P.feedback) set[P.decls.get(k).name] = before.get(of) ?? 0;
    script.force(set);
    diagram.force(Object.fromEntries([...ins].map(([k, b]) => [b.name, block(k, b)])));
    script.step();
    diagram.step();
    const publics = isPublic ? valuesOf() : null;
    let reason = "";
    for (const [k, b] of outs) {
      const d = P.decls.get(k);
      const [s, f] = [d.role === "pub" ? { value: publics.get(k) } : script.read(d.name), diagram.read(b.name)];
      if (s.reason || f.reason) {
        reason ||= s.reason || f.reason;
        if (!s.reason) result.onlyDiagram ||= f.reason;
        continue; // the other outputs still count
      }
      const [x, y] = b.type === "BO" ? [onOff(s.value), onOff(f.value)] : [s.value, f.value];
      if (!equal(x, y) && grewTooLarge(b)) {
        reason ||= "a value of the program grew too large for a controller";
        continue;
      }
      if (!equal(x, y)) return { ...result, difference: { cycle, output: d.name, script: x, diagram: y, inputs: { ...set } } };
      seen.get(k).add(y);
    }
    if (reason) {
      // no value for these inputs (a division by zero, for example): what they remember is no longer equal for certain
      result.unknown ||= reason;
      [script, diagram] = start();
      change = cycle + 1;
    } else result.compared++;
  }
  result.still = [...seen].filter(([, v]) => v.size < 2).map(([k]) => P.decls.get(k).name);
  return result;
}
