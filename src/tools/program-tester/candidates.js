// The values "Test all" tries (unit 20): input values near the numbers the
// logic compares with, hold times from its delays, clock starts when it reads
// the clock, and a seeded random series so the same backup gives the same tests.
import { parseScript } from "./script-parser.js";
import { CLOCK, conditions } from "./script-simulator.js";
import { statementsOf } from "./goals.js";
import { delaysOf } from "./memory.js";

const FORMULAS = new Set(["XPB", "XPR", "XPI"]);
const CONSTANTS = new Set(["PVR", "PVI"]);
const CLOCK_BLOCKS = new Set(["SECOND", "MINUTE", "HOUR", "WDAY"]);
/** Blocks of a diagram that read the calendar, as the words of a script. */
const CALENDAR = { DATE: "DAY OF MONTH", MONTH: "MONTH OF YEAR" };
const NUMBER = /\d+\.?\d*|\.\d+/g;
const neat = (v) => Math.round(v * 1000) / 1000;
const key = (name) => name.toLowerCase();

/** Monday 5 January 2026, 00:00:00 local time: where every case starts unless it says otherwise. */
export const FIRST_DAY = () => new Date(2026, 0, 5);

/**
 * A random series that is the same for the same text (mulberry32 seeded with a hash of the text).
 * @returns {() => number} numbers in [0, 1)
 */
export function seeded(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Script statements of the main program, or null when the script cannot be read. */
function scriptOf(program) {
  try {
    return parseScript(program.code);
  } catch {
    return null;
  }
}

/** Clock words (SECOND, MINUTE, HOUR, …) a script reads, not counting its own variables of that name. */
function clockWordsOf(script) {
  const own = new Set(script.declared.map((d) => key(d.name)));
  const found = new Set();
  const visit = (node) => {
    if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === "object") {
      if (node.op === "name" && key(node.name) in CLOCK && !own.has(key(node.name))) found.add(node.name.toUpperCase());
      Object.values(node).forEach(visit);
    }
  };
  visit(script.lines);
  return found;
}

function* numbersIn(node) {
  if (Array.isArray(node)) for (const n of node) yield* numbersIn(n);
  else if (node && typeof node === "object") {
    if (node.op === "number") yield node.value;
    for (const n of Object.values(node)) if (typeof n === "object") yield* numbersIn(n);
  }
}

/** The input values at which a block of a diagram does something else. */
function limitsOf(b) {
  const numbers = b.param.split(",").map(Number);
  if (["HYST", "AHYST", "LIMIT", "PRCNT", "PO"].includes(b.type)) return numbers;
  if (b.type === "VECTOR") return numbers.slice(0, 2);
  if (b.type === "CURVE") return numbers.filter((_, i) => i % 2);
  if (b.type !== "SEQ") return [];
  const [stages, , , hysteresis] = numbers;
  const count = Math.min(Math.trunc(stages), 16);
  const on = Array.from({ length: Math.max(0, count) }, (_, i) => neat(((i + 1) * 100) / (count + 1)));
  return [...on, ...on.map((v) => neat(v + hysteresis))];
}

/** The numbers the logic compares with: numbers in formulas and constant blocks, saved analog settings, or numbers in the conditions of a script. */
export function comparedNumbers(program) {
  const found = [];
  if (program.kind === "Script") {
    const script = scriptOf(program);
    if (script) for (const c of conditions(script.lines)) found.push(...numbersIn(c));
  } else if (program.diagram)
    for (const b of program.diagram.values()) {
      if (FORMULAS.has(b.type)) found.push(...(b.param.match(NUMBER) || []).map(Number));
      if (CONSTANTS.has(b.type) && !b.name) found.push(Number(b.param));
      found.push(...limitsOf(b));
    }
  for (const s of program.settings) if (!s.digital && Number.isFinite(s.saved)) found.push(s.saved);
  return [...new Set(found)];
}

/**
 * Values to try for every input and setting: 0 and 1 for On / Off; otherwise 0, 1, 100,
 * the saved value and n − 1, n − 0.1, n, n + 0.1, n + 1 around every compared number n.
 * @returns {Map<string, number[]>} lower-case name → sorted values
 */
export function candidatesFor(program) {
  const compared = comparedNumbers(program);
  const result = new Map();
  for (const point of [...program.inputs, ...program.settings]) {
    if (point.digital) {
      result.set(key(point.name), [0, 1]);
      continue;
    }
    const values = new Set([0, 1, 100]);
    if (Number.isFinite(point.saved)) values.add(point.saved);
    for (const n of compared) for (const d of [-1, -0.1, 0, 0.1, 1]) values.add(neat(n + d));
    result.set(
      key(point.name),
      [...values].sort((a, b) => a - b),
    );
  }
  return result;
}

