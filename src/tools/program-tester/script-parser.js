// Script program text → statements. Grammar taken over from the S2FB converter
// (script2fbd), extended with what real programs use: `&`, the continuation
// sign `~`, TS, passed(), arrays, For … Next and Wait (unit 20). A statement
// that is not known is an error, with its line number; it is never skipped.
// Select Case becomes the If with Else If branches that does the same.

const DECLARATION =
  /^(numeric|integer|real|boolean|datetime|string)\b\s*(?:(?:buffered|triggered|webbed)\s+)*(?:(input|output|public)\b)?\s*(.*)$/i;
const ROLE = { input: "inputs", output: "outputs", public: "settings" };
const TOKENS = /\s*(\d+\.?\d*|\.\d+|[A-Za-z_][\w.]*|<=|>=|<>|!=|\*\*|[-+*/^(),<>=&[\]])/y;
const WORDS = new Set(["and", "or", "not", "is", "mod", "then", "else", "if", "goto", "to", "step"]);
const ARRAY = /^([A-Za-z_]\w*)\s*\[\s*(\d+)\s*\]$/;

const names = (text) =>
  text
    .split(/,|\band\b/i)
    .map((x) => x.trim())
    .filter(Boolean);

const READ = new Map(); // code → result or error of the last scripts read (unit 20 runs one script many times)
const MOST_KEPT = 64;

/**
 * The result is shared between callers that read the same text: do not change it.
 * @param {string} code
 * @returns {{declared: {name: string, role: string, size?: number}[], functions: string[], args: string[],
 *   lines: {label: string, body: object[]}[]}}
 *   role = inputs, outputs, settings or local; `size`: an array of that many values, the first is [1];
 *   statements carry `line`, their line number in `code`
 */
export function parseScript(code) {
  if (!READ.has(code)) {
    let result;
    try {
      result = { script: read(code) };
    } catch (error) {
      result = { error };
    }
    if (READ.size >= MOST_KEPT) READ.delete(READ.keys().next().value);
    READ.set(code, result);
  }
  const { script, error } = READ.get(code);
  if (error) throw error;
  return script;
}

