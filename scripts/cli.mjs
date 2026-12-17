#!/usr/bin/env node
// Command line: node scripts/cli.mjs <before.xbk> <after.xbk> [report.xlsx] [--no-system] [--no-variables] [--server-settings] [--issues-only]
// Exit code: 0 PASS or REVIEW, 1 FAIL, 2 nothing validated (wrong arguments, unreadable backup, same backup twice).
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { nodeEnv } from "./node-env.mjs";
import { openBackup } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { compareSnapshots } from "../src/tools/upgrade-validator/compare.js";
import { buildWorkbook, reportFileName } from "../src/tools/upgrade-validator/report.js";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const files = args.filter((a) => !a.startsWith("--"));
if (files.length < 2 || flags.has("--help")) {
  console.log(
    "Usage: node scripts/cli.mjs <before.xbk> <after.xbk> [report.xlsx] [--no-system] [--no-variables] [--server-settings] [--issues-only]",
  );
  process.exit(files.length < 2 ? 2 : 0);
}

// Without this an error would end with exit code 1, the code for FAIL.
process.on("uncaughtException", (e) => {
  console.error(`Not validated: ${e.message}`);
  process.exit(2);
});

const env = await nodeEnv();
const snaps = [],
  backups = [];
for (const f of files.slice(0, 2)) {
  const b = await openBackup(readFileSync(f), basename(f), env, (m) => console.log(m));
  backups.push(b);
  snaps.push(await loadSnapshot(b, (m) => console.log(m)));
}
// Snapshots read type definitions lazily, so keep the databases open until here.
const result = await compareSnapshots(
  snaps[0],
  snaps[1],
  {
    includeSystem: !flags.has("--no-system"),
    includeVariables: !flags.has("--no-variables"),
    includeServer: flags.has("--server-settings"),
  },
  (m) => console.log(m),
);
backups.forEach((b) => b.close());
for (const w of result.pair.warnings) console.error(`Warning: ${w}`);
const out = resolve(files[2] || reportFileName(result));
writeFileSync(out, await buildWorkbook(result, env.ExcelJS, { includeMatches: !flags.has("--issues-only") }));

console.log(`\nResult: ${result.outcome.title} (${result.verdict})\n${result.outcome.text}`);
for (const n of result.outcome.notCompared) console.log(`Not compared: ${n}`);
console.log(
  Object.entries(result.sevCounts)
    .map(([k, v]) => `${k}: ${v}`)
    .join("  "),
);
console.log(`Report written to ${out}`);
process.exit(result.verdict === "FAIL" ? 1 : 0);
