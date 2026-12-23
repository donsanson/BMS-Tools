// What each output of a program does, in one line of plain words (unit 20): built
// from the diagram back to the inputs, settings and fixed values ("On when T is
// above 26", "a running total that adds In every cycle"), or the script lines that
// set it. Each wording follows what the simulator does with the block (memory.js).
import { compileFormula, FUNCTIONS, LEVELS, TOKENS } from "./formula.js";
import { parseScript } from "./script-parser.js";
import { DECIDES } from "./explain.js";
import { statementsOf } from "./goals.js";
import { delaysOf } from "./memory.js";
import { isSource, ON_OFF_POINTS, OUTPUTS } from "./points.js";

const MOST_LENGTH = 300;
/** Branches that meet again are written out each time; far more parts than fit in the length are not needed. */
const MOST_PARTS = 2000;
let written = 0; // of the text being made
const FORMULAS = new Set(["XPB", "XPR", "XPI"]);
const JOIN = { AND: "and", "Op&&": "and", OR: "or", "Op||": "or" };
const PASS = new Set(["BO", "RO", "IO", "OpBR", "OpRR"]);
const CLOCK = { SECOND: "second", MINUTE: "minute", HOUR: "hour", WDAY: "weekday", DATE: "day of the month", MONTH: "month" };
const SAY = { "=": "is", "!=": "is not", "<": "is below", ">": "is above", "<=": "is at most", ">=": "is at least" };
const SAID = { SQRT: "the square root of", ABS: "the size of", INT: "the whole part of" };

const cut = (text) => (text.length > MOST_LENGTH ? `${text.slice(0, MOST_LENGTH - 1)}…` : text);

/**
 * @param {object} program from `readPrograms`
 * @returns {Map<string, string>} output name → what it does; empty when the program cannot be read
 */
export function describeOutputs(program) {
  const result = new Map();
  if (program.kind === "Script") {
    let script;
    try {
      script = parseScript(program.code);
    } catch {
      return result;
    }
    const lines = program.code.split(/\r\n?|\n/);
    for (const o of program.outputs) {
      const sets = [...statementsOf(script.lines)].filter(
        (s) => s.kind === "set" && s.names.some((n) => n.toLowerCase() === o.name.toLowerCase()),
      );
      result.set(o.name, cut(sets.map((s) => `line ${s.line}: ${lines[s.line - 1].trim()}`).join(" | ")));
    }
    return result;
  }
  if (!program.diagram) return result;
  for (const b of program.diagram.values())
    if (OUTPUTS.has(b.type) && b.name) {
      const text = wordsOf(program.diagram, b.id, b.type === "BO");
      result.set(b.name, cut(b.type === "BO" && !/^(On|Off) /.test(text) ? `On when ${text}` : text));
    }
  return result;
}

/** Blocks whose output is On or Off. */
const ON_OFF = new Set([...ON_OFF_POINTS, "OpB", ...DECIDES]);
/** Words that make a part need brackets inside a longer sentence. */
const COMPOUND = / [-+*/%&|] | and | or |, | when | for /;

/**
 * What a block gives, in words. `asCondition`: as something true or false ("T is above 26"),
 * else as a value ("T"). A block with memory or time inside another block is said short
 * ("T is above 20 for 60 s", "the moment X"); `top` is the block an output shows.
 * @param {Map} diagram @param {number} id
 */
