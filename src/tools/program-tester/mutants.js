// Faults (unit 20): small faulty copies of a program, one change each: in a function block
// program a block, in a script the condition of an If line.
// The test cases are only as good as the faults they catch: a case catches a copy when
// one of its outputs differs from the program's. A copy that no case catches is a
// change the tests would not see (mutation testing).

import { compileFormula } from "./formula.js";
import { delaysOf } from "./memory.js";
import { parseScript } from "./script-parser.js";

const SWAP = { AND: "OR", OR: "AND", "Op&&": "Op||", "Op||": "Op&&" };
const TURN = { "<": ">", ">": "<", "<=": ">=", ">=": "<=" };
/** Most faulty copies of one program. */
export const MOST_FAULTS = 200;

/**
 * @returns {{id: string, block: number, text: string, program: object}[]} `program`: the copy with the one change
 */
export function mutantsOf(program) {
  if (program.kind === "Script") return scriptMutants(program);
  if (!program.diagram) return [];
  const cycle = program.cycle || 1;
  const faults = [];
  const add = (b, change, text) => {
    if (faults.length >= MOST_FAULTS) return;
    const diagram = new Map(program.diagram);
    diagram.set(b.id, { ...b, ...change });
    faults.push({ id: `f${b.id}:${faults.length}`, block: b.id, text, program: { ...program, diagram } });
  };
  for (const b of program.diagram.values()) {
    if (SWAP[b.type]) add(b, { type: SWAP[b.type] }, `${b.type} changed to ${SWAP[b.type]}`);
    else if (b.type === "NOT") add(b, { type: "OpBR" }, "NOT left out");
    else if (b.type === "SR" && b.inputs.length === 2) add(b, { inputs: [b.inputs[1], b.inputs[0]] }, "set and reset swapped");
    else if (delaysOf(b)) {
      const q = b.param.split(",");
      ["on", "off"].forEach((name, i) => {
        const t = delaysOf(b)[i];
        const more = b.type === "ALARM" ? Math.max(1, cycle) : cycle; // an alarm counts whole seconds
        if (!(t > 0)) return;
        const changed = [...q];
        changed[i] = String(t + more);
        add(b, { param: changed.join(",") }, `${name} delay ${t} s made ${t + more} s`);
      });
    } else if (/^XP/.test(b.type))
      for (const m of b.param.matchAll(/[<>]=?/g)) {
        // <> is "not equal", << and >> shift: neither is a comparison
        if ("<>".includes(b.param[m.index - 1] || "x") || "<>".includes(b.param[m.index + m[0].length] || "x")) continue;
        const param = b.param.slice(0, m.index) + TURN[m[0]] + b.param.slice(m.index + m[0].length);
        try {
          compileFormula(param);
        } catch {
          continue;
        }
        add(b, { param }, `{${b.param}} with ${m[0]} turned round`);
      }
  }
  return faults;
}

const SCRIPT_TURN = { "<": ">", ">": "<", "<=": ">=", ">=": "<=", "=": "<>", "<>": "=", "!=": "=" };
const SCRIPT_WORDS = { and: "Or", or: "And" };

/**
 * Faulty copies of a script: in the condition of each If or Else If line (between If and
 * Then, comments left out) each comparison turned round, each And / Or swapped, each Not left
 * out. A copy that no longer reads as a script is left out.
 */
function scriptMutants(program) {
  const lines = program.code.split(/\r\n|\n|\r/);
  const faults = [];
  for (const [i, raw] of lines.entries()) {
    const code = raw.replace(/'.*$/, "");
    const m = /^(\s*(?:else\s*)?if\b)(.*?)(\bthen\b|$)/i.exec(code);
    if (!m) continue;
    const from = m[1].length;
    const condition = m[2];
    const add = (at, length, by, text) => {
      if (faults.length >= MOST_FAULTS) return;
      const changed = raw.slice(0, from + at) + by + raw.slice(from + at + length);
      const copy = [...lines];
      copy[i] = changed;
      const code = copy.join("\n");
      try {
        parseScript(code);
      } catch {
        return;
      }
      faults.push({ id: `l${i + 1}:${faults.length}`, line: i + 1, text: `Line ${i + 1}: ${text}`, program: { ...program, code } });
    };
    const found = [...condition.matchAll(/<>|!=|<=|>=|<|>|=|\b(and|or|not)\b\s*/gi)];
    const sameOf = (t) => (t[1] ?? t[0]).toLowerCase();
    const seen = {};
    for (const t of found) {
      const same = sameOf(t);
      seen[same] = (seen[same] || 0) + 1;
      const which = found.filter((u) => sameOf(u) === same).length > 1 ? `the ${ordinal(seen[same])} ` : "";
      const word = t[1]?.toLowerCase();
      if (word === "not") add(t.index, t[0].length, "", `${which}Not left out`);
      else if (word) add(t.index, t[1].length, SCRIPT_WORDS[word], `${which}${t[1]} changed to ${SCRIPT_WORDS[word]}`);
      else {
        const how = t[0].length === 1 && t[0] !== "=" ? "turned round to" : "changed to";
        add(t.index, t[0].length, SCRIPT_TURN[t[0]], `${which}${t[0]} ${how} ${SCRIPT_TURN[t[0]]}`);
      }
    }
  }
  return faults;
}

/** 1st, 2nd, 3rd, 4th … */
function ordinal(n) {
  const end = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
  return `${n}${end}`;
}
