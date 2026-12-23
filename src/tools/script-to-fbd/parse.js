// Reads script exports (.xml, .txt) and the statements of a script.
import { base64ToText } from "../../core/util.js";
import { AND, ConvertError, E, FALSE, OR, TRUE, parseExpression } from "./expr.js";

const W = "[\\p{L}_][\\p{L}\\p{N}_]*";
const NAME = new RegExp(`^${W}$`, "u");
export const isName = (t) => NAME.test(t);

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const unescape = (s) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (ENTITIES[name] ?? all),
  );
const allMatches = (text, re) => [...text.matchAll(re)];

/** UTF-8, or UTF-16 with its mark. */
export function textOf(bytes) {
  const wide = { "255,254": "utf-16le", "254,255": "utf-16be" }[`${bytes[0]},${bytes[1]}`];
  return new TextDecoder(wide).decode(bytes);
}

/**
 * One export file: its script programs and script functions.
 * @returns {{programs: object[], functions: Map<string, string>}}
 */
export function loadFile(name, bytes) {
  const raw = textOf(bytes).replace(/\r\n?/g, "\n");
  const base = name.replace(/(?<=.)\.[^.]*$/, "");
  const programs = [];
  const functions = new Map();
  if (!raw.includes("<ObjectSet")) {
    if (/^\ufeff?\s*</.test(raw)) return { programs, functions }; // some other XML, not a script text
    if (/^\s*arg\s+\d+\s+\p{L}/imu.test(raw)) return { programs, functions: functions.set(base.toLowerCase(), raw) };
    programs.push({ name: base, descr: "", vars: new Map(), source: name, code: raw });
    return { programs, functions };
  }
  const at = raw.indexOf("<ExportedObjects>");
  const objects =
    at < 0 ? [] : allMatches(raw.slice(at), /<OI\b([^>]*)>([^]*?)(?=<OI\b|<\/OI>|$)/g).map((m) => ({ head: m[1], own: m[2] }));
  for (const [, head, body] of raw.matchAll(/<ObjectType\b(.*?)>(.*?)<\/ObjectType>/gs)) {
    const type = /Name\s*=\s*"([^"]+)"/.exec(head)?.[1].trim();
    const kind = /Base\s*=\s*"([^"]+)"/.exec(head)?.[1].trim();
    if (kind !== "script.Program" && kind !== "script.Function") continue;
    const code = /&lt;Code[^&]*&gt;(.*?)&lt;\/Code&gt;/s.exec(body) || /<Code[^>]*>(.*?)<\/Code>/s.exec(unescape(body));
    if (!code) continue;
    const text = base64ToText(unescape(code[1]).replace(/\s/g, ""));
    const uses = objects.filter((o) => o.head.includes(`TYPE="${type}"`));
    const names = (uses.length ? uses : [{ head: "", own: "" }]).map(({ head, own }) => ({
      name: unescape(/NAME="([^"]*)"/.exec(head)?.[1] ?? base),
      descr: unescape(/DESCR="([^"]*)"/.exec(head)?.[1] ?? ""),
      fallThru: /<PI Name="FlowType"[^>]*Value="(?!0")/.test(own),
    }));
    if (kind === "script.Function") {
      for (const n of names) functions.set(n.name.toLowerCase(), text);
      continue;
    }
    const vars = new Map();
    for (const [tab, role] of [
      ["InVarTab", "in"],
      ["OutVarTab", "out"],
      ["PublicVarTab", "pub"],
    ]) {
      const list = new RegExp(`<PropertyTab Name="${tab}">(.*?)</PropertyTab>`, "s").exec(body)?.[1] || "";
      for (const [, v, t] of list.matchAll(/<Variable Name="([^"]+)".*?<Type[^>]*Value="([^"]+)"/gs))
        vars.set(v.toLowerCase(), { name: v, role, kind: t.endsWith("Boolean") ? "bool" : "num" });
    }
    for (const n of names) programs.push({ ...n, vars, source: name, code: text });
  }
  return { programs, functions };
}