/** Time scales of a program in seconds: DELAY on and off times, the unit of RT, the stroke time of PIDA, a minute for SECOND, numbers a script compares TS with. */
function delayTimes(program) {
  const times = [];
  if (program.kind === "Script") {
    const script = scriptOf(program);
    if (script) {
      for (const c of conditions(script.lines)) for (const cmp of comparisonsWithTs(c)) times.push(...numbersIn(cmp));
      for (const s of statementsOf(script.lines)) if (s.kind === "wait") times.push(...numbersIn(s.value));
      if (clockWordsOf(script).has("SECOND")) times.push(60);
      // Date measures time (Date - start > n), often in a function with the delay as an argument.
      const codes = [program.code, ...(program.functions?.values() ?? [])];
      if (codes.some((c) => /\bdate\b/i.test(String(c).replace(/'.*$/gm, "")))) times.push(60, 600);
    }
  } else if (program.diagram)
    for (const b of program.diagram.values()) {
      const settings = b.param.split(",").map(Number);
      times.push(...(delaysOf(b) ?? []));
      if (b.type === "OSC" || b.type === "PIDI") times.push(...settings);
      if (b.type === "FILT") times.push(3 * settings[0]); // 95 % of the way
      if (b.type === "SEQ") times.push((Math.trunc(settings[0]) * settings[2]) / 1000);
      if (b.type === "NCYC") times.push((Math.abs(settings[1] - settings[0]) + 1) * (program.cycle || 1));
      if (b.type === "RT") times.push([3600, 60, 1][Number(b.param)]);
      if (b.type === "SECOND") times.push(60);
      if (b.type === "PIDA" || b.type === "PIDP") times.push(Number(b.param.split(",")[3]));
    }
  return times.filter((t) => Number.isFinite(t) && t > 0);
}

function* comparisonsWithTs(node) {
  if (!node || typeof node !== "object") return;
  const isTs = (x) => x?.op === "name" && key(x.name) === "ts";
  if (["=", "<>", "<", ">", "<=", ">="].includes(node.op) && (isTs(node.a) || isTs(node.b))) yield node;
  for (const n of [node.a, node.b, ...(node.args || [])]) yield* comparisonsWithTs(n);
}

/**
 * How long a step of a case holds its values: one cycle, each delay and one cycle less,
 * and a long hold of twice the longest delay (at least 10 cycles).
 * @returns {number[]} seconds, sorted
 */
export function holdTimes(program) {
  const cycle = program.cycle || 1;
  const delays = delayTimes(program);
  const times = new Set([cycle, Math.max(2 * Math.max(0, ...delays), 10 * cycle)]);
  for (const t of delays) {
    times.add(t);
    if (t - cycle > 0) times.add(neat(t - cycle));
  }
  return [...times].sort((a, b) => a - b);
}

/**
 * Where a case may start on the clock: Monday 5 January 2026 00:00:00; when the program
 * reads the clock also five cycles before every hour and minute (and their combinations) it
 * compares with, and before the first change of the hour, minute and day it reads (for a
 * comparison with a variable); every day of that week when it reads the weekday or Date.
 * @returns {Date[]}
 */
export function clockStarts(program) {
  const first = FIRST_DAY();
  const uses = new Set();
  if (program.kind === "Script") {
    if (/\bdate\b/i.test(program.code || "")) uses.add("DATE");
    const script = scriptOf(program);
    if (script) for (const word of clockWordsOf(script)) uses.add(word);
  } else if (program.diagram) {
    for (const b of program.diagram.values()) if (CLOCK_BLOCKS.has(b.type) || b.type in CALENDAR) uses.add(CALENDAR[b.type] ?? b.type);
  }
  if (!uses.size) return [first];
  const whole = comparedNumbers(program).filter(Number.isInteger);
  const hours = [0, ...(uses.has("HOUR") ? [1, ...whole.filter((n) => n >= 0 && n <= 23)] : [])];
  const minutes = [0, ...(uses.has("MINUTE") ? [1, ...whole.filter((n) => n >= 0 && n <= 59)] : [])];
  const before = 5 * (program.cycle || 1); // the long hold (10 cycles or more) passes the time
  const starts = [];
  const days = uses.has("WDAY") || uses.has("DATE") ? 7 : 1; // the weekday matters only to a program that reads it
  for (const n of uses.has(CALENDAR.DATE) ? new Set([2, ...whole.filter((n) => n >= 1 && n <= 30).flatMap((n) => [n, n + 1])]) : [])
    starts.push(new Date(2026, 0, n, 0, 0, -before));
  for (const n of uses.has(CALENDAR.MONTH) ? new Set([2, ...whole.filter((n) => n >= 1 && n <= 12).flatMap((n) => [n, n + 1])]) : [])
    starts.push(new Date(2026, n - 1, 1, 0, 0, -before));
  if (uses.has("DAY")) starts.push(new Date(2026, 0, 6, 0, 0, -before));
  for (let day = 0; day < days; day++) {
    starts.push(new Date(2026, 0, 5 + day));
    for (const h of hours) for (const m of minutes) if (h || m) starts.push(new Date(2026, 0, 5 + day, h, m, -before));
  }
  return [...new Map(starts.map((d) => [d.getTime(), d])).values()];
}
