// What a script does in one scan, as one expression per value it writes.
//
// The script is split into lines by its labels. Every scan runs the current line from its start; a Goto
// ends the scan and the next scan runs the other line; Wait N holds the line N seconds. The exact form
// keeps the line number in the diagram. The simple form lets a Goto run on in the same scan; it is only
// used when it proves equal to the script (see convert.js).
import {
  AND,
  COND,
  ConvertError,
  E,
  FALSE,
  NOT,
  OR,
  TRUE,
  call,
  describe,
  fold,
  isBinary,
  isExpr,
  num,
  readsOf,
  rebuilt,
  provenEqual,
  sampleEqual,
  sizeOf,
  substitute,
  variable,
} from "./expr.js";
import { isDeclaration, isName, parseProgram, splitArguments, withoutComment } from "./parse.js";
import { fmtnum, splitLines } from "./python.js";
import { expressionText } from "./menta.js";

/** The simple form is not possible for this script. */
export class NotSimple extends Error {}

export const SYSTEM_VARIABLES = new Set(["scan"]); // Scan = the program's cycle time

const MAX_WRITTEN_OUT = 20000;
/** Refuses a value that doubles with every line: as blocks it could not be read, and it would take minutes. */
function limited(v, line) {
  if (sizeOf(v) > MAX_WRITTEN_OUT) throw new ConvertError(line, "the logic up to this line grows too large for a diagram that can be read");
  return v;
}

/** The script functions of a run, parsed once. */
export function createLibrary(functions) {
  const parsed = new Map();
  return {
    functions,
    has: (name) => functions.has(name),
    get(name, line) {
      if (!parsed.has(name)) {
        let p;
        try {
          p = parseProgram(functions.get(name));
        } catch (ex) {
          if (ex instanceof ConvertError) throw new ConvertError(line, `user function ${name}(): ${ex.message}`);
          throw ex;
        }
        if (p.lines.length > 1 || p.lines[0].label) throw new ConvertError(line, `user function ${name}() uses labels - not supported`);
        const body = p.lines[0].statements;
        parsed.set(name, { decls: p.decls, body, args: p.args, writes: writtenIn(body) });
      }
      return parsed.get(name);
    },
  };
}

function writtenIn(statements, found = new Set()) {
  for (const st of statements) {
    if (st.kind === "assign") st.targets.forEach((t) => found.add(t));
    if (st.kind === "if") {
      st.branches.forEach((b) => writtenIn(b.body, found));
      if (st.els) writtenIn(st.els, found);
    }
  }
  return found;
}

/** Runs statements on expressions instead of values: a program, or a function put in its caller's place. */
class Run {
  constructor(scope, library, labels = new Map(), argCount = null, depth = 0) {
    Object.assign(this, { scope, library, labels, argCount, depth });
    this.runOn = false; // Goto continues in the same scan (simple form)
    this.states = null;
    this.visited = new Set();
  }

  /** The expression with the values known so far; writes: what called functions pass back. */
  value(e, env, line, writes) {
    if (e.op === "num") return e;
    if (e.op === "var") {
      const v = e.a[0];
      if (env.has(v)) return env.get(v);
      if (SYSTEM_VARIABLES.has(v)) return E("sys", v);
      if (!this.scope.has(v)) throw new ConvertError(line, `unknown name "${v}"`);
      return e;
    }
    if (e.op !== "call") return rebuilt(e, (x) => this.value(x, env, line, writes));
    const [name, raw] = e.a;
    if (name === "passed") {
      if (this.argCount === null) throw new ConvertError(line, "passed() used outside a function");
      const n = this.value(raw[0], env, line, writes);
      if (n.op !== "num") throw new ConvertError(line, "passed() needs a constant");
      return this.argCount >= n.a[0] ? TRUE : FALSE;
    }
    const args = raw.map((x) => this.value(x, env, line, writes));
    return this.library.has(name) ? this.inline(name, raw, args, line, writes) : call(name, args, line);
  }

