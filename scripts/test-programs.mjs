#!/usr/bin/env node
// Command line of "Test all" (Program Tester, unit 20):
//   node scripts/test-programs.mjs <backup.xbk> [report.xlsx] [--before <before.xbk>] [--sheet <test sheet.xlsx>]
// Exit code: 0 every program passed, 1 a program failed, needs a look or was not tested, 2 nothing tested (wrong arguments, unreadable file).
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { nodeEnv } from "./node-env.mjs";
import { openBackup } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { readPrograms } from "../src/tools/program-tester/programs.js";
import { testBackup } from "../src/tools/program-tester/test-all.js";
import { exitCodeOf, overallOf, VERDICTS } from "../src/tools/program-tester/verdict.js";
import { buildTestWorkbook, readTestSheet, testReportName } from "../src/tools/program-tester/test-report.js";

const args = process.argv.slice(2);
let missing = false;
const option = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, value] = args.splice(i, 2);
  if (!value || value.startsWith("--")) missing = true;
  return value;
};
const beforeFile = option("--before");
const sheetFile = option("--sheet");
if (missing || !args.length || args.includes("--help") || args.some((a) => a.startsWith("--"))) {
  console.log("Usage: node scripts/test-programs.mjs <backup.xbk> [report.xlsx] [--before <before.xbk>] [--sheet <test sheet.xlsx>]");
  process.exit(args.includes("--help") ? 0 : 2);
}
process.on("uncaughtException", (e) => {
  console.error(`Not tested: ${e.message}`);
  process.exit(2);
});

const env = await nodeEnv();
async function read(file) {
  const backup = await openBackup(readFileSync(file), basename(file), env);
  const snapshot = await loadSnapshot(backup);
  // Snapshots may read lazily: the databases stay open until the end.
  return { programs: readPrograms(snapshot), server: backup.info.serverName, close: backup.close };
}
const after = await read(args[0]);
const before = beforeFile && (await read(beforeFile));
const sheet = sheetFile && (await readTestSheet(readFileSync(sheetFile), env.ExcelJS));

const result = await testBackup(after.programs, {
  before: before?.programs,
  sheet,
  onProgress: ({ done, total }) => process.stdout.write(`\rTested ${done} of ${total} programs`),
});
after.close();
before?.close();
const date = new Date();
const out = resolve(args[1] || testReportName({ server: after.server, date }));
writeFileSync(
  out,
  await buildTestWorkbook(result, env.ExcelJS, {
    backup: basename(args[0]),
    before: beforeFile && basename(beforeFile),
    sheet: sheetFile && basename(sheetFile),
    server: after.server,
    date,
  }),
);

const all = result.programs;
const count = (f) => all.filter(f).length;
const different = count((x) => x.versions && x.versions.result !== "Same");
const fails = all.flatMap((x) => x.sheet || []).filter((r) => r.result === "FAIL").length;
const verdicts = Object.fromEntries(VERDICTS.map((v) => [v, count((x) => x.verdict.verdict === v)]));
for (const x of all.filter((x) => x.verdict.verdict === "Fail")) console.log(`FAIL ${x.program.path}: ${x.verdict.reasons.join(" | ")}`);
console.log(
  `\nResult ${overallOf(result)}: ${VERDICTS.map((v) => `${verdicts[v]} ${v.toLowerCase()}`).join(", ")} (${all.length} programs).`,
);
if (before) console.log(`Before / after: ${count((x) => x.versions?.result === "Same")} same, ${different} not the same.`);
if (sheet)
  console.log(
    `Test sheet: ${all.flatMap((x) => x.sheet || []).length - fails} PASS, ${fails} FAIL, ${result.sheetProblems.length} rows not read.`,
  );
console.log(`Report written to ${out}`);
process.exit(exitCodeOf(result));
