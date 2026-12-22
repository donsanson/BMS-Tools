// One result per program of "Test all" (unit 20), from what the cases showed:
//   Fail        an error of the program's own logic in some case, a difference from the
//               backup before the upgrade, or a row of the test sheet that failed;
//   Check       something an engineer must look at (a goal not reached, an output that never
//               changes, an input not connected, a name the tester does not know);
//   Pass        none of these;
//   Not tested  the tester cannot run it (the reason says why); never counted as passed;
//   In callers  a script function, run inside the programs that call it.

/**
 * @param {{program: object, exploration?: object, findings: {level: string, text: string}[],
 *   versions?: {result: string, reason?: string}, sheet?: {result: string, text?: string}[]}} x a program of testBackup
 * @returns {{verdict: "Fail" | "Check" | "Pass" | "Not tested" | "In callers", reasons: string[]}}
 */
export function verdictOf(x) {
  const fails = x.findings.filter((f) => f.level === "Fail").map((f) => f.text);
  const versions = x.versions?.result;
  if (versions === "Different") fails.push(`Different from before the upgrade: ${differenceText(x.versions)}`);
  if (versions === "Only before") fails.push("The program is missing after the upgrade.");
  for (const r of x.sheet ?? []) if (r.result === "FAIL") fails.push(`Test sheet: ${r.text}`);
  if (fails.length) return { verdict: "Fail", reasons: fails };
  const checks = x.findings.filter((f) => f.level === "Check").map((f) => f.text);
  if (versions === "Only after") checks.push("The program is new: there is none before the upgrade.");
  if (versions === "Not testable") checks.push(`Not compared with before the upgrade: ${x.versions.reason ?? "a version cannot be run"}`);
  if (x.program.isFunction) return checks.length ? { verdict: "Check", reasons: checks } : { verdict: "In callers", reasons: [] };
  if (!x.exploration?.testable) return { verdict: "Not tested", reasons: [x.exploration?.reason ?? "Not run."] };
  if (checks.length) return { verdict: "Check", reasons: checks };
  return { verdict: "Pass", reasons: [] };
}

/** The verdicts in the order a report counts them. */
export const VERDICTS = ["Fail", "Check", "Not tested", "Pass", "In callers"];

/** The result of a whole run: FAIL when a program fails, CHECK when one needs a look or was not tested, else PASS. */
export function overallOf(result) {
  const verdicts = result.programs.map((x) => (x.verdict ?? verdictOf(x)).verdict);
  if (verdicts.includes("Fail")) return "FAIL";
  if (result.stopped || result.sheetProblems?.length || verdicts.some((v) => v === "Check" || v === "Not tested")) return "CHECK";
  return "PASS";
}

/** Exit code of the command line: 0 when the whole run passed, 1 otherwise. */
export const exitCodeOf = (result) => (overallOf(result) === "PASS" ? 0 : 1);

/** The first difference between the versions in words. */
function differenceText({ reason, first }) {
  if (!first) return reason;
  const value = (v) => (v === null || v === undefined ? "no value" : String(v));
  return `${first.output} is ${value(first.before)} before and ${value(first.after)} after at ${first.time} s: the case is in Differences.`;
}