  inline(name, raw, args, line, writes) {
    if (this.depth > 8) throw new ConvertError(line, `function nesting too deep at ${name}()`);
    const f = this.library.get(name, line);
    if (args.length > f.args.length) throw new ConvertError(line, `${name}() called with too many arguments`);
    const start = new Map(f.args.map((a, i) => [a, args[i] ?? FALSE]));
    for (const [k, d] of f.decls) if (d.role !== "arg" && !start.has(k)) start.set(k, FALSE);
    const { env, alive, ended } = new Run(f.decls, this.library, undefined, args.length, this.depth + 1).run(f.body, start, null);
    const leaves = [...ended, { cond: alive, env, tag: { value: FALSE } }].reverse();
    const chain = (get) => leaves.reduce((v, leaf) => (v === null ? get(leaf) : COND(leaf.cond, get(leaf), v)), null);
    const result = chain((leaf) => leaf.tag.value);
    // an argument the function writes is passed back to the variable of the caller
    f.args.slice(0, raw.length).forEach((a, i) => {
      const r = raw[i];
      if (f.writes.has(a) && r.op === "var" && this.scope.has(r.a[0]) && this.scope.get(r.a[0]).role !== "in")
        writes.set(
          r.a[0],
          chain((leaf) => leaf.env.get(a) ?? start.get(a)),
        );
    });
    return result;
  }

  /**
   * @returns {{env: Map, alive: object, ended: {cond, env, tag}[]}} the values at the end, the condition to
   * get there, and the ways it ended earlier (tag: the next line, or {value} of a Return)
   */
  run(statements, startEnv, state) {
    let env = new Map(startEnv);
    let alive = TRUE;
    const ended = [];
    const update = (writes) => writes.forEach((v, k) => env.set(k, v));
    for (const st of statements) {
      if (alive === FALSE) break;
      const writes = new Map();
      if (st.kind === "assign") {
        const v = limited(this.value(st.expr, env, st.line, writes), st.line);
        update(writes);
        for (const t of st.targets) {
          if (!this.scope.has(t)) throw new ConvertError(st.line, `variable "${t}" is written but not declared`);
          env.set(t, v);
        }
      } else if (st.kind === "return") {
        if (this.argCount === null) throw new ConvertError(st.line, "Return outside a function");
        const v = this.value(st.expr, env, st.line, writes);
        update(writes);
        ended.push({ cond: alive, env: new Map(env), tag: { value: v } });
        alive = FALSE;
      } else if (st.kind === "goto") {
        if (this.argCount !== null) throw new ConvertError(st.line, "Goto inside a function is not supported");
        if (!this.labels.has(st.target)) throw new ConvertError(st.line, `Goto to unknown label "${st.target}"`);
        const target = this.labels.get(st.target);
        if (this.runOn && !this.visited.has(target)) {
          this.visited.add(target);
          const r = this.run(this.states[target].statements, env, target);
          this.visited.delete(target);
          for (const e of r.ended) ended.push({ ...e, cond: AND(alive, e.cond) });
          ended.push({ cond: AND(alive, r.alive), env: r.env, tag: target });
        } else ended.push({ cond: alive, env: new Map(env), tag: target });
        alive = FALSE;
      } else if (st.kind === "gate") {
        // the line after a Wait: nothing happens until its timer is done
        ended.push({ cond: AND(alive, NOT(E("timer", state))), env: new Map(env), tag: state });
        alive = AND(alive, E("timer", state));
      } else if (st.kind === "if") {
        const conditions = st.branches.map((b) => this.value(b.cond, env, st.line, writes));
        update(writes);
        const guards = [];
        let taken = FALSE;
        for (const c of conditions) {
          guards.push(AND(NOT(taken), c));
          taken = OR(taken, c);
        }
        guards.push(NOT(taken));
        const ways = [];
        [...st.branches.map((b) => b.body), st.els || []].forEach((body, i) => {
          const guard = fold(guards[i]);
          if (guard === FALSE) return;
          const r = this.run(body, env, state);
          for (const e of r.ended) ended.push({ ...e, cond: AND(alive, AND(guard, e.cond)) });
          ways.push({ cond: AND(guard, r.alive), env: r.env });
        });
        const names = new Set([...env.keys(), ...ways.flatMap((w) => [...w.env.keys()])]);
        const before = env;
        env = new Map();
        for (const k of names) {
          const old = before.get(k) ?? variable(k);
          let v = null;
          for (const w of [...ways].reverse()) {
            const x = w.env.get(k) ?? old;
            v = v === null ? x : COND(w.cond, x, v);
          }
          env.set(k, limited(v ?? old, st.line));
        }
        alive = fold(
          AND(
            alive,
            ways.reduce((a, w) => OR(a, w.cond), FALSE),
          ),
        );
      }
    }
    return { env, alive, ended };
  }
}

