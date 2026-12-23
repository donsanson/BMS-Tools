// The converter's own check while it chooses a form: the script and the diagram get the same random
// inputs and must give the same outputs. (crosscheck.js repeats this with independent simulators.)
import { SYSTEM_VARIABLES } from "./analyse.js";
import { FALSE, TRUE, call, evaluate, isExpr, temporary } from "./expr.js";
import { EXPRESSION_BLOCKS } from "./graph.js";
import { compileText } from "./menta.js";
import { pidaStep } from "./pidlift.js";
import { Random, round, toInt } from "./python.js";

const reader = (values) => (k) => {
  if (values.has(k)) return values.get(k);
  if (SYSTEM_VARIABLES.has(k)) return 1;
  throw new Error(`no value for ${k}`);
};

/** Runs a script line by line, one scan at a time. */
export class ScriptModel {
  constructor(P) {
    this.P = P;
    this.state = 0;
    this.since = 0; // when the current line started
    this.values = new Map([...P.decls.keys()].map((k) => [k, 0]));
    this.labels = new Map(P.states.map((s, i) => [s.label, s.lineStart === i ? i : null]).filter(([, i]) => i !== null));
    this.prepared = new Map(); // expression -> with built-in functions written out, or null when it calls the script's own
  }
  scan(inputs, now) {
    for (const [k, v] of inputs) this.values.set(k, v);
    const s = this.P.states[this.state];
    if (s.gate !== null && now - this.since < s.gate - 1e-9) return;
    const next = this.run(s.statements, this.values, null) ?? s.nextPart ?? s.lineStart;
    if (next !== this.state) this.since = now + 1; // a timer runs from the first scan of the new line
    this.state = next;
  }
  run(statements, values, argCount) {
    for (const st of statements) {
      if (st.kind === "assign") {
        const v = this.value(st.expr, values, argCount);
        for (const t of st.targets) values.set(t, v);
      } else if (st.kind === "return") return { value: this.value(st.expr, values, argCount) };
      else if (st.kind === "goto") return this.labels.get(st.target);
      else if (st.kind === "if") {
        const way = st.branches.find((b) => this.value(b.cond, values, argCount) !== 0);
        const r = this.run(way ? way.body : st.els || [], values, argCount);
        if (r !== undefined) return r;
      }
    }
    return undefined;
  }
  value(e, values, argCount) {
    if (!this.prepared.has(e)) this.prepared.set(e, this.callsOwn(e) ? null : this.withCalls(e));
    const ready = this.prepared.get(e) ?? this.withCalls(e, values, argCount);
    return evaluate(ready, reader(values));
  }
  callsOwn(e) {
    if (e.op !== "call") return e.a.some((x) => isExpr(x) && this.callsOwn(x));
    return e.a[0] === "passed" || this.P.library.has(e.a[0]) || e.a[1].some((x) => this.callsOwn(x));
  }
  /** The expression with every call replaced: the script's functions by their result, the others written out. */
  withCalls(e, values, argCount) {
    if (e.op !== "call") return temporary(e.op, ...e.a.map((x) => (isExpr(x) ? this.withCalls(x, values, argCount) : x)));
    const [name, raw] = e.a;
    if (name === "passed") return argCount !== null && argCount >= evaluate(raw[0], () => 0) ? TRUE : FALSE;
    const args = raw.map((x) => this.withCalls(x, values, argCount));
    if (!this.P.library.has(name)) return call(name, args, 0);
    return temporary("num", this.callFunction(name, raw, args, values));
  }
  callFunction(name, raw, args, values) {
    const f = this.P.library.get(name, 0);
    const read = reader(values);
    const own = new Map([...f.decls.keys()].map((k) => [k, 0]));
    f.args.forEach((a, i) => own.set(a, args[i] ? evaluate(args[i], read) : 0));
    const r = this.run(f.body, own, args.length);
    f.args.slice(0, raw.length).forEach((a, i) => {
      const v = raw[i].op === "var" ? raw[i].a[0] : null;
      if (v !== null && values.has(v) && (this.P.decls.get(v)?.role ?? "local") !== "in" && f.writes.has(a)) values.set(v, own.get(a));
    });
    return r && typeof r === "object" ? r.value : 0;
  }
}
const HOLDS = new Set(["DELB", "DELR", "DELI"]);

