// Expressions of a script: the tree, its parser, the simplifications and the calculation.
import { MathError, Random, floorMod, general, repr, toInt } from "./python.js";

/** A statement or a function the converter refuses, with its script line. */
export class ConvertError extends Error {
  constructor(line, message) {
    super(`line ${line}: ${message}`);
    this.line = line;
  }
}

/** A power without a defined result. What a controller does then is not proven, so it is not guessed. */
export class UndefinedPower extends MathError {}

// Equal expressions are the same object, so they compare with === and work as keys of a Map or Set.
// The table is emptied before each program (see forgetExpressions).
class Expr {
  constructor(id, op, a) {
    this.id = id;
    this.op = op;
    this.a = a;
  }
}
const known = new Map();
let nextId = 0;
const part = (x) =>
  x instanceof Expr ? `#${x.id}` : Array.isArray(x) ? `(${x.map(part).join()})` : typeof x === "number" ? `${x}` : `'${x}`;

export function E(op, ...a) {
  const key = `${op}|${a.map(part).join()}`;
  let e = known.get(key);
  if (!e) known.set(key, (e = new Expr(nextId++, op, a)));
  return e;
}
/** An expression for one calculation, not kept in the table. */
export const temporary = (op, ...a) => new Expr(nextId++, op, a);
export const isExpr = (x) => x instanceof Expr;
export const num = (v) => E("num", Number(v));
export const variable = (name) => E("var", name);
export const TRUE = num(1);
export const FALSE = num(0);

export function forgetExpressions() {
  known.clear();
  known.set("num|1", TRUE);
  known.set("num|0", FALSE);
}

/** The Python text of an expression, used where one is too long to write in Menta letters. */
export function describe(e) {
  const one = (x) => (isExpr(x) ? describe(x) : typeof x === "number" ? (e.op === "num" ? repr(x) : String(x)) : `'${x}'`);
  return `${e.op}(${e.a.map(one).join(", ")}${e.a.length === 1 ? "," : ""})`;
}

// ---------------------------------------------------------------- parser

const TOKEN = /\s*(?:(\d+\.\d*|\.\d+|\d+)|([\p{L}_][\p{L}\p{N}_.]*)|(<=|>=|<>|!=|\*\*|[-+*/^(),<>=]))/uy;
const WORD_OPERATORS = new Set(["and", "or", "not", "is", "mod"]);

export function parseExpression(source, line) {
  const text = source.trim();
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const from = TOKEN.lastIndex;
    const m = TOKEN.exec(text);
    if (!m) throw new ConvertError(line, `cannot read expression near "${text.slice(from)}"`);
    tokens.push(m[1] ? ["n", m[1]] : m[2] ? ["w", m[2]] : ["o", m[3]]);
  }
  let i = 0;
  const peek = () => tokens[i] || [null, "None"];
  const isWord = (...w) => peek()[0] === "w" && w.includes(peek()[1].toLowerCase());
  const isOp = (...o) => peek()[0] === "o" && o.includes(peek()[1]);
  const take = () => tokens[i++][1];

  function or() {
    let e = and();
    while (isWord("or")) {
      take();
      e = E("or", e, and());
    }
    return e;
  }
  function and() {
    let e = not();
    while (isWord("and")) {
      take();
      e = E("and", e, not());
    }
    return e;
  }
  function not() {
    if (!isWord("not")) return compare();
    take();
    return E("not", not());
  }
  function compare() {
    const e = add();
    if (isWord("is")) {
      take();
      const negated = isWord("not");
      if (negated) take();
      let r;
      if (isWord("on", "true")) {
        take();
        r = E("truth", e);
      } else if (isWord("off", "false")) {
        take();
        r = E("not", E("truth", e));
      } else r = E("=", e, add());
      return negated ? E("not", r) : r;
    }
    if (isOp("=", "<>", "!=", "<", ">", "<=", ">=")) {
      const op = take();
      return E(op === "!=" ? "<>" : op, e, add());
    }
    return e;
  }
  function add() {
    let e = multiply();
    while (isOp("+", "-")) e = E(take(), e, multiply());
    return e;
  }
  function multiply() {
    let e = power();
    while (isOp("*", "/") || isWord("mod")) {
      const op = take();
      e = E(op.toLowerCase() === "mod" ? "%" : op, e, power());
    }
    return e;
  }
  function power() {
    const e = unary();
    if (!isOp("^", "**")) return e;
    take();
    return E("^", e, power());
  }
  function unary() {
    if (isOp("-")) return (take(), E("neg", unary()));
    if (isOp("+")) return (take(), unary());
    return atom();
  }
  function atom() {
    const [kind, value] = peek();
    if (kind === "n") return num(take());
    if (kind === "o" && value === "(") {
      take();
      const e = or();
      if (!isOp(")")) throw new ConvertError(line, "missing )");
      take();
      return e;
    }
    if (kind !== "w") throw new ConvertError(line, `unexpected "${value}"`);
    take();
    const name = value.toLowerCase();
    if (name === "on" || name === "true") return TRUE;
    if (name === "off" || name === "false") return FALSE;
    if (isOp("(")) {
      take();
      const args = [];
      if (!isOp(")")) {
        args.push(or());
        while (isOp(",")) {
          take();
          args.push(or());
        }
      }
      if (!isOp(")")) throw new ConvertError(line, `missing ) after ${value}(`);
      take();
      return E("call", name, args);
    }
    if (WORD_OPERATORS.has(name)) throw new ConvertError(line, `unexpected "${value}"`);
    return variable(name);
  }

  const e = or();
  if (i !== tokens.length) throw new ConvertError(line, `unexpected "${peek()[1]}" in expression`);
  return e;
}

