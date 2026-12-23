// A script PID function call replaced by Menta's PIDA block (an option). The function is recognised by its
// form (the EBO library's PIDLoop):
//   PIDfct(controlledVariable, setPoint, kP, kI, kD, bias, directionAction, initialError, integralValue, ...)
//   output = limit(kP*error + kI*integral + kD*change + bias, 0, 1)
import { fold, isExpr } from "./expr.js";
import { isName, parseProgram, splitArguments, withoutComment } from "./parse.js";
import { splitLines } from "./python.js";

export const PID_OUTPUT = "pid1out"; // stands for the function's result while the rest is converted
const PID_OUTPUT_NAME = "PID1Out";

/** This PID cannot become a PIDA block; the function is then converted like any other. */
export class PidSkip extends Error {}

function isPidFunction(code) {
  const c = code.replace(/'.*/g, "").toLowerCase();
  const args = c.match(/^\s*arg\s+\d+/gm) || [];
  return args.length >= 9 && c.includes("integral") && /maximum\s*\(\s*minimum\s*\(/.test(c) && c.includes("return");
}

const NUMBER = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i;

/** A number, or the one number a variable is ever given; null when it is not constant. */
function constantOf(info, name) {
  if (NUMBER.test(name)) return Number(name);
  const k = name.toLowerCase();
  const { decls, lines } = parseProgram(info.code);
  const isPublic = (info.vars.get(k) ?? decls.get(k))?.role === "pub";
  const values = new Set();
  const passedBack = (e) =>
    (e.op === "call" && info.library.has(e.a[0]) && writesArgument(info.library.get(e.a[0], 0), e.a[1])) ||
    e.a.flat().some((x) => isExpr(x) && passedBack(x));
  const writesArgument = (f, args) => args.some((x, i) => x.op === "var" && x.a[0] === k && f.writes.has(f.args[i]));
  const walk = (statements, always) => {
    for (const st of statements) {
      if (st.expr && passedBack(st.expr)) values.add(null);
      if (st.kind === "assign" && st.targets.includes(k)) {
        const v = fold(st.expr);
        // a Public that is not written in every scan can be changed from outside
        values.add(v.op === "num" && (always || !isPublic) ? v.a[0] : null);
      }
      if (st.kind === "if") {
        if (st.branches.some((b) => passedBack(b.cond))) values.add(null);
        st.branches.forEach((b) => walk(b.body, false));
        walk(st.els || [], false);
      }
    }
  };
  lines.forEach((l) => walk(l.statements, lines.length === 1));
  return values.size === 1 ? [...values][0] : null;
}

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (name) => new RegExp(`\\b${escaped(name)}\\b`, "i");

/** @returns {null | {info: object, spec: object}} the program with the call taken out, and the PID's settings */
export function liftPid(info) {
  const names = [...info.library.functions].filter(([, code]) => isPidFunction(code)).map(([n]) => n);
  if (!names.length) return null;
  const lines = splitLines(info.code);
  const calls = [];
  lines.forEach((l, i) => {
    for (const fn of names)
      for (const m of withoutComment(l).matchAll(new RegExp(`\\b${escaped(fn)}\\s*\\(`, "gi")))
        calls.push({ i, from: m.index, open: m.index + m[0].length, fn });
  });
  if (!calls.length) return null;
  if (calls.length > 1) throw new PidSkip("more than one PID function call");
  const { i, from, open, fn } = calls[0];
  const l = lines[i];
  let depth = 1;
  let end = open;
  for (; end < l.length && depth; end++) depth += (l[end] === "(") - (l[end] === ")");
  if (depth) throw new PidSkip("PID call spans several lines");
  const args = splitArguments(l.slice(open, end - 1));
  if (args.length < 9) throw new PidSkip("PID call with fewer than 9 arguments");
  const [cv, sp, kp, ki, kd, bias, dir, error, integral] = args;
  const spec = { fn, line: i + 1, cv, sp };
  for (const [k, text] of Object.entries({ kp, ki, kd, bias, dir })) {
    spec[k] = constantOf(info, text);
    if (spec[k] === null) throw new PidSkip(`PID argument ${k} = "${text}" is not a constant`);
  }
  if (spec.kp <= 0) throw new PidSkip("PID with kP <= 0 (no proportional part) is kept as script logic");
  if (spec.ki <= 0) throw new PidSkip("PID without integral part (kI = 0) is kept as script logic");
  // the PID's memory may only be set elsewhere, never read
  for (const v of [error, integral]) {
    if (!isName(v)) throw new PidSkip(`PID state argument "${v}" is not a variable`);
    lines.forEach((text, k) => {
      const body = withoutComment(text);
      if (k === i || !word(v).test(body) || /^\s*(numeric|datetime)\b/i.test(body)) return;
      const at = body.indexOf("=");
      const [left, right] = at < 0 ? ["", body] : [body.slice(0, at), body.slice(at + 1)];
      if (word(v).test(right) || !word(v).test(left))
        throw new PidSkip(`PID state variable ${v} is also used outside the PID call (line ${k + 1})`);
    });
  }
  const code = [...lines];
  code[i] = l.slice(0, from) + PID_OUTPUT_NAME + l.slice(end);
  const vars = new Map(info.vars).set(PID_OUTPUT, { name: PID_OUTPUT_NAME, role: "in", kind: "num" });
  return { info: { ...info, code: `Numeric Input ${PID_OUTPUT_NAME}\n${code.join("\n")}`, vars }, spec };
}

/** One step of the PIDA block (incremental); state keeps the last two errors. */
export function pidaStep(state, [mv, sp, mode, start, gain, ti, td, deadZone], interval, low, high) {
  const e = sp - mv;
  const e1 = state.e1 ?? e;
  const e2 = state.e2 ?? e;
  let out = start;
  if (Math.trunc(mode) === 1) {
    let change = gain * (e - e1 + (ti > 0 ? (interval / ti) * e : 0) + (td > 0 ? (td / interval) * (e - 2 * e1 + e2) : 0));
    if (Math.abs(e) < deadZone) change = 0;
    out = Math.min(Math.max(start + change, low), high);
  } else if (Math.trunc(mode) === 2) out = high;
  else if (Math.trunc(mode) === 3) out = low;
  state.e2 = e1;
  state.e1 = e;
  return out;
}
