// Test all (unit 20): every program of a backup explored, described and checked;
// with a backup from before the upgrade also compared, with a test sheet also run.
import { describeOutputs } from "./describe.js";
import { explore } from "./explore.js";
import { findingsOf } from "./findings.js";
import { outlineOf } from "./outline.js";
import { verdictOf } from "./verdict.js";
import { checkSheet, readSheetRows } from "./sheet.js";
import { compareVersions, matchPrograms } from "./versions.js";

/** Lets the screen draw between two programs. */
const pause = () => new Promise((done) => setTimeout(done, 0));

/**
 * @param {object[]} programs the programs of the backup (readPrograms)
 * @param {{before?: object[], sheet?: unknown[][], onProgress?: (p: {done: number, total: number, path: string}) => void,
 *   shouldStop?: () => boolean}} [options] `before`: the programs of the backup before the upgrade;
 *   `sheet`: the cell values of a filled-in test sheet
 * @returns {Promise<{programs: {program: object, exploration?: object, findings: object[], behaviour: Map<string, string>,
 *   versions?: object, sheet?: object[]}[], sheetProblems: string[], sheetCells?: unknown[][], stopped: boolean, before: boolean}>}
 *   programs in the order of the backup, then those only before
 */
export async function testBackup(programs, { before, sheet, onProgress, shouldStop } = {}) {
  const pairs = before ? matchPrograms(before, programs) : programs.map((p) => ({ after: p }));
  // the backup's own order first
  const order = [...pairs].sort(
    (a, b) => (a.after ? programs.indexOf(a.after) : Infinity) - (b.after ? programs.indexOf(b.after) : Infinity),
  );
  const read = sheet ? readSheetRows(sheet, programs) : { cases: new Map(), problems: [] };
  const results = [];
  let stopped = false;
  for (const pair of order) {
    if (shouldStop?.()) {
      stopped = true;
      break;
    }
    const program = pair.after ?? pair.before;
    let result;
    try {
      result = testOne(pair, program);
    } catch (e) {
      // One program that cannot be run must not end the run for the others.
      const exploration = { testable: false, reason: e.message };
      result = { program, exploration, findings: [{ level: "Check", text: `Could not be tested: ${e.message}` }], behaviour: new Map() };
      if (before) result.versions = { result: "Not testable", reason: e.message };
    }
    if (sheet && pair.after && !result.exploration.testable) {
      // Rows of a program that cannot be run are not skipped without a word.
      const rows = (read.cases.get(program.path) || []).flatMap((c) => c.rows.filter((r) => r.expected));
      result.sheet = rows.map((r) => ({ row: r.row, result: "Not tested", text: result.exploration.reason }));
    }
    result.verdict = verdictOf(result);
    results.push(result);
    onProgress?.({ done: results.length, total: order.length, path: program.path });
    await pause();
  }
  return { programs: results, sheetProblems: read.problems, sheetCells: sheet, stopped, before: !!before };

  function testOne(pair, program) {
    const exploration = pair.after && explore(pair.after);
    const result = pair.after
      ? { program, exploration, findings: findingsOf(program, exploration), behaviour: describeOutputs(program) }
      : { program, findings: [], behaviour: new Map() };
    if (pair.after?.isFunction) result.findings = [functionFinding(program)];
    if (pair.after) result.outline = outlineOf(program);
    if (before) result.versions = compareVersions(pair.before, pair.after, pair.before && explore(pair.before), exploration);
    if (sheet && pair.after && exploration.testable) result.sheet = checkSheet(program, read.cases.get(program.path));
    return result;
  }

  /** A script function runs inside its callers: the programs whose function code is this code. */
  function functionFinding(fct) {
    const callers = programs.filter((p) => [...(p.functions?.values() ?? [])].includes(fct.code)).map((p) => p.name);
    return callers.length
      ? { level: "Info", text: `A script function: it is tested inside the programs that call it: ${callers.join(", ")}.` }
      : { level: "Check", text: "A script function that no program of this backup calls: it never runs." };
  }
}

/**
 * A result copied back from the background worker holds copies of the programs; the screen
 * compares programs by identity (the program on the bench, Replay), so each is put back.
 * @param {{programs: {program: {path: string}}[]}} result @param {object[]} programs @param {object[]} [before]
 */
export function relinkResult(result, programs, before = []) {
  const byPath = (list) => new Map(list.map((p) => [p.path, p]));
  const after = byPath(programs);
  const old = byPath(before);
  for (const x of result.programs) x.program = after.get(x.program.path) ?? old.get(x.program.path) ?? x.program;
  return result;
}
