// Test sheet (unit 20): the test cases as rows the engineer can read, correct
// against the sequence of operation and load again; each row then gets PASS or FAIL.
//
// A row with Set starts a step at its time; the step lasts until the next row with
// Set of the same case, the last one until the last row of the case. A row with
// Expected is checked at its time (the last cycle at or before it).
import { FIRST_DAY } from "./candidates.js";
import { runCase } from "./cases.js";

export const HEADER = ["Program", "Case", "Time (s)", "Set", "Expected", "Result", "Note"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const key = (text) => String(text).trim().toLowerCase();

/** A value as the sheet writes it: On / Off for digital points, "no value" for null. */
export const showValue = (v, digital) => (v === null ? "no value" : digital ? (v ? "On" : "Off") : String(Number(v.toPrecision(7))));
const pairs = (values, points) =>
  Object.entries(values)
    .map(([name, v]) => `${name} = ${showValue(v, points.find((p) => key(p.name) === key(name))?.digital)}`)
    .join("; ");

/** `Mon 00:00:00` … `Sun 23:59:59` in the week of 5 January 2026. */
export function clockText(date) {
  const day = Math.floor((date - FIRST_DAY()) / 86_400_000);
  const two = (n) => String(n).padStart(2, "0");
  return `${DAYS[day]} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

function readClock(text) {
  const m = /^(\w{3})\s+(\d{1,2}):(\d{2}):(\d{2})$/.exec(text.trim());
  const day = m ? DAYS.findIndex((d) => key(d) === key(m[1])) : -1;
  return day < 0 ? null : new Date(2026, 0, 5 + day, Number(m[2]), Number(m[3]), Number(m[4]));
}

/**
 * The rows of one program: one at the start of every step and at every check of its cases.
 * @returns {{program: string, case: number, time: number, set: string, expected: string}[]}
 */
export function sheetRows(program, exploration) {
  if (!exploration.testable) return [];
  const free = [...program.inputs, ...program.settings];
  const rows = [];
  exploration.cases.forEach((c, i) => {
    const r = runCase(program, c, { goals: [] });
    const byTime = new Map();
    const row = (time) => {
      if (!byTime.has(time)) byTime.set(time, { program: program.path, case: i + 1, time, set: "", expected: "" });
      return byTime.get(time);
    };
    let start = 0;
    c.steps.forEach((step, k) => {
      const parts = [];
      if (k === 0 && c.clock.getTime() !== FIRST_DAY().getTime()) parts.push(`Clock = ${clockText(c.clock)}`);
      if (Object.keys(step.set).length) parts.push(pairs(step.set, free));
      row(start).set = parts.join("; ");
      start = r.ends[k] + (program.cycle || 1);
    });
    for (const check of r.checks) row(check.time).expected = pairs(check.outputs, program.outputs);
    rows.push(...[...byTime.values()].sort((a, b) => a.time - b.time));
  });
  return rows;
}

const number = (text) => {
  const t = String(text).trim().replace(",", ".");
  return t !== "" && Number.isFinite(Number(t)) ? Number(t) : null;
};

/** On, Off, 1, 0 or a number (comma or point); "no value" is null; undefined when unreadable. */
function value(text) {
  const t = key(text);
  if (t === "on" || t === "true") return 1;
  if (t === "off" || t === "false") return 0;
  if (t === "no value") return null;
  return number(t) ?? undefined;
}

/** `Name = value; Name = value` → [[name, text]] */
const split = (text) =>
  String(text ?? "")
    .split(";")
    .map((part) => part.split("="))
    .filter((p) => p[0].trim())
    .map(([name, ...v]) => [name.trim(), v.join("=").trim()]);

/**
 * The cases of a test sheet, from the cell values of its sheet (the header row is found by its titles).
 * @param {unknown[][]} cells
 * @param {object[]} programs the programs of the backup, to find unknown programs and names
 * @returns {{cases: Map<string, {number: number, clock: Date, rows: {row: number, time: number, set?: object, expected?: object}[]}[]>, problems: string[]}}
 *   cases by program path
 */
export function readSheetRows(cells, programs) {
  const problems = [];
  const cases = new Map();
  const top = cells.findIndex((r) => r && key(r[0]) === "program" && key(r[3]) === "set");
  if (top < 0) return { cases, problems: ["The sheet has no header row Program, Case, Time (s), Set, Expected."] };
  const byPath = new Map(programs.map((p) => [key(p.path), p]));
  for (let i = top + 1; i < cells.length; i++) {
    const [path, caseNumber, timeText, setText, expectedText] = cells[i] || [];
    if (!String(path ?? "").trim()) continue;
    const at = `Row ${i + 1}`;
    const program = byPath.get(key(path));
    if (!program) {
      problems.push(`${at}: there is no program ${String(path).trim()} in this backup.`);
      continue;
    }
    const time = number(timeText);
    if (time === null) {
      problems.push(`${at}: the time "${timeText}" is not a number.`);
      continue;
    }
    const free = [...program.inputs, ...program.settings];
    const row = { row: i + 1, time };
    let bad = false;
    const read = (text, points, what) => {
      const out = {};
      for (const [name, v] of split(text)) {
        if (what === "set" && key(name) === "clock") {
          out.clock = readClock(v);
          if (!out.clock) bad = problems.push(`${at}: "${v}" is not a clock time like Tue 07:59:55.`);
          continue;
        }
        const point = points.find((p) => key(p.name) === key(name));
        if (!point) {
          bad = problems.push(`${at}: ${name} is not ${what === "set" ? "an input or setting" : "an output"} of ${program.path}.`);
          continue;
        }
        const x = value(v);
        if (x === undefined) bad = problems.push(`${at}: "${v}" is not a value (On, Off or a number).`);
        else if (x === null && what === "set") bad = problems.push(`${at}: "${v}" cannot be set: give On, Off or a number.`);
        else out[point.name] = x;
      }
      return out;
    };
    if (String(setText ?? "").trim()) row.set = read(setText, free, "set");
    if (String(expectedText ?? "").trim()) row.expected = read(expectedText, program.outputs, "expected");
    if (bad) continue;
    if (!cases.has(program.path)) cases.set(program.path, []);
    const list = cases.get(program.path);
    const n = Number(caseNumber);
    let c = list.find((x) => x.number === n);
    if (!c) list.push((c = { number: n, clock: FIRST_DAY(), rows: [] }));
    if (row.set?.clock) c.clock = row.set.clock;
    if (row.set) delete row.set.clock;
    c.rows.push(row);
  }
  for (const list of cases.values()) for (const c of list) c.rows.sort((a, b) => a.time - b.time);
  return { cases, problems };
}

/** Value of an output at a time, from its timeline. */
function valueAt(line, time) {
  let v = line[0]?.[1];
  for (const [t, x] of line) if (t <= time + 1e-9) v = x;
  return v;
}

const close = (actual, expected) =>
  expected === null || actual === null ? actual === expected : Math.abs(actual - expected) <= Math.max(0.01, Math.abs(expected) * 0.001);

/**
 * Runs the sheet's cases of one program.
 * @returns {{row: number, result: "PASS" | "FAIL", text: string}[]} one per row with Expected
 */
export function checkSheet(program, sheetCases = []) {
  const cycle = program.cycle || 1;
  const results = [];
  for (const c of sheetCases) {
    const starts = c.rows.filter((r) => r.set);
    const last = c.rows.at(-1).time;
    const steps = starts.map((r, k) => ({ set: r.set, hold: (starts[k + 1]?.time ?? last + cycle) - r.time }));
    // The run starts at 0 s; until the first row with Set nothing is set.
    if (!steps.length || starts[0].time > 0) steps.unshift({ set: {}, hold: starts[0]?.time ?? last + cycle });
    const run = runCase(program, { clock: c.clock, steps }, { goals: [] });
    for (const r of c.rows.filter((x) => x.expected)) {
      const wrong = Object.entries(r.expected)
        .map(([name, expected]) => [name, expected, valueAt(run.timeline[name], r.time)])
        .filter(([, expected, actual]) => !close(actual, expected));
      const digital = (name) => program.outputs.find((o) => o.name === name)?.digital;
      results.push({
        row: r.row,
        result: wrong.length ? "FAIL" : "PASS",
        text: wrong.map(([name, e, a]) => `${name} is ${showValue(a, digital(name))}, expected ${showValue(e, digital(name))}`).join("; "),
      });
    }
  }
  return results.sort((a, b) => a.row - b.row);
}
