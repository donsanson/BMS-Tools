// What a program does, in short (unit 20): its purpose from its own comment, what it
// reads and writes, each step (line) of a script with where it goes and when, and
// what makes it depend on time, in plain words ("A is On and B is Off", "adds 1 to Count").
// Built from the program only; it explains, it does not judge.
import { parseScript } from "./script-parser.js";
import { CLOCK } from "./script-simulator.js";
import { delaysOf } from "./memory.js";

const MOST_LENGTH = 600;
const CLOCK_BLOCKS = { SECOND: "second", MINUTE: "minute", HOUR: "hour", WDAY: "weekday", DATE: "day of the month", MONTH: "month" };
const MEMORY_BLOCKS = new Map([
  ["SR", "remembers its state"],
  ["SHB", "holds the value it took last"],
  ["SHR", "holds the value it took last"],
  ["ACCUM", "keeps a running total"],
  ["INTEG", "keeps a running total"],
  ["RT", "counts the running time"],
  ["RAMP", "limits how fast the value changes"],
  ["HYST", "keeps its state between two limits"],
  ["PULSE", "gives a pulse of a set time"],
  ["SHI", "holds the value it took last"],
  ["FILT", "follows its input slowly"],
  ["AHYST", "holds its value between two limits"],
  ["NCYC", "counts the cycles"],
  ["OSC", "goes On and Off by itself"],
  ["SEQ", "turns stages on one after the other"],
]);
const cut = (text) => (text.length > MOST_LENGTH ? `${text.slice(0, MOST_LENGTH - 1)}…` : text);
const key = (name) => name.toLowerCase();
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * @typedef {{purpose: string, summary: string, reads: string[], writes: string[], steps: {name: string, text: string}[],
 *   timing: string[], functions: string[]}} Outline
 * @param {object} program from `readPrograms`
 * @returns {Outline} steps: one per script line (label); empty for a diagram
 */
export function outlineOf(program) {
  const outline = {
    purpose: "",
    summary: "",
    reads: [...program.inputs, ...program.settings].map((p) => p.name),
    writes: program.outputs.map((p) => p.name),
    steps: [],
    timing: [],
    functions: [],
  };
  if (program.kind === "Script") scriptOutline(program, outline);
  else if (program.diagram) diagramOutline(program, outline);
  const head = `Reads ${list(outline.reads) || "nothing"}, and sets ${list(outline.writes) || "nothing"}`;
  outline.summary = cut(
    program.kind === "Script"
      ? outline.flow?.length
        ? `${head}. Steps: ${outline.flow.join("; ")}.`
        : `${head}, every cycle.`
      : `${head}, through ${program.diagram?.size ?? 0} blocks.`,
  );
  delete outline.flow;
  return outline;
}