function gotosIn(statements, found = new Set()) {
  for (const st of statements) {
    if (st.kind === "goto") found.add(st.target);
    if (st.kind === "if") {
      st.branches.forEach((b) => gotosIn(b.body, found));
      if (st.els) gotosIn(st.els, found);
    }
  }
  return found;
}

const leafValue = (leaves, get) => {
  let v = null;
  for (const leaf of [...leaves].reverse()) v = v === null ? get(leaf) : COND(leaf.cond, get(leaf), v);
  return v;
};

/** The variables any way through the script changes, sorted; refuses a written input. */
function changedIn(leaves, decls) {
  const written = new Set();
  for (const leaf of leaves) for (const [k, v] of leaf.env) if (v !== variable(k)) written.add(k);
  for (const k of written) {
    if (!decls.has(k)) throw new ConvertError(0, `variable "${k}" is written but not declared`);
    if (decls.get(k).role === "in") throw new ConvertError(0, `input "${decls.get(k).name}" is written by the script`);
  }
  return [...written].sort();
}

/**
 * @param {object} info  {code, vars, library}
 * @param {"exact"|"simple"} form
 * @returns {object} P: decls, states, written (sorted names), vals (Map name -> expression), next (the line
 *   for the next scan, exact form with several lines), timers (Map line -> seconds), init, consts, form
 */
export function analyse(info, form) {
  const { decls, lines } = parseProgram(info.code);
  const { library } = info;
  // the export's own types count above the declarations
  for (const [k, v] of info.vars) decls.set(k, { name: decls.get(k)?.name ?? v.name, role: v.role, kind: v.kind });
  const text = splitLines(info.code)
    .filter((l) => !isDeclaration(l.trim()))
    .map((l) => withoutComment(l).toLowerCase())
    .join("\n");
  const used = new Set(text.match(/[a-z_][\p{L}\p{N}_.]*/gu) || []);
  for (const [k, d] of decls)
    if ((d.kind === "datetime" || d.kind === "string") && used.has(k))
      throw new ConvertError(0, `${d.kind} variable "${d.name}" is used - not supported`);

  // a line is one state; a Wait splits it in two
  const states = [];
  const labels = new Map();
  for (const { label, statements } of lines) {
    const parts = [[]];
    const waits = [];
    for (const st of statements) {
      if (st.kind === "wait") {
        waits.push(st.secs);
        parts.push([]);
      } else parts[parts.length - 1].push(st);
    }
    const first = states.length;
    if (label) labels.set(label, first);
    parts.forEach((part, i) =>
      states.push({
        label: label || "main",
        statements: part,
        gate: i ? waits[i - 1] : null,
        lineStart: first,
        nextPart: i + 1 < parts.length ? first + i + 1 : null,
      }),
    );
  }
  const refuseInnerWait = (statements) => {
    for (const st of statements) {
      if (st.kind === "wait") throw new ConvertError(st.line, "Wait inside an If block is not supported");
      if (st.kind === "if") {
        st.branches.forEach((b) => refuseInnerWait(b.body));
        if (st.els) refuseInnerWait(st.els);
      }
    }
  };
  states.forEach((s) => refuseInnerWait(s.statements));
  const run = new Run(decls, library, labels);
  const targets = new Set(states.flatMap((s) => [...gotosIn(s.statements)]));
  const common = { decls, library, params: new Map(), publicNotes: [], inside: [], feedback: new Map() };
  if (form === "simple") return { ...common, ...simpleForm(run, decls, states, labels, targets) };

  const ways = states.map((s, i) => {
    const r = run.run(s.gate === null ? s.statements : [{ kind: "gate", line: 0 }, ...s.statements], new Map(), i);
    return [...r.ended, { cond: r.alive, env: r.env, tag: s.nextPart ?? s.lineStart }];
  });
  const written = changedIn(ways.flat(), decls);
  const byState = (list) => list.reduceRight((v, x, i) => (v === null ? x : COND(E("=", E("state"), num(i)), x, v)), null);
  const P = {
    ...common,
    form: "exact",
    states,
    written,
    vals: new Map(written.map((k) => [k, fold(byState(ways.map((w) => leafValue(w, (l) => l.env.get(k) ?? variable(k)))))])),
    next: states.length > 1 ? fold(byState(ways.map((w) => leafValue(w, (l) => num(l.tag))))) : null,
    timers: new Map(states.flatMap((s, i) => (s.gate === null ? [] : [[i, s.gate]]))),
    init: new Map(),
    consts: new Map(),
  };
  // a value the first line sets once and nothing changes later is a constant
  if (states.length > 1 && !targets.has(states[0].label))
    for (const st of states[0].statements) {
      if (st.kind !== "assign" || st.expr.op !== "num") continue;
      for (const k of st.targets) {
        if (!P.vals.has(k) || decls.get(k).role !== "local") continue;
        const constant = new Map([[k, st.expr]]);
        if (!provenEqual(substitute(P.vals.get(k), constant), st.expr)) continue;
        P.consts.set(decls.get(k).name, st.expr.a[0]);
        P.written = P.written.filter((x) => x !== k);
        P.vals.delete(k);
        for (const [x, v] of P.vals) P.vals.set(x, fold(substitute(v, constant)));
        if (P.next) P.next = fold(substitute(P.next, constant));
      }
    }
  return P;
}

