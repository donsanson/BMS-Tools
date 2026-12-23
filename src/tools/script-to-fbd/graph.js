// The blocks of the diagram and their connections, from the expressions of analyse.js.
import { INPUTS, OUTPUTS } from "../program-tester/points.js";
import {
  AND,
  ConvertError,
  E,
  NOT,
  OR,
  fold,
  isBinary,
  isExpr,
  isLeaf,
  readsOf,
  rebuilt,
  simplifyInContext,
  sizeOf,
  variable,
} from "./expr.js";
import { latchOf, shortest } from "./boolmin.js";
import { plainText } from "./analyse.js";
import { findOverlap, layOut, wrapExpression } from "./layout.js";
import { expressionText, lettersOf } from "./menta.js";
import { fmtnum, maxBy, sortedBy } from "./python.js";

export const randomIds = {
  reset() {},
  /** as EBO writes them: capitals, the third group in lower case */
  guid: () =>
    crypto
      .randomUUID()
      .toUpperCase()
      .split("-")
      .map((g, i) => (i === 2 ? g.toLowerCase() : g))
      .join("-"),
  typeName() {
    const letters = "abcdefghijklmnopqrstuvwxyz234567";
    const some = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => letters[b % 32]).join("");
    return `udt.${some(26)}.${some(32)}`;
  },
};

let blockId = 0;
export const createBlock = (ids, type, name, params, kind, pins = 0) => ({
  id: blockId++,
  type,
  name,
  params,
  kind,
  guid: ids.guid(),
  inputs: new Array(pins).fill(null), // the block each pin reads
  x: 0,
  y: 0,
});

export const EXPRESSION_BLOCKS = new Set(["XPB", "XPR", "XPI"]);
export const isInputBlock = (b) => INPUTS.has(b.type);
export const isOutputBlock = (b) => OUTPUTS.has(b.type);

/** All variables an expression mentions, also as an argument of a function. */
function variablesOf(P) {
  const found = new Set();
  for (const e of [...P.vals.values(), ...(P.next ? [P.next] : [])]) for (const r of readsOf(e)) if (r.op === "var") found.add(r.a[0]);
  return found;
}

const replacePart = (e, part, by) => (e === part ? by : isLeaf(e) ? e : rebuilt(e, (x) => replacePart(x, part, by)));

/** The parts of an expression that are not a single value, outermost first. */
function partsOf(e, out = []) {
  if (isLeaf(e)) return out;
  out.push(e);
  for (const x of e.a) if (isExpr(x)) partsOf(x, out);
  return out;
}

const RISKY = new Set(["sqrt", "ln", "log", "exp", "asin", "acos"]);
/** Whether a part can be without a result for some values (a division by zero ...). */
const canFail = (e) =>
  ((e.op === "/" || e.op === "%") && !(e.a[1].op === "num" && e.a[1].a[0] !== 0)) ||
  (e.op === "^" && !(e.a[1].op === "num" && e.a[1].a[0] >= 0 && Number.isInteger(e.a[1].a[0]))) ||
  (e.op === "fn" && RISKY.has(e.a[0])) ||
  e.a.some((x) => isExpr(x) && canFail(x));

/** The parts that are calculated in every cycle: not those behind the condition of a `c ? x : y`. */
function alwaysCalculated(e, out = new Set()) {
  if (isLeaf(e)) return out;
  out.add(e);
  for (const x of e.op === "cond" ? [e.a[0]] : e.a) if (isExpr(x)) alwaysCalculated(x, out);
  return out;
}

/**
 * A latch that is exactly a HYST block of Menta: On from one limit of a value, Off from another. HYST acts at the
 * limit itself (>= and <=), without a delay, and starts Off (seen in the editor's simulation).
 * @returns {null | {value, on: number, off: number}}
 */
function hysteresisOf({ set, reset }) {
  const limit = (e) => {
    const not = e.op === "not";
    const { op, a } = not ? e.a[0] : e;
    const is = not ? { ">": "<=", "<": ">=" }[op] : { "<=": "<=", ">=": ">=" }[op];
    return is && a[0].op === "var" && a[1].op === "num" ? [is, a[0], a[1].a[0]] : [];
  };
  const [up, value, on] = limit(set);
  const [down, same, off] = limit(reset);
  if (!value || value !== same || up === down || (up === ">=" ? on <= off : on >= off)) return null;
  return { value, on, off };
}

