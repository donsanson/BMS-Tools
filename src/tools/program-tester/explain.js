// "Why has this output this value?" in plain words, for one block of a diagram
// or one variable of a script. The screen follows `sources` back to the inputs.
import { compileFormula } from "./formula.js";
import { cornersOf } from "./curves.js";
import { delaysOf } from "./memory.js";
import { INPUTS, ON_OFF_POINTS, SYSTEM } from "./points.js";

const TITLE = {
  BI: "Input",
  RI: "Input",
  BO: "Output",
  RO: "Output",
  PVB: "Setting",
  PVR: "Setting",
  PVI: "Setting",
  XPB: "Formula",
  XPR: "Formula",
  XPI: "Formula",
  AND: "AND",
  "Op&&": "AND",
  OR: "OR",
  "Op||": "OR",
  "Op^^": "Either / or",
  NOT: "NOT",
  OpBR: "Brackets",
  SR: "Set / reset memory",
  SHB: "Sample and hold",
  SHR: "Sample and hold",
  DELB: "One-cycle delay",
  DELR: "One-cycle delay",
  DELI: "One-cycle delay",
  DELAY: "Timer",
  TRIG: "Pulse",
  ACCUM: "Accumulator",
  INTEG: "Integrator",
  RT: "Running time",
  RAMP: "Ramp",
  PULSE: "Pulse of a set time",
  HYST: "Hysteresis",
  XOR: "Either / or",
  PIDP: "PID controller",
  OpR: "Fixed value",
  OpW: "Fixed value",
  OpB: "Fixed value",
  "Op?:": "Choice",
  "Op:?": "Choice",
  PIDA: "PID controller",
  HFB: "Macro",
  II: "Input",
  PI: "Input",
  RST: "Restart",
  ERROR: "System error",
  TSCHI: "Time schedule",
  IO: "Output",
  PO: "Pulse output",
  LIMIT: "Limit",
  MAX: "Highest",
  MIN: "Lowest",
  PRCNT: "Percentage",
  FILT: "Filter",
  AHYST: "Hysteresis",
  SHI: "Sample and hold",
  DATE: "Clock",
  MONTH: "Clock",
  NCYC: "Cycle counter",
  OSC: "Oscillator",
  CURVE: "Curve",
  VECTOR: "Curve",
  POLY: "Polynomial",
  ENTH: "Enthalpy",
  SEQ: "Sequencer",
  ALARM: "Alarm",
  PIDI: "PID controller",
};
const PINS = {
  SR: ["Set", "Reset"],
  SHB: ["Value", "Take over"],
  SHR: ["Value", "Take over"],
  RT: ["Running", "Reset"],
  PIDA: ["Measured value", "Setpoint", "Mode", "Tracking", "Gain", "Integral time", "Derivative time", "Dead zone"],
  PIDP: ["Measured value", "Setpoint", "Mode", "Gain", "Integral time", "Derivative time", "Dead zone", "Tracking"],
  PULSE: ["Start", "Seconds"],
  SHI: ["Value", "Take over"],
  ENTH: ["Temperature", "Humidity"],
  PIDI: ["Measured value", "Setpoint", "Mode", "Gain", "Integral time", "Derivative time", "Dead zone"],
  "Op?:": ["Choice", "When On", "When Off"],
  "Op:?": ["Choice", "When On", "When Off"],
};
/** Blocks with an On / Off output that decide something. */
export const DECIDES = new Set(
  "NOT AND OR XOR Op&& Op|| Op^^ XPB SR SHB DELB DELAY TRIG PULSE HYST ALARM OSC Op:? OpRB Op= Op!= Op< Op> Op<= Op>=".split(" "),
);
const DIGITAL = new Set([...ON_OFF_POINTS, "OpB", "HFDI", "HFDO", ...DECIDES]);
const TRIGGER = { 0: "goes On", 1: "goes On", 2: "goes Off", 3: "changes" };
const HOURS = { 0: "hours", 1: "minutes", 2: "seconds" };

export const isDigital = (b) => DIGITAL.has(b.type);
export const blockTitle = (b) => TITLE[b.type] || b.type;

