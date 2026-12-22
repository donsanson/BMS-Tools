// "Test all" on real backups (the pairs of `.local-test/upgrade-sites.json`, see
// upgrade-site.test.mjs). Skipped when they are not on this computer.
// An upgrade does not change program logic, so before / after must be Same for every
// program; the report's Test sheet, loaded again, must give PASS on every row.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { readPrograms } from "../src/tools/program-tester/programs.js";
import { checkSheet, readSheetRows } from "../src/tools/program-tester/sheet.js";
import { testBackup } from "../src/tools/program-tester/test-all.js";
import { buildTestWorkbook, readTestSheet } from "../src/tools/program-tester/test-report.js";

const CONFIG = ".local-test/upgrade-sites.json";
const sites = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, "utf8")) : {};
const env = await nodeEnv();
const read = async (file) => readPrograms(await loadSnapshot(await openBackup(readFileSync(resolve(".local-test", file)), file, env)));

for (const [site, files] of Object.entries(sites))
  test(`${site}: before / after is Same for every program; the Test sheet gives PASS on every row`, async () => {
    const [before, after] = [await read(files.old), await read(files.new)];
    const result = await testBackup(after, { before });
    for (const x of result.programs) {
      if (x.program.isFunction) assert.equal(x.versions.result, "Not testable", x.program.path);
      else assert.equal(x.versions.result, "Same", `${x.program.path}: ${JSON.stringify(x.versions)}`);
    }

    const cells = await readTestSheet(await buildTestWorkbook(result, env.ExcelJS, { date: new Date() }), env.ExcelJS);
    const { cases, problems } = readSheetRows(cells, after);
    assert.deepEqual(problems, []);
    let rows = 0;
    for (const p of after)
      for (const r of checkSheet(p, cases.get(p.path))) {
        rows++;
        assert.equal(r.result, "PASS", `${p.path} row ${r.row}: ${r.text}`);
      }
    assert.ok(rows > 0);
  });