// ---------------------------------------------------------------- simplification

const opposite = (a, b) => (a.op === "not" && a.a[0] === b) || (b.op === "not" && b.a[0] === a);

export function AND(a, b) {
  if (a === FALSE || b === FALSE) return FALSE;
  if (a === TRUE) return b;
  if (b === TRUE || a === b) return a;
  return opposite(a, b) ? FALSE : E("and", a, b);
}
export function OR(a, b) {
  if (a === TRUE || b === TRUE) return TRUE;
  if (a === FALSE) return b;
  if (b === FALSE || a === b) return a;
  return opposite(a, b) ? TRUE : E("or", a, b);
}
export function NOT(a) {
  if (a === TRUE) return FALSE;
  if (a === FALSE) return TRUE;
  return a.op === "not" ? a.a[0] : E("not", a);
}
const BINARY = new Set(["and", "or", "not", "truth", "=", "<>", "<", ">", "<=", ">="]);

export function COND(c, x, y) {
  if (x === y || c === TRUE) return x;
  if (c === FALSE) return y;
  if (c.op === "not") return COND(c.a[0], y, x);
  if (x.op === "cond" && x.a[0] === c) return COND(c, x.a[1], y);
  if (y.op === "cond" && y.a[0] === c) return COND(c, x, y.a[2]);
  if (y.op === "cond" && y.a[1] === x) return COND(OR(c, y.a[0]), x, y.a[2]);
  if (x === TRUE && y === FALSE) return BINARY.has(c.op) ? c : E("truth", c);
  return E("cond", c, x, y);
}

const ONE_ARGUMENT = new Set(["abs", "sqrt", "ln", "log", "exp", "sin", "cos", "tan", "asin", "acos", "atan", "int", "truncate"]);