/** Runs a diagram, one cycle at a time. */
export class DiagramModel {
  constructor(blocks) {
    this.out = new Map(blocks.map((b) => [b, HOLDS.has(b.type) ? Number(b.params.slice(1, -1)) : 0]));
    this.holding = blocks.filter((b) => HOLDS.has(b.type));
    const order = [];
    const seen = new Set();
    const visit = (b) => {
      if (seen.has(b)) return;
      seen.add(b);
      if (!HOLDS.has(b.type)) b.inputs.forEach(visit);
      order.push(b);
    };
    blocks.forEach(visit);
    this.steps = order.filter((b) => !HOLDS.has(b.type)).map((b) => [b, this.step(b)]);
  }
  /** (inputs by name, now) => value */
  step(b) {
    const { out } = this;
    const input = (i) => out.get(b.inputs[i]);
    if (b.type === "BI" || b.type === "RI") return (inputs) => inputs.get(b.name) ?? 0;
    if (b.type === "TCYC") return () => 1; // a cycle of one second
    if (b.type === "BO" || b.type === "RO") return () => input(0);
    if (b.type === "PVR") {
      const v = Number(b.params.slice(1, -1));
      return () => v;
    }
    if (b.type === "PIDA") {
      const [interval, low, high] = b.params.slice(1, -1).split(",").map(Number);
      const state = {};
      return () =>
        pidaStep(
          state,
          b.inputs.map((s) => out.get(s)),
          interval > 0 ? interval : 1,
          low,
          high,
        );
    }
    if (b.type === "HYST") {
      const [on, off] = b.params.slice(1, -1).split(",").map(Number);
      let now = 0;
      return () => {
        const v = input(0);
        if (on > off ? v >= on : v <= on) now = 1;
        else if (on > off ? v <= off : v >= off) now = 0;
        return now;
      };
    }
    if (b.type === "DELAY") {
      let since = null;
      return (_, now) => {
        if (input(0) === 0) since = null;
        else since ??= now;
        return since !== null && now - since >= b.constant.value - 1e-9 ? 1 : 0;
      };
    }
    const text = b.params.slice(1, -1).replaceAll("@", "");
    const letters = [...new Set(text.match(/(?<![A-Za-z])[A-Za-z](?![A-Za-z(])/g) || [])].map((l) => l.toLowerCase()).sort();
    const calculate = compileText(text);
    const result = { XPB: (v) => (v !== 0 ? 1 : 0), XPI: toInt, XPR: (v) => v }[b.type];
    const values = {};
    return () => {
      letters.forEach((l, i) => (values[l] = input(i)));
      return result(calculate(values));
    };
  }
  scan(inputs, now) {
    for (const [b, step] of this.steps) this.out.set(b, step(inputs, now));
    const next = this.holding.map((b) => this.out.get(b.inputs[0]));
    this.holding.forEach((b, i) => this.out.set(b, next[i]));
  }
}

/** Values to test with: every constant of the diagram, a little below and above it, and random ones. */
function testValues(blocks, random) {
  const constants = new Set([0, 1]);
  for (const b of blocks)
    if (EXPRESSION_BLOCKS.has(b.type) || b.type === "HYST")
      for (const c of b.params.match(/(?<![A-Za-z])\d+\.?\d*/g) || []) constants.add(Number(c));
  const values = new Set();
  for (const c of constants) for (const d of [-0.05, 0, 0.05]) values.add(c + d);
  for (let i = 0; i < 6; i++) values.add(round(random.uniform(-1, 5), 2));
  return [...values].sort((a, b) => a - b);
}

const onOff = (v) => (v !== 0 ? 1 : 0);

function compare(P, kinds, script, diagram, outs, at) {
  for (const [k, b] of outs) {
    let [s, d] = [script.values.get(k), diagram.out.get(b)];
    if (kinds.get(k) === "bool") [s, d] = [onOff(s), onOff(d)];
    if (Math.abs(s - d) > 1e-6) return { at, name: P.decls.get(k).name, script: s, diagram: d };
  }
  return null;
}

const byBlock = (inputs, ins) => new Map([...inputs].filter(([k]) => ins.has(k)).map(([k, v]) => [ins.get(k).name, v]));

/** 3,000 scans, inputs changing at random. @returns the first differences {at, name, script, diagram} */
export function testExact(P, kinds, { blocks, ins, outs }) {
  const random = new Random(7);
  const script = new ScriptModel(P);
  const diagram = new DiagramModel(blocks);
  const values = testValues(blocks, random);
  const inputs = new Map([...ins.keys()].map((k) => [k, 0]));
  const differences = [];
  for (let t = 0; t < 3000 && differences.length <= 5; t++) {
    for (const k of ins.keys())
      if (random.random() < 0.15) inputs.set(k, kinds.get(k) === "bool" ? +(random.random() < 0.5) : random.choice(values));
    script.scan(inputs, t);
    diagram.scan(byBlock(inputs, ins), t);
    const d = compare(P, kinds, script, diagram, outs, t);
    if (d) differences.push(d);
  }
  return differences;
}

/**
 * 600 random input changes, each held until both sides settle. everyScan: outputs compared on every scan,
 * otherwise at the end of each change (PIDA only). feedback: inputs that carry a value of the script itself.
 */
export function testSettled(P, kinds, { blocks, ins, outs }, { feedback = new Map(), everyScan = false } = {}) {
  const random = new Random(11);
  const script = new ScriptModel(P);
  const diagram = new DiagramModel(blocks);
  const hold = Math.max(8, 3 * P.states.length + 4);
  const keys = [...P.decls].filter(([k, d]) => (d.role === "in" || d.role === "pub") && !feedback.has(k)).map(([k]) => k);
  const values = testValues(blocks, random);
  const inputs = new Map(keys.map((k) => [k, 0]));
  const differences = [];
  let t = 0;
  for (let change = 0; change < 600; change++) {
    for (const k of keys)
      if (random.random() < 0.5) inputs.set(k, kinds.get(k) === "bool" ? +(random.random() < 0.5) : random.choice(values));
    for (let i = 0; i < hold; i++) {
      for (const [k, of] of feedback) {
        const v = script.values.get(of) ?? 0;
        inputs.set(k, kinds.get(k) === "bool" ? onOff(v) : v);
      }
      script.scan(inputs, t);
      diagram.scan(byBlock(inputs, ins), t);
      t++;
      if (!everyScan && i < hold - 1) continue;
      const d = compare(P, kinds, script, diagram, outs, everyScan ? t - 1 : change);
      if (d && differences.push(d) > 3) return differences;
    }
  }
  return differences;
}
