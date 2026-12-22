// Runs a Function Block program without a controller: force inputs, let time
// pass, read the outputs. An output that cannot be calculated for certain gives
// the reason instead of a value.
import { compileFormula, int16 } from "./formula.js";
import { createScriptSimulator } from "./script-simulator.js";
import { NEXT_CYCLE, TIMED } from "./memory.js";

const real = Math.fround;
const on = (v) => Number(v !== 0);
const every = (v) => Number(v.every(Boolean));
const some = (v) => Number(v.some(Boolean));

/** Blocks without memory: {inputs: how many, run: values of the inputs → value} */
const PLAIN = {
  BO: { inputs: 1, run: ([a]) => on(a) },
  RO: { inputs: 1, run: ([a]) => real(a) },
  OpBR: { inputs: 1, run: ([a]) => a },
  NOT: { inputs: 1, run: ([a]) => Number(a === 0) },
  AND: { inputs: 2, run: every },
  "Op&&": { inputs: 2, run: every },
  OR: { inputs: 2, run: some },
  "Op||": { inputs: 2, run: some },
  "Op^^": { inputs: 2, run: ([a, b]) => Number(on(a) !== on(b)) },
};
/** Result of a formula in each kind of expression block. */
const EXPRESSION = { XPB: on, XPR: (v) => v, XPI: int16 };
const INPUTS = ["BI", "RI"];
const SETTINGS = ["PVB", "PVR", "PVI"];
const OUTPUTS = ["BO", "RO"];

const key = (name) => name.toLowerCase();

/**
 * The program starts as after a restart: blocks with memory begin at their
 * initial value, because a backup does not hold their state.
 * @param {object} program from `readPrograms`
 * @param {{start?: Date, probe?: Function, fresh?: boolean}} [options] `start`: clock time of the first
 *   cycle; `probe(block or line, index, kind, a, b)` hears every comparison and choice (unit 20);
 *   `fresh`: script outputs and variables start at 0 instead of the value of their point
 */
export function createSimulator(program, { start = new Date(), probe, fresh = false } = {}) {
  if (program.kind === "Script") return createScriptSimulator(program, { start, probe, fresh });
  if (!program.diagram) throw new Error(program.problem || "This program has no diagram.");
  const { diagram } = program;
  const blocks = [...diagram.values()];
  const cycle = Math.round((program.cycle || 1) * 1000); // ms
  const outputs = blocks.filter((b) => OUTPUTS.includes(b.type));
  const canForce = new Set(blocks.filter((b) => b.name && [...INPUTS, ...SETTINGS].includes(b.type)).map((b) => key(b.name)));
  const forced = new Map();
  let time = -cycle;

  const valueOf = (name) => {
    const stored = program.values.get(key(name));
    return forced.get(key(name)) ?? stored?.forced ?? stored?.saved ?? null;
  };

  // block id → number, or the reason (text) why there is none
  const results = new Map();
  const upcoming = new Map(); // for the NEXT_CYCLE blocks
  const steps = new Map();
  for (const b of blocks) {
    try {
      steps.set(b.id, prepare(b, valueOf, { cycle: cycle / 1000, start, probe }));
      if (b.type in NEXT_CYCLE) upcoming.set(b.id, NEXT_CYCLE[b.type].start(parameters(b, NEXT_CYCLE[b.type].params)));
    } catch (e) {
      steps.set(b.id, () => {
        throw e;
      });
      upcoming.set(b.id, e.message);
    }
  }
  const order = sort(diagram);
  const inOrder = new Set(order);
  const later = blocks.filter((b) => b.type in NEXT_CYCLE);
  for (const b of blocks)
    if (!inOrder.has(b) && !later.includes(b)) results.set(b.id, "it depends on itself (a loop without a block that remembers)");

  function calculate(b) {
    const inputs = b.inputs.map((id) => results.get(id));
    const reason = inputs.find((v) => typeof v === "string");
    if (reason !== undefined) return reason;
    try {
      return steps.get(b.id)(inputs, time, results.get(b.id));
    } catch (e) {
      return e.message + (b.type in EXPRESSION ? ` in {${b.param}}` : "");
    }
  }

  function step() {
    const previous = new Map(results);
    time += cycle;
    for (const b of later) results.set(b.id, upcoming.get(b.id));
    for (const b of order) results.set(b.id, calculate(b));
    for (const b of later) upcoming.set(b.id, calculate(b));
    return outputs
      .filter((b) => typeof results.get(b.id) === "number" && results.get(b.id) !== previous.get(b.id))
      .map((b) => ({ time: time / 1000, name: b.name, value: results.get(b.id) }));
  }

  return {
    cycle: cycle / 1000,
    /** Seconds since the first cycle; null before it. */
    get time() {
      return time < 0 ? null : time / 1000;
    },
    /** Force inputs or settings: {name: number}. Takes effect in the next cycle. */
    force(values) {
      for (const [name, v] of Object.entries(values)) {
        if (!canForce.has(key(name))) throw new Error(`${name} is not an input or setting of this program.`);
        if (!Number.isFinite(v)) throw new Error(`The forced value of ${name} must be a number.`);
      }
      for (const [name, v] of Object.entries(values)) forced.set(key(name), v);
    },
    /** Back to the value of the backup. */
    release(name) {
      forced.delete(key(name));
    },
    /** One program cycle. @returns {{time: number, name: string, value: number}[]} outputs that changed */
    step,
    /** Let time pass. @returns {{time: number, name: string, value: number}[]} outputs that changed, time in seconds since the start */
    run(seconds) {
      const changes = [];
      const until = Math.max(time, 0) + seconds * 1000;
      while (time + cycle <= until) changes.push(...step());
      return changes;
    },
    /** @returns {{value: number, unproven: string[]} | {reason: string}} */
    read(name) {
      const b = outputs.find((x) => key(x.name) === key(name));
      if (!b) throw new Error(`${name} is not an output of this program.`);
      const v = results.get(b.id);
      if (typeof v !== "number") return { reason: v ?? "not run yet" };
      return { value: v, unproven: [] }; // all blocks were compared with the simulation of the Menta editor
    },
    /** Value of one block now: a number, the reason why there is none, or undefined before the first cycle. */
    block: (id) => results.get(id),
  };
}

