// Likely mistakes in a program, found without expected results (unit 20): logic
// that was never reached, outputs that never change, inputs that change nothing,
// outputs without a certain value, & or | between numbers.
import { candidatesFor, FIRST_DAY } from "./candidates.js";
import { runCase } from "./cases.js";
import { explain } from "./explain.js";
import { createSimulator } from "./simulator.js";
import { parseScript } from "./script-parser.js";

/**
 * Reasons that come from the program's own logic, not from the tester: in some case the
 * program has no valid result. Not among them: a name the tester does not know, and a cycle
 * longer than the simulator's limit (a big For loop may be right).
 */
const PROGRAM_ERROR =
  /division by zero|is outside 1 to|is a list of \d+ values|is not a list|there is no line|Step 0|is not a time|has no result for this value|calls itself/;

/** Cases per input used to see whether the input changes an output. */
const MOST_CASES_PER_INPUT = 50;
const FORMULAS = new Set(["XPB", "XPR", "XPI"]);
const SOURCES = new Set(["BI", "RI", "PVB", "PVR", "PVI"]);
const OUTPUTS = new Set(["BO", "RO"]);

/**
 * @typedef {{level: "Fail" | "Check" | "Info", text: string, where?: object, case?: number, time?: number}} Finding
 * @param {object} program from `readPrograms`
 * @param {ReturnType<import("./explore.js").explore>} exploration
 * @returns {Finding[]}
 */
export function findingsOf(program, exploration) {
  if (!exploration.testable) return [{ level: "Check", text: `Cannot be tested: ${exploration.reason}` }];
  const findings = [];
  const { goals, reached, cases, problems } = exploration;
  for (const g of goals) {
    if (reached.has(g.id)) continue;
    if (g.kind === "changes") findings.push({ level: "Check", text: `${g.where.output} never changed in any case.`, where: g.where });
    else findings.push({ level: g.level, text: `Not reached: ${g.text}.`, where: g.where });
  }
  const loose = notConnected(program);
  for (const name of loose) findings.push({ level: "Check", text: `${name} is not connected to any output.`, where: { input: name } });
  for (const name of unused(program, cases).filter((n) => !loose.includes(n)))
    findings.push({ level: "Info", text: `${name} did not change an output in the tested cases.`, where: { input: name } });
  for (const p of problems)
    if (p.outside)
      findings.push({
        level: "Check",
        text:
          `${p.output} has no value: ${p.reason}, only when ${p.outside.name} is ${p.outside.value}, outside the values the ` +
          `program compares with: check the range of ${p.outside.name}.`,
        where: { output: p.output },
        case: p.case,
        time: p.time,
      });
    else
      findings.push({
        level: PROGRAM_ERROR.test(p.reason) ? "Fail" : "Check",
        text: PROGRAM_ERROR.test(p.reason)
          ? `Program error: ${p.reason}: ${p.output} has no defined value. Guard this in the program.`
          : `${p.output} has no certain value: ${p.reason}.`,
        where: { output: p.output },
        case: p.case,
        time: p.time,
      });
  for (const f of exploration.faults?.missed || [])
    findings.push({
      level: "Info",
      text: `${f.block === undefined ? "" : `Block ${f.block}: `}${f.text} does not show at any output in the tested cases.`,
      where: f.block === undefined ? { line: f.line } : { block: f.block },
    });
  if (program.diagram) {
    const sim = createSimulator(program, { start: FIRST_DAY() });
    for (const b of program.diagram.values()) {
      if (!FORMULAS.has(b.type)) continue;
      const { hint } = explain(program, sim, b.id);
      if (hint) findings.push({ level: "Check", text: `Block ${b.id} {${b.param}}: ${hint}`, where: { block: b.id } });
    }
  }
  return findings;
}

/** Inputs and settings with no path to an output in the diagram, or never read by the script. */
function notConnected(program) {
  const names = [...program.inputs, ...program.settings].map((p) => p.name);
  if (program.kind === "Script") {
    const read = new Set();
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (node.op === "name") read.add(node.name.toLowerCase());
      for (const n of Object.values(node)) if (typeof n === "object") walk(n);
    };
    walk(parseScript(program.code).lines);
    return names.filter((name) => !read.has(name.toLowerCase()));
  }
  const next = new Map();
  for (const b of program.diagram.values()) for (const id of b.inputs) next.set(id, [...(next.get(id) || []), b]);
  const reaches = (start) => {
    const seen = new Set();
    const todo = [start];
    while (todo.length) {
      const b = todo.pop();
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      if (b !== start && OUTPUTS.has(b.type)) return true;
      todo.push(...(next.get(b.id) || []));
    }
    return false;
  };
  const sources = [...program.diagram.values()].filter((b) => SOURCES.has(b.type) && b.name);
  return names.filter((name) => !sources.some((b) => b.name.toLowerCase() === name.toLowerCase() && reaches(b)));
}

/** Inputs and settings that, set to another value, change no output in any of the first cases. */
function unused(program, cases) {
  const candidates = candidatesFor(program);
  const names = [...program.inputs, ...program.settings].map((p) => p.name);
  const some = cases.slice(0, MOST_CASES_PER_INPUT);
  const outcome = (c) => JSON.stringify(runCase(program, c).checks);
  const before = some.map(outcome);
  return names.filter((name) => {
    const values = candidates.get(name.toLowerCase());
    const other = (v) => (v === values[0] ? values.at(-1) : values[0]);
    const saved = program.values.get(name.toLowerCase())?.saved ?? 0;
    return some.every((c, i) => {
      const changed = structuredClone(c);
      let isSet = false;
      for (const s of changed.steps)
        if (name in s.set) {
          s.set[name] = other(s.set[name]);
          isSet = true;
        }
      if (!isSet) changed.steps[0].set[name] = other(saved);
      return outcome(changed) === before[i];
    });
  });
}
