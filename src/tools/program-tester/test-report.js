// Excel report of "Test all" (unit 20): Summary, Findings, Not reached, Differences,
// Behaviour and the Test sheet, which the engineer corrects and loads again.
import { BRAND, STATUS_STYLE, addTable, solid } from "../../core/excel.js";
import { FIRST_DAY } from "./candidates.js";
import { HEADER, clockText, sheetRows, showValue } from "./sheet.js";
import { outlineOf } from "./outline.js";
import { overallOf, verdictOf, VERDICTS } from "./verdict.js";

const LEVEL_STYLE = { Fail: STATUS_STYLE.NOK, Check: STATUS_STYLE["Site test"], Info: STATUS_STYLE["N/A"] };
const RESULT_STYLE = {
  PASS: STATUS_STYLE.OK,
  FAIL: STATUS_STYLE.NOK,
  Same: STATUS_STYLE.OK,
  Different: STATUS_STYLE.NOK,
  "Not testable": STATUS_STYLE["Site test"],
  "Not tested": STATUS_STYLE["Site test"],
  Reached: STATUS_STYLE.OK,
  "Not reached": STATUS_STYLE["Site test"],
};

/** Colours the cells of one column by their text. */
function colour(ws, key, styles) {
  const column = ws.getColumn(key);
  column.eachCell((cell, row) => {
    const style = row > 1 && styles[cell.value];
    if (style) {
      cell.fill = solid(style.fill);
      cell.font = { bold: true, color: { argb: style.font } };
    }
  });
}

const percent = (x) =>
  x.exploration?.testable ? Math.round((1000 * x.exploration.reached.size) / (x.exploration.goals.length || 1)) / 10 : "";
const digitalOutput = (program, name) => program.outputs.find((o) => o.name === name)?.digital;

/** A case in one line: `A = On; T = 20 for 10 s, then B = Off for 4 s`. */
export function caseText(program, testCase) {
  const free = [...program.inputs, ...program.settings];
  const digital = (name) => free.find((p) => p.name.toLowerCase() === name.toLowerCase())?.digital;
  const start = testCase.clock && new Date(testCase.clock);
  const from = start && start.getTime() !== FIRST_DAY().getTime() ? `From ${clockText(start)}: ` : "";
  return (
    from +
    testCase.steps
      .map(
        (s) =>
          `${
            Object.entries(s.set)
              .map(([n, v]) => `${n} = ${showValue(v, digital(n))}`)
              .join("; ") || "nothing set"
          } for ${s.hold} s`,
      )
      .join(", then ")
  );
}

/**
 * What was tested in a program: one row per goal, with the source line of a script goal,
 * whether a case reached it and the first case that did (numbered as in the Test sheet).
 * @returns {{goal: string, result: "Reached" | "Not reached", case: number | "", caseText: string}[]}
 */
