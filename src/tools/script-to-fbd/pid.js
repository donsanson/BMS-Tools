// A program whose PID function call becomes a PIDA block (option): the logic around the PID must equal the
// script, and the PIDA must follow the script's PID closely enough.
import { analyse, inferKinds } from "./analyse.js";
import { COND, E, NOT, TRUE, evaluate, fold, num, parseExpression, readsOf, provenEqual, substitute, variable } from "./expr.js";
import { buildDiagram, buildGraph, createBlock, isInputBlock, placed, reachable } from "./graph.js";
import { PID_OUTPUT, PidSkip } from "./pidlift.js";
import { Random, fixed, fmtnum, repr, round } from "./python.js";
import { DiagramModel, ScriptModel, testSettled } from "./selftest.js";

const uses = (e, x) => readsOf(e).has(x);
const at = (name, e) => new Map([[name, e]]);

function reads(statements, x) {
  return statements.some(
    (st) =>
      (st.kind === "assign" && uses(st.expr, x)) ||
      (st.kind === "if" && (st.branches.some((b) => uses(b.cond, x) || reads(b.body, x)) || (st.els && reads(st.els, x)))),
  );
}

/** @returns {{P, kinds, diagram, differences}} like the other forms (see convert.js); throws PidSkip */
export function convertPid({ info, spec }, original, ids) {
  const PID = variable(PID_OUTPUT);
  const exact = analyse(info, "exact");
  const exactKinds = inferKinds(exact);
  const P = analyse(info, "simple");
  const kinds = inferKinds(P);
  // 1. the logic around the PID, with the PID's result as a free input
  const around = testSettled(exact, exactKinds, buildDiagram(P, kinds, ids));
  if (around.length) {
    const d = around[0];
    throw new PidSkip(`logic around the PID differs from the script ((${d.at}, '${d.name}', ${repr(d.script)}, ${repr(d.diagram)}))`);
  }
  const users = P.written.filter((k) => uses(P.vals.get(k), PID));
  if (users.length !== 1) throw new PidSkip("the PID result is used by more than one value");
  const [out] = users;
  const e = P.vals.get(out);
  let [enable, on, off] = [TRUE, e, null];
  if (e.op === "cond" && uses(e.a[1], PID) !== uses(e.a[2], PID))
    [enable, on, off] = uses(e.a[1], PID) ? [e.a[0], e.a[1], e.a[2]] : [NOT(e.a[0]), e.a[2], e.a[1]];
  if (off && !provenEqual(fold(substitute(on, at(PID_OUTPUT, num(0)))), off))
    throw new PidSkip("when the PID is not running the output is not its minimum value");
  const scale = fold(substitute(on, at(PID_OUTPUT, num(1))));
  if (scale.op !== "num" || scale.a[0] <= 0 || !provenEqual(on, E("*", scale, PID)))
    throw new PidSkip("the PID result is used inside a formula (only PID or PID*constant supported)");
  const [K] = scale.a;
  if ([...readsOf(enable)].some((r) => r.op === "var" && exact.decls.get(r.a[0])?.role !== "in"))
    throw new PidSkip("the PID enable condition depends on internal values");

  // 2. in which share of the scans the script runs the PID (its Goto loop)
  const random = new Random(5);
  const pidStates = new Set(exact.states.flatMap((s, i) => (reads(s.statements, PID) ? [i] : [])));
  const inputs = [...exact.decls].filter(([, d]) => d.role === "in" || d.role === "pub").map(([k]) => k);
  const draw = (keys) =>
    new Map(keys.map((k) => [k, exactKinds.get(k) === "bool" ? +(random.random() < 0.5) : round(random.uniform(-5, 30), 2)]));
  const enabled = (values) => evaluate(enable, (k) => values.get(k) ?? 0) !== 0;
  const shares = [];
  for (let i = 0; i < 400 && shares.length < 5; i++) {
    const values = draw(inputs);
    if (!enabled(values)) continue;
    const script = new ScriptModel(exact);
    let n = 0;
    for (let t = 0; t < 80; t++) {
      if (t >= 20 && pidStates.has(script.state)) n++;
      script.scan(values, t);
    }
    shares.push(n / 60);
  }
  if (!shares.length || Math.max(...shares) - Math.min(...shares) > 1e-9 || shares[0] <= 0)
    throw new PidSkip("could not determine how often the script runs the PID");
  const [share] = shares;
  const direct = spec.dir === 1;
  const gain = (direct ? -1 : 1) * K * spec.kp;
  const ti = spec.kp / (spec.ki * share);
  const td = spec.kd ? spec.kd / (spec.kp * share) : 0;

  // 3. measured value and setpoint must come from inputs only
  const [measured, setpoint] = ["cv", "sp"].map((k) => {
    const x = parseExpression(spec[k], spec.line);
    for (const r of readsOf(x))
      if (r.op !== "var" || exact.decls.get(r.a[0])?.role !== "in")
        throw new PidSkip(`PID ${k.toUpperCase()} "${spec[k]}" is not a program input`);
    return x;
  });

  // 4. the diagram, with the PIDA block in the place of the PID's result
  for (const [k, name, v] of [
    ["pid1mv", "PID1MV", measured],
    ["pid1sp", "PID1SP", setpoint],
    ["pid1mode", "PID1Mode", fold(COND(enable, num(1), num(3)))],
  ]) {
    P.decls.set(k, { name, role: "out", kind: "num" });
    P.written = [...P.written, k];
    P.vals.set(k, v);
    kinds.set(k, "num");
  }
  P.vals.set(out, PID);
  const g = buildGraph(P, kinds, ids);
  const { ins, outs } = g;
  const result = ins.get(PID_OUTPUT);
  ins.delete(PID_OUTPUT);
  const passes = (b) => ["XPR", "XPI", "XPB"].includes(b.type) && b.params === "{A}" && b.inputs.length === 1;
  const behind = (b) => (passes(b) ? b.inputs[0] : b); // a block that only passes its input on
  const [mv, sp, mode] = ["pid1mv", "pid1sp", "pid1mode"].map((k) => {
    const b = behind(outs.get(k).inputs[0]);
    outs.delete(k);
    return b;
  });
  if (mode.type === "XPR") mode.type = "XPI";
  const pida = createBlock(ids, "PIDA", "", `(0,0,${fmtnum(K)},0)`, 6, 8);
  const setting = (name, v, note) => ({ ...createBlock(ids, "PVR", name, `(${fmtnum(round(v, 6))})`, 7), note });
  const settings = [
    setting("PID_Gain", gain, "PID gain (negative = direct action / cooling)"),
    setting("PID_Ti", ti, "Integral time (s)"),
    setting("PID_Td", td, "Derivative time (s)"),
    setting("PID_DeadZone", 0, "Dead zone"),
  ];
  // the start value on the first scan after switch-on is the script's (integral 0); later the PIDA's own output
  const modeBefore = createBlock(ids, "DELI", "", "(0)", 4, 1);
  modeBefore.inputs[0] = mode;
  const outBefore = createBlock(ids, "DELR", "", "(0)", 4, 1);
  outBefore.inputs[0] = pida;
  const error = direct ? "(A-B)" : "(B-A)";
  const [p, bias] = [K * spec.kp, K * spec.bias];
  const start = (p === 1 ? error : `${fmtnum(round(p, 6))}*${error}`) + (bias ? `+${fmtnum(round(bias, 6))}` : "");
  const startValue = createBlock(ids, "XPR", "", `{D=1?C:@${start}}`, 0, 4);
  startValue.inputs = [mv, sp, outBefore, modeBefore];
  pida.inputs = [mv, sp, mode, startValue, ...settings];
  for (const b of g.blocks) b.inputs = b.inputs.map((s) => (s === result || behind(s) === result ? pida : behind(s)));
  const keep = reachable(outs.values());
  const blocks = g.blocks.filter((b) => keep.has(b) && b !== result);
  blocks.splice(blocks.findLastIndex(isInputBlock) + 1, 0, ...settings, modeBefore, outBefore, startValue, pida);
  const texts = new Map(
    [...g.texts].filter(
      ([k]) => !["pid1mv", "pid1sp", "pid1out"].includes(k) && (!g.values.has(k) || keep.has(g.values.get(k)) || k === "pid1mode"),
    ),
  );
  texts.set(out, `PIDA output (0..${fmtnum(K)})`);
  if (!texts.has("pid1mode")) texts.set("pid1mode", "1");
  texts.set("PID1Start (TSg)", `D=1?C:${start}   [A=MV, B=SP, C=PIDA last scan, D=Mode last scan]`);
  const diagram = placed({ blocks, ins, outs, values: g.values, texts });

  // 5. PIDA against the script's PID: switched on and off, with a slowly moving measured value
  const [cvKeys, spKeys] = [measured, setpoint].map((x) => [...readsOf(x)].map((r) => r.a[0]));
  let base = null;
  for (let i = 0; i < 400 && !base; i++) {
    const values = draw(inputs.filter((k) => k !== PID_OUTPUT));
    if (enabled(values)) base = values;
  }
  if (!base) throw new Error("no inputs found that switch the PID on");
  const script = new ScriptModel(original);
  const model = new DiagramModel(blocks);
  const all = [];
  const startDifferences = [];
  const segments = new Map(); // between two times at a limit: the differences
  let segment = 0;
  let offIsZero = true;
  let t = 0;
  for (let phase = 0; phase < 6; phase++) {
    const running = phase % 3 !== 2;
    let stopped = null;
    let atStart = Infinity;
    segment++;
    for (let i = 0; i < 300; i++) {
      if (!running && !stopped)
        for (let n = 0; n < 200 && !stopped; n++) {
          const values = new Map();
          for (const k of base.keys()) {
            if (cvKeys.includes(k) || spKeys.includes(k)) values.set(k, base.get(k));
            else {
              const other = random.uniform(-5, 30);
              values.set(k, random.choice([0, 1, 0, other]));
            }
          }
          if (!enabled(values)) stopped = values;
        }
      const values = new Map(stopped ?? base);
      for (const k of spKeys) values.set(k, 20);
      for (const k of cvKeys) values.set(k, 20 + 1.5 * Math.sin(t / 40) + 0.3 * Math.sin(t / 7));
      script.scan(values, t);
      model.scan(new Map([...values].filter(([k]) => ins.has(k)).map(([k, v]) => [ins.get(k).name, v])), t);
      t++;
      const [s, d] = [script.values.get(out), model.out.get(outs.get(out))];
      const difference = Math.abs(d - s);
      if (running && i > 4) all.push(difference);
      if (phase % 3 === 0 && i >= 1 && i <= 6) atStart = Math.min(atStart, difference);
      if (phase % 3 === 0 && i === 6) startDifferences.push(atStart);
      if (!running) {
        if (i > 10 && difference > 1e-6) offIsZero = false; // the script needs a few scans to switch off
      } else if (!(s > 0 && s < K && d > 0 && d < K)) segment++;
      else if (i > 30) {
        if (!segments.has(segment)) segments.set(segment, []);
        segments.get(segment).push(d - s);
      }
    }
  }
  const spread = Math.max(0, ...[...segments.values()].filter((v) => v.length >= 20).map((v) => Math.max(...v) - Math.min(...v)));
  const worstStart = Math.max(0, ...startDifferences);
  P.pid = {
    spec,
    gain,
    ti,
    td,
    K,
    share,
    start,
    spread,
    mode: diagram.texts.get("pid1mode"),
    worst: Math.max(0, ...all),
    average: all.reduce((a, b) => a + b, 0) / all.length,
    worstStart,
    starts: startDifferences.length,
  };
  if (worstStart > 0.01 * K) throw new PidSkip(`PIDA start value differs from the script by ${fixed(worstStart, 2)}`);
  if (!offIsZero) throw new PidSkip("PIDA output is not 0 when the script turns the PID off");
  if (spread > 0.05 * K) throw new PidSkip(`PIDA response differs from the script PID by ${fixed(spread, 2)}`);
  P.form = "pid";
  return { P, kinds, diagram, differences: [] };
}