export function wordsOf(diagram, id, asCondition = false, path = new Set(), top = true) {
  const b = diagram.get(id);
  if (!b) return "?";
  if (path.has(id)) return asCondition ? `the output of block ${id} is On` : `the output of block ${id}`;
  if (!path.size) written = 0;
  if (++written > MOST_PARTS) return `block ${id}`;
  const inner = new Set(path).add(id);
  const pin = (n, cond = false) => wordsOf(diagram, b.inputs[n], cond, inner, false);
  if (isSource(b)) {
    const v = b.name || b.param.trim();
    if (!asCondition) return v;
    return b.name ? `${v} is On` : Number(v) ? "On" : "Off";
  }
  if (PASS.has(b.type)) return wordsOf(diagram, b.inputs[0], asCondition, inner, top);
  if (b.type === "PO") return `a pulse of ${wordsOf(diagram, b.inputs[0], false, inner, false)} seconds`;
  if (b.type === "NOT") return negate(pin(0, true));
  if (b.type in JOIN) {
    const parts = b.inputs.map((_, n) => {
      const text = pin(n, true);
      const src = diagram.get(b.inputs[n]);
      return src && src.type in JOIN && JOIN[src.type] !== JOIN[b.type] ? `(${text})` : text;
    });
    return parts.join(` ${JOIN[b.type]} `);
  }
  if (b.type === "Op^^" || b.type === "XOR") return `either ${pin(0, true)} or ${pin(1, true)}, not both`;
  if (FORMULAS.has(b.type)) {
    let letters;
    try {
      letters = compileFormula(b.param).letters.map((l) => l.toLowerCase());
    } catch {
      return `{${b.param}}`;
    }
    const source = (letter) => b.inputs[letters.indexOf(letter.toLowerCase())];
    return formulaWords(
      b.param,
      (letter, cond) => wordsOf(diagram, source(letter), cond, inner, false),
      asCondition || b.type === "XPB",
      (letter) => isOnOff(diagram, source(letter)),
    );
  }
  const delays = delaysOf(b);
  if (delays) {
    const [on, off] = delays;
    const c = pin(0, true);
    if (!top) return [`${c}${on > 0 ? ` for ${on} s` : ""}`, off > 0 ? `held ${off} s after` : ""].filter(Boolean).join(", ");
    return `${on > 0 ? `On once ${c} has lasted ${on} s` : `On as soon as ${c}`}, ${off > 0 ? `Off once it has stopped for ${off} s` : "Off as soon as it stops"}`;
  }
  if (b.type === "SR") {
    if (!top) return `${pin(0, true)} (latched until ${pin(1, true)})`;
    return `On when ${pin(0, true)}, Off when ${pin(1, true)} (both On: changes over), else as it was`;
  }
  if (b.type === "SHB" || b.type === "SHR" || b.type === "SHI") {
    const taken = `${pin(0, b.type === "SHB")}, taken ${moment(diagram, b.inputs[1], inner)}`;
    return top ? `${taken} and kept until the next time` : taken;
  }
  if (b.type === "ACCUM" || b.type === "INTEG") {
    const added = `${pin(0)}${b.type === "INTEG" ? " × the cycle time" : ""}`;
    if (!top) return `the running total of ${added} (block ${id})`;
    return `a running total that adds ${added} every cycle, back to ${pin(2)} when ${pin(1, true)}`;
  }
  if (b.type === "RT") {
    const unit = ["hours", "minutes", "seconds"][Number(b.param)] ?? "time";
    const hours = `the ${unit} that ${pin(0, true)}`;
    return top ? `${hours}, back to 0 when ${pin(1, true)}` : hours;
  }
  if (b.type === "TRIG") {
    const when = moment(diagram, id, path);
    return top ? `On for one cycle ${when}` : when;
  }
  if (b.type === "RAMP") return `${pin(0)}, changing by at most ${Math.abs(Number(b.param))} per second`;
  if (b.type === "HYST") {
    const [on, off] = b.param.split(",").map(Number);
    const [rises, falls] = [`${pin(0)} rises to`, `${pin(0)} falls to`];
    if (!top) return on < off ? `${falls} ${on} (until ${off})` : `${rises} ${on} (until ${off})`;
    return on < off ? `On when ${falls} ${on}, Off when it rises to ${off}` : `On when ${rises} ${on}, Off when it falls to ${off}`;
  }
  if (b.type === "PULSE") {
    const when = `for ${pin(1)} s from ${moment(diagram, b.inputs[0], inner)}`;
    return top ? `On ${when}` : when;
  }
  if (b.type === "Op?:" || b.type === "Op:?") return `${pin(1, b.type === "Op:?")} when ${pin(0, true)}, else ${pin(2, b.type === "Op:?")}`;
  if (/^Op[RWB]$/.test(b.type)) return asCondition ? (Number(b.param) ? "On" : "Off") : b.param.trim();
  if (b.type === "OpRB") return `${pin(0)} is not 0`;
  if (b.type === "Op-n") return `-(${pin(0)})`;
  if (/^Op\W/.test(b.type)) {
    const sign = b.type.slice(2);
    const part = (n) => (COMPOUND.test(pin(n)) ? `(${pin(n)})` : pin(n));
    return `${part(0)} ${SAY[sign] ?? sign} ${part(1)}`;
  }
  const settings = b.param.split(",").map((x) => x.trim());
  if (b.type === "LIMIT") return `${pin(0)}, kept between ${settings[0]} and ${settings[1]}`;
  if (b.type === "MAX" || b.type === "MIN") return `the ${b.type === "MAX" ? "higher" : "lower"} of ${pin(0)} and ${pin(1)}`;
  if (b.type === "PRCNT") return `${pin(0)} as a percentage from ${settings[0]} to ${settings[1]}`;
  if (b.type === "FILT") return `${pin(0)}, smoothed over ${settings[0]} s`;
  if (b.type === "AHYST") return `${pin(0)}, held between ${settings[1]} and ${settings[0]}`;
  if (b.type === "NCYC") return `a counter from ${settings[0]} to ${settings[1]}, one step per cycle`;
  if (b.type === "OSC") return `${settings[1]} s On in every ${settings[0]} s`;
  if (b.type === "CURVE") return `${pin(0)} through a curve of ${(settings.length - 1) / 2} points`;
  if (b.type === "VECTOR") return `${pin(0)} through a curve of ${settings.length - 2} points`;
  if (b.type === "POLY") return `${pin(0)} through a polynomial`;
  if (b.type === "ENTH") return `the enthalpy of air at ${pin(0)} °C and ${pin(1)} %`;
  if (b.type === "SEQ") return `the stages (of ${settings[0]}) that ${pin(0)} % asks for, one bit each`;
  if (b.type === "PIDI") return `the seconds to run a valve or damper that brings ${pin(0)} to ${pin(1)}`;
  if (b.type === "TCYC") return "the cycle time";
  if (b.type in CLOCK) return `the clock's ${CLOCK[b.type]}`;
  if (/^DEL[BRI]$/.test(b.type)) return `${pin(0, asCondition)}, one cycle later`;
  if (b.type === "PIDA" || b.type === "PIDP") return `a PID output bringing ${pin(0)} to ${pin(1)}`;
  return `block ${id} (${b.type})`;
}