export function coverageRows(program, exploration) {
  if (!exploration?.testable) return [];
  const lines = (program.code || "").split(/\r\n?|\n/);
  return exploration.goals.map((g) => {
    const at = exploration.proof?.get(g.id);
    const source = program.kind === "Script" && g.where?.line ? (lines[g.where.line - 1] ?? "").replace(/'.*$/, "").trim() : "";
    return {
      goal: source ? `${g.text}: ${source}` : g.text,
      result: exploration.reached.has(g.id) ? "Reached" : "Not reached",
      case: at === undefined ? "" : at + 1,
      caseText: at === undefined ? "" : caseText(program, exploration.cases[at]),
    };
  });
}

/** The outline of a program as rows: Purpose, Reads, Writes, each step, Timing, Functions. */
function logicRows(x) {
  const o = x.outline ?? outlineOf(x.program);
  const program = x.program.path;
  return [
    o.purpose && { program, part: "Purpose", text: o.purpose },
    o.summary && { program, part: "In short", text: o.summary },
    { program, part: "Reads", text: o.reads.join(", ") || "nothing" },
    { program, part: "Writes", text: o.writes.join(", ") || "nothing" },
    ...o.steps.map((s) => ({ program, part: `Step ${s.name}`, text: s.text })),
    ...o.timing.map((text) => ({ program, part: "Timing", text })),
    ...o.functions.map((text) => ({ program, part: "Function", text })),
    ...[...(x.exploration?.tried ?? [])].map(([name, values]) => ({
      program,
      part: "Values tried",
      text: `${name}: ${values.map((v) => +v.toFixed(3)).join(", ")}`,
    })),
  ].filter(Boolean);
}

function addSummary(wb, result, meta) {
  const ws = wb.addWorksheet("Summary", { properties: { tabColor: { argb: BRAND.green } }, views: [{ showGridLines: false }] });
  ws.columns = [{ width: 34 }, { width: 18 }, { width: 70 }];
  const line = (a, b = "", c = "", style = {}) => {
    const cells = [a, b, c];
    while (cells.length > 1 && cells.at(-1) === "") cells.pop();
    const row = ws.addRow(cells);
    row.font = { bold: !!style.bold, size: style.size || 11, color: { argb: style.color || BRAND.ink } };
    row.alignment = { vertical: "top", wrapText: true };
    return row;
  };
  const tested = result.programs.filter((x) => x.exploration?.testable);
  const full = tested.filter((x) => x.exploration.reached.size === x.exploration.goals.length);
  const findings = result.programs.flatMap((x) => x.findings);
  const count = (list, f) => list.filter(f).length;

  line("Program Test Report", "", "", { bold: true, size: 18, color: BRAND.green });
  line(`${meta.server || "Server"}: ${meta.backup || ""}`, "", "", { color: BRAND.muted });
  line(`Tested ${meta.date.toLocaleString("en-GB")}`, "", "", { color: BRAND.muted });
  if (meta.before) line("Compared with", meta.before);
  if (meta.sheet) line("Test sheet loaded", meta.sheet);
  if (result.stopped) line("The run was stopped: not every program was tested.", "", "", { bold: true, color: "FF9B1C1C" });
  line("");
  const overall = overallOf(result);
  const verdicts = result.programs.map((x) => (x.verdict ?? verdictOf(x)).verdict);
  const failing = count(verdicts, (v) => v === "Fail");
  const looks = count(verdicts, (v) => v === "Check" || v === "Not tested");
  const resultRow = line(
    "Result",
    overall,
    overall === "FAIL"
      ? `${failing} ${failing === 1 ? "program fails" : "programs fail"}: see Findings.`
      : overall === "CHECK"
        ? looks
          ? `${looks} ${looks === 1 ? "program needs" : "programs need"} a look: see Findings.`
          : result.stopped
            ? "The run was stopped: not every program was tested."
            : "Rows of the test sheet could not be read: see Rows not read below."
        : "Every program passed.",
    { bold: true, size: 13 },
  );
  const style = { FAIL: STATUS_STYLE.NOK, CHECK: STATUS_STYLE["Site test"], PASS: STATUS_STYLE.OK }[overall];
  resultRow.getCell(2).fill = solid(style.fill);
  resultRow.getCell(2).font = { bold: true, size: 13, color: { argb: style.font } };
  for (const v of VERDICTS)
    line(
      v,
      count(verdicts, (x) => x === v),
    );
  line(
    "What Pass means",
    "",
    "No error of the program's own logic in any case, every goal reached apart from those listed for information, nothing to check. It does not prove the program does " +
      "what the sequence of operation asks: for that, load the corrected Test sheet or the backup before the upgrade, " +
      "where a different result is a Fail.",
  );
  line(
    "Values tried",
    "",
    "For an analog input or setting: 0, 1, 100, its saved value, and each number the program compares with, at it and 0.1 and 1 " +
      "on each side; the search for a condition also steps further out. Values far from these, for example below zero for an " +
      "outside temperature, may not have been tried. On / Off inputs: both.",
  );
  line("");
  line("Programs", result.programs.length);
  line("Tested", tested.length);
  line(
    "Not testable",
    count(result.programs, (x) => x.exploration && !x.exploration.testable),
    "The reason is in Findings.",
  );
  line("Every goal reached", full.length, "Each condition both ways, each branch, each timer, each output changed.");
  const sum = (f) => tested.reduce((n, x) => n + f(x.exploration.faults), 0);
  line(
    "Faulty copies caught",
    `${sum((f) => f.caught)} of ${sum((f) => f.total)}`,
    "A small change to one block (a delay one cycle longer, a comparison turned round, AND for OR, …) shows at an output in some case.",
  );
  line(
    "Findings to check",
    count(findings, (f) => f.level === "Check"),
  );
  line(
    "Findings for information",
    count(findings, (f) => f.level === "Info"),
  );
  if (result.before) {
    line("");
    line("Before / after", "", "", { bold: true, size: 13, color: BRAND.greenDark });
    for (const r of ["Same", "Different", "Only before", "Only after", "Not testable"])
      line(
        r,
        count(result.programs, (x) => x.versions?.result === r),
      );
  }
  const rows = result.programs.flatMap((x) => x.sheet || []);
  if (rows.length || result.sheetProblems.length) {
    line("");
    line("Test sheet", "", "", { bold: true, size: 13, color: BRAND.greenDark });
    line(
      "PASS",
      count(rows, (r) => r.result === "PASS"),
    );
    line(
      "FAIL",
      count(rows, (r) => r.result === "FAIL"),
    );
    line("Rows not read", result.sheetProblems.length, result.sheetProblems.slice(0, 20).join("\n"));
  }
  line("");
  line(
    "How it was tested",
    "",
    "Each program ran in a simulator: inputs and settings were set to the values the program compares with, just below, at and above them, " +
      "held for its timer times, until each condition was seen true and false. The Test sheet lists every case with the outputs it gave; " +
      "correct the Expected column against the sequence of operation and load the sheet again to get PASS or FAIL.",
  );

  line("");
  const head = line("Program", "Coverage %", "Result", { bold: true, color: BRAND.white });
  head.eachCell((c) => (c.fill = solid(BRAND.green)));
  for (const x of result.programs) {
    const { verdict, reasons } = x.verdict ?? verdictOf(x);
    line(
      x.program.path,
      percent(x),
      reasons.length ? `${verdict}: ${reasons[0]}${reasons.length > 1 ? ` (and ${reasons.length - 1} more)` : ""}` : verdict,
    );
  }
}

/** The rows of the Test sheet: the loaded sheet with its results, or the cases of this run. */
function testSheetRows(result) {
  if (!result.sheetCells) return result.programs.flatMap((x) => (x.exploration ? sheetRows(x.program, x.exploration) : []));
  const top = result.sheetCells.findIndex((r) => r && String(r[0]).trim().toLowerCase() === "program");
  const byRow = new Map(result.programs.flatMap((x) => x.sheet || []).map((r) => [r.row, r]));
  for (const p of result.sheetProblems) {
    const row = Number(/^Row (\d+):/.exec(p)?.[1]);
    byRow.set(row, { result: "", text: `Not read: ${p.replace(/^Row \d+: /, "")}` });
  }
  return result.sheetCells.slice(top + 1).map((cells, k) => {
    const r = byRow.get(top + 2 + k);
    return {
      program: cells[0],
      case: cells[1],
      time: cells[2],
      set: cells[3],
      expected: cells[4],
      result: r?.result ?? "",
      note: r?.text ?? "",
    };
  });
}

/**
 * @param result testBackup's result
 * @param ExcelJS the ExcelJS module
 * @param {{backup?: string, before?: string, sheet?: string, server?: string, date: Date}} meta
 *   `before`, `sheet`: file names of the backup compared with and of the loaded test sheet
 * @returns {Promise<Uint8Array>} xlsx bytes
 */
export async function buildTestWorkbook(result, ExcelJS, meta) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "BMS Tools Program Tester";
  wb.created = meta.date;
  addSummary(wb, result, meta);

  const findings = result.programs.flatMap((x) =>
    x.findings.map((f) => ({
      program: x.program.path,
      level: f.level,
      text: f.text,
      case: f.case === undefined ? "" : f.case + 1,
      time: f.time ?? "",
    })),
  );
  colour(
    addTable(
      wb,
      "Findings",
      [
        { header: "Program", key: "program", width: 50 },
        { header: "Level", key: "level", width: 10 },
        { header: "Finding", key: "text", width: 90 },
        { header: "Case", key: "case", width: 8 },
        { header: "Time (s)", key: "time", width: 10 },
      ],
      findings,
    ),
    "level",
    LEVEL_STYLE,
  );

  const open = result.programs.flatMap((x) =>
    x.exploration?.testable
      ? x.exploration.goals
          .filter((g) => !x.exploration.reached.has(g.id))
          .map((g) => ({ program: x.program.path, goal: g.text, level: g.level }))
      : [],
  );
  colour(
    addTable(
      wb,
      "Not reached",
      [
        { header: "Program", key: "program", width: 50 },
        { header: "Goal no case reached", key: "goal", width: 90 },
        { header: "Level", key: "level", width: 10 },
      ],
      open,
    ),
    "level",
    LEVEL_STYLE,
  );

  const differences = result.programs
    .filter((x) => x.versions)
    .map(({ program, versions: v }) => ({
      program: program.path,
      result: v.result,
      reason: v.reason || "",
      case: v.first ? caseText(program, v.first.testCase) : "",
      time: v.first?.time ?? "",
      output: v.first?.output ?? "",
      before: v.first ? showValue(v.first.before, digitalOutput(program, v.first.output)) : "",
      after: v.first ? showValue(v.first.after, digitalOutput(program, v.first.output)) : "",
    }));
  colour(
    addTable(
      wb,
      "Differences",
      [
        { header: "Program", key: "program", width: 50 },
        { header: "Result", key: "result", width: 13 },
        { header: "Reason", key: "reason", width: 50 },
        { header: "First different case", key: "case", width: 60 },
        { header: "Time (s)", key: "time", width: 10 },
        { header: "Output", key: "output", width: 18 },
        { header: "Before upgrade", key: "before", width: 14 },
        { header: "After upgrade", key: "after", width: 14 },
      ],
      differences,
      { oldKeys: ["before"], newKeys: ["after"] },
    ),
    "result",
    RESULT_STYLE,
  );

  addTable(
    wb,
    "Logic",
    [
      { header: "Program", key: "program", width: 50 },
      { header: "Part", key: "part", width: 22 },
      { header: "What the program does", key: "text", width: 110 },
    ],
    result.programs.filter((x) => x.exploration).flatMap(logicRows),
  );

  colour(
    addTable(
      wb,
      "Coverage",
      [
        { header: "Program", key: "program", width: 50 },
        { header: "Goal", key: "goal", width: 70 },
        { header: "Result", key: "result", width: 12 },
        { header: "Case", key: "case", width: 7 },
        { header: "What the case does", key: "caseText", width: 70 },
      ],
      result.programs.flatMap((x) => coverageRows(x.program, x.exploration).map((r) => ({ program: x.program.path, ...r }))),
    ),
    "result",
    RESULT_STYLE,
  );

  addTable(
    wb,
    "Behaviour",
    [
      { header: "Program", key: "program", width: 50 },
      { header: "Output", key: "output", width: 22 },
      { header: "What sets it", key: "text", width: 110 },
    ],
    result.programs.flatMap((x) => [...x.behaviour].map(([output, text]) => ({ program: x.program.path, output, text }))),
  );

  const [program, kase, time, set, expected, res, note] = HEADER;
  colour(
    addTable(
      wb,
      "Test sheet",
      [
        { header: program, key: "program", width: 50 },
        { header: kase, key: "case", width: 7 },
        { header: time, key: "time", width: 10 },
        { header: set, key: "set", width: 50 },
        { header: expected, key: "expected", width: 50 },
        { header: res, key: "result", width: 9 },
        { header: note, key: "note", width: 50 },
      ],
      testSheetRows(result),
    ),
    "result",
    RESULT_STYLE,
  );

  return new Uint8Array(await wb.xlsx.writeBuffer());
}

/** Plain text of a cell value (rich text, formula result, hyperlink). */
function plain(v) {
  if (v === null || v === undefined) return "";
  if (typeof v !== "object" || v instanceof Date) return v;
  if (v.richText) return v.richText.map((t) => t.text).join("");
  if ("result" in v) return v.result ?? "";
  if ("text" in v) return v.text;
  return String(v);
}

/**
 * The cell values of a workbook's "Test sheet" (or its first sheet), row by row from row 1;
 * column A is index 0.
 * @returns {Promise<unknown[][]>}
 */
export async function readTestSheet(bytes, ExcelJS) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const ws = wb.getWorksheet("Test sheet") || wb.worksheets[0];
  const cells = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    cells[n - 1] = Array.from({ length: Math.max(7, row.cellCount) }, (_, i) => plain(row.getCell(i + 1).value));
  });
  return Array.from(cells, (r) => r || []);
}

/** `Program test <server> <yyyy-mm-dd>.xlsx` */
export function testReportName({ server, date }) {
  const two = (n) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return `Program test ${(server || "backup").replace(/[\\/:*?"<>|]+/g, "_")} ${day}.xlsx`;
}
