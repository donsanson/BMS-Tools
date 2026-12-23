// Runs a Script program without a controller. One line (label) of the program
// runs per cycle: a Goto stops the line and its target runs in the next cycle;
// without a Goto a Looping program runs the same line again. Wait n stops the
// program for n seconds; then it goes on with the statement after the Wait.
import { comparisonsOf, parseScript } from "./script-parser.js";

const key = (name) => name.toLowerCase();
const round = (v) => Math.sign(v) * Math.floor(Math.abs(v) + 0.5);
const FUNCTIONS = {
  abs: Math.abs,
  sqrt: Math.sqrt,
  int: Math.trunc,
  truncate: Math.trunc,
  round,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
};
const LISTS = {
  maximum: (...v) => Math.max(...v),
  minimum: (...v) => Math.min(...v),
  average: (...v) => v.reduce((a, b) => a + b, 0) / v.length,
  sum: (...v) => v.reduce((a, b) => a + b, 0),
};
Object.assign(LISTS, { max: LISTS.maximum, min: LISTS.minimum });
const nonZero = (b) => {
  if (b === 0) throw new Error("division by zero");
  return b;
};
const OPERATORS = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / nonZero(b),
  mod: (a, b) => {
    nonZero(b);
    // Whole numbers from 0 up give the same remainder under every rule; for others the
    // controller's rule is not known (a sign and fractions differ between sources).
    if (a < 0 || b < 0 || !Number.isInteger(a) || !Number.isInteger(b))
      throw new Error(`MOD of ${a} by ${b}: the controller's rule for a negative or non-whole number is not known`);
    return a % b;
  },
  "^": (a, b) => a ** b,
  "=": (a, b) => Number(a === b),
  "<>": (a, b) => Number(a !== b),
  "<": (a, b) => Number(a < b),
  ">": (a, b) => Number(a > b),
  "<=": (a, b) => Number(a <= b),
  ">=": (a, b) => Number(a >= b),
};
/** What a program uses that was not yet compared with a live server. */
const TIMING = { goto: "Goto", wait: "Wait", ts: "TS", scan: "Scan", date: "Date" };
/** Words that read the clock of the cycle, as the clock blocks of a diagram do. */
export const CLOCK = {
  second: (d) => d.getSeconds(),
  minute: (d) => d.getMinutes(),
  hour: (d) => d.getHours(),
  day: (d) => d.getDate(),
  month: (d) => d.getMonth() + 1,
  year: (d) => d.getFullYear(),
};
const MOST_STEPS = 10000;

/**
 * The program starts as after a restart: at its first line, own variables 0,
 * outputs at the value their point has in the backup.
 * @param {object} program from `readPrograms`
 * @param {{start?: Date, probe?: Function, fresh?: boolean}} [options] clock time of the first cycle;
 *   `probe(line, index, kind, a, b)` hears each comparison of an If condition, then the
 *   condition itself as `(line, -1, "if", 1 or 0)`; `fresh`: outputs and
 *   own variables start at 0 (see `createSimulator`); `waitFromNext`: a Wait counts from the cycle after the one
 *   that reaches it (the S2FB converter's reading; which of the two a controller does is not known)
 */
