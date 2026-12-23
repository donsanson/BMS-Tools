// Expressions in the text of a Menta expression block (XPB / XPR / XPI): writing and calculating them.
import { ConvertError, E, FUNCTIONS, TRUE, UndefinedPower, isBinary, power } from "./expr.js";
import { FLIPPED } from "./boolmin.js";
import { floorMod, repr, toInt } from "./python.js";

const LETTERS = "abcdefghijklmnpqrstuvwxyz"; // o left out, it looks like 0

// low to high. The editor reads -A**2 as (-A)**2 and A**B**C as (A**B)**C.
const LEVEL = { or: 2, and: 3, "=": 4, "<>": 4, "<": 5, ">": 5, "<=": 5, ">=": 5, "+": 6, "-": 6, "*": 7, "/": 7, "%": 7, "^": 8 };
const SYMBOL = { or: "|", and: "&", "<>": "!=", "^": "**" };
const INVERSE = { "<": ">=", ">": "<=", "<=": ">", ">=": "<", "=": "<>", "<>": "=" };
const LIMIT_NAME = /(sp\d*|setpoint|setpt|limit|lim|thr|threshold)$/;
const isLimit = (x) => x.op === "num" || (x.op === "var" && LIMIT_NAME.test(x.a[0]));

/**
 * @param {Map} inputs  filled in the order of first use: what is read -> its letter (capital for a number)
 * @param {Map} kinds   see isBinary
 */
export function expressionText(expression, inputs, kinds) {
  const binary = (x) => isBinary(x, kinds);
  const isInput = { var: (e) => kinds.get(e.a[0]), state: () => "num", timer: () => "bool", sys: () => "num" };
  isInput.tmp = (e) => {
    const list = kinds.get("__tmp");
    if (!list) throw new Error("no kinds for shared parts");
    return list[e.a[0]];
  };
  const letter = (e) => {
    if (!inputs.has(e)) {
      if (inputs.size >= LETTERS.length) throw new ConvertError(0, "expression needs more than 24 inputs");
      const l = LETTERS[inputs.size];
      inputs.set(e, isInput[e.op](e) === "bool" ? l : l.toUpperCase());
    }
    return inputs.get(e);
  };
  const wrap = (e, least) => {
    const [text, level] = write(e);
    return level >= least ? text : `(${text})`;
  };
  /** [text, level] */
  function write(e) {
    if (e.op === "num") {
      const v = e.a[0];
      return [Number.isInteger(v) && Math.abs(v) < 1e9 ? String(v) : repr(v), 10];
    }
    if (isInput[e.op]) return [letter(e), 10];
    if (e.op === "fn") return [`${e.a[0].toUpperCase()}(${write(e.a[1])[0]})`, 10];
    if (e.op === "truth") return binary(e.a[0]) ? write(e.a[0]) : [`${wrap(e.a[0], 5)}!=0`, 4];
    if ((e.op === "=" || e.op === "<>") && binary(e.a[0]) && e.a[1].op === "num" && (e.a[1].a[0] === 0 || e.a[1].a[0] === 1))
      return write((e.a[1] === TRUE) === (e.op === "=") ? e.a[0] : E("not", e.a[0]));
    if (e.op === "not" && !binary(e.a[0])) e = E("not", E("truth", e.a[0]));
    if (e.op === "not" && e.a[0].op === "truth" && !binary(e.a[0].a[0])) return [`${wrap(e.a[0].a[0], 5)}=0`, 4];
    if (e.op === "not" && INVERSE[e.a[0].op] && !binary(e.a[0].a[0])) return write(E(INVERSE[e.a[0].op], ...e.a[0].a));
    if (e.op === "not" || e.op === "neg") return [(e.op === "not" ? "!" : "-") + wrap(e.a[0], 10), 9];
    if (e.op === "cond") {
      const c = binary(e.a[0]) ? e.a[0] : E("truth", e.a[0]);
      return [`${wrap(c, 2)}?${wrap(e.a[1], 2)}:${wrap(e.a[2], 2)}`, 1];
    }
    // the measured value first, the limit second
    if (FLIPPED[e.op] && !binary(e.a[0]) && isLimit(e.a[0]) && !isLimit(e.a[1])) e = E(FLIPPED[e.op], e.a[1], e.a[0]);
    const level = LEVEL[e.op];
    if (!level) throw new ConvertError(0, `cannot render ${e.op}`);
    const logic = e.op === "and" || e.op === "or";
    let [left, right] = e.a;
    if (logic && !binary(left)) left = E("truth", left);
    if (logic && !binary(right)) right = E("truth", right);
    let leftLeast = logic && left.op !== e.op ? 6 : level;
    if (e.op === "^" && (left.op === "neg" || left.op === "not")) leftLeast = 10;
    return [wrap(left, leftLeast) + (SYMBOL[e.op] || e.op) + wrap(right, logic ? 6 : level + 1), level];
  }
  return write(expression)[0];
}