/** The text after "Description :" in the head comment, else the first comment that is not a rule. */
function purposeOf(code) {
  const comments = (code || "")
    .split(/\r\n?|\n/)
    .map((l) => /^\s*'(.*)$/.exec(l)?.[1].trim())
    .filter((c) => c && !/^[=*\-_ ]+$/.test(c));
  const described = comments.map((c) => /^description\s*:\s*(.+)$/i.exec(c)?.[1]).find(Boolean);
  return (described ?? comments[0] ?? "").replace(/^\(+|\)+$/g, "").trim();
}

function scriptOutline(program, outline) {
  let script;
  try {
    script = parseScript(program.code);
  } catch {
    return;
  }
  outline.purpose = purposeOf(program.code);
  outline.flow = [];
  for (const l of script.lines) {
    const parts = [];
    describe(l.body, parts);
    if (l.label && !leaves(l.body)) parts.push("otherwise stays here and runs again next cycle");
    outline.steps.push({ name: l.label || "Every cycle", text: cut(parts.map((p) => `${capital(p)}.`).join(" ")) });
    const targets = new Set();
    walk([l], (node) => node.kind === "goto" && targets.add(node.label));
    if (l.label && targets.size) outline.flow.push(`${l.label} goes to ${list([...targets], "or")}`);
  }
  const timing = new Set();
  walk(script.lines, (node, label) => {
    if (node.kind === "wait") timing.add(`Wait ${node.text} s in ${label || "the program"}`);
    if (node.op && ["=", "<>", "<", ">", "<=", ">="].includes(node.op))
      for (const [side, other] of [
        [node.a, node.b],
        [node.b, node.a],
      ])
        if (side?.op === "name" && key(side.name) === "ts" && other?.op === "number")
          timing.add(`TS (time in the step) compared with ${other.value} s`);
  });
  const own = new Set(script.declared.map((d) => key(d.name)));
  const words = new Set();
  walk(
    script.lines,
    (node) =>
      node.op === "name" &&
      !own.has(key(node.name)) &&
      (key(node.name) in CLOCK || key(node.name) === "date") &&
      words.add(capital(key(node.name))),
  );
  if (words.size) timing.add(`Reads the clock: ${[...words].join(", ")}`);
  outline.timing = [...timing];
  outline.functions = script.functions.map((name) => {
    const code = program.functions?.get(key(name));
    const what = code === undefined ? "not in the backup" : purposeOf(code);
    return what ? `${name}: ${what}` : name;
  });
}

/** Phrases for the statements of a body; the statements under a condition are grouped after "when C:". */
function describe(body, parts) {
  for (const s of body) {
    if (s.kind === "set") parts.push(setText(s));
    else if (s.kind === "goto") parts.push(`goes to ${s.label}`);
    else if (s.kind === "wait") parts.push(`waits ${s.text} s`);
    else if (s.kind === "return") parts.push("returns");
    else if (s.kind === "for") parts.push(`repeats for ${s.name}: ${inner(s.body)}`);
    else if (s.kind === "if") {
      s.branches.forEach((b, i) => parts.push(`${i ? "else when" : "when"} ${say(b.when)}: ${inner(b.body)}`));
      if (s.otherwise.length) parts.push(`otherwise: ${inner(s.otherwise)}`);
    }
  }
}

/** "adds 1 to Count" for Count = Count + 1, else "sets X to …". */
function setText(s) {
  const [name] = s.names;
  const v = s.value;
  if (!s.at && s.names.length === 1 && (v?.op === "+" || v?.op === "-") && v.a?.op === "name" && key(v.a.name) === key(name))
    return v.op === "+" ? `adds ${textOf(v.b)} to ${name}` : `takes ${textOf(v.b)} from ${name}`;
  return `sets ${s.names.join(", ")}${s.at ? "[…]" : ""} to ${s.text}`;
}

const SAY = { ">": "is above", "<": "is below", ">=": "is at least", "<=": "is at most", "=": "is", "<>": "is not" };

/** A condition in plain words. */
function say(n) {
  if (!n || typeof n !== "object") return "";
  if (n.op === "and" || n.op === "or") {
    const terms = flatten(n, n.op);
    const on = terms.filter((t) => t.op === "name" || (t.op === "truth" && t.a?.op === "name")).map((t) => (t.a ?? t).name);
    const off = terms.filter((t) => t.op === "not" && t.a?.op === "name").map((t) => t.a.name);
    const rest = terms.filter(
      (t) => !(t.op === "name" || (t.op === "truth" && t.a?.op === "name") || (t.op === "not" && t.a?.op === "name")),
    );
    const wrap = (t) => (t.op === "and" || t.op === "or" ? `(${say(t)})` : say(t));
    if (n.op === "or") {
      const parts = [];
      if (on.length > 1) parts.push(`any of ${list(on, "or")} is On`);
      else if (on.length) parts.push(`${on[0]} is On`);
      for (const name of off) parts.push(`${name} is Off`);
      return [...parts, ...rest.map(wrap)].join(" or ");
    }
    const group = (names, state) =>
      names.length === 1 ? `${names[0]} is ${state}` : `${list(names)} are ${names.length > 2 ? "all " : ""}${state}`;
    return [...(on.length ? [group(on, "On")] : []), ...(off.length ? [group(off, "Off")] : []), ...rest.map(wrap)].join(" and ");
  }
  if (n.op === "name") return `${n.name} is On`;
  if (n.op === "truth") return n.a?.op === "name" ? `${n.a.name} is On` : `${textOf(n.a)} is On`;
  if (n.op === "not") return n.a?.op === "name" ? `${n.a.name} is Off` : `not (${say(n.a)})`;
  if (n.op in SAY) {
    const ts = (x) => x?.op === "name" && key(x.name) === "ts";
    if (ts(n.a) && n.b?.op === "number") return `the time in this step ${SAY[n.op]} ${n.b.value} s`;
    return `${textOf(n.a)} ${SAY[n.op]} ${textOf(n.b)}`;
  }
  return `${textOf(n)} is not 0`;
}

function flatten(n, op) {
  return n.op === op ? [...flatten(n.a, op), ...flatten(n.b, op)] : [n];
}

/** An expression written back as text. */
function textOf(n) {
  if (!n || typeof n !== "object") return "";
  if (n.op === "number") return String(n.value);
  if (n.op === "name") return n.name;
  if (n.op === "index") return `${n.name}[${textOf(n.at)}]`;
  if (n.op === "call") return `${n.name}(${n.args.map(textOf).join(", ")})`;
  if (n.op === "negative") return `-${textOf(n.a)}`;
  if (n.op === "truth") return textOf(n.a);
  if (n.op === "not" || n.op === "and" || n.op === "or" || n.op in SAY) return say(n);
  const side = (x) => (x && x.b !== undefined && x.op !== n.op ? `(${textOf(x)})` : textOf(x));
  return `${side(n.a)} ${n.op} ${side(n.b)}`;
}

/** "A, B and C" (or "A, B or C"). */
function list(names, word = "and") {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`;
}

const inner = (body) => {
  const parts = [];
  describe(body, parts);
  return parts.join(", ") || "nothing";
};

/** True when the statements always end in a Goto (or Return): the line does not run again by itself. */
function leaves(body) {
  const last = body.at(-1);
  if (!last) return false;
  if (last.kind === "goto" || last.kind === "return") return true;
  if (last.kind === "if") return last.otherwise.length > 0 && last.branches.every((b) => leaves(b.body)) && leaves(last.otherwise);
  return false;
}

/** Calls `visit(node, label)` for every statement and expression of the script lines. */
function walk(lines, visit) {
  const go = (node, label) => {
    if (Array.isArray(node)) node.forEach((n) => go(n, label));
    else if (node && typeof node === "object") {
      visit(node, label);
      for (const v of Object.values(node)) if (typeof v === "object") go(v, label);
    }
  };
  for (const l of lines) go(l.body, l.label);
}

function diagramOutline(program, outline) {
  outline.purpose = (program.notes || [])
    .map((n) => (typeof n === "string" ? n : n.text))
    .filter(Boolean)
    .join(" ")
    .trim();
  for (const b of program.diagram.values()) {
    const delays = delaysOf(b);
    if (delays) {
      const [on, off] = delays;
      outline.timing.push(`Block ${b.id} waits ${on || 0} s before turning On and ${off || 0} s before turning Off`);
    } else if (MEMORY_BLOCKS.has(b.type)) outline.timing.push(`Block ${b.id} ${MEMORY_BLOCKS.get(b.type)}`);
    else if (b.type in CLOCK_BLOCKS) outline.timing.push(`Block ${b.id} reads the clock's ${CLOCK_BLOCKS[b.type]}`);
  }
}
