// A Function Block program from a list of its blocks and wires, one line per block, as somebody writes it down from a
// drawing (unit 23). The list is checked first: the Menta editor would open most mistakes without a word.
import { compileFormula } from "../program-tester/formula.js";
import { NEXT_CYCLE } from "../program-tester/memory.js";
import { readAut } from "../program-tester/programs.js";
import { createSimulator, upstream } from "../program-tester/simulator.js";
import { CURVES } from "../program-tester/curves.js";
import { holdTimes } from "../program-tester/candidates.js";
import { INPUTS, OUTPUTS } from "../program-tester/points.js";
import { BLOCKS } from "./blocks.js";
import { claimName } from "./convert.js";
import { autText } from "./files.js";
import { createBlock, isInputBlock, isOutputBlock, placed, randomIds, reachable } from "./graph.js";
import { wrapExpression } from "./layout.js";
import { lettersOf } from "./menta.js";

const LONGEST_NAME = 27; // the longest in the real programs seen
const LONGEST_FORMULA = 499; // "less than 500 characters", knowledge base of Schneider Electric, article 376049
/** Blocks of the editor that are not written, and why. */
const LEFT_OUT = { OPT: "it learns over days, so its result cannot be checked" };
/** For older controllers; EBO has another block for it. */
const OLD = { DI: "BI", DO: "BO", AI: "RI", AO: "RO" };