/** A built-in function written as an expression. */
export function call(name, args, line) {
  const n = args.length;
  const fn = { maximum: "max", minimum: "min" }[name] || name;
  if (fn === "average") {
    if (!n) throw new ConvertError(line, "Average() needs arguments");
    return E(
      "/",
      args.slice(1).reduce((s, a) => E("+", s, a), args[0]),
      num(n),
    );
  }
  if (fn === "max" || fn === "min") {
    if (!n) throw new ConvertError(line, `${fn}() needs arguments`);
    return args.slice(1).reduce((r, a) => E("cond", E(fn === "max" ? ">" : "<", a, r), a, r), args[0]);
  }
  if (ONE_ARGUMENT.has(fn)) {
    if (n !== 1) throw new ConvertError(line, `${fn}() takes one argument`);
    return E("fn", fn === "truncate" ? "int" : fn, args[0]);
  }
  if (fn === "round") {
    if (n !== 1) throw new ConvertError(line, "Round() with digits is not supported");
    const x = args[0];
    return E("cond", E("<", x, num(0)), E("neg", E("fn", "int", E("+", E("neg", x), num(0.5)))), E("fn", "int", E("+", x, num(0.5))));
  }
  if (fn === "range") {
    // the EBO library function Range(Inpt, OffVal, OnVal, Stat [, OffDly, OnDly, StrtTm])
    if (n === 7) throw new ConvertError(line, "Range() with delay arguments (7 args) is not supported");
    if (n < 4) throw new ConvertError(line, "Range() needs 4 arguments (Inpt, OffVal, OnVal, Stat)");
    const [inp, off, on, stat] = args;
    const up = OR(E(">=", inp, on), AND(E("truth", stat), E(">", inp, off)));
    const down = OR(E("<=", inp, on), AND(E("truth", stat), E("<", inp, off)));
    return E("cond", E(">", on, off), up, down);
  }
  throw new ConvertError(
    line,
    `function "${fn}()" is not known - if it is a script FUNCTION, add its export file ` +
      `(e.g. ${fn}.xml) to the inputs; otherwise it is a built-in that is not supported`,
  );
}

const LEAF = new Set(["num", "var", "state", "timer", "sys", "tmp"]);
export const isLeaf = (e) => LEAF.has(e.op);

/** The same operation with every argument expression replaced by change(argument). */
export const rebuilt = (e, change) => E(e.op, ...e.a.map((x) => (isExpr(x) ? change(x) : x)));

/** Constant folding and simplification again. */
export function fold(e) {
  if (isLeaf(e)) return e;
  const a = e.a.map((x) => (isExpr(x) ? fold(x) : x));
  if (e.op === "cond") return COND(...a);
  if (e.op === "and") return AND(...a);
  if (e.op === "or") return OR(...a);
  if (e.op === "not") return NOT(a[0]);
  const n = E(e.op, ...a);
  const args = a.filter(isExpr);
  if (args.length && args.every((x) => x.op === "num")) {
    try {
      return num(evaluate(n, () => 0));
    } catch {
      return n;
    }
  }
  if (e.op === "*" && (a[0] === FALSE || a[1] === FALSE)) return FALSE;
  if (e.op === "*" && a[0] === TRUE) return a[1];
  if ((e.op === "*" || e.op === "/") && a[1] === TRUE) return a[0];
  if (e.op === "+" && a[0] === FALSE) return a[1];
  if ((e.op === "+" || e.op === "-") && a[1] === FALSE) return a[0];
  if (e.op === "-" && a[0] === FALSE) return E("neg", a[1]);
  return n;
}

/** Variables replaced by expressions; mapping: Map name -> expression. */
export function substitute(e, mapping) {
  if (e.op === "var" && mapping.has(e.a[0])) return mapping.get(e.a[0]);
  return isLeaf(e) ? e : rebuilt(e, (x) => substitute(x, mapping));
}

const NEGATED = { "=": "<>", "<>": "=", "<": ">=", ">=": "<", ">": "<=", "<=": ">" };
const negated = (x) => (x.op === "not" ? x.a[0] : NEGATED[x.op] ? E(NEGATED[x.op], ...x.a) : E("not", x));

/** Drops conditions an enclosing `c ? x : y` has decided: in x c is true, in y c is false. */
export function simplifyInContext(e, no = new Set(), yes = new Set()) {
  if (isLeaf(e)) return e;
  if (yes.has(e) || no.has(negated(e))) return TRUE;
  if (no.has(e) || yes.has(negated(e))) return FALSE;
  const inner = (x) => simplifyInContext(x, no, yes);
  if (e.op === "cond") {
    const c = inner(e.a[0]);
    if (c === TRUE) return inner(e.a[1]);
    if (c === FALSE) return inner(e.a[2]);
    const isTrue = new Set([...yes, c, ...(c.op === "and" ? c.a : [])]);
    const isFalse = new Set([...no, c, ...(c.op === "or" ? c.a : [])]);
    return COND(c, simplifyInContext(e.a[1], no, isTrue), simplifyInContext(e.a[2], isFalse, yes));
  }
  const a = e.a.map((x) => (isExpr(x) ? inner(x) : x));
  if (e.op === "and") return AND(...a);
  if (e.op === "or") return OR(...a);
  if (e.op === "not") return NOT(a[0]);
  return E(e.op, ...a);
}