const TOKEN = /(\*\*|!=|<=|>=|[-+*/%()?:!&|<>=]|\d+\.?\d*(?:[eE][-+]?\d+)?|[A-Za-z]+(?=\()|[A-Za-z])/g;
const whole = (v) => (Number.isNaN(v) ? 0 : toInt(v));
const bits = (a, b, f) => Number(f(BigInt(whole(a)), BigInt(whole(b))));
const isBit = (v) => v === 0 || v === 1;

const CALCULATE = {
  "|": (a, b) => (isBit(a) && isBit(b) ? a | b : bits(a, b, (x, y) => x | y)),
  "&": (a, b) => (isBit(a) && isBit(b) ? a & b : bits(a, b, (x, y) => x & y)),
  "=": (a, b) => +(a === b),
  "!=": (a, b) => +(a !== b),
  "<": (a, b) => +(a < b),
  ">": (a, b) => +(a > b),
  "<=": (a, b) => +(a <= b),
  ">=": (a, b) => +(a >= b),
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => (b ? a / b : 0),
  "%": (a, b) => (whole(b) ? floorMod(whole(a), whole(b)) : 0),
};
const LEVELS = [["|"], ["&"], ["=", "!="], ["<", ">", "<=", ">="], ["+", "-"], ["*", "/", "%"], ["**"]];

/**
 * A block's text as a function of its inputs: calculate(values), values by lower case letter. Reads the text
 * by the editor's rules, not from the expression it was written from, so a bracket lost in writing shows.
 */
export function compileText(text) {
  const tokens = text.match(TOKEN) || [];
  let i = 0;
  let undefinedPowers = []; // one in the branch of ?: that is not taken does not count
  const expect = (t) => {
    if (tokens[i++] !== t) throw new Error(`"${t}" expected in ${text}`);
  };
  function choice() {
    const c = binaryLevel(0);
    if (tokens[i] !== "?") return c;
    i++;
    const a = choice();
    expect(":");
    const b = choice();
    return (v) => {
      const at = c(v);
      const before = undefinedPowers;
      undefinedPowers = [];
      const [x, inX] = [a(v), undefinedPowers];
      undefinedPowers = [];
      const [y, inY] = [b(v), undefinedPowers];
      undefinedPowers = before.concat(at !== 0 ? inX : inY);
      return at !== 0 ? x : y;
    };
  }
  function binaryLevel(n) {
    if (n === LEVELS.length) return unary();
    let left = binaryLevel(n + 1);
    while (LEVELS[n].includes(tokens[i])) {
      const op = tokens[i++];
      const [a, b] = [left, binaryLevel(n + 1)];
      const f = op === "**" ? definedPower : CALCULATE[op];
      left = (v) => f(a(v), b(v));
    }
    return left;
  }
  const definedPower = (a, b) => {
    try {
      return power(a, b);
    } catch (ex) {
      if (!(ex instanceof UndefinedPower)) throw ex;
      undefinedPowers.push(ex);
      return NaN;
    }
  };
  function unary() {
    if (tokens[i] !== "!" && tokens[i] !== "-") return atom();
    const not = tokens[i++] === "!";
    const x = unary();
    return not ? (v) => (x(v) !== 0 ? 0 : 1) : (v) => -x(v);
  }
  function atom() {
    const t = tokens[i++];
    if (t === undefined) throw new Error(`text ends too early: ${text}`);
    if (t === "(") {
      const x = choice();
      expect(")");
      return x;
    }
    if (/^\d/.test(t)) return () => Number(t);
    if (t.length > 1) {
      const f = t === "INT" ? whole : FUNCTIONS[t.toLowerCase()];
      expect("(");
      const x = choice();
      expect(")");
      return (v) => f(x(v));
    }
    const name = t.toLowerCase();
    return (v) => v[name];
  }
  const calculate = choice();
  if (i !== tokens.length) throw new Error(`cannot read ${text}`);
  return (values) => {
    undefinedPowers = [];
    const v = calculate(values);
    if (undefinedPowers.length) throw undefinedPowers[0];
    return v;
  };
}

const LETTER = /(?<![A-Za-z])[A-Za-z](?![A-Za-z(])/g; // not in ABS( or EXP(

/** The letters of a formula in the order of its pins. */
export const lettersOf = (text) => [...new Set(text.match(LETTER) || [])].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));

/** The same formula with the letters of two pins exchanged; upper case (a number) and lower case (On/Off) stay with the value. */
export function swapLetters(text, i, j) {
  const letters = lettersOf(text);
  const [x, y] = [letters[i], letters[j]];
  const like = (letter, other) => (other === other.toLowerCase() ? letter.toLowerCase() : letter.toUpperCase());
  return text.replace(LETTER, (l) => (l === x ? like(y, x) : l === y ? like(x, y) : l));
}