function simpleForm(run, decls, states, labels, targets) {
  if (states.some((s) => s.gate !== null)) throw new NotSimple("Wait");
  const init = new Map();
  let first = 0;
  if (states.length > 1 && !targets.has(states[0].label)) {
    // the first line runs once: its constants are start values
    first = 1;
    let logic = false;
    for (const st of states[0].statements) {
      if (st.kind === "assign" && st.expr.op === "num") st.targets.forEach((t) => init.set(t, st.expr));
      else if (st.kind === "goto") {
        if (!labels.has(st.target)) throw new Error(`label "${st.target}" not found`);
        first = labels.get(st.target);
      } else logic = true;
    }
    if (logic) throw new NotSimple("Init line has logic");
  }
  run.runOn = true;
  run.states = states;
  const ways = new Map();
  const todo = [first];
  while (todo.length) {
    const i = todo.pop();
    if (ways.has(i)) continue;
    run.visited = new Set([i]);
    const r = run.run(states[i].statements, new Map(), i);
    const leaves = [...r.ended, { cond: r.alive, env: r.env, tag: i }];
    ways.set(i, leaves);
    for (const l of leaves) if (fold(l.cond) !== FALSE && !ways.has(l.tag)) todo.push(l.tag);
  }
  const written = changedIn([...ways.values()].flat(), decls);
  const order = [...ways.keys()].sort((a, b) => a - b);
  let vals = new Map();
  for (const k of written) {
    const [v, ...others] = order.map((i) => fold(leafValue(ways.get(i), (l) => l.env.get(k) ?? variable(k))));
    if (others.some((o) => !sampleEqual(v, o))) throw new NotSimple(`"${decls.get(k).name}" depends on the current line`);
    vals.set(k, v);
  }
  // every line alone, as the script runs them, must give the same values: then it does not matter which one runs
  const unproven = () => {
    run.runOn = false;
    const single = new Map();
    const lines = [first];
    while (lines.length) {
      const i = lines.pop();
      if (single.has(i)) continue;
      const r = run.run(states[i].statements, new Map(), i);
      single.set(i, [...r.ended, { cond: r.alive, env: r.env, tag: i }]);
      for (const l of single.get(i)) if (fold(l.cond) !== FALSE) lines.push(l.tag);
    }
    if (single.size === 1) return null;
    const differs = ([k, v]) => [...single.values()].some((w) => !provenEqual(fold(leafValue(w, (l) => l.env.get(k) ?? variable(k))), v));
    const found = [...merged].find(differs);
    return found ? decls.get(found[0]).name : null;
  };
  const merged = vals;
  const consts = new Map([...init].filter(([k]) => !written.includes(k) && (decls.get(k)?.role ?? "local") === "local"));
  vals = new Map([...vals].map(([k, v]) => [k, fold(substitute(v, consts))]));
  return {
    form: "simple",
    unproven,
    states: [
      {
        label: `${order.map((i) => states[i].label).join(" -> ")} (merged, Goto runs on in the same scan)`,
        gate: null,
        lineStart: 0,
        nextPart: null,
        statements: [],
      },
    ],
    written,
    vals,
    next: null,
    timers: new Map(),
    init: new Map([...init].filter(([k]) => written.includes(k)).map(([k, v]) => [k, v.a[0]])),
    consts: new Map([...consts].map(([k, v]) => [decls.get(k)?.name ?? k, v.a[0]])),
  };
}