export const withoutComment = (line) => line.replace(/'.*$/, "");

const DECLARATION =
  /^(numeric|integer|real|boolean|datetime|string|function)(?![\p{L}\p{N}_])\s*(?:(input|output|public)(?![\p{L}\p{N}_]))?\s*(.*)$/iu;
export const isDeclaration = (line) => DECLARATION.test(line);
const ROLES = { input: "in", output: "out", public: "pub" };

const splitNames = (text) =>
  text
    .split(/,|\band\b/i)
    .map((x) => x.trim())
    .filter(Boolean);
const lowerNames = (text) => splitNames(text).map((x) => x.toLowerCase());

/** Text split at the commas outside brackets. */
export function splitArguments(text) {
  const out = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    depth += (ch === "(") - (ch === ")");
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/**
 * A script: declarations (Map lower name -> {name, role, kind}), lines [{label, statements}], and the
 * argument names of a function in their order.
 */
export function parseProgram(code) {
  const decls = new Map();
  const args = [];
  const body = [];
  code.split(/\r\n|\r|\n/).forEach((text, i) => {
    const n = i + 1;
    const l = withoutComment(text).trim();
    if (!l) return;
    const arg = new RegExp(`^arg\\s+(\\d+)\\s+(${W})`, "iu").exec(l);
    if (arg) {
      decls.set(arg[2].toLowerCase(), { name: arg[2], role: "arg", kind: null });
      args.push([Number(arg[1]), arg[2].toLowerCase()]);
      return;
    }
    const m = DECLARATION.exec(l);
    if (!m || (m[1].toLowerCase() === "function" && m[2])) {
      body.push([n, l]);
      return;
    }
    const type = m[1].toLowerCase();
    if (type === "function") return;
    if (type === "datetime" || type === "string") {
      for (const v of splitNames(m[3])) decls.set(v.toLowerCase(), { name: v, role: (m[2] || "local").toLowerCase(), kind: type });
      return;
    }
    for (const part of splitNames(m[3])) {
      const v = part.split("=")[0].trim();
      decls.set(v.toLowerCase(), { name: v, role: ROLES[m[2]?.toLowerCase()] || "local", kind: type === "boolean" ? "bool" : null });
    }
  });

  let current = { label: "", statements: [] };
  const lines = [current];
  let stack = [current.statements];
  const open = []; // If and Select Case blocks being filled
  const top = () => open[open.length - 1];
  const push = (st) => stack[stack.length - 1].push(st);
  const inIf = (n, what) => {
    if (!open.length || top().select) throw new ConvertError(n, `${what} without If`);
    return top();
  };
  for (const [n, l] of body) {
    const lower = l.toLowerCase();
    const label = new RegExp(`^(${W})\\s*:$`, "u").exec(l) || new RegExp(`^line\\s+(${W})$`, "iu").exec(l);
    if (label) {
      if (open.length) throw new ConvertError(n, "label inside an If block");
      current = { label: label[1].toLowerCase(), statements: [] };
      const last = lines[lines.length - 1];
      if (!last.statements.length && last.label === "") lines[lines.length - 1] = current;
      else lines.push(current);
      stack = [current.statements];
      continue;
    }
    let m = /^if\s+(.*?)\s+then\s*(.*)$/i.exec(l);
    if (m) {
      const st = { kind: "if", line: n, branches: [{ cond: parseExpression(m[1], n), body: [] }], els: null };
      const rest = m[2].trim();
      if (rest) {
        const parts = rest.split(/\s+else\s+/i);
        st.branches[0].body.push(...parseSimple(parts[0], n));
        if (parts.length > 1) st.els = parseSimple(parts[1], n);
        push(st);
        continue;
      }
      push(st);
      open.push(st);
      stack.push(st.branches[0].body);
      continue;
    }
    m = /^else\s*if\s+(.*?)\s+then$/i.exec(l);
    if (m) {
      const st = inIf(n, "Else If");
      if (st.els) throw new ConvertError(n, "Else If after Else");
      stack.pop();
      st.branches.push({ cond: parseExpression(m[1], n), body: [] });
      stack.push(st.branches[st.branches.length - 1].body);
      continue;
    }
    if (lower === "else") {
      const st = inIf(n, "Else");
      if (st.els) throw new ConvertError(n, "Else after Else");
      stack.pop();
      st.els = [];
      stack.push(st.els);
      continue;
    }
    if (lower === "endif" || lower === "end if") {
      inIf(n, "Endif");
      open.pop();
      stack.pop();
      continue;
    }
    // Select Case is the If / Else If chain it executes: the first Case that matches runs
    m = /^select\s+case\s+(.+)$/i.exec(l);
    if (m) {
      const st = { kind: "if", line: n, branches: [], els: null, select: parseExpression(m[1], n) };
      push(st);
      open.push(st);
      stack.push([]);
      continue;
    }
    m = /^case\s+(.+)$/i.exec(l);
    if (m && top()?.select) {
      const st = top();
      if (stack[stack.length - 1].length && !st.branches.length && st.els === null)
        throw new ConvertError(n, "statement before the first Case");
      stack.pop();
      if (/^else$/i.test(m[1].trim())) {
        st.els = [];
        stack.push(st.els);
        continue;
      }
      if (st.els !== null) throw new ConvertError(n, "Case after Case Else");
      st.branches.push({ cond: caseCondition(st.select, m[1], n), body: [] });
      stack.push(st.branches[st.branches.length - 1].body);
      continue;
    }
    if (/^end\s*select$/.test(lower)) {
      if (!top()?.select) throw new ConvertError(n, "End Select without Select Case");
      const st = open.pop();
      stack.pop();
      if (!st.branches.length) throw new ConvertError(st.line, "Select Case without any Case");
      continue;
    }
    parseSimple(l, n).forEach(push);
  }
  if (open.length) throw new ConvertError(top().line, "If without Endif");
  args.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
  return { decls, lines, args: args.map((a) => a[1]) };
}

/** Case a, b | Case a To b | Case Is > a, in any mix. */
function caseCondition(x, text, n) {
  let c = null;
  for (const part of splitArguments(text)) {
    const is = /^is\s*(<=|>=|<>|=|<|>)\s*(.+)$/i.exec(part);
    const to = /^(.+?)\s+to\s+(.+)$/i.exec(part);
    const t = is
      ? E(is[1], x, parseExpression(is[2], n))
      : to
        ? AND(E(">=", x, parseExpression(to[1], n)), E("<=", x, parseExpression(to[2], n)))
        : E("=", x, parseExpression(part, n));
    c = c === null ? t : OR(c, t);
  }
  if (c === null) throw new ConvertError(n, "empty Case");
  return c;
}

/** One statement on a line of its own. */
function parseSimple(l, n) {
  const assign = (targets, expr) => [{ kind: "assign", line: n, targets, expr }];
  let m = /^return(?:\s+|(?=\())(.*)$|^return$/i.exec(l);
  if (m) return [{ kind: "return", line: n, expr: (m[1] || "").trim() ? parseExpression(m[1], n) : FALSE }];
  m = new RegExp(`^go\\s*to\\s+(${W})$`, "iu").exec(l);
  if (m) return [{ kind: "goto", line: n, target: m[1].toLowerCase() }];
  m = /^turn\s+(on|off)\s+(.+)$/i.exec(l) || /^turn\s+(.+?)\s+(on|off)$/i.exec(l);
  if (m) {
    const [value, names] = /^(on|off)$/i.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
    return assign(lowerNames(names), value.toLowerCase() === "on" ? TRUE : FALSE);
  }
  m = /^wait\s+([\d.]+)\s*(seconds?|secs?|s|minutes?|mins?|m)?$/i.exec(l);
  if (m) {
    if (Number.isNaN(Number(m[1]))) throw new ConvertError(n, `cannot read the time "${m[1]}"`);
    return [{ kind: "wait", line: n, secs: Number(m[1]) * (/^m/i.test(m[2] || "") ? 60 : 1) }];
  }
  m = /^set\s+(.+?)\s+(?:to|=)\s+(.+)$/i.exec(l);
  if (m) return assign(lowerNames(m[1]), parseExpression(m[2], n));
  m = /^([\p{L}_][\p{L}\p{N}_ ,]*?)\s*=\s*(.+)$/u.exec(l);
  if (m && !/^(if|while|for|select|case|repeat)\b/i.test(l)) return assign(lowerNames(m[1]), parseExpression(m[2], n));
  throw new ConvertError(n, `unsupported statement: "${l}"`);
}
