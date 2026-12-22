// "Why has this output this value?" in plain words, for one block of a diagram
// or one variable of a script. The screen follows `sources` back to the inputs.
import { compileFormula } from "./formula.js";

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
  PIDA: "PID controller",
};
const PINS = {
  SR: ["Set", "Reset"],
  SHB: ["Value", "Take over"],
  SHR: ["Value", "Take over"],
  RT: ["Running", "Reset"],
  PIDA: ["Measured value", "Setpoint", "Mode", "Tracking", "Gain", "Integral time", "Derivative time", "Dead zone"],
};
const DIGITAL = new Set(["BI", "BO", "PVB", "XPB", "AND", "Op&&", "OR", "Op||", "Op^^", "NOT", "SR", "SHB", "DELB", "DELAY", "TRIG"]);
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
  TRIG: ([mode]) => `On for one cycle when the input ${TRIGGER[mode] || "changes"}.`,
  ACCUM: () => "Adds the input to its total every cycle. Shows the result one cycle later.",
  INTEG: () => "Adds up the input over time.",
  RT: ([unit]) => `Counts how long the input was On, in whole ${HOURS[unit] || "units"}.`,
  TCYC: () => "Length of one program cycle in seconds.",
  HOUR: () => "Hour of the clock, 0 to 23.",
  MINUTE: () => "Minute of the clock.",
  SECOND: () => "Second of the clock.",
  WDAY: () => "Day of the week, 1 = Monday.",
  PIDA: () => "Moves its output to bring the measured value to the setpoint.",
};
Object.assign(TEXT, { "Op&&": TEXT.AND, "Op||": TEXT.OR, SHR: TEXT.SHB, DELR: TEXT.DELB, DELI: TEXT.DELB });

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
  let text = TEXT[b.type]?.(b.param.split(",")) ?? "This block is not supported yet.";
  if (formula) text = formula;
  else if (b.type.startsWith("PV")) text = b.name ? "A setting that can be changed in the program." : "A fixed value.";
  else if (/^[BR]I$/.test(b.type))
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