export function createScriptSimulator(program, { start = new Date(), probe, fresh = false, waitFromNext = false } = {}) {
  if (program.problem) throw new Error(program.problem);
  const script = parseScript(program.code);
  if (script.args.length) throw new Error("This is a script function: it runs inside the programs that call it.");
  if (program.flowType !== 0) throw new Error("The flow type FallThru is not supported yet.");
  const library = new Map();
  const functionOf = (name) => {
    if (!library.has(key(name))) {
      const code = program.functions?.get(key(name));
      if (code === undefined) throw new Error(`the function ${name} is not in the backup`);
      library.set(key(name), parseScript(code));
    }
    return library.get(key(name));
  };
  for (const name of script.functions) functionOf(name);

  const cycle = Math.round((program.cycle || 1) * 1000); // ms
  const inputs = script.declared.filter((d) => d.role === "inputs" || d.role === "settings");
  const outputs = script.declared.filter((d) => d.role === "outputs");
  const forced = new Map();
  const values = new Map();
  // Boolean variables and outputs hold 1 for any value that is not 0 (a Numeric one keeps its number,
  // also on a digital point: the point, not the program, turns it into On).
  const digital = new Set(script.declared.filter((d) => d.type === "boolean").map((d) => key(d.name)));
  const bit = (name, v) => (digital.has(key(name)) ? Number(v !== 0) : v);
  const isInput = new Set(script.declared.filter((d) => d.role === "inputs").map((d) => key(d.name)));
  for (const d of script.declared) {
    const saved = program.values.get(key(d.name))?.saved;
    const isOwn = d.role === "outputs" || d.role === "local";
    if (d.size) values.set(key(d.name), new Array(d.size).fill(0));
    else values.set(key(d.name), fresh && isOwn ? 0 : (saved ?? (d.role === "inputs" ? null : 0)));
  }
  // Each comparison of an If condition, numbered from left to right in its line (unit 20).
  const numbered = new Map();
  for (const condition of conditions(script.lines)) comparisonsOf(condition).forEach((c, i) => numbered.set(c, i));
  const labels = new Map(script.lines.map((l, i) => [key(l.label), i]));

  let time = -cycle;
  let current = 0; // line that runs in the next cycle
  let since = 0; // time of the first cycle in this line
  let error = "";
  let steps = 0;
  let ran = ""; // label of the line that ran last
  let waiting = null; // {until: ms, path} while a Wait holds the program
  let trace = new Map(); // source line → what happened there in the last cycle
  const setBy = new Map(); // name → {line, value, used: [[name, value]]}

  function evaluate(e, scope) {
    const get = (x) => evaluate(x, scope);
    if (e.op === "number") return e.value;
    if (e.op === "name") {
      const v = variable(e.name, scope);
      if (Array.isArray(v)) throw new Error(`${e.name} is a list of ${v.length} values: give the place, as ${e.name}[1]`);
      scope.used?.set(e.name, v);
      return v;
    }
    if (e.op === "index") {
      const { list, at } = place(e, scope);
      scope.used?.set(e.name, list[at - 1]);
      return list[at - 1];
    }
    if (e.op === "and") return Number(get(e.a) !== 0 && get(e.b) !== 0);
    if (e.op === "or") return Number(get(e.a) !== 0 || get(e.b) !== 0);
    if (e.op === "not") return Number(get(e.a) === 0);
    if (e.op === "truth") return Number(get(e.a) !== 0);
    if (e.op === "negative") return -get(e.a);
    if (e.op === "call") return call(e, scope);
    const a = get(e.a);
    const b = get(e.b);
    if (probe && scope.line !== undefined && numbered.has(e)) probe(scope.line, numbered.get(e), e.op, a, b);
    return certain(e.op, OPERATORS[e.op](a, b));
  }

  function variable(name, scope) {
    const k = key(name);
    if (scope.values.has(k)) {
      const v = scope.values.get(k);
      if (v === null) throw new Error(`input "${name}" has no saved value: force it`);
      return v;
    }
    if (k in CLOCK) return CLOCK[k](new Date(start.getTime() + Math.max(time, 0)));
    if (k === "ts") return (time - since) / 1000;
    if (k === "scan") return cycle / 1000;
    if (k === "date") return (start.getTime() + time) / 1000;
    throw new Error(`"${name}" is not known`);
  }

  /** The array and the place (from 1) an `index` expression points at. */
  function place(e, scope) {
    if (!scope.values.has(key(e.name))) throw new Error(`"${e.name}" is not known`);
    const list = scope.values.get(key(e.name));
    if (!Array.isArray(list)) throw new Error(`${e.name} is not a list`);
    const at = evaluate(e.at, scope);
    if (!Number.isInteger(at) || at < 1 || at > list.length) throw new Error(`index ${at} of ${e.name} is outside 1 to ${list.length}`);
    return { list, at };
  }

  function call(e, scope) {
    const k = key(e.name);
    if (k === "passed") return Number(evaluate(e.args[0], scope) <= scope.passed);
    if (program.functions?.has(k)) return callOwn(e, scope);
    const whole = (a) => a.op === "name" && Array.isArray(scope.values.get(key(a.name))) && scope.values.get(key(a.name));
    const v = e.args.flatMap((a) => {
      const list = whole(a);
      if (list) scope.used?.set(a.name, list);
      return list || [evaluate(a, scope)];
    });
    if (k in LISTS && v.length) return LISTS[k](...v);
    if (k in FUNCTIONS && v.length === 1) return certain(e.name, FUNCTIONS[k](v[0]));
    throw new Error(`the function ${e.name} with ${v.length} value(s) is not supported yet`);
  }

  /** Arguments are passed by reference: what the function changes, changes for the caller. */
  function callOwn(e, scope) {
    const f = functionOf(e.name);
    if (scope.depth > 20) throw new Error(`the function ${e.name} calls itself`);
    const local = new Map(f.declared.map((d) => [key(d.name), 0]));
    for (const a of e.args)
      if (a.op === "name" && Array.isArray(scope.values.get(key(a.name))))
        throw new Error(`a list (${a.name}) given to the function ${e.name} is not supported yet`);
    f.args.forEach((name, i) => local.set(key(name), e.args[i] ? evaluate(e.args[i], scope) : 0));
    const before = new Map(local);
    const inner = { values: local, passed: e.args.length, depth: (scope.depth || 0) + 1 };
    let result = 0;
    for (const l of f.lines) {
      const end = execute(l.body, inner);
      if (end?.label) throw new Error(`Goto in the function ${e.name} is not supported yet`);
      if (end) {
        result = end.value;
        break;
      }
    }
    f.args.forEach((name, i) => {
      const target = e.args[i]?.op === "name" && key(e.args[i].name);
      if (target && scope.values.has(target) && !isInput.has(target) && local.get(key(name)) !== before.get(key(name)))
        scope.values.set(target, bit(target, local.get(key(name))));
    });
    return result;
  }

  /**
   * @param {object[] | null} [resume] where a Wait stopped: per level {i: statement, b: If branch (-1 Else), to, step: For}
   * @returns {{label: string} | {value: number} | {wait: number, path: object[]} | undefined}
   *   a Goto, a Return, a Wait, or the end of the statements
   */
  function execute(body, scope, resume = null) {
    for (let i = resume ? resume[0].i : 0; i < body.length; i++) {
      const s = body[i];
      const here = resume && i === resume[0].i ? resume : null;
      resume = null;
      if (++steps > MOST_STEPS) throw new Error("the program does not come to an end in one cycle");
      const at = (line, run) => {
        try {
          return run();
        } catch (e) {
          throw e.line || scope.depth ? e : Object.assign(new Error(`line ${line}: ${e.message}`), { line });
        }
      };
      const main = !scope.depth;
      if (s.kind === "set" && s.at) {
        const used = new Map();
        const v = at(s.line, () => evaluate(s.value, { ...scope, used }));
        const { list, at: index } = at(s.line, () => place({ name: s.names[0], at: s.at }, scope));
        list[index - 1] = v;
        if (main) setBy.set(key(s.names[0]), { line: s.line, value: v, used: [...used] });
        if (main) trace.set(s.line, { value: v });
      } else if (s.kind === "set") {
        const used = new Map();
        const v = at(s.line, () => evaluate(s.value, { ...scope, used }));
        for (const name of s.names) {
          if (!scope.values.has(key(name))) at(s.line, () => variable(name, { values: new Map() }));
          scope.values.set(key(name), bit(name, v));
          if (main) setBy.set(key(name), { line: s.line, value: bit(name, v), used: [...used] });
        }
        if (main) trace.set(s.line, { value: v });
      } else if (s.kind === "goto") {
        if (main) trace.set(s.line, { ...trace.get(s.line), goto: s.label });
        return { label: s.label };
      } else if (s.kind === "return") return { value: at(s.line, () => evaluate(s.value, scope)) };
      else if (s.kind === "wait") {
        if (here) continue; // the time of this Wait has passed
        if (!main) at(s.line, () => fail("Wait in a function is not supported yet"));
        const seconds = at(s.line, () => evaluate(s.value, scope));
        if (!(seconds >= 0)) at(s.line, () => fail(`Wait ${seconds} is not a time`));
        trace.set(s.line, { wait: seconds });
        return { wait: seconds, path: [{ i }] };
      } else if (s.kind === "for") {
        const name = s.name;
        const get = () => at(s.line, () => variable(name, scope));
        let { to, step } = here?.[0] ?? {};
        if (!here) {
          const from = at(s.line, () => evaluate(s.from, scope));
          to = at(s.line, () => evaluate(s.to, scope));
          step = at(s.line, () => evaluate(s.step, scope));
          if (step === 0) at(s.line, () => fail("Step 0 never ends the loop"));
          get();
          scope.values.set(key(name), from);
        }
        let inner = here ? here.slice(1) : null;
        while (inner || (step > 0 ? get() <= to : get() >= to)) {
          if (++steps > MOST_STEPS) throw new Error("the program does not come to an end in one cycle");
          const end = execute(s.body, scope, inner);
          inner = null;
          if (end?.path) return { ...end, path: [{ i, to, step }, ...end.path] };
          if (end) return end;
          scope.values.set(key(name), get() + step);
        }
      } else {
        let chosen = s.otherwise;
        let branch = -1;
        if (here) {
          branch = here[0].b;
          chosen = branch < 0 ? s.otherwise : s.branches[branch].body;
        } else
          for (const [n, b] of s.branches.entries()) {
            const yes = at(b.line, () => evaluate(b.when, main ? { ...scope, line: b.line } : scope)) !== 0;
            if (main) trace.set(b.line, { condition: yes });
            if (main) probe?.(b.line, -1, "if", Number(yes));
            if (yes) {
              chosen = b.body;
              branch = n;
              break;
            }
          }
        const end = execute(chosen, scope, here ? here.slice(1) : null);
        if (end?.path) return { ...end, path: [{ i, b: branch }, ...end.path] };
        if (end) return end;
      }
    }
    return undefined;
  }

  const fail = (why) => {
    throw new Error(why);
  };
  const certain = (name, v) => {
    if (!Number.isFinite(v)) throw new Error(`${name} has no result for this value`);
    return v;
  };

  function step() {
    const previous = new Map(outputs.map((o) => [o, time < 0 || error ? undefined : values.get(key(o.name))]));
    time += cycle;
    trace = new Map();
    steps = 0;
    for (const d of inputs) {
      const stored = program.values.get(key(d.name));
      // A Public is the script's own memory: its saved value only starts it (set above); a forced value holds.
      const v = forced.get(key(d.name)) ?? stored?.forced ?? (d.role === "settings" ? null : stored?.saved);
      if (v !== undefined && v !== null) values.set(key(d.name), v);
    }
    if (waiting && time < waiting.until) return []; // a Wait holds the program
    const { label, body } = script.lines[current];
    ran = label;
    const resume = waiting?.path ?? null;
    waiting = null;
    try {
      const end = execute(body, { values, passed: 0, depth: 0 }, resume);
      error = "";
      if (end?.path) waiting = { until: time + (waitFromNext ? cycle : 0) + end.wait * 1000, path: end.path };
      if (end?.label) {
        const next = labels.get(key(end.label));
        if (next === undefined) throw new Error(`there is no line "${end.label}"`);
        if (next !== current) since = time + cycle;
        current = next;
      }
    } catch (e) {
      error = e.message;
      return [];
    }
    return outputs
      .filter((o) => values.get(key(o.name)) !== previous.get(o))
      .map((o) => ({ time: time / 1000, name: o.name, value: values.get(key(o.name)) }));
  }

  const unproven = [...new Set(words(script.lines))].sort();
  return {
    cycle: cycle / 1000,
    /** Seconds since the first cycle; null before it. */
    get time() {
      return time < 0 ? null : time / 1000;
    },
    force(wanted) {
      for (const [name, v] of Object.entries(wanted)) {
        if (!inputs.some((d) => key(d.name) === key(name))) throw new Error(`${name} is not an input or setting of this program.`);
        if (!Number.isFinite(v)) throw new Error(`The forced value of ${name} must be a number.`);
      }
      for (const [name, v] of Object.entries(wanted)) forced.set(key(name), v);
    },
    release(name) {
      forced.delete(key(name));
      values.set(key(name), program.values.get(key(name))?.saved ?? null);
    },
    step,
    run(seconds) {
      const changes = [];
      const until = Math.max(time, 0) + seconds * 1000;
      while (time + cycle <= until) changes.push(...step());
      return changes;
    },
    read(name) {
      if (!outputs.some((o) => key(o.name) === key(name))) throw new Error(`${name} is not an output of this program.`);
      if (time < 0) return { reason: "not run yet" };
      return error ? { reason: error } : { value: values.get(key(name)), unproven };
    },
    /** Line (label) that ran in the last cycle, and what happened on each source line of it. */
    get line() {
      return ran;
    },
    get trace() {
      return trace;
    },
    /** Where a variable got its value: {line, value, used: [[name, value]]}, or undefined. */
    setBy: (name) => setBy.get(key(name)),
    /** All variables of the program now. */
    variables: () =>
      script.declared.map((d) => {
        const v = values.get(key(d.name));
        return { ...d, value: Array.isArray(v) ? [...v] : v };
      }),
  };
}

/** The conditions of the If statements, at any depth. */
export function* conditions(node) {
  if (Array.isArray(node)) for (const n of node) yield* conditions(n);
  else if (node && typeof node === "object") {
    if (node.kind === "if") for (const b of node.branches) yield b.when;
    for (const n of Object.values(node)) if (typeof n === "object") yield* conditions(n);
  }
}

/** Words of `TIMING` the program uses. */
function* words(node) {
  if (Array.isArray(node)) for (const n of node) yield* words(n);
  else if (node && typeof node === "object") {
    if (node.kind === "goto") yield TIMING.goto;
    if (node.kind === "wait") yield TIMING.wait;
    if (node.op === "name" && key(node.name) in TIMING && key(node.name) !== "goto") yield TIMING[key(node.name)];
    for (const n of Object.values(node)) yield* words(n);
  }
}