function read(code) {
  const declared = [];
  const functions = [];
  const args = [];
  const lines = [{ label: "", body: [] }];
  let target = lines[0].body;
  const open = []; // If and For blocks that are not closed yet: {statement, outer}
  const top = (kind) => open.at(-1)?.kind === kind;

  for (const { line, text } of statements(code)) {
    const fail = (why) => {
      throw new Error(`Line ${line}: ${why}`);
    };
    let m;
    if ((m = /^arg\s+(\d+)\s+([A-Za-z_]\w*)$/i.exec(text))) args[Number(m[1]) - 1] = m[2];
    else if ((m = /^function\s+(.+)$/i.exec(text))) functions.push(...names(m[1]));
    else if ((m = DECLARATION.exec(text))) {
      if (/[=(]/.test(m[3])) fail(`this declaration is not supported yet: ${text}`);
      const role = ROLE[m[2]?.toLowerCase()] || "local";
      for (const name of names(m[3])) {
        const array = ARRAY.exec(name);
        if (!array && name.includes("[")) fail(`this declaration is not supported yet: ${text}`);
        if (array && (role !== "local" || Number(array[2]) < 1)) fail(`this declaration is not supported yet: ${text}`);
        const type = m[1].toLowerCase();
        declared.push(array ? { name: array[1], role, type, size: Number(array[2]) } : { name, role, type });
      }
    } else if ((m = /^([A-Za-z_]\w*)\s*:$/.exec(text) || /^line\s+([A-Za-z_]\w*)$/i.exec(text))) {
      if (open.length) fail("a new line starts inside an If block");
      lines.push({ label: m[1], body: [] });
      target = lines.at(-1).body;
    } else if (!target && !/^(case\b|end\s*select$)/i.test(text)) fail("a statement before the first Case");
    else if ((m = /^if\b(.+?)\bthen\b(.*)$/i.exec(text))) {
      const statement = {
        kind: "if",
        line,
        branches: [{ line, when: expression(m[1], line), text: m[1].trim(), body: [] }],
        otherwise: [],
      };
      target.push(statement);
      const rest = m[2].trim();
      if (rest) {
        const [yes, no, ...more] = rest.split(/\belse\b/i);
        if (more.length) fail("more than one Else");
        statement.branches[0].body.push(simple(yes.trim(), line));
        if (no !== undefined) statement.otherwise.push(simple(no.trim(), line));
      } else {
        open.push({ kind: "if", statement, outer: target });
        target = statement.branches[0].body;
      }
    } else if ((m = /^for\s+([A-Za-z_]\w*)\s*=\s*(.+?)\s+to\s+(.+?)(?:\s+step\s+(.+))?$/i.exec(text))) {
      const step = m[4] ? expression(m[4], line) : { op: "number", value: 1 };
      const statement = { kind: "for", line, name: m[1], from: expression(m[2], line), to: expression(m[3], line), step, body: [] };
      target.push(statement);
      open.push({ kind: "for", statement, outer: target });
      target = statement.body;
    } else if ((m = /^next(?:\s+([A-Za-z_]\w*))?$/i.exec(text))) {
      if (!top("for")) fail("Next without For");
      if (m[1] && m[1].toLowerCase() !== open.at(-1).statement.name.toLowerCase())
        fail(`Next ${m[1]} closes For ${open.at(-1).statement.name}`);
      target = open.pop().outer;
    } else if ((m = /^select\s+case\s+(.+)$/i.exec(text))) {
      const statement = { kind: "if", line, branches: [], otherwise: [] };
      target.push(statement);
      open.push({ kind: "select", statement, outer: target, of: m[1] });
      target = null; // no statement before the first Case
    } else if ((m = /^case\s+(.+)$/i.exec(text))) {
      if (!top("select")) fail("Case without Select Case");
      const { statement, of, hasElse } = open.at(-1);
      if (hasElse) fail("Case after Case Else");
      if (/^else$/i.test(m[1])) {
        open.at(-1).hasElse = true;
        target = statement.otherwise;
      } else {
        const condition = caseCondition(of, m[1]);
        statement.branches.push({ line, when: expression(condition, line), text: condition, body: [] });
        target = statement.branches.at(-1).body;
      }
    } else if (/^end\s*select$/i.test(text)) {
      if (!top("select")) fail("End Select without Select Case");
      if (!open.at(-1).statement.branches.length) fail("Select Case without a Case");
      target = open.pop().outer;
    } else if ((m = /^else\s*if\b(.+?)\bthen$/i.exec(text))) {
      if (!top("if")) fail("Else If without If");
      if (open.at(-1).hasElse) fail("Else If after Else");
      const branch = { line, when: expression(m[1], line), text: m[1].trim(), body: [] };
      open.at(-1).statement.branches.push(branch);
      target = branch.body;
    } else if (/^else$/i.test(text)) {
      if (!top("if")) fail("Else without If");
      if (open.at(-1).hasElse) fail("Else after Else");
      open.at(-1).hasElse = true;
      target = open.at(-1).statement.otherwise;
    } else if (/^end\s*if$/i.test(text)) {
      if (!top("if")) fail("Endif without If");
      target = open.pop().outer;
    } else target.push(simple(text, line));
  }
  if (open.length) {
    const { kind, statement } = open.at(-1);
    const why = { if: "If without Endif", for: "For without Next", select: "Select Case without End Select" }[kind];
    throw new Error(`Line ${statement.line}: ${why}`);
  }
  if (!lines[0].body.length && lines.length > 1) lines.shift();
  return { declared, functions, args, lines };
}

/** `Case 1, 3 To 5, Is > 8` of `Select Case X` → the condition that means the same. */
function caseCondition(of, cases) {
  const parts = [""]; // split at the commas outside brackets
  let depth = 0;
  for (const c of cases) {
    depth += (c === "(") - (c === ")");
    if (c === "," && !depth) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts
    .map((x) => {
      const part = x.trim();
      const is = /^is\s*(<=|>=|<>|=|<|>)\s*(.+)$/i.exec(part);
      if (is) return `(${of}) ${is[1]} (${is[2]})`;
      const range = /^(.+?)\s+to\s+(.+)$/i.exec(part);
      return range ? `((${of}) >= (${range[1]}) and (${of}) <= (${range[2]}))` : `(${of}) = (${part})`;
    })
    .join(" or ");
}

const COMPARISONS = new Set(["=", "<>", "<", ">", "<=", ">="]);

/** The comparisons in an expression, from left to right. */
export function comparisonsOf(expression) {
  if (!expression || typeof expression !== "object") return [];
  const inner = [expression.a, expression.b, ...(expression.args || [])].flatMap(comparisonsOf);
  return COMPARISONS.has(expression.op) ? [...comparisonsOf(expression.a), expression, ...comparisonsOf(expression.b)] : inner;
}

/** Text without comments and empty lines; a line that ends with ~ goes on in the next one. */
function* statements(code) {
  let text = "";
  let start = 0;
  for (const [i, raw] of code.split(/\r\n?|\n/).entries()) {
    const part = raw.replace(/'.*$/, "").trim();
    if (!text) start = i + 1;
    text = `${text} ${part}`.trim();
    if (text.endsWith("~")) text = text.slice(0, -1).trim() || " ";
    else {
      if (text) yield { line: start, text };
      text = "";
    }
  }
  if (text.trim()) yield { line: start, text: text.trim() };
}

function simple(text, line) {
  let m;
  if ((m = /^return\b(.*)$/i.exec(text)))
    return { kind: "return", line, value: m[1].trim() ? expression(m[1], line) : { op: "number", value: 0 } };
  if ((m = /^go\s*to\s+([A-Za-z_]\w*)$/i.exec(text))) return { kind: "goto", line, label: m[1] };
  if ((m = /^wait\s+(.+)$/i.exec(text))) return { kind: "wait", line, value: expression(m[1], line), text: m[1].trim() };
  if ((m = /^([A-Za-z_]\w*)\s*\[(.+?)\]\s*=\s*(.+)$/.exec(text)))
    return { kind: "set", line, names: [m[1]], at: expression(m[2], line), value: expression(m[3], line), text: m[3].trim() };
  if ((m = /^turn\s+(on|off)\s+(.+)$/i.exec(text.replace(/^turn\s+(.+?)\s+(on|off)$/i, "turn $2 $1"))))
    return {
      kind: "set",
      line,
      names: names(m[2]),
      value: { op: "number", value: Number(/on/i.test(m[1])) },
      text: /on/i.test(m[1]) ? "On" : "Off",
    };
  m = /^set\s+(.+?)\s+(?:to|=)\s+(.+)$/i.exec(text) || /^([A-Za-z_][\w ,]*?)\s*=\s*(.+)$/.exec(text);
  if (m && !/^(if|while|for|select|case|repeat|wait)\b/i.test(text))
    return { kind: "set", line, names: names(m[1]), value: expression(m[2], line), text: m[2].trim() };
  throw new Error(`Line ${line}: this statement is not supported yet: ${text}`);
}

/** Lowest first: or, and, not, comparison, + -, * / mod, power, sign. */
function expression(text, line) {
  const bad = (near) => new Error(`Line ${line}: expression not understood near "${near ?? "the end"}"`);
  const tokens = [];
  const source = text.trim();
  TOKENS.lastIndex = 0;
  while (TOKENS.lastIndex < source.length) {
    const at = TOKENS.lastIndex;
    const m = TOKENS.exec(source);
    if (!m) throw bad(source.slice(at));
    tokens.push(m[1]);
  }
  let i = 0;
  const is = (...words) => words.includes(tokens[i]?.toLowerCase());
  const next = (...words) => is(...words) && tokens[i++].toLowerCase();
  const chain = (operand, ops) => () => {
    let left = operand();
    for (let op; (op = next(...ops));) left = { op: op === "&" ? "and" : op, a: left, b: operand() };
    return left;
  };

  const sign = () => (next("-") ? { op: "negative", a: sign() } : next("+") ? sign() : atom());
  const power = () => {
    const a = sign();
    return next("^", "**") ? { op: "^", a, b: power() } : a;
  };
  const sum = chain(chain(power, ["*", "/", "mod"]), ["+", "-"]);
  const comparison = () => {
    const a = sum();
    if (next("is")) {
      const not = next("not");
      const r = next("on", "true") ? { op: "truth", a } : next("off", "false") ? { op: "not", a } : { op: "=", a, b: sum() };
      return not ? { op: "not", a: r } : r;
    }
    const op = next("=", "<>", "!=", "<", ">", "<=", ">=");
    return op ? { op: op === "!=" ? "<>" : op, a, b: sum() } : a;
  };
  const not = () => (next("not") ? { op: "not", a: not() } : comparison());
  const or = chain(chain(not, ["and", "&"]), ["or"]);
  function atom() {
    const t = tokens[i++];
    if (t === "(") {
      const e = or();
      if (!next(")")) throw bad(tokens[i]);
      return e;
    }
    if (/^[\d.]/.test(t ?? "x")) return { op: "number", value: Number(t) };
    if (!t || !/^[A-Za-z_]/.test(t) || WORDS.has(t.toLowerCase())) throw bad(t);
    if (/^(on|true)$/i.test(t)) return { op: "number", value: 1 };
    if (/^(off|false)$/i.test(t)) return { op: "number", value: 0 };
    if (next("[")) {
      const at = or();
      if (!next("]")) throw bad(tokens[i]);
      return { op: "index", name: t, at };
    }
    if (!next("(")) return { op: "name", name: t };
    const args = [];
    if (!is(")"))
      do args.push(or());
      while (next(","));
    if (!next(")")) throw bad(tokens[i]);
    return { op: "call", name: t, args };
  }

  const e = or();
  if (i !== tokens.length) throw bad(tokens[i]);
  return e;
}
