import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { compareSnapshots } from "../src/tools/upgrade-validator/compare.js";
import { buildWorkbook } from "../src/tools/upgrade-validator/report.js";
import { CHECKLIST, STATUS } from "../src/tools/upgrade-validator/checklist.js";
import { makeBackup } from "./fixture.mjs";

const env = await nodeEnv();

async function run(oldV, newV) {
  const base = { scale: 690, setpoint: 150, script: "Numeric A\nA = 1\n", binding: true };
  const a = await openBackup(await makeBackup(env, { revision: "1.9.2.45", udtType: "private.Cabc123", ...base, ...oldV }), "old.xbk", env);
  const b = await openBackup(await makeBackup(env, { revision: "7.1.1.132", udtType: "udt.x.abc999", ...base, ...newV }), "new.xbk", env);
  const r = await compareSnapshots(await loadSnapshot(a), await loadSnapshot(b));
  a.close();
  b.close();
  return r;
}
const item = (r, no) => r.checklist.items.find((i) => i.no === no);

test("the check list has the 18 sign-off criteria in order", () => {
  assert.deepEqual(
    CHECKLIST.map((c) => c.no),
    Array.from({ length: 18 }, (_, i) => i + 1),
  );
  for (const c of CHECKLIST) assert.ok(c.group && c.text && typeof c.evaluate === "function");
});

test("identical backups: criteria pass, unused interfaces are N/A, simulation is a site test", async () => {
  const r = await run({}, {});
  assert.equal(r.checklist.items.length, 18);
  assert.equal(item(r, 5).status, STATUS.OK, item(r, 5).remark);
  assert.equal(item(r, 8).status, STATUS.OK, item(r, 8).remark);
  assert.equal(item(r, 9).status, STATUS.SITE);
  for (const no of [13, 14, 15, 16, 17]) assert.equal(item(r, no).status, STATUS.NA);
  assert.equal(item(r, 18).status, STATUS.OK, item(r, 18).remark);
  for (const i of r.checklist.items) assert.ok(i.remark, `item ${i.no} has a remark`);
});

test("changes are reported against the right criterion", async () => {
  const r = await run({}, { scale: 400, binding: false, forced: true, dropTrend: true, script: "Numeric A\nA = 2\n" });
  assert.equal(item(r, 5).status, STATUS.NOK, "IO point scaling changed");
  assert.match(item(r, 5).remark, /1 different/);
  assert.equal(item(r, 8).status, STATUS.NOK, "program code and binding changed");
  assert.equal(item(r, 10).status, STATUS.NOK, "a variable is missing");
  assert.equal(item(r, 11).status, STATUS.NOK, "a value is newly forced");
  assert.match(item(r, 11).remark, /newly forced/);
  assert.equal(item(r, 18).status, STATUS.NOK, "a binding was lost");
});

test("every point gets a roll-up of settings, value and bindings", async () => {
  const r = await run({}, { setpoint: 99 });
  const sp = r.points.find((p) => p.path === "/Application/Setpoint");
  assert.equal(sp.oldValue, "150");
  assert.equal(sp.newValue, "99");
  assert.equal(sp.valueStatus, "Different");
  const io = r.points.find((p) => p.path === "/IO Bus/PT-01");
  assert.equal(io.status, "Complete");
  assert.equal(io.readByAfter, 1, "the program reads the IO point");
});

test("the report has the filled check list right after the summary", async () => {
  const r = await run({}, {});
  const bytes = await buildWorkbook(r, env.ExcelJS);
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  assert.equal(wb.worksheets[1].name, "Database Validation");
  assert.ok(wb.getWorksheet("Checklist Evidence"));
  assert.ok(wb.getWorksheet("Points"));
  const ws = wb.worksheets[1];
  assert.equal(ws.getCell("C4").value, CHECKLIST[0].text);
  assert.equal(ws.getCell("D9").value, STATUS.OK); // item 6: IO bus bindings
});