const MAX_SIZE = 30; // keeps each Menta expression short

/** Shared parts, and parts of long expressions, become blocks of their own (T1, T2 ...). */
function shareParts(start) {
  const roots = new Map(start);
  const temps = [];
  // a block calculates in every cycle, so a part that can fail only leaves its condition when it is calculated anyway
  const mayMove = () => {
    const always = new Set([...roots.values(), ...temps].flatMap((e) => [...alwaysCalculated(e)]));
    return (x) => always.has(x) || !canFail(x);
  };
  for (;;) {
    const count = new Map();
    for (const e of [...roots.values(), ...temps])
      for (const x of partsOf(e).slice(1)) if (sizeOf(x) >= 4) count.set(x, (count.get(x) || 0) + 1);
    const allowed = mayMove();
    const shared = [...count].filter(([x, n]) => n >= 2 && allowed(x));
    if (!shared.length) break;
    const [best] = maxBy(shared, ([x, n]) => sizeOf(x) * (n - 1));
    const temp = E("tmp", temps.length);
    for (const [k, e] of roots) roots.set(k, replacePart(e, best, temp));
    temps.forEach((t, i) => (temps[i] = replacePart(t, best, temp)));
    temps.push(best);
  }
  const splitOne = () => {
    const all = [...[...roots].map(([k, e]) => [e, (x) => roots.set(k, x)]), ...temps.map((t, i) => [t, (x) => (temps[i] = x)])];
    const allowed = mayMove();
    for (const [e, set] of all) {
      if (sizeOf(e) <= MAX_SIZE) continue;
      const parts = partsOf(e)
        .slice(1)
        .filter((x) => sizeOf(x) >= 4 && allowed(x));
      if (!parts.length) continue;
      const short = parts.filter((x) => sizeOf(x) <= MAX_SIZE);
      const best = maxBy(short.length ? short : parts, sizeOf);
      set(replacePart(e, best, E("tmp", temps.length)));
      temps.push(best);
      return true;
    }
    return false;
  };
  while (splitOne());
  return { roots, temps };
}

/** What an input letter stands for, for the report. */
function inputName(atom, decls, block) {
  if (atom.op === "var") {
    const d = decls.get(atom.a[0]);
    return d.name + (d.role === "out" || d.role === "local" ? "(prev scan)" : "");
  }
  if (atom.op === "state") return block.name;
  if (atom.op === "timer") return `Wait-timer(state ${atom.a[0]})`;
  return atom.op === "sys" ? "Scan(cycle time, TCYC)" : block.name;
}

/**
 * @returns {{blocks: object[], ins: Map, outs: Map, values: Map, texts: Map}} ins, outs and values: script
 *   name -> block; texts: value -> its expression, for the report (or a function that gives it, see `placed`)
 */
