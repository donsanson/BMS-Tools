// Formulas of the expression blocks (XPB, XPR, XPI). Letters are the inputs of
// the block in alphabetical order, capitals or not; "@" is a line break. Rules
// as in the help of the Menta editor ("Expressions overview") and its simulation.

const TOKENS = /\s*((?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[A-Za-z_]\w*|\*\*|<<|>>|[<>!]=|[-+*/%=<>!&|^?:()])/y;
const real = Math.fround;
// Lowest first; operators on one line have the same rank.
const LEVELS = [["|"], ["^"], ["&"], ["=", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"], ["**"]];

const OPERATORS = {
  // Bit operations and % first cut both values to whole numbers of 16 bits; %
  // and >> take these without a sign, as the Menta editor does: -5 % 3 = 65531 % 3.
  "|": (a, b) => int16(a | b),
  "^": (a, b) => int16(a ^ b),
  "&": (a, b) => int16(a & b),
  "<<": (a, b) => (Math.trunc(b) > 15 ? 0 : int16(a << b)),
  ">>": (a, b) => (Math.trunc(b) > 15 ? 0 : int16(unsigned(a) >> b)),
  "%": (a, b) => {
    if (unsigned(b) === 0) throw new Error("division by zero");
    return unsigned(a) % unsigned(b);
  },
  "=": (a, b) => Number(a === b),
  "!=": (a, b) => Number(a !== b),
  "<": (a, b) => Number(a < b),
  ">": (a, b) => Number(a > b),
  "<=": (a, b) => Number(a <= b),
  ">=": (a, b) => Number(a >= b),
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => {
    if (b === 0) throw new Error("division by zero");
    return a / b;
  },
  "**": (a, b) => certain("**", a ** b),
};

const FUNCTIONS = {
  ABS: Math.abs,
  INT: Math.trunc,
  SQRT: Math.sqrt,
  LN: Math.log,
  LOG: Math.log10,
  EXP: Math.exp,
  SIN: Math.sin,
  COS: Math.cos,
  TAN: Math.tan,
  ASIN: Math.asin,
  ACOS: Math.acos,
  ATAN: Math.atan,
};

/** Conversion to the 16-bit whole number of an integer block. */
export function int16(v) {
  return (Math.trunc(v) << 16) >> 16;
}

const unsigned = (v) => v & 0xffff;

function certain(name, v) {
  if (!Number.isFinite(v)) throw new Error(`${name} has no result for this value`);
  return v;
}

/**
 * @param {string} source text between the braces
 * @returns {((inputs: number[]) => number) & {inputs: number, letters: string[]}} `letters[pin]` as written; throws when a value cannot be calculated
 */
export function compileFormula(source) {
  const text = source.replace(/@/g, " ").trim();
  const bad = () => new Error(`Formula not understood: ${text}`);
  const tokens = [];
  TOKENS.lastIndex = 0;
  while (TOKENS.lastIndex < text.length) {
    const m = TOKENS.exec(text);
    if (!m) throw bad();
    tokens.push(m[1]);
  }
  const letters = [...new Set(tokens.filter((t) => /^[A-Za-z]$/.test(t)).map((t) => t.toLowerCase()))].sort();
  let i = 0;
  const take = (t) => {
    if (tokens[i++] !== t) throw bad();
  };

  function choice() {
    const condition = level(0);
    if (tokens[i] !== "?") return condition;
    i++;
    const yes = choice();
    take(":");
    const no = choice();
    return (v) => (condition(v) !== 0 ? yes(v) : no(v));
  }
  function level(n) {
    if (n === LEVELS.length) return unary();
    let left = level(n + 1);
    while (LEVELS[n].includes(tokens[i])) {
      const op = OPERATORS[tokens[i++]];
      const a = left;
      const b = level(n + 1);
      left = (v) => real(op(a(v), b(v)));
    }
    return left;
  }
  function unary() {
    const t = tokens[i++];
    if (t === "!" || t === "-") {
      const x = unary();
      return t === "!" ? (v) => Number(x(v) === 0) : (v) => -x(v);
    }
    i--;
    return atom();
  }
  function atom() {
    const t = tokens[i++];
    if (t === "(") {
      const x = choice();
      take(")");
      return x;
    }
    if (t === undefined) throw bad();
    if (/^[\d.]/.test(t)) {
      const n = real(Number(t));
      return () => n;
    }
    if (/^[A-Za-z]$/.test(t)) {
      const k = letters.indexOf(t.toLowerCase());
      return (v) => v[k];
    }
    const fn = FUNCTIONS[t.toUpperCase()];
    if (fn && tokens[i] === "(") {
      i++;
      const x = choice();
      take(")");
      return (v) => certain(t, real(fn(x(v))));
    }
    if (/^\w/.test(t)) throw new Error(`"${t}" is not supported yet`);
    throw bad();
  }

  const run = choice();
  if (i !== tokens.length) throw bad();
  return Object.assign((inputs) => run(inputs.map(real)), {
    inputs: letters.length,
    letters: letters.map((l) => tokens.find((t) => t.toLowerCase() === l)),
  });
}