/** The calculation of one block: (values of its inputs, time in ms, value now) → number. Throws the reason when there is none. */
function prepare(b, valueOf, environment) {
  if (INPUTS.includes(b.type))
    return () => {
      const v = valueOf(b.name);
      if (v === null) throw new Error(`input "${b.name}" has no saved value: force it`);
      return real(v);
    };
  if (SETTINGS.includes(b.type))
    return () => {
      const v = b.name ? valueOf(b.name) : null;
      return real(v ?? parameters(b, 1)[0]);
    };
  if (b.type in PLAIN) return connected(b, PLAIN[b.type].inputs, PLAIN[b.type].run);
  if (b.type in EXPRESSION) {
    const formula = compileFormula(b.param, { probe: environment.probe && ((...x) => environment.probe(b.id, ...x)) });
    return connected(b, formula.inputs, (v) => EXPRESSION[b.type](formula(v)));
  }
  if (b.type in NEXT_CYCLE) {
    const { inputs, params, make } = NEXT_CYCLE[b.type];
    const next = make(parameters(b, params), environment);
    return connected(b, inputs, (v, _, now) => {
      if (typeof now === "string") throw new Error(now);
      return next(v, now);
    });
  }
  if (b.type in TIMED) {
    const { inputs, params, make } = TIMED[b.type];
    return connected(b, inputs, make(parameters(b, params), environment));
  }
  throw new Error(`block ${b.type} is not supported yet`);
}

function connected(b, wanted, run) {
  const wired = Object.keys(b.inputs).length;
  if (wanted && !wired) throw new Error(`block ${b.type} is not connected`);
  if (wired !== wanted || b.inputs.length !== wanted) throw new Error(`block ${b.type} has ${wired} of ${wanted} inputs connected`);
  return run;
}

/** The numbers between the brackets of a block. */
function parameters(b, count) {
  const values = count ? b.param.split(",").map((x) => (x.trim() === "" ? NaN : Number(x))) : [];
  if (values.length !== count || values.some(Number.isNaN))
    throw new Error(`block ${b.type}${b.name ? ` "${b.name}"` : ""} with the setting (${b.param}) is not supported yet`);
  return values;
}

/** Order of calculation: every block after the ones it reads in the same cycle. Blocks in or behind a loop are left out. */
function sort(diagram) {
  const order = [];
  const ready = new Set([...diagram.values()].filter((b) => b.type in NEXT_CYCLE).map((b) => b.id));
  let left = [...diagram.values()].filter((b) => !ready.has(b.id));
  for (;;) {
    const now = left.filter((b) => b.inputs.every((id) => ready.has(id)));
    if (!now.length) return order;
    for (const b of now) ready.add(b.id);
    order.push(...now);
    left = left.filter((b) => !ready.has(b.id));
  }
}

export function upstream(diagram, block, found = new Set()) {
  if (!found.has(block)) {
    found.add(block);
    for (const id of block.inputs) if (id !== undefined) upstream(diagram, diagram.get(id), found);
  }
  return found;
}