/** "the moment X" for a trigger (the cycle X starts, ends or changes); for any other block "when X". */
function moment(diagram, id, path) {
  let b = diagram.get(id);
  const inner = new Set(path).add(id);
  while (b && PASS.has(b.type)) b = diagram.get(b.inputs[0]);
  if (!b || b.type !== "TRIG") {
    const text = wordsOf(diagram, id, true, path, false);
    return /^the moment /.test(text) ? text : `when ${text}`;
  }
  const c = wordsOf(diagram, b.inputs[0], true, inner, false);
  const mode = Number(b.param);
  return mode === 2 ? `the moment ${c} ends` : mode === 3 ? `the moment ${c.replace(/ is On$/, "")} changes` : `the moment ${c}`;
}

/** Whether a block gives On or Off (through blocks that pass their input on). */
function isOnOff(diagram, id) {
  let b = diagram.get(id);
  for (let n = 0; b && PASS.has(b.type) && b.type !== "BO" && n < 50; n++) b = diagram.get(b.inputs[0]);
  return Boolean(b && ON_OFF.has(b.type));
}

/** "X is Off" for "X is On", else "not (…)". */
function negate(text) {
  return / is On$/.test(text) && !COMPOUND.test(text) ? text.replace(/ is On$/, " is Off") : `not (${text})`;
}

/**
 * A formula in words, read with the grammar of the simulator (formula.js): it accepts and
 * refuses the same formulas. `letterWord(letter, asCondition)` gives the words of an input.
 * @returns {string}
 */