export function buildGraph(P, kinds, ids) {
  const { decls } = P;
  const blocks = [];
  const add = (type, name, params, kind, pins = 0) => {
    const b = createBlock(ids, type, name, params, kind, pins);
    blocks.push(b);
    return b;
  };
  const names = new Set();
  const uniqueName = (text, taken = (n) => names.has(n)) => {
    let n = text.replace(/[^A-Za-z0-9_]/gu, "_").slice(0, 20); // Menta shows 20 characters
    const base = n;
    for (let i = 2; taken(n.toLowerCase()); i++) n = `${base.slice(0, 17)}_${i}`;
    names.add(n.toLowerCase());
    return n;
  };
  /** For what the script has no name for: never a name that the script uses, also not one that comes later. */
  const newName = (text) => uniqueName(text, (n) => names.has(n) || decls.has(n));
  const binary = (k) => kinds.get(k) === "bool";
  const role = (k) => decls.get(k).role;
  const byName = sortedBy([...decls], ([, d]) => d.name.toLowerCase());
  const read = variablesOf(P);
  const ins = new Map();
  for (const [k, d] of byName) {
    if (!read.has(k)) continue;
    if (d.role === "param") {
      const b = add("PVR", uniqueName(d.name), `(${fmtnum(P.params.get(k) ?? 0)})`, 7);
      b.note = "setting (from the script)";
      ins.set(k, b);
    } else if (d.role === "in" || d.role === "pub") {
      const name = d.role === "in" ? uniqueName(d.name) : newName(`${d.name}_In`);
      ins.set(
        k,
        binary(k)
          ? add("BI", name, "(4,,0,0,.5,0,,,0,0,100,0,0,0,0,0)", 1)
          : add("RI", name, "(0,3,,0,0.5,60,0,,0,0,100,0,0,0,0,0,40,0,)", 1),
      );
    }
  }

  // c1 ? 1 : (c2 ? 0 : previous) is a latch: set | !reset & <name>_Prev, one XPB fed back through a DELB.
  // Not a Menta SR block: that shows its result one cycle later than the script.
  const latches = new Map();
  const limits = new Map(); // the latches that are a HYST block
  const vals = new Map([...P.vals].map(([k, v]) => [k, simplifyInContext(v)]));
  for (const k of P.written) {
    if (!binary(k)) continue;
    const own = variable(k);
    const latch = role(k) === "pub" ? null : latchOf(vals.get(k), own, kinds);
    if (latch && !readsOf(latch.set).has(own) && !readsOf(latch.reset).has(own)) {
      const [set, reset] = [fold(latch.set), fold(latch.reset)];
      const h = P.init.get(k) ? null : hysteresisOf({ set, reset });
      if (h) {
        limits.set(k, h);
        vals.set(k, h.value);
        continue;
      }
      latches.set(k, { set, reset });
      vals.set(k, fold(shortest(OR(set, AND(NOT(reset), own)), kinds)));
    } else vals.set(k, fold(shortest(vals.get(k), kinds)));
  }
  const wanted = new Map(P.written.map((k) => [`value ${k}`, vals.get(k)]));
  if (P.next) wanted.set("next", P.next);
  const readBefore = new Set([...wanted.values()].flatMap((e) => [...readsOf(e)]));

  const values = new Map();
  for (const k of P.written) values.set(k, add(binary(k) ? "XPB" : "XPR", role(k) === "local" ? uniqueName(decls.get(k).name) : "", "", 0));
  const previous = new Map();
  for (const k of P.written) {
    if (!readBefore.has(variable(k)) || role(k) === "pub") continue;
    const name = newName(`${decls.get(k).name.slice(0, 15)}_Prev`);
    const b = add(binary(k) ? "DELB" : "DELR", name, `(${fmtnum(P.init.get(k) ?? 0)})`, 4, 1);
    b.inputs[0] = values.get(k);
    previous.set(k, b);
  }
  let nextLine = null;
  let line = null;
  if (P.next) {
    nextLine = add("XPI", "", "", 0);
    line = add("DELI", newName("Line"), "(0)", 4, 1);
    line.inputs[0] = nextLine;
  }
  const timers = new Map();
  for (const [state, secs] of P.timers) {
    const flag = add("XPB", "", `{A=${state}}`, 0, 1);
    flag.inputs[0] = line;
    const name = newName(P.timers.size === 1 ? "Wait_Time" : `Wait_Time${timers.size + 1}`);
    const t = add("DELAY", "", `(${name},0)`, 0, 1);
    t.inputs[0] = flag;
    t.constant = { name, value: secs };
    timers.set(state, t);
  }
  const { roots, temps } = shareParts(wanted);
  let tempKinds = temps.map(() => "bool");
  for (let i = 0; i <= temps.length; i++) {
    const known = new Map(kinds).set("__tmp", tempKinds);
    tempKinds = temps.map((t) => (isBinary(t, known) ? "bool" : "num"));
  }
  let number = 0;
  const tempBlocks = temps.map((_, i) => {
    do number++;
    while (decls.has(`t${number}`));
    return add(tempKinds[i] === "bool" ? "XPB" : "XPR", newName(`T${number}`), "", 0);
  });
  let cycleTime = null;
  const source = (atom) => {
    const [k] = atom.a;
    if (atom.op === "tmp") return tempBlocks[k];
    if (atom.op === "state") return line;
    if (atom.op === "timer") return timers.get(k);
    if (atom.op === "sys") return (cycleTime ??= add("TCYC", newName("CycleTime"), "()", 0));
    if (ins.has(k)) return ins.get(k);
    if (previous.has(k)) return previous.get(k);
    throw new ConvertError(0, `"${decls.get(k).name}" is read before it is ever written`);
  };
  const allKinds = new Map(kinds).set("__tmp", tempKinds);
  const fill = (b, e) => {
    const inputs = new Map();
    const text = expressionText(e, inputs, allKinds);
    b.params = `{${wrapExpression(text)}}`;
    const order = [...inputs]; // letters are given in alphabetical order
    b.inputs = order.map(([atom]) => source(atom));
    b.meanings = order.map(([atom]) => inputName(atom, decls, source(atom)));
    return () => {
      const legend = lettersOf(b.params).map((letter, i) => `${letter}=${b.meanings[i]}`);
      return b.params.slice(1, -1).replaceAll("@", "") + (legend.length ? `   [${legend.join(", ")}]` : "");
    };
  };
  const texts = new Map();
  temps.forEach((t, i) => texts.set(tempBlocks[i].name, fill(tempBlocks[i], t)));
  for (const k of P.written) {
    const h = limits.get(k);
    if (h) {
      const b = values.get(k);
      b.type = "HYST";
      b.params = `(${fmtnum(h.on)},${fmtnum(h.off)})`;
      b.inputs = [source(h.value)];
      const [on, off] = h.on > h.off ? [">=", "<="] : ["<=", ">="];
      texts.set(
        k,
        `HYST${b.params}: On when A${on}${fmtnum(h.on)}, Off when A${off}${fmtnum(h.off)}, else as it was   [A=${inputName(h.value, decls, source(h.value))}]`,
      );
      continue;
    }
    const text = fill(values.get(k), roots.get(`value ${k}`));
    const l = latches.get(k);
    texts.set(
      k,
      l
        ? () =>
            `latch (changes in the same scan as the script; set = ${plainText(l.set, kinds)}, reset = ${plainText(l.reset, kinds)}): ${text()}`
        : text,
    );
  }
  if (nextLine) texts.set("Line(next)", fill(nextLine, roots.get("next")));
  const outs = new Map();
  for (const [k, d] of byName) {
    if ((d.role !== "out" && d.role !== "pub") || !values.has(k)) continue;
    const b = add(binary(k) ? "BO" : "RO", uniqueName(d.name), "()", 1, 1);
    b.inputs[0] = values.get(k);
    outs.set(k, b);
  }
  return { blocks, ins, outs, values, texts };
}

