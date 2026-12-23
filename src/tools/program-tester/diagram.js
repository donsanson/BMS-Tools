// Function Block diagram: the readable text (`AutFile`) that the Menta editor
// saves → blocks and their wires. Nothing is skipped silently: a line of the
// diagram that is not understood is an error.

import { SYSTEM } from "./points.js";

const COMMENT = /^#\d+\s+"[^"]*"\s+\[(-?\d+),(-?\d+)[^\]]*\].*?=\s*COMENT\s+(.*)$/;
// " @" after a type: the operator is drawn mirrored
const BLOCK = /^#(\d+)\s+"([^"]*)"\s+\[(-?\d+),(-?\d+)[^\]]*\].*?=\s*(\S+?)(?:\s+@)?\s*([({].*[)}])\s*$/;
const WIRE = /^>(\d+):(\d+) = (\{.*\})\s*$/;
// Page frames ("#0,11,5", "{108,65", "}"), the checksum (":50165") and empty lines.
const LOOSE = /^>0 = -?\d+,-?\d+,\w (\{.*\})\s*$/; // a line on the sheet that starts at no block
const FRAME = /^(#\d+,\d+,\d+|\{\d+,\d+|\}|:\d+|)\s*$/;
const CONSTANT = /^([^~\r\n]+)~([^~]*)~/gm;

const MACRO_INPUTS = new Set(["HFDI", "HFAI"]);
const MACRO_OUTPUTS = new Set(["HFDO", "HFAO"]);
const INSIDE = 1000; // block 3 in macro block 12 is block 12003 of the program

/**
 * @typedef {{id: number, name: string, type: string, param: string, constants?: string, x: number, y: number,
 *   inputs: number[], routes: number[][][]}} Block
 *   `inputs[pin]` = the block wired to that pin, `routes[pin]` = corner points [x, y] of that wire;
 *   `constants` = the named constants in its setting ("Wait = 4"), whose values `param` holds
 */

/** The blocks of the whole program, see `readSheet`. @returns {Map<number, Block>} */
export const readDiagram = (text, options) => readSheet(text, options).diagram;

/**
 * A macro block (`HFB`) is followed by a page of its own in brackets, whose blocks are numbered from 1 again.
 * It only groups blocks: in the program its blocks work as if they stood on the first page. Pin n of a macro is
 * the n-th input (or output) block on its page, in the order of the file (seen in the editor's simulation).
 * @param {string} text
 * @param {{saved?: (name: string) => number|null}} [options] `saved`: the value of a constant in the backup, if any
 * @returns {{diagram: Map<number, Block>, pages: {title: string, blocks: Map, notes: object[]}[]}} `diagram`: all
 *   blocks that calculate; `pages`: as drawn, the first page and then the page of every macro block
 */
export function readSheet(text, { saved = () => null } = {}) {
  const start = text.indexOf("[Aut]");
  const end = text.indexOf("[Const]");
  if (start < 0 || end < start) throw new Error("This is not a Function Block diagram.");
  const pages = [];
  const newPage = (title) => {
    const p = { title, blocks: new Map(), notes: [], wires: [] };
    pages.push(p);
    return p;
  };
  const withConstants = constantsOf(text.slice(end), saved);
  const open = [newPage("")]; // the pages around this line
  let macro = null; // a macro block whose page comes next
  for (const line of text.slice(start + 5, end).split(/\r?\n/)) {
    const page = open.at(-1);
    const bracket = line.trim();
    if (macro) {
      if (bracket !== "{") throw new Error(`The macro block "${macro.name}" has no page of its own.`);
      macro.page = newPage(macro.name || "Macro");
      open.push(macro.page);
      macro = null;
      continue;
    }
    if (bracket === "}" && open.length > 1) {
      open.pop();
      continue;
    }
    const note = COMMENT.exec(line);
    const b = !note && BLOCK.exec(line);
    const w = !b && WIRE.exec(line);
    if (note) page.notes.push(noteOf(note));
    else if (b) {
      const id = Number(b[1]);
      if (page.blocks.has(id)) throw new Error(`Block ${id} is there twice.`);
      // Op!! is the NOT of the operator blocks (checked against saved outputs of a real program).
      const type = b[5] === "Op!!" ? "NOT" : b[5];
      const block = {
        id,
        name: b[2],
        type,
        param: b[6].slice(1, -1),
        x: Number(b[3]),
        y: Number(b[4]),
        inputs: [],
        routes: [],
        outputs: [],
      };
      if (type === "HFB") macro = block;
      else Object.assign(block, withConstants(block));
      page.blocks.set(id, block);
    } else if (w) for (const to of wireEnds(w[3])) page.wires.push({ from: Number(w[1]), output: Number(w[2]), ...to });
    else if (LOOSE.test(line)) {
      if (wireEnds(LOOSE.exec(line)[1]).length) throw new Error(`A wire comes from no block: ${line.slice(0, 80)}`);
    } else if (!FRAME.test(line)) throw new Error(`Unknown line in the diagram: ${line.slice(0, 80)}`);
  }
  for (const page of pages) connect(page);
  return { diagram: joined(pages), pages: pages.map(({ title, blocks, notes }) => ({ title, blocks, notes: notes.filter(hasText) })) };
}

/** The wires of a page, at the pins they end on. */
function connect({ blocks, wires }) {
  for (const { from, output, to, pin, points } of wires) {
    for (const id of [from, to]) if (!blocks.has(id)) throw new Error(`A wire goes to block ${id}, which does not exist.`);
    const source = blocks.get(from);
    if (output && source.type !== "HFB") throw new Error(`Block ${from} has a second output; that is not supported.`);
    const { inputs, routes, outputs } = blocks.get(to);
    if (inputs[pin] !== undefined) throw new Error(`Input ${pin} of block ${to} has two wires.`);
    inputs[pin] = from;
    routes[pin] = points;
    outputs[pin] = output;
    source.outputCount = Math.max(source.outputCount || 1, output + 1);
  }
}

/** One program from all pages; every drawn block gets `shows`: the block of the program whose value it has. */
function joined(pages) {
  const owner = new Map(); // page of a macro -> [the macro block, the page it stands on]
  for (const page of pages) for (const b of page.blocks.values()) if (b.page) owner.set(b.page, [b, page]);
  const idOf = (page, b) => {
    const [macro, around] = owner.get(page) ?? [];
    return macro ? idOf(around, macro) * INSIDE + b.id : b.id;
  };
  const list = (page, types) => [...page.blocks.values()].filter((b) => types.has(b.type));
  /** The block that gives a value: through the inputs and outputs of macros. */
  const source = (page, id, output, seen = new Set()) => {
    const b = page.blocks.get(id);
    if (!b) return undefined;
    if (seen.has(`${idOf(page, b)}:${output}`)) throw new Error(`The wires of the macro block "${page.title}" run in a circle.`);
    seen.add(`${idOf(page, b)}:${output}`);
    if (b.type === "HFB") {
      const at = list(b.page, MACRO_OUTPUTS)[output];
      if (!at) throw new Error(`The macro block "${b.name}" has no output ${output + 1}.`);
      return source(b.page, at.id, 0, seen);
    }
    if (MACRO_OUTPUTS.has(b.type)) return source(page, b.inputs[0], b.outputs[0], seen);
    if (!MACRO_INPUTS.has(b.type)) return idOf(page, b);
    const [macro, around] = owner.get(page) ?? [];
    if (!macro) throw new Error(`Block ${id} (${b.type}) is an input of a macro block, but it is in none.`);
    const pin = list(page, MACRO_INPUTS).indexOf(b);
    return source(around, macro.inputs[pin], macro.outputs[pin], seen);
  };
  const diagram = new Map();
  for (const page of pages)
    for (const b of page.blocks.values()) {
      b.shows = b.type === "HFB" && !list(b.page, MACRO_OUTPUTS).length ? undefined : source(page, b.id, 0);
      if (b.type === "HFB") b.shownAt = Array.from({ length: b.outputCount || 0 }, (_, output) => source(page, b.id, output));
      if (b.type === "HFB" || MACRO_INPUTS.has(b.type) || MACRO_OUTPUTS.has(b.type)) continue;
      const { type, param, constants, x, y, routes } = b;
      const id = idOf(page, b);
      const name = b.name || (SYSTEM.has(type) ? `${type}_${id}` : ""); // a name to set its value by
      if (diagram.has(id)) throw new Error(`Block ${id} is there twice.`);
      const inputs = [];
      b.inputs.forEach((from, pin) => {
        const id = source(page, from, b.outputs[pin]);
        if (id !== undefined) inputs[pin] = id;
      });
      diagram.set(id, { id, name, type, param, x, y, inputs, routes, ...(constants && { constants }) });
    }
  return diagram;
}

/** @returns {(block: object) => {param: string, constants?: string}} the setting of a block with numbers for the named constants */
function constantsOf(text, saved) {
  const page = /^\[Const\]\s*\{([^]*?)^\}/m.exec(text)?.[1] ?? "";
  const values = new Map([...page.matchAll(CONSTANT)].map(([, name, value]) => [name.toLowerCase(), saved(name) ?? Number(value)]));
  if (!values.size) return () => ({});
  return ({ type, param }) => {
    if (
      !/^(XP|Op|PV|DELAY|TRIG|PULSE|HYST|RAMP|PID|SH|SR|DEL[BRI]|ACCUM|INTEG|RT|LIMIT|PRCNT|A?HYST|FILT|CURVE|VECTOR|POLY|SEQ|NCYC|OSC|ALARM)/.test(
        type,
      )
    )
      return {};
    const used = new Map();
    const isFormula = type.startsWith("XP");
    const quoted = param.indexOf("'"); // the texts of an alarm
    const texts = quoted < 0 ? "" : param.slice(quoted);
    const setting = quoted < 0 ? param : param.slice(0, quoted);
    const numbers = setting.replace(/(?<![\w.])[A-Za-z_]\w*/g, (word) => {
      const v = values.get(word.toLowerCase()); // capitals do not matter to the editor
      if (!Number.isFinite(v) || (isFormula && word.length === 1)) return word;
      used.set(word, v);
      return isFormula && v < 0 ? `(${v})` : String(v);
    });
    return used.size ? { param: numbers + texts, constants: [...used].map(([name, v]) => `${name} = ${v}`).join(", ") } : {};
  };
}

const noteOf = ([, x, y, body]) => ({ x: Number(x), y: Number(y), lines: noteLines(body) });
const hasText = (note) => note.lines.some(Boolean);

/** The notes in a diagram, of all its pages: [{x, y, lines}]. */
export const readNotes = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => COMMENT.exec(line))
    .filter(Boolean)
    .map(noteOf)
    .filter(hasText);

/** `{font,size,… :text@next line},0` → lines */
const noteLines = (body) =>
  body
    .replace(/^\{[^:]*:/, "")
    .replace(/\}(,\d+)?\s*$/, "")
    .split("@")
    .map((x) => x.trim());

/**
 * A wire is a tree: `{x,y;x,y{…branch…}{x,y;block,pin}}`; `x,y.` is an open end.
 * @returns {{to: number, pin: number, points: number[][]}[]} one entry per connected pin
 */
function wireEnds(text) {
  const ends = [];
  const part = /(-?\d+),(-?\d+)([;.{}])|[{}]/y;
  const branch = (start) => {
    const points = [...start];
    for (let m; (m = part.exec(text));) {
      if (m[0] === "}") return;
      if (m[0] === "{") branch(points);
      else if (m[3] === "}") {
        ends.push({ to: Number(m[1]), pin: Number(m[2]), points });
        return;
      } else {
        points.push([Number(m[1]), Number(m[2])]);
        if (m[3] === "{") branch(points);
      }
    }
    throw new Error(`A wire is not understood: ${text.slice(0, 80)}`);
  };
  part.lastIndex = 1;
  branch([]);
  return ends;
}