const isKind = (k) => k === "bool" || k === "num";

/** On/off or number, for every variable: as declared, otherwise from what the script writes to it. */
export function inferKinds(P) {
  const kinds = new Map([...P.decls].map(([k, d]) => [k, isKind(d.kind) ? d.kind : null]));
  const fromValue = (k) => (isBinary(P.vals.get(k), new Map(kinds).set(k, "bool")) ? "bool" : "num");
  for (let i = 0; i < 5; i++) for (const k of P.written) if (!kinds.get(k)) kinds.set(k, fromValue(k));
  for (const [k, v] of kinds) if (v === null) kinds.set(k, "num");
  // a Numeric input the script only uses as on/off is a binary signal: it becomes a BI. `X = 1` is no such
  // use: it is false for 2 (the desktop converter 1.3.0 counts it as one)
  const uses = new Map(); // name -> Set of true (as on/off) and false
  const walk = (e, binary) => {
    if (e.op === "var") {
      if (!uses.has(e.a[0])) uses.set(e.a[0], new Set());
      uses.get(e.a[0]).add(binary);
    } else if (["and", "or", "not", "truth"].includes(e.op)) e.a.forEach((x) => walk(x, true));
    else if (e.op === "cond") {
      walk(e.a[0], true);
      walk(e.a[1], binary);
      walk(e.a[2], binary);
    } else if ((e.op === "=" || e.op === "<>") && e.a[1] === FALSE && e.a[0].op === "var") walk(e.a[0], true);
    else e.a.filter(isExpr).forEach((x) => walk(x, false));
  };
  for (const k of P.written) walk(P.vals.get(k), kinds.get(k) === "bool");
  if (P.next) walk(P.next, false);
  const flipped = [...P.decls].filter(([k, d]) => {
    const u = uses.get(k);
    return d.role === "in" && kinds.get(k) === "num" && u?.size === 1 && u.has(true);
  });
  if (flipped.length) {
    for (const [k] of flipped) kinds.set(k, "bool");
    for (const k of P.written) if (!isKind(P.decls.get(k).kind)) kinds.set(k, fromValue(k));
  }
  return kinds;
}

const OWN_STATUS = /status of (the )?object calling/i;

/**
 * Inputs a called function describes as its caller's own status ("Current status of object calling
 * function"): `Out = Band(..., StatIn)` passes Out's own value. The diagram keeps that value itself.
 * Decided from the function's description of the argument, not from names. Changes P.vals.
 * @returns {Map<string, string>} input -> output
 */