export function formulaWords(source, letterWord, asCondition = false, isOnOff = () => false) {
  const text = source.replace(/@/g, " ").trim();
  const bad = () => new Error(`Formula not understood: ${text}`);
  const tokens = [];
  const re = new RegExp(TOKENS.source, "y");
  while (re.lastIndex < text.length) {
    const m = re.exec(text);
    if (!m) throw bad();
    tokens.push(m[1]);
  }
  let i = 0;
  const take = (t) => {
    if (tokens[i++] !== t) throw bad();
  };
  const choice = () => {
    const c = level(0);
    if (tokens[i] !== "?") return c;
    i++;
    const yes = choice();
    take(":");
    return { op: "?", c, yes, no: choice() };
  };
  const level = (n) => {
    if (n === LEVELS.length) return unary();
    let left = level(n + 1);
    while (LEVELS[n].includes(tokens[i])) left = { op: tokens[i++], rank: n, a: left, b: level(n + 1) };
    return left;
  };
  const unary = () => {
    const t = tokens[i];
    if (t === "!" || t === "-") {
      i++;
      return { op: t === "!" ? "not" : "minus", a: unary() };
    }
    return atom();
  };
  const atom = () => {
    const t = tokens[i++];
    if (t === "(") {
      const x = choice();
      take(")");
      return x;
    }
    if (t === undefined) throw bad();
    if (/^[\d.]/.test(t)) return { op: "number", value: t };
    if (/^[A-Za-z]$/.test(t)) return { op: "letter", name: t };
    const fn = t.toUpperCase();
    if (fn in FUNCTIONS && tokens[i] === "(") {
      i++;
      const x = choice();
      take(")");
      return { op: "call", name: fn, a: x };
    }
    if (/^\w/.test(t)) throw new Error(`"${t}" is not supported yet`);
    throw bad();
  };
  const tree = choice();
  if (i !== tokens.length) throw bad();

  const say = (n, cond) => {
    if (n.op === "number") return cond ? (Number(n.value) ? "On" : "Off") : n.value;
    if (n.op === "letter") return letterWord(n.name, cond);
    if (n.op === "?") return `${say(n.yes, cond)} when ${say(n.c, true)}, else ${say(n.no, cond)}`;
    if (n.op === "not") return negate(say(n.a, true));
    if (n.op === "minus") return `-${operand(n.a, Infinity)}`;
    if (n.op === "call") {
      const arg = n.a.rank === undefined && n.a.op !== "?" ? say(n.a, false) : `(${say(n.a, false)})`;
      return SAID[n.name] ? `${SAID[n.name]} ${arg}` : `${n.name}(${say(n.a, false)})`;
    }
    if (n.op in SAY) return `${operand(n.a, n.rank)} ${SAY[n.op]} ${operand(n.b, n.rank)}`;
    // Between two comparisons (0 or 1 each), & and | are "and" and "or".
    if ((n.op === "&" || n.op === "|") && [n.a, n.b].every(isTest))
      return [n.a, n.b]
        .map((x) => {
          const text = say(x, true);
          const mixed = x.op !== n.op && (x.op === "&" || x.op === "|");
          return mixed || (x.op === "letter" && COMPOUND.test(text)) ? `(${text})` : text;
        })
        .join(n.op === "&" ? " and " : " or ");
    const value = `${operand(n.a, n.rank)} ${n.op} ${operand(n.b, n.rank + (n.op === "-" || n.op === "/" || n.op === "%" ? 0.5 : 0))}`;
    return cond ? `${value} is not 0` : value;
  };
  const isTest = (n) =>
    n.op in SAY || n.op === "not" || (n.op === "letter" && isOnOff(n.name)) || ((n.op === "&" || n.op === "|") && [n.a, n.b].every(isTest));
  // A part of a calculation in brackets when it binds less than the operator around it.
  const operand = (n, rank) => {
    const text = say(n, false);
    if (n.op === "?" || (n.rank !== undefined && n.rank < rank)) return `(${text})`;
    if (n.op === "letter" && / [-+*/%] | and | or |, | when /.test(text)) return `(${text})`;
    return text;
  };
  return say(tree, asCondition);
}