/** The variables, timers ... an expression reads. */
export function readsOf(e, found = new Set()) {
  if (e.op !== "num" && isLeaf(e)) found.add(e);
  else for (const x of e.a) if (isExpr(x)) readsOf(x, found);
  return found;
}

/** Whether the value is on/off. kinds: Map name -> "bool" | "num"; "__tmp" holds the list for shared parts. */
export function isBinary(e, kinds) {
  if (e.op === "num") return e.a[0] === 0 || e.a[0] === 1;
  if (BINARY.has(e.op) || e.op === "timer") return true;
  if (e.op === "var") return kinds.get(e.a[0]) === "bool";
  if (e.op === "tmp") return kinds.get("__tmp")?.[e.a[0]] === "bool";
  return e.op === "cond" && isBinary(e.a[1], kinds) && isBinary(e.a[2], kinds);
}

// ---------------------------------------------------------------- calculation

export function power(a, b) {
  if (a === 0 && b < 0) throw new UndefinedPower(`0 to the power ${general(b)}`);
  if (a < 0 && b !== toInt(b)) throw new UndefinedPower(`${general(a)} to the power ${general(b)}`);
  const v = a ** b;
  if (!Number.isFinite(v) && Number.isFinite(a) && Number.isFinite(b))
    throw new UndefinedPower(`${general(a)} to the power ${general(b)} is too large`);
  return v;
}

const checked = (f, what) => (v) => {
  const r = f(v);
  if (Number.isNaN(r) && !Number.isNaN(v)) throw new MathError(`expected a number in the range of ${what}, got ${repr(v)}`);
  return r;
};
export const FUNCTIONS = {
  abs: Math.abs,
  sqrt: (v) => Math.sqrt(v < 0 ? 0 : v),
  int: toInt,
  ln: (v) => (v > 0 ? Math.log(v) : 0),
  log: (v) => (v > 0 ? Math.log10(v) : 0),
  exp: (v) => {
    const r = Math.exp(v);
    if (r === Infinity && v !== Infinity) throw new MathError("math range error");
    return r;
  },
  sin: checked(Math.sin, "sin"),
  cos: checked(Math.cos, "cos"),
  tan: checked(Math.tan, "tan"),
  asin: checked(Math.asin, "asin"),
  acos: checked(Math.acos, "acos"),
  atan: Math.atan,
};

function calculate(op, a, b) {
  switch (op) {
    case "+":
      return a + b;
    case "-":
      return a - b;
    case "*":
      return a * b;
    case "/":
      return b ? a / b : 0;
    case "%":
      return toInt(b) ? floorMod(toInt(a), toInt(b)) : 0;
    case "^":
      return power(a, b);
    case "=":
      return +(a === b);
    case "<>":
      return +(a !== b);
    case "<":
      return +(a < b);
    case ">":
      return +(a > b);
    case "<=":
      return +(a <= b);
    case ">=":
      return +(a >= b);
  }
  throw new Error(`cannot calculate ${op}`);
}

/** The value of an expression; get(name) gives a variable. */
export function evaluate(e, get) {
  const v = (i) => evaluate(e.a[i], get);
  switch (e.op) {
    case "num":
      return e.a[0];
    case "var":
      return get(e.a[0]);
    case "call":
      return evaluate(call(e.a[0], e.a[1], 0), get);
    case "fn":
      return FUNCTIONS[e.a[0]](v(1));
    case "truth":
      return v(0) !== 0 ? 1 : 0;
    case "not":
      return v(0) !== 0 ? 0 : 1;
    case "neg":
      return -v(0);
    case "and":
      return v(0) !== 0 && v(1) !== 0 ? 1 : 0;
    case "or":
      return v(0) !== 0 || v(1) !== 0 ? 1 : 0;
    case "cond":
      return v(0) !== 0 ? v(1) : v(2);
  }
  return calculate(e.op, v(0), v(1));
}