export function documentedFeedback(info, P, kinds) {
  const marked = new Map(); // function -> argument positions
  for (const [name, code] of info.library.functions)
    for (const [, n, note] of code.matchAll(/^\s*Arg\s+(\d+)\s+\w+\s*'(.*)$/gim))
      if (OWN_STATUS.test(note)) marked.set(name, (marked.get(name) || new Set()).add(Number(n)));
  const feedback = new Map();
  if (!marked.size) return feedback;
  for (const line of splitLines(info.code)) {
    const m = /^(?:set\s+)?([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/i.exec(withoutComment(line).trim());
    const positions = m && marked.get(m[2].toLowerCase());
    if (!positions) continue;
    const out = m[1].toLowerCase();
    const args = splitArguments(m[3]);
    for (const n of positions) {
      const arg = args[n - 1];
      if (!arg || !isName(arg)) continue;
      const k = arg.toLowerCase();
      if (
        P.decls.get(k)?.role === "in" &&
        P.decls.get(out)?.role === "out" &&
        P.written.includes(out) &&
        kinds.get(k) === "bool" &&
        kinds.get(out) === "bool"
      )
        feedback.set(k, out);
    }
  }
  if (feedback.size) {
    const own = new Map([...feedback].map(([k, out]) => [k, variable(out)]));
    for (const [k, v] of P.vals) P.vals.set(k, fold(substitute(v, own)));
  }
  return feedback;
}

/**
 * What each Public variable is, decided from how the script uses it. Changes P.
 *   first-start flag: always 1 after the first scan, left out
 *   setting: only depends on itself after the first scan, a tunable parameter (PVR)
 *   command: only read, an input
 *   state: written from other values, the program's own memory
 * @returns {Map<string, string>} Publics whose value the self-test feeds back from the script
 */
export function classifyPublics(P) {
  const publics = [...P.decls].filter(([, d]) => d.role === "pub").map(([k, d]) => [k, d.name]);
  const feedback = new Map();
  if (!publics.length) return feedback;
  const { vals } = P;
  const always1 = (k) => vals.has(k) && [0, 1].every((v) => fold(substitute(vals.get(k), new Map([[k, num(v)]]))) === TRUE);
  const flags = publics.filter(([k]) => always1(k)).map(([k]) => k);
  const steady = new Map(flags.map((k) => [k, TRUE]));
  const settings = new Map(); // name -> {start, value: how the script corrects it}
  const notes = [];
  for (const [k, name] of publics) {
    if (flags.includes(k)) {
      feedback.set(k, k);
      notes.push(() => `${name}: first-start flag (always 1 after the first scan) - not needed as a block`);
      continue;
    }
    if (!vals.has(k)) {
      notes.push(() => `${name}: only read by the script (operator command / value) - input`);
      continue;
    }
    feedback.set(k, k);
    const g = fold(substitute(vals.get(k), steady));
    const alone = [...readsOf(g)].every((r) => r === variable(k));
    if (flags.length && alone && sampleEqual(fold(substitute(g, new Map([[k, g]]))), g)) {
      const start = fold(substitute(vals.get(k), new Map([...flags.map((f) => [f, FALSE]), [k, FALSE]])));
      if (start.op === "num") {
        settings.set(k, { start: start.a[0], value: g });
        const kept = g === variable(k) ? "" : ` (the script's correction is kept: ${name} = ${plainText(g)})`;
        notes.push(() => `${name}: setting - tunable parameter, start value ${fmtnum(start.a[0])}${kept}`);
        continue;
      }
    }
    P.inside.push(name);
    notes.push(
      () =>
        `${name}: ` +
        ([...P.vals.values()].some((e) => readsOf(e).has(variable(k)))
          ? "memory of the program (needs its value from the previous scan) - internal block, kept through power loss, nothing to bind"
          : "intermediate value, recalculated every scan - part of the expressions, nothing to bind"),
    );
  }
  const known = new Map(steady);
  for (const [k, s] of settings) if (s.value !== variable(k)) known.set(k, s.value);
  P.vals = new Map([...vals].filter(([k]) => !flags.includes(k) && !settings.has(k)).map(([k, e]) => [k, fold(substitute(e, known))]));
  P.written = P.written.filter((k) => P.vals.has(k));
  for (const [k, name] of publics) {
    const role = flags.includes(k) ? "gone" : settings.has(k) ? "param" : vals.has(k) ? "local" : "in";
    P.decls.set(k, { name, role, kind: P.decls.get(k).kind });
  }
  P.params = new Map([...settings].map(([k, s]) => [k, s.start]));
  P.publicNotes = notes.map((n) => n());
  return feedback;
}

/** An expression for the report, with the variable names instead of input letters. */
export function plainText(e, kinds = new Map()) {
  const inputs = new Map();
  let text;
  try {
    text = expressionText(e, inputs, kinds);
  } catch {
    return describe(e);
  }
  for (const [atom, letter] of inputs)
    if (atom.op === "var") text = text.replace(new RegExp(`(?<![A-Za-z])${letter}(?![A-Za-z])`, "g"), () => atom.a[0]);
  return text;
}