/** Unnamed expression blocks with the same text and inputs are one block. */
function mergeEqual(blocks) {
  const replaced = new Map();
  for (;;) {
    const seen = new Map();
    const now = new Map();
    for (const b of blocks) {
      if (!EXPRESSION_BLOCKS.has(b.type) || b.name) continue;
      const key = `${b.type} ${b.params} ${b.inputs.map((s) => s.id).join()}`;
      if (seen.has(key)) now.set(b, seen.get(key));
      else seen.set(key, b);
    }
    if (!now.size)
      return (b) => {
        while (replaced.has(b)) b = replaced.get(b);
        return b;
      };
    for (const b of blocks) b.inputs = b.inputs.map((s) => now.get(s) ?? s);
    blocks = removeBlocks(blocks, (b) => now.has(b));
    now.forEach((by, b) => replaced.set(b, by));
  }
}
const removeBlocks = (blocks, drop) => {
  blocks.splice(0, blocks.length, ...blocks.filter((b) => !drop(b)));
  return blocks;
};

/** Everything an output depends on. */
export function reachable(outputs) {
  const found = new Set();
  const todo = [...outputs];
  while (todo.length) {
    const b = todo.pop();
    if (found.has(b)) continue;
    found.add(b);
    todo.push(...b.inputs.filter(Boolean));
  }
  return found;
}

/** Positions and wires; refuses a diagram with blocks on top of each other. */
export function placed(graph) {
  const layout = layOut(graph.blocks);
  const overlap = findOverlap(graph.blocks);
  if (overlap) throw new ConvertError(0, `layout error, overlapping blocks: ${overlap.map((b) => `${b.type} ${b.name}`).join(", ")}`);
  // the layout may have given a formula other letters
  const texts = new Map([...graph.texts].map(([k, text]) => [k, typeof text === "function" ? text() : text]));
  return { ...graph, ...layout, texts };
}

/** The finished diagram of a program. */
export function buildDiagram(P, kinds, ids) {
  const g = buildGraph(P, kinds, ids);
  const merged = mergeEqual(g.blocks);
  for (const [k, b] of g.values) g.values.set(k, merged(b));
  const used = reachable(g.blocks.filter(isOutputBlock));
  removeBlocks(g.blocks, (b) => !used.has(b) && !isInputBlock(b));
  for (const k of g.texts.keys()) if (g.values.has(k) && !g.blocks.includes(g.values.get(k))) g.texts.delete(k);
  return placed(g);
}