/** Like evaluate, but calculates every part, also the branch not taken (a refused one refuses the sample). */
function evaluateAll(e, values) {
  if (e.op === "num") return e.a[0];
  if (isLeaf(e)) return values.get(e);
  const v = e.a.map((x) => (isExpr(x) ? evaluateAll(x, values) : x));
  switch (e.op) {
    case "fn":
      return FUNCTIONS[v[0]](v[1]);
    case "truth":
      return v[0] !== 0 ? 1 : 0;
    case "not":
      return v[0] !== 0 ? 0 : 1;
    case "neg":
      return -v[0];
    case "and":
      return v[0] !== 0 && v[1] !== 0 ? 1 : 0;
    case "or":
      return v[0] !== 0 || v[1] !== 0 ? 1 : 0;
    case "cond":
      return v[0] !== 0 ? v[1] : v[2];
  }
  return calculate(e.op, v[0], v[1]);
}

const DECISIONS = new Set(["cond", "and", "or", "not", "truth", "=", "<>", "<", ">", "<=", ">="]);
const decides = (e) => DECISIONS.has(e.op) || e.a.some((x) => isExpr(x) && decides(x));

/**
 * Whether two expressions are equal for every combination of their conditions, however rare: each comparison
 * and each on/off value counts as free, so a yes is certain and a no can be too careful. What is left without
 * a condition is arithmetic, which sampleEqual compares.
 */
export function provenEqual(e1, e2) {
  if (e1 === e2) return true;
  const known = new Map(); // condition -> on or off, on the way that is being followed
  let left = 20000;
  class Open extends Error {}
  const truth = (e) => {
    if (e.op === "num") return e.a[0] !== 0;
    if (e.op === "truth") return truth(e.a[0]);
    if (e.op === "not") return !truth(e.a[0]);
    if (e.op === "and") return truth(e.a[0]) && truth(e.a[1]);
    if (e.op === "or") return truth(e.a[0]) || truth(e.a[1]);
    if (e.op === "cond") return truth(truth(e.a[0]) ? e.a[1] : e.a[2]);
    const flipped = NEGATED[e.op] ? E(NEGATED[e.op], ...e.a) : null;
    if (known.has(e)) return known.get(e);
    if (flipped && known.has(flipped)) return !known.get(flipped);
    throw Object.assign(new Open(), { condition: e });
  };
  const value = (e) => {
    if (e.op === "cond") return value(truth(e.a[0]) ? e.a[1] : e.a[2]);
    return DECISIONS.has(e.op) ? num(truth(e) ? 1 : 0) : e;
  };
  const same = () => {
    if (--left < 0) return false;
    let a, b;
    try {
      [a, b] = [value(e1), value(e2)];
    } catch (ex) {
      if (!(ex instanceof Open)) throw ex;
      return [true, false].every((on) => {
        known.set(ex.condition, on);
        const equal = same();
        known.delete(ex.condition);
        return equal;
      });
    }
    return a === b || (!decides(a) && !decides(b) && sampleEqual(a, b));
  };
  return same();
}

const sizes = new WeakMap();
/** How many operations and values an expression has when it is written out. */
export function sizeOf(e) {
  if (!sizes.has(e)) sizes.set(e, 1 + e.a.filter(isExpr).reduce((s, x) => s + sizeOf(x), 0));
  return sizes.get(e);
}

/** Whether two expressions gave the same value for 600 random samples (0/1 and values near the constants). */
export function sampleEqual(e1, e2) {
  const random = new Random(3);
  const constants = new Set([0, 1]);
  const walk = (e) => {
    if (e.op === "num") constants.add(e.a[0]);
    for (const x of e.a) if (isExpr(x)) walk(x);
  };
  walk(e1);
  walk(e2);
  const points = new Set();
  for (const c of constants) for (const d of [-0.5, -0.01, 0, 0.01, 0.5]) points.add(c + d);
  const values = [...points].sort((a, b) => a - b);
  const reads = [...new Set([...readsOf(e1), ...readsOf(e2)])];
  for (let i = 0; i < 600; i++) {
    const at = new Map(reads.map((r) => [r, random.choice(values)]));
    try {
      if (Math.abs(evaluateAll(e1, at) - evaluateAll(e2, at)) > 1e-9) return false;
    } catch (ex) {
      if (!(ex instanceof MathError)) throw ex;
    }
  }
  return true;
}
