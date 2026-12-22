// What the logic of a program can do (unit 20): every goal that "Test all" tries
// to reach once, and a tracker that sees which goals a run reached.
import { formulaWords, wordsOf } from "./describe.js";
import { compileFormula } from "./formula.js";
import { comparisonsOf, parseScript } from "./script-parser.js";

/** Blocks with an On / Off output that count as goals (BI and BO not: inputs are set, outputs have their own goal). */
const ON_OFF = new Set(["NOT", "AND", "OR", "Op&&", "Op||", "Op^^", "XPB", "SR", "SHB", "DELB", "DELAY", "TRIG"]);
const FORMULAS = new Set(["XPB", "XPR", "XPI"]);
const TRUE = {
  "=": (a, b) => a === b,
  "!=": (a, b) => a !== b,
  "<>": (a, b) => a !== b,
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
};

const numbers = (b) => b.param.split(",").map(Number);
const label = (b) => `${b.type}${b.name ? ` "${b.name}"` : ""} (block ${b.id})`;
/** What an On / Off block decides, in words, with its number: "Temp is above 20 (block 3)". */
const said = (diagram, b) => `${wordsOf(diagram, b.id, true, new Set(), !["TRIG", "DELAY", "SR"].includes(b.type))} (block ${b.id})`;
/** The words of one comparison or choice of a formula ("Temp is above 20"), else its text. */
function partWords(diagram, b, d) {
  try {
    const letters = compileFormula(b.param).letters.map((l) => l.toLowerCase());
    return formulaWords(d.text, (letter, cond) => wordsOf(diagram, b.inputs[letters.indexOf(letter.toLowerCase())], cond), true);
  } catch {
    return `"${d.text}"`;
  }
}

/**
 * @typedef {{id: string, kind: string, where: object, text: string, level: "Check" | "Info"}} Goal
 * @param {object} program from `readPrograms`
 * @returns {Goal[]} empty when the program cannot be read
 */
export function listGoals(program) {
  const goals = [];
  const add = (id, kind, where, text, level = "Check") => goals.push({ id, kind, where, text, level });
  if (program.kind === "Script") {
    let script;
    try {
      script = parseScript(program.code);
    } catch {
      return [];
    }
    for (const s of statementsOf(script.lines)) {
      if (s.kind === "set" || s.kind === "goto" || s.kind === "wait")
        add(`l${s.line}:ran`, "line", { line: s.line }, `line ${s.line} runs`);
      if (s.kind !== "if") continue;
      for (const b of s.branches) {
        for (const yes of [true, false])
          add(`l${b.line}:${yes}`, String(yes), { line: b.line }, `the condition on line ${b.line} is ${yes ? "true" : "false"}`);
        comparisonsOf(b.when).forEach((c, index) => {
          for (const yes of [true, false])
            add(
              `l${b.line}:${index}:${yes}`,
              String(yes),
              { line: b.line, index },
              `comparison ${index + 1} (${c.op}) on line ${b.line} is ${yes}`,
            );
        });
      }
    }
  } else if (program.diagram) {
    for (const b of program.diagram.values()) {
      if (ON_OFF.has(b.type))
        for (const v of ["on", "off"])
          add(`b${b.id}:${v}`, v, { block: b.id }, `${said(program.diagram, b)} is ${v === "on" ? "true" : "false"}`);
      if (FORMULAS.has(b.type)) {
        let decisions = [];
        try {
          decisions = compileFormula(b.param).decisions;
        } catch {
          // the program reports the formula it cannot read
        }
        for (const d of decisions) {
          const kinds = d.kind === "?" ? ["branch-yes", "branch-no"] : ["true", "false"];
          for (const k of kinds)
            add(
              `b${b.id}:${d.index}:${k}`,
              k,
              { block: b.id, index: d.index },
              `${partWords(program.diagram, b, d)}, ${d.kind === "?" ? "the choice" : "compared"} in block ${b.id}, is ${k.replace("branch-", "")}`,
            );
        }
      }
      if (b.type === "DELAY") {
        const [onTime, offTime] = numbers(b);
        for (const [direction, seconds] of [
          ["on", onTime],
          ["off", offTime],
        ])
          if (seconds > 0)
            for (const k of ["ran-out", "interrupted"])
              add(
                `b${b.id}:${k}:${direction}`,
                k,
                { block: b.id, direction },
                `the ${seconds} s wait of block ${b.id} before turning ${direction === "on" ? "On" : "Off"} ${k === "ran-out" ? "runs out" : "is interrupted"}`,
              );
      }
      if (b.type === "PIDA")
        for (const k of ["at-min", "at-max", "between"])
          add(
            `b${b.id}:${k}`,
            k,
            { block: b.id },
            `${label(b)} is ${{ "at-min": "at UMin", "at-max": "at UMax", between: "between UMin and UMax" }[k]}`,
            "Info",
          );
    }
  }
  for (const o of program.outputs) add(`out:${o.name}:changes`, "changes", { output: o.name }, `${o.name} changes`);
  return goals;
}