const TEXT = {
  BO: () => "Takes the value wired to it.",
  RO: () => "Takes the value wired to it.",
  OpBR: () => "Passes the value on.",
  AND: () => "On only while every input is On.",
  OR: () => "On while at least one input is On.",
  "Op^^": () => "On while exactly one of the two inputs is On.",
  NOT: () => "On while the input is Off.",
  SR: () => "Goes On with Set and stays On until Reset. Shows the result one cycle later.",
  SHB: () => "Takes over the value while Take over is On, then holds it. Shows the result one cycle later.",
  DELB: () => "Shows the value of the cycle before.",
  DELAY: ([on, off]) => `Goes On after the input was On for ${on || 0} s, goes Off after it was Off for ${off || 0} s.`,
  ALARM: ([on, off]) => `${TEXT.DELAY([on, off])} Shows only whether the alarm is on; EBO makes the alarm itself.`,
  TRIG: ([mode]) => `On for one cycle when the input ${TRIGGER[mode] || "changes"}.`,
  ACCUM: () => "Adds the input to its total every cycle. Shows the result one cycle later.",
  INTEG: () => "Adds up the input over time.",
  RT: ([unit]) => `Counts how long the input was On, in whole ${HOURS[unit] || "units"}.`,
  RAMP: ([increment]) => `Follows its input, but changes by at most ${Math.abs(increment)} per second. Starts at 0.`,
  TCYC: () => "Length of one program cycle in seconds.",
  HOUR: () => "Hour of the clock, 0 to 23.",
  MINUTE: () => "Minute of the clock.",
  SECOND: () => "Second of the clock.",
  WDAY: () => "Day of the week, 1 = Monday.",
  PULSE: () => "On for the wired number of seconds each time Start goes On.",
  HYST: ([on, off]) =>
    Number(on) < Number(off)
      ? `Goes On when the input falls to ${on}, goes Off when it rises to ${off}. In between it stays as it was.`
      : `Goes On when the input rises to ${on}, goes Off when it falls to ${off}. In between it stays as it was.`,
  "Op?:": () => "Passes on When On while Choice is On, else When Off.",
  OpRB: () => "On while the input is not 0.",
  OpRR: () => "Passes the value on.",
  "Op-n": () => "Changes the sign.",
  OpR: ([value]) => `Always ${value}.`,
  IO: () => "Takes the value wired to it, as a whole number.",
  PO: ([shortest]) =>
    `1 while it asks for a pulse, one cycle after its input. The input is the length in seconds; shorter than ${shortest} s is added up first.`,
  LIMIT: ([low, high]) => `Follows its input, but not below ${low} and not above ${high}.`,
  MAX: () => "The higher one of its two inputs.",
  MIN: () => "The lower one of its two inputs.",
  PRCNT: ([zero, full]) => `The input as a percentage: ${zero} gives 0 %, ${full} gives 100 %. Never outside 0 to 100.`,
  FILT: ([time]) => `Follows its input slowly, with a time constant of ${time} s. Starts at 0. Shows the result one cycle later.`,
  AHYST: ([rise, fall]) =>
    `Follows its input, except between ${fall} and ${rise}: there it stays at ${fall} coming from below and at ${rise} coming from above.`,
  DATE: () => "Day of the month, 1 to 31.",
  MONTH: () => "Month of the year, 1 to 12.",
  NCYC: ([first, last]) => `Counts from ${first} to ${last}, one step every cycle, then starts again.`,
  OSC: ([period, pulse]) => `On for ${pulse} s in every ${period} s, both rounded up to whole cycles.`,
  CURVE: (setting) => {
    let points;
    try {
      points = cornersOf(setting.map(Number)).map((p) => p.join(" → "));
    } catch {
      return "A curve through points.";
    }
    return `Straight lines through the points ${points.join(", ")}. Outside them ${Number(setting[0]) ? "the end values" : "the lines go on"}.`;
  },
  VECTOR: ([low, high, ...values]) =>
    `Values at equal distances from ${low} to ${high}: ${values.join(", ")}. Straight lines between them.`,
  POLY: (factors) => `Adds ${factors.map((f, i) => `${f.trim()}${i ? ` × input${i > 1 ? `^${i}` : ""}` : ""}`).join(" and ")}.`,
  ENTH: () => "Heat content of moist air in kJ/kg, from °C and %.",
  SEQ: ([stages, rotation, period]) =>
    `Turns on up to ${Math.trunc(stages)} stages, one bit each, as the input goes from 0 to 100 %` +
    `${Number(period) ? `, one stage per ${period / 1000} s` : ""}.${Number(rotation) ? " The stage that is on the longest goes off first." : ""}`,
  PIDI: () => "How many seconds a valve or damper must run now to bring the measured value to the setpoint. Below 0: close.",
  PIDA: () => "Moves its output to bring the measured value to the setpoint. output to bring the measured value to the setpoint.",
};
Object.assign(TEXT, { "Op&&": TEXT.AND, "Op||": TEXT.OR, SHR: TEXT.SHB, SHI: TEXT.SHB, DELR: TEXT.DELB, DELI: TEXT.DELB });
Object.assign(TEXT, { XOR: TEXT["Op^^"], "Op:?": TEXT["Op?:"], OpW: TEXT.OpR, OpB: TEXT.OpR, PIDP: TEXT.PIDA });
for (const sign of ["+", "-", "*", "/", "%", "&", "|", "^", "<<", ">>", "=", "!=", "<", ">", "<=", ">="])
  TEXT[`Op${sign}`] = () => `First input ${sign} second input.`;