const LINE = /^([^\s=]+)\s*=\s*([A-Za-z]\w*)\s*(?:\(([^()]*)\)|\{([^{}]*)\})?\s*(?:(?:<-|←)\s*(.*))?$/;
const POINT = /^[^\s=]+\s*=\s*(BI|RI|BO|RO|II|IO|PI|PO)\s*(\([^()]*\)\s*)?((<-|←).*)?$/im;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Whether a text file is a list of blocks, not a script: only a list has lines like `Fan = BO <- Run`. */
export const isBlockList = (text) => POINT.test(text.replace(/\r/g, "").replace(/[ \t]*#.*/g, ""));

const isNumber = (text) => /^[-+]?(\d+\.?\d*|\.\d+)$/.test(text);
const SETTING_RULES = {
  number: [() => true, "a number"],
  time: [(v) => v >= 0, "0 or more"],
  bit: [(v) => v === 0 || v === 1, "0 or 1"],
  "whole time": [(v) => Number.isInteger(v) && v >= 0 && v <= 32767, "a whole number, 0 to 32767"],
  stages: [(v) => Number.isInteger(v) && v >= 1 && v <= 16, "a whole number, 1 to 16"],
  priority: [(v) => Number.isInteger(v) && v >= 0 && v <= 9, "a whole number, 0 to 9"],
  whole: [(v) => Number.isInteger(v) && Math.abs(v) <= 32767, "a whole number up to 32767"],
  "mode 2": [(v) => [0, 1, 2].includes(v), "0, 1 or 2"],
  "mode 3": [(v) => [0, 1, 2, 3].includes(v), "0, 1, 2 or 3"],
};

/** The names of the first `count` settings: "Limit, x1, y1, x2, y2". */
function settingNames(type, count) {
  const { settings, rest = [], from = 1 } = BLOCKS[type];
  const more = Array.from(
    { length: Math.max(0, count - settings.length) },
    (_, i) => rest[i % rest.length] + (from + Math.floor(i / rest.length)),
  );
  return [...settings.map(([name]) => name), ...more];
}

/** What stands between the brackets of a block in the file. */
const bracketsOf = (l) => BLOCKS[l.type].params ?? l.params + (BLOCKS[l.type].suffix ?? "");

/** The setting of a block as text for the diagram; throws what is wrong with it. */
function settingsOf(type, text) {
  const { settings, start, rest } = BLOCKS[type];
  const names = settingNames(type, settings.length + (rest ? 2 * rest.length : 0)).join(", ") + (rest ? ", ..." : "");
  const given = (text ?? "").trim() ? text.split(",").map((x) => x.trim()) : [];
  if (!settings.length && !rest && given.length) throw new Error(`${type} has no settings.`);
  if (!given.length && start) return "0";
  if (rest ? given.length <= settings.length : given.length !== settings.length)
    throw new Error(`${type} needs its settings: ${type} (${names}).`);
  settings.forEach(([name, rule], i) => {
    const [isGood, wanted] = SETTING_RULES[rule];
    if (!isNumber(given[i]) || !isGood(Number(given[i])))
      throw new Error(`the setting ${name} of ${type} must be ${wanted}, not "${given[i]}".`);
  });
  const strange = given.slice(settings.length).find((x) => !isNumber(x.replace(/(?<=\d)[eE][-+]?\d+$/, "")));
  if (strange !== undefined) throw new Error(`"${strange}" in the settings of ${type} is not a number.`);
  const values = given.map(Number);
  if (type === "LIMIT" && values[0] > values[1]) throw new Error("MinValue of LIMIT must not be higher than MaxValue.");
  if (type === "VECTOR" && values[0] >= values[1]) throw new Error("Xmin of VECTOR must be lower than Xmax.");
  if (rest) CURVES[type].make(values); // says what is wrong with the points
  if (["HYST", "AHYST", "PRCNT"].includes(type) && values[0] === values[1]) throw new Error(`the two values of ${type} must differ.`);
  if (/^PID[AP]$/.test(type) && values[1] >= values[2]) throw new Error(`UMin of ${type} must be lower than UMax.`);
  return given.join(",");
}

/** A formula with the letters in lower case and the functions in capitals; throws what is wrong with it. */
function formulaOf(type, text) {
  if (!text?.trim()) throw new Error(`${type} needs a formula, like ${type} {A>20}.`);
  if (/\d[eE][-+\d]/.test(text)) throw new Error("write the numbers of a formula in full, not as 1e5.");
  const formula = text.replace(/\s/g, "").replace(/[A-Za-z]+/g, (word) => (word.length === 1 ? word.toLowerCase() : word.toUpperCase()));
  if (/[@"]/.test(formula)) throw new Error("a formula holds no @ or quotation mark.");
  if (formula.length > LONGEST_FORMULA) throw new Error("a formula must have less than 500 characters. Split it over two blocks.");
  compileFormula(formula);
  return formula;
}

/** The names behind the arrow, in the order of the pins: [{name, pin}]. */
function wiresOf(type, pins, text) {
  const given = (text ?? "").trim() ? text.split(",").map((x) => x.trim()) : [];
  const { byName, formula } = BLOCKS[type];
  const parts = given.map((x) => /^(?:([A-Za-z]\w*)\s*:\s*)?([^\s:]+)$/.exec(x) ?? [x]);
  const strange = parts.find((x) => x.length === 1);
  if (strange) throw new Error(`"${strange[0]}" is not the name of a block. Put commas between the inputs.`);
  if (parts.length !== pins.length) {
    const why = formula && pins.length ? ` (${pins.map((p) => p.name.toUpperCase()).join(", ")} in the formula)` : "";
    throw new Error(`${type} needs ${pins.length ? plural(pins.length, "input") : "no input"}${why}, and has ${parts.length}.`);
  }
  const named = parts.filter((x) => x[1]).length;
  if (byName && named < pins.length)
    throw new Error(`write the inputs of ${type} with their names: ${pins.map((p) => `${p.name}:...`).join(", ")}.`);
  if (!named) return parts.map((x, i) => ({ name: x[2], pin: pins[i] }));
  if (named < parts.length) throw new Error("give all inputs a pin name, or none.");
  const wires = [];
  for (const [, pinName, name] of parts) {
    const i = pins.findIndex((p) => p.name && p.name.toLowerCase() === pinName.toLowerCase());
    const has = pins.map((p) => p.name).filter(Boolean);
    if (i < 0)
      throw new Error(
        `${type} has no input "${pinName}"${has.length ? `, only ${has.join(", ")}` : ": write the inputs without pin names"}.`,
      );
    if (wires[i]) throw new Error(`the input "${pinName}" is there twice.`);
    wires[i] = { name, pin: pins[i] };
  }
  return wires;
}

/**
 * @returns {{title: string, about: string, lines: object[], mistakes: {line: number, text: string}[]}}
 *   a line is {line, name, type, params, wires: [{name, pin}]}
 */
function readList(text) {
  const list = { title: "", about: "", lines: [], mistakes: [] };
  text.split(/\r\n|\r|\n/).forEach((raw, i) => {
    const line = i + 1;
    const content = raw.replace(/#.*/, "").trim();
    const wrong = (message) => list.mistakes.push({ line, text: message[0].toUpperCase() + message.slice(1) });
    if (!content) return;
    const head = /^(program|about)\s*:\s*(.*)$/i.exec(content);
    if (head) {
      const key = head[1].toLowerCase() === "about" ? "about" : "title";
      if (list[key]) wrong(`only one "${head[1]}:" in a list. Use a file per program.`);
      list[key] ||= head[2];
      return;
    }
    const m = LINE.exec(content);
    if (!m) return wrong("this line is not like: Name = BLOCK (settings) <- inputs.");
    const [, name, word, setting, formula, sources] = m;
    const type = word.toUpperCase();
    const entry = { line, name, type, params: "", wires: [] };
    list.lines.push(entry);
    if (!/^\w+$/.test(name)) wrong(`the name "${name}" may hold only letters, digits and _.`);
    else if (name.length > LONGEST_NAME) wrong(`the name "${name}" is longer than ${LONGEST_NAME} characters.`);
    const b = BLOCKS[type];
    if (!b) {
      entry.unknown = true;
      if (OLD[type]) return wrong(`${type} is for older controllers. Use ${OLD[type]}.`);
      if (type in LEFT_OUT) return wrong(`this tool does not write the block ${type}: ${LEFT_OUT[type]}.`);
      return wrong(`the Menta editor has no block ${type}.`);
    }
    try {
      if (b.formula) {
        if (setting !== undefined) throw new Error(`write the formula of ${type} between { and }.`);
        entry.params = formulaOf(type, formula);
      } else {
        if (formula !== undefined) throw new Error(`write the settings of ${type} between ( and ).`);
        entry.params = settingsOf(type, setting);
      }
    } catch (e) {
      return wrong(e.message);
    }
    try {
      const pins = b.formula ? lettersOf(entry.params).map((letter) => ({ name: letter })) : b.pins;
      entry.wires = wiresOf(type, pins, sources);
    } catch (e) {
      wrong(e.message);
    }
  });
  return list;
}

/** What to do when a wire brings another type than its pin wants. The editor does not change it: a whole 1 becomes 1.4e-45. */
function mismatch(has, wants, name) {
  if (wants === "on/off") return `needs On/Off, and "${name}" is a number. Make it On/Off first, like XPB {A>0}`;
  if (wants === "whole")
    return `needs a whole number, and "${name}" is not one. Make it whole first, like XPI {${has === "on/off" ? "a?1:0" : "A"}}`;
  if (has === "whole")
    return `needs a number, and "${name}" is a whole number, which the editor does not change by itself. Put XPR {A} between them`;
  return `needs a number, and "${name}" is On/Off. Make it a number first, like XPR {a?1:0}`;
}

/** Finds every wire's source, and the mistakes that show only in the list as a whole. */
function connect({ lines, mistakes }) {
  const wrong = (l, text) => mistakes.push({ line: l.line, text });
  const byName = new Map();
  for (const l of lines) {
    const key = l.name.toLowerCase();
    if (byName.has(key)) wrong(l, `The name "${l.name}" is used in Line ${byName.get(key).line} already.`);
    else byName.set(key, l);
  }
  for (const l of lines) {
    for (const wire of l.wires) {
      const from = byName.get(wire.name.toLowerCase());
      if (!from) wrong(l, `There is no block "${wire.name}" in the list.`);
      else if (!from.unknown) {
        const has = BLOCKS[from.type].out?.type;
        const wants = wire.pin.type;
        wire.from = from;
        if (!has) wrong(l, `"${from.name}" is an output of the program and gives nothing to other blocks. Take what goes into it.`);
        else if (wants && has !== wants)
          wrong(l, `${wire.pin.name ? `Input ${wire.pin.name} of ${l.type}` : l.type} ${mismatch(has, wants, from.name)}.`);
      }
    }
  }
  if (!lines.some((l) => OUTPUTS.has(l.type))) mistakes.push({ line: 0, text: "The list has no output (BO, RO, IO or PO)." });
}

/** The names in a loop that no block with a memory breaks; empty when there is none. */
function loopIn(lines) {
  const state = new Map(); // 1: on the path, 2: done
  const path = [];
  const visit = (l) => {
    if (state.get(l) === 2 || l.type in NEXT_CYCLE) return null;
    if (state.get(l) === 1) return path.slice(path.indexOf(l)).map((x) => x.name);
    state.set(l, 1);
    path.push(l);
    for (const { from } of l.wires) {
      const loop = visit(from);
      if (loop) return loop;
    }
    path.pop();
    state.set(l, 2);
    return null;
  };
  for (const l of lines) {
    const loop = visit(l);
    if (loop) return loop;
  }
  return [];
}

/** The blocks of the diagram. */
function blocksOf(lines, ids) {
  const made = new Map();
  for (const l of lines) {
    const b = BLOCKS[l.type];
    made.set(l, createBlock(ids, l.type, l.name, `(${bracketsOf(l)})`, b.kind, l.wires.length));
  }
  for (const [l, block] of made) {
    block.inputs = l.wires.map((w) => made.get(w.from));
    if (!BLOCKS[l.type].formula) continue;
    // small letter = On/Off, capital = number, as engineers write it
    const capitals = new Set(l.wires.filter((w) => BLOCKS[w.from.type].out.type !== "on/off").map((w) => w.pin.name));
    const text = l.params.replace(/[A-Za-z]+/g, (word) => (capitals.has(word) ? word.toUpperCase() : word));
    block.params = `{${wrapExpression(text)}}`;
    block.meanings = l.wires.map((w) => w.from.name);
  }
  const blocks = [...made.values()];
  // the value of the cycle before stands before its user only when it runs back; else it is a step on the way
  for (const b of blocks) b.isStep = b.type.startsWith("DEL") && b.type !== "DELAY" && !reachable(b.inputs).has(b);
  return blocks;
}

/** A formula with the name of its input in the place of each letter. */
const spelledOut = (formula, sources) => {
  const letters = lettersOf(formula);
  return formula.replace(/[A-Za-z]+/g, (word) => (word.length === 1 ? `<${sources[letters.indexOf(word)]}>` : word)).replaceAll("@", "");
};

/** Whether the finished diagram, read back, has the blocks and wires of the list. */
function isAsListed(lines, program) {
  const { diagram } = program;
  const found = new Map([...diagram.values()].map((b) => [b.name.toLowerCase(), b]));
  return (
    found.size === lines.length &&
    lines.every((l) => {
      const b = found.get(l.name.toLowerCase());
      if (b?.type !== l.type || b.inputs.length !== l.wires.length) return false;
      const sources = b.inputs.map((id) => diagram.get(id)?.name);
      const wanted = l.wires.map((w) => w.from.name);
      if (BLOCKS[l.type].formula) return spelledOut(b.param, sources) === spelledOut(l.params, wanted);
      return b.param === bracketsOf(l) && sources.every((s, i) => s === wanted[i]);
    })
  );
}

const MOST_STEPS = 6_000_000; // blocks calculated in a try-out: a second or two
const SITUATIONS = 160; // each held long enough for the longest delay

/** What a run with changing inputs shows: values that cannot be calculated, SR blocks set and reset together, outputs that stay. */
function tryOut(lines, program) {
  // the numbers of the list are the limits where something happens
  const numbers = [...new Set(lines.flatMap((l) => (l.params.match(/\d+\.?\d*|\.\d+/g) ?? []).map(Number)))];
  const longest = Math.max(10, holdTimes(program).at(-1) / 2); // it gives twice the longest time of a block
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const sim = createSimulator(program, { start: new Date(2026, 0, 5) });
  const outputs = program.outputs.map((o) => ({ name: o.name, values: new Set(), reason: "" }));
  const byName = new Map([...program.diagram.values()].map((b) => [b.name, b]));
  const latches = [...byName.values()].filter((b) => b.type === "SR");
  const both = new Set();
  const values = Object.fromEntries(program.inputs.map((i) => [i.name, 0]));
  const change = (i) => {
    const near = numbers.length ? numbers[Math.floor(random() * numbers.length)] : 50;
    values[i.name] = i.digital ? Number(random() < 0.5) : near + [-1, -0.1, 0, 0.1, 1][Math.floor(random() * 5)];
  };
  const wanted = Math.max(5_000, SITUATIONS * longest * 2);
  const cycles = Math.min(wanted, Math.max(2_000, Math.floor(MOST_STEPS / lines.length)));
  let until = 3; // everything Off and 0 at first, to see the outputs at rest
  for (let cycle = 0; cycle < cycles; cycle++) {
    if (cycle >= until) {
      // often all inputs, else one of them; mostly for a short time
      if (random() < 0.4) program.inputs.forEach(change);
      else if (program.inputs.length) change(program.inputs[Math.floor(random() * program.inputs.length)]);
      until = cycle + 1 + Math.floor(random() < 0.5 ? random() * 5 : random() * longest * 3);
    }
    sim.force(values);
    sim.step();
    for (const o of outputs) {
      const r = sim.read(o.name);
      if ("reason" in r) o.reason ||= r.reason;
      else if (o.values.size < 2) o.values.add(r.value);
    }
    for (const b of latches) if (b.inputs.every((id) => typeof sim.block(id) === "number" && sim.block(id) !== 0)) both.add(b.name);
  }
  const waits = (o) => [...upstream(program.diagram, byName.get(o.name))].some((b) => ["WDAY", "DATE", "MONTH"].includes(b.type)); // days
  const still = outputs.filter((o) => !o.reason && o.values.size < 2 && !waits(o)).map((o) => o.name);
  return [
    ...outputs.filter((o) => o.reason).map((o) => `${o.name} has no value for some inputs (${o.reason}).`),
    ...[...both].map(
      (name) =>
        `${name}: both inputs of this SR block can be On together, and then it changes over in every cycle. Add "and not reset" to the set side.`,
    ),
    ...(still.length ? [`Never changed in a run with random inputs: ${still.join(", ")}. Check the logic before it.`] : []),
  ];
}

/** Blocks that need WorkStation: the editor alone cannot simulate them. */
const UNMEASURED = new Set(["II", "PI", "TSCHI", "ERROR", "RST"]);

const settingNote = (l) => {
  if (l.type.startsWith("PV")) return ` = ${l.params}`;
  if (!l.params) return "";
  const values = l.params.split(",");
  const names = settingNames(l.type, values.length);
  return ` (${values.map((v, i) => `${names[i]} ${v}`).join(", ")})`;
};

function reportOf({ name, file, about, lines, blocks, points }) {
  const of = (filter) => {
    const some = lines.filter(filter);
    return some.length ? some.map((l) => `  ${l.type}  ${l.name}${settingNote(l)}`) : ["  none"];
  };
  const isPoint = (l) => INPUTS.has(l.type) || OUTPUTS.has(l.type) || l.type.startsWith("PV");
  const notes = [
    ...lines
      .filter((l) => l.type === "ALARM")
      .map((l) => `${l.name}: this block shows only that the alarm is on. Make the alarm itself, with its text, in EBO.`),
    ...(lines.some((l) => l.type === "ENTH")
      ? ["ENTH calculates in °C and kJ/kg here. On a computer with US settings the editor makes it °F and BTU/lb."]
      : []),
  ];
  for (const l of lines)
    if (l.type === "PO")
      notes.push(`${l.name}: its value is 1 while it asks for a pulse. The I/O module makes the pulse; it can be longer than a cycle.`);
  const loose = [...new Set(lines.map((l) => l.type))].filter((type) => UNMEASURED.has(type));
  if (loose.length)
    notes.push(`${loose.join(", ")}: the editor opens it, but its simulation could not be measured. Test this part on the server first.`);
  const logic = lines.flatMap((l, i) => {
    if (isPoint(l) && !l.wires.length) return [];
    const b = blocks[i];
    if (BLOCKS[l.type].formula) {
      const legend = lettersOf(b.params).map((letter, k) => `${letter}=${b.inputs[k].name}`);
      return [`  ${l.name.padEnd(22)} = ${l.type} ${b.params.replaceAll("@", "")}${legend.length ? `   [${legend.join(", ")}]` : ""}`];
    }
    const wires = l.wires.map((w) => (w.pin.name ? `${w.pin.name}:${w.from.name}` : w.from.name)).join(", ");
    return [`  ${l.name.padEnd(22)} = ${l.type}${settingNote(l)}${wires ? ` <- ${wires}` : ""}`];
  });
  return [
    `function block report - ${name}`,
    "=".repeat(60),
    `source : ${file}, a list of blocks and wires`,
    ...(about ? [`about  : ${about}`] : []),
    "checksum: added by the Menta editor when you save the program (File > Save)",
    "",
    "INPUTS (bind manually in EBO):",
    ...of((l) => INPUTS.has(l.type)),
    "OUTPUTS (bind manually in EBO):",
    ...of((l) => OUTPUTS.has(l.type)),
    "SETTINGS (can be changed in WorkStation):",
    ...of((l) => l.type.startsWith("PV")),
    "",
    "LOGIC:",
    ...logic,
    "",
    "CHECKED: the diagram has exactly the blocks and wires of the list.",
    "NOT CHECKED: whether the list is what the drawing asks. A person must compare the picture with the drawing,",
    "and test the program in the Program Tester (it opens the .aut file).",
    ...(notes.length ? ["", "GOOD TO KNOW:", ...notes.map((n) => `  ${n}`)] : []),
    ...(points.length ? ["", "TO CHECK:", ...points.map((p) => `  ${p}`)] : []),
    "",
  ].join("\n");
}

/** Text that may stand in a note of the diagram. */
const noteText = (text) => text.replace(/[{}@"]/g, " ").trim();
const MOST_MISTAKES = 8; // in one message

/**
 * @param {{name: string, text: string}} file
 * @param {Set<string>} taken file names that are in use, see `claimName`
 * @param {{date?: Date, ids?: object, webby?: (diagram: object) => string[]}} [options] `webby`: says when a diagram is hard to read
 * @returns {object} a row as `convertAll` gives them
 */
export function listRow({ name: file, text }, taken, { date = new Date(), ids = randomIds, webby = () => [] } = {}) {
  const list = readList(text);
  const { lines, mistakes, about } = list;
  const name = list.title || file.replace(/(?<=.)\.[^.]*$/, "");
  const row = { name, file, status: "Refused", form: "from a list", details: "", files: [] };
  connect(list);
  const refuse = () => {
    const sorted = [...mistakes].sort((a, b) => a.line - b.line);
    const more = sorted.length - MOST_MISTAKES;
    const shown = sorted.slice(0, MOST_MISTAKES).map((m) => (m.line ? `Line ${m.line}: ${m.text}` : m.text));
    return { ...row, details: `${shown.join(" ")}${more > 0 ? ` And ${plural(more, "more mistake")}.` : ""}` };
  };
  if (mistakes.length) return refuse();
  const loop = loopIn(lines);
  if (loop.length) {
    const { line } = lines.find((l) => l.name === loop[0]);
    const text = `${loop.join(", ")} run in a loop in one cycle. Put a block in it that remembers, like DELB (On/Off) or DELR (number).`;
    mistakes.push({ line, text });
    return refuse();
  }
  ids.reset();
  const blocks = blocksOf(lines, ids);
  const used = reachable(blocks.filter(isOutputBlock));
  const unused = [];
  blocks.forEach((b, i) => {
    if (used.has(b)) return;
    if (isInputBlock(b)) unused.push(b.name);
    else mistakes.push({ line: lines[i].line, text: `"${b.name}" goes nowhere: no output depends on it.` });
  });
  if (mistakes.length) return refuse();

  const failed = (details) => ({ ...row, status: "Failed", details });
  let aut;
  let diagram;
  try {
    diagram = placed({ blocks, texts: new Map() });
    aut = autText(diagram, noteText(about || name), date, "Made from a list of blocks and wires");
  } catch (e) {
    return failed(e.message);
  }
  const base = claimName(name, taken);
  const program = readAut(`${base}.aut`, new TextEncoder().encode(aut));
  if (program.problem || !isAsListed(lines, program))
    return failed(`The finished diagram is not the same as the list${program.problem ? ` (${program.problem})` : ""}. No file is given.`);
  const points = [
    ...(unused.length ? [`${unused.join(", ")}: in the list, but not used.`] : []),
    ...tryOut(lines, program),
    ...webby(diagram),
  ];
  const wires = lines.reduce((sum, l) => sum + l.wires.length, 0);
  return {
    ...row,
    status: points.length ? "Check" : "Made",
    details: [
      `${plural(lines.length, "block")} and ${plural(wires, "wire")}, as in the list.`,
      ...points,
      "Compare the picture with your drawing, then test the .aut in the Program Tester.",
    ].join(" "),
    files: [
      { name: `${base}.aut`, text: aut },
      { name: `${base}_report.txt`, text: reportOf({ name, file, about, lines, blocks, points }) },
    ],
  };
}

const TYPE_NAME = { "on/off": "On/Off", number: "number", whole: "whole number" };

/** One line per block for the guide: how it is written, and what it does. */
function usageOf(type) {
  const { settings, rest, pins, out, about, formula, start: optional } = BLOCKS[type];
  const names = settingNames(type, settings.length + (rest ? 2 * rest.length : 0)).join(", ");
  const setting = formula ? " {formula}" : names ? ` (${names}${rest ? ", ..." : ""})` : "";
  const wires = formula
    ? " <- its letters in the order of the alphabet"
    : pins.length
      ? ` <- ${pins.map((p) => (p.name ? `${p.name}: ` : "") + TYPE_NAME[p.type]).join(", ")}`
      : "";
  return `# ${type}${setting}${wires}\n#     ${about}${optional ? "; the setting may be left out (0)" : ""}${out ? `. Gives: ${TYPE_NAME[out.type]}` : ""}`;
}

/** How to write a list, itself a list with an example: for a person or an AI assistant with a drawing. */
export const LIST_GUIDE = `# HOW TO WRITE A FUNCTION BLOCK PROGRAM AS A LIST
#
# One line per block:     Name = BLOCK (settings) <- inputs
# A formula block:        Name = XPB {formula} <- inputs
# Text after # is a note. The order of the lines does not matter.
#
# - Every block has a name of its own: letters, digits and _, at most ${LONGEST_NAME} characters.
# - Inputs are the names of other blocks, in the order given below, with commas between them.
#   Where a pin has a name it can be written first, in any order:  Run = SR <- s:Start, r:Stop
#   PIDA, PIDP and PIDI always need the names of their pins.
# - A formula reads its inputs as letters: A is the first, B the second.
#   Operators: + - * / % ** = != < > <= >= & (and) | (or) ! (not) ?: (choice), with brackets.
#   Functions: ABS INT SQRT LN LOG EXP SIN COS TAN ASIN ACOS ATAN.
#   Read a choice as: condition ? value when On : value when Off.
# - A wire does not change its value: On/Off, number and whole number are not mixed. Only formulas read all of them.
#   XPB {A>0} makes On/Off of a number, XPR {a?1:0} a number of On/Off, XPR {A} a number of a whole number.
# - A loop needs a block that remembers: DELB, DELR, SR and others.
# - Times are in seconds.
# - Use only the blocks below. If the drawing is not clear, ask: do not guess a value or a wire.
#
# THE BLOCKS
#
${Object.keys(BLOCKS).map(usageOf).join("\n")}
#
# EXAMPLE

Program: Example_Fan
About: Fan with a start delay and a run latch

Start_Request = BI
Fault         = BI
Room_Temp     = RI
Start_Limit   = PVR (24)

Warm          = XPB {A>B} <- Room_Temp, Start_Limit
Wanted        = XPB {a&b&!c} <- Start_Request, Warm, Fault
Start_Delay   = DELAY (30,0) <- Wanted
Stop          = XPB {!a|b} <- Start_Request, Fault
Set           = XPB {a&!b} <- Start_Delay, Stop
Run           = SR <- s:Set, r:Stop
Fan           = BO <- Run
`;