/**
 * Sees which goals a run reaches: pass `probe` to `createSimulator` and call
 * `observe(sim)` after every cycle.
 * @param {object} program
 * @param {Goal[]} goals
 */
export function createTracker(program, goals) {
  const wanted = new Set(goals.map((g) => g.id));
  const reached = new Set();
  const mark = (id) => wanted.has(id) && reached.add(id);
  const first = new Map(); // output → first value
  const last = new Map(); // DELAY block → {input, out}
  const prefix = program.kind === "Script" ? "l" : "b";
  const delays = program.diagram ? [...program.diagram.values()].filter((b) => b.type === "DELAY") : [];
  const pidas = program.diagram ? [...program.diagram.values()].filter((b) => b.type === "PIDA") : [];

  function probe(where, index, kind, a, b) {
    if (kind === "if") return mark(`l${where}:${a !== 0}`);
    if (kind === "?") return mark(`b${where}:${index}:branch-${a ? "yes" : "no"}`);
    mark(`${prefix}${where}:${index}:${TRUE[kind](a, b)}`);
  }

  function observe(sim) {
    for (const o of program.outputs) {
      const r = sim.read(o.name);
      if (!("value" in r)) continue;
      if (!first.has(o.name)) first.set(o.name, r.value);
      else if (first.get(o.name) !== r.value) mark(`out:${o.name}:changes`);
    }
    if (program.kind === "Script") {
      for (const [line, what] of sim.trace) if ("value" in what || "goto" in what || "wait" in what) mark(`l${line}:ran`);
      return;
    }
    for (const id of program.diagram.keys()) {
      const v = sim.block(id);
      if (typeof v === "number") mark(`b${id}:${v !== 0 ? "on" : "off"}`);
    }
    for (const b of delays) {
      const input = sim.block(b.inputs[0]);
      const out = sim.block(b.id);
      if (typeof input !== "number" || typeof out !== "number") continue;
      const now = { input: Number(input !== 0), out };
      const before = last.get(b.id);
      if (before && out !== before.out) mark(`b${b.id}:ran-out:${out ? "on" : "off"}`);
      else if (before && before.input !== before.out && now.input === out) mark(`b${b.id}:interrupted:${before.out ? "off" : "on"}`);
      last.set(b.id, now);
    }
    for (const b of pidas) {
      const v = sim.block(b.id);
      if (typeof v !== "number") continue;
      const [, uMin, uMax] = numbers(b);
      mark(`b${b.id}:${v <= uMin ? "at-min" : v >= uMax ? "at-max" : "between"}`);
    }
  }

  return { probe, observe, reached };
}

/** Every statement of the main program, at any depth, in order. */
export function* statementsOf(node) {
  if (Array.isArray(node)) for (const n of node) yield* statementsOf(n);
  else if (node?.body) yield* statementsOf(node.body);
  else if (node?.kind) {
    yield node;
    if (node.kind === "if") {
      for (const b of node.branches) yield* statementsOf(b.body);
      yield* statementsOf(node.otherwise);
    }
  }
}