/** `&` or `|` directly on a letter: the numbers are joined bit by bit, not the conditions. */
const BITWISE = /(?:^|[(&|])([A-Za-z])(?=[&|])|[&|]([A-Za-z])(?=$|[)&|])/g;

/**
 * @param {object} program from `readPrograms`
 * @param {object} sim from `createSimulator`
 * @param {number|string} item block id, or the name of a script variable
 * @returns {{label: string, kind: string, digital: boolean, value: number|string|undefined, text: string,
 *   hint: string, line?: number, sources: {item: number|string, pin: string}[]}}
 *   `value` is a text when it is the reason why there is none
 */
export function explain(program, sim, item) {
  return program.kind === "Script" ? variable(program, sim, item) : block(program, sim, item);
}

function block(program, sim, id) {
  const b = program.diagram.get(id);
  const formula = /^XP/.test(b.type) ? b.param.replace(/@/g, " ").trim() : "";
  let letters = [];
  try {
    if (formula) letters = compileFormula(formula).letters;
  } catch {
    // the value of the block already says that the formula is not understood
  }
  const sources = b.inputs.map((item, pin) => ({ item, pin: formula ? letters[pin] : (PINS[b.type]?.[pin] ?? "") }));
  const settings = b.type === "ALARM" ? delaysOf(b) : b.param.split(",");
  let text = TEXT[b.type]?.(settings) ?? "This block is not supported yet.";
  if (formula) text = formula;
  else if (b.constants) text = `${text} (${b.constants})`;
  else if (b.type.startsWith("PV")) text = b.name ? "A setting that can be changed in the program." : "A fixed value.";
  else if (SYSTEM.has(b.type)) text = "Given by the system. 0 in this simulation until you set another value.";
  else if (INPUTS.has(b.type))
    text = program.inputs.find((i) => i.name.toLowerCase() === b.name.toLowerCase())?.point || "Not bound to a point.";
  const numbers = [...formula.replace(/\s/g, "").matchAll(BITWISE)]
    .map((m) => m[1] || m[2])
    .filter((letter) => {
      const source = program.diagram.get(b.inputs[letters.findIndex((l) => l.toLowerCase() === letter.toLowerCase())]);
      return source && !isDigital(source);
    });
  return {
    label: b.name || `${blockTitle(b)} ${id}`,
    kind: blockTitle(b),
    digital: isDigital(b),
    value: sim.block(id),
    text,
    hint: numbers.length
      ? `Please check: & and | join ${[...new Set(numbers)].join(" and ")} as whole numbers, bit by bit. To test both values, compare each one first, for example (A<20)|(B<20).`
      : "",
    sources: sources.filter((s) => s.item !== undefined),
  };
}

const listText = (list) => `${list.length} values: ${list.slice(0, 8).join(", ")}${list.length > 8 ? ", …" : ""}`;

function variable(program, sim, name) {
  const same = (x) => x.name.toLowerCase() === name.toLowerCase();
  const role = ["inputs", "outputs", "settings"].find((r) => program[r].some(same));
  const entry = role && program[role].find(same);
  const now = sim.variables().find(same);
  const from = sim.setBy(name);
  const read = role === "outputs" ? sim.read(name) : null;
  const kind = { inputs: "Input", outputs: "Output", settings: "Setting" }[role] || (now ? "Variable" : "Clock");
  let text = "Time of the program.";
  const lines = program.code.split(/\r\n?|\n/);
  if (from) text = lines[from.line - 1].replace(/'.*$/, "").trim();
  else if (role === "inputs" || role === "settings") text = entry.point || "Not bound to a point.";
  else if (now) text = "Not set yet: it still has its start value.";
  return {
    label: entry?.name || now?.name || name,
    kind,
    digital: Boolean(entry?.digital),
    value: read ? (read.reason ?? read.value) : Array.isArray(now?.value) ? listText(now.value) : (now?.value ?? undefined),
    text,
    hint: "",
    line: from?.line,
    sources: [...new Map((from?.used || []).map(([n]) => [n.toLowerCase(), { item: n, pin: "" }])).values()],
  };
}
