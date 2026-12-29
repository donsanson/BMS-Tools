// Unit 24, part 2: the report names everything an engineer needs to close an item,
// and never leaves something out without saying so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup, DB_MEMBER } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { compareSnapshots } from "../src/tools/upgrade-validator/compare.js";
import { buildWorkbook } from "../src/tools/upgrade-validator/report.js";
import { makeBackup } from "./fixture.mjs";

const env = await nodeEnv();
const BASE = { scale: 690, setpoint: 150, script: "Numeric A\nA = 1\n", binding: true };
const SBO = { revision: "1.9.2.45", udtType: "private.Cabc123", time: "20260101-000000", ...BASE };
const EBO = { revision: "7.1.1.132", udtType: "udt.x.abc999", time: "20260105-000000", ...BASE };
const idOf = (name) => `(select Id from ObjectInstance where NAME='${name}')`;

async function backup(v, sql) {
  const zip = await env.JSZip.loadAsync(await makeBackup(env, v));
  const db = new env.SQL.Database(await zip.file(DB_MEMBER).async("uint8array"));
  db.exec(sql || "select 1");
  zip.file(DB_MEMBER, db.export());
  db.close();
  return loadSnapshot(await openBackup(await zip.generateAsync({ type: "uint8array" }), "x.xbk", env));
}
const run = async (oldSql, newSql, { before = {}, after = {}, options } = {}) =>
  compareSnapshots(await backup({ ...SBO, ...before }, oldSql), await backup({ ...EBO, ...after }, newSql), options);
const item = (r, no) => [...r.checklist.items, ...r.checklist.additional].find((i) => String(i.no) === no);
async function rows(r, name) {
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(r, env.ExcelJS));
  const out = [];
  wb.getWorksheet(name).eachRow((row) => out.push(row.values.slice(1).map((v) => String(v ?? ""))));
  return out;
}

const added = (n) =>
  Array.from(
    { length: n },
    (_, i) => `insert into ObjectInstance(ParentId,TypeName,NAME,DESCR) values (${idOf("Application")},'server.point.AV','Fresh ${i}','');`,
  ).join("");
/** A binding of `subject` to an object that is not there. */
const broken = (subject, name) => `
  insert into ObjectInstance(ParentId,TypeName,NAME,DESCR) values (${idOf("Application")},'system.placeholder.Nonexist','${name}','');
  insert into BindingEntry(SubjectId,SubjectPropertyId,TargetId,TargetProperty,Disabled)
    select ObjectInstanceId, Id, ${idOf(name)}, 'Value', 0 from PropertyInstance where ObjectInstanceId=${idOf(subject)} and Name='Value';`;
const stale = (name) =>
  `insert into ObjectInstance(ParentId,TypeName,NAME,DESCR) values (${idOf("Application")},'system.placeholder.Nonexist','${name}','');`;

test("the evidence sheet lists every object of an open item, however many", async () => {
  const r = await run("", added(70));
  const lines = (await rows(r, "Checklist Evidence")).filter((x) => x[0] === "A4").map((x) => x[4]);
  for (let i = 0; i < 70; i++) assert.ok(lines.includes(`Values: /Application/Fresh ${i}`), `Fresh ${i}`);
  assert.ok(!lines.some((l) => /and \d+ more/.test(l)));
});

test("a lost program is the first evidence of item 8, before all the identical ones", async () => {
  const program = (name) =>
    `insert into ObjectInstance(ParentId,TypeName,NAME,DESCR) select ParentId,TypeName,'${name}','' from ObjectInstance where NAME='Control';`;
  const kept = Array.from({ length: 70 }, (_, i) => program(`Program ${i}`)).join("");
  const r = await run(kept + program("Zone"), kept);
  assert.match(item(r, "8").evidence[0], /Zone: Missing in new/);
  assert.equal(item(r, "8").evidence.filter((e) => /: Identical/.test(e)).length, 71);
});

test("the Issues sheet names the check list item of each finding", async () => {
  const [head, ...lines] = await rows(await run("", "", { after: { setpoint: 99, scale: 400 } }), "Issues");
  const at = head.indexOf("Check list item");
  assert.ok(at >= 0);
  const of = (path) => lines.find((l) => l.some((c) => c.endsWith(path)))[at];
  assert.equal(of("/Setpoint"), "A3");
  assert.equal(of("/PT-01"), "5");
});

test("item 18 tells a binding that was broken before from one that broke in the upgrade", async () => {
  const both = await run(broken("Setpoint", "Gone"), broken("Setpoint", "Gone"));
  assert.match(item(both, "18").remark, /1 binding points to an object that does not exist, already so before the upgrade \(Setpoint\)/);
  const fresh = await run("", broken("Setpoint", "Gone"));
  assert.match(item(fresh, "18").remark, /1 binding points to an object that does not exist, new after the upgrade \(Setpoint\)/);
});

test("a missing object is listed with the bindings that use it", async () => {
  const r = await run("", broken("Setpoint", "Gone") + stale("Unused"));
  const note = (name) => r.references.find((x) => x.path.endsWith(name)).notes;
  assert.match(note("Gone"), /Used by \/Application\/Setpoint · Value/);
  assert.match(note("Unused"), /No binding uses it/);
  assert.match(item(r, "18").remark, /2 references to objects that do not exist, 1 used by a binding/);
});

test("a point whose binding was broken before and after says so", async () => {
  const r = await run(broken("Setpoint", "Gone"), broken("Setpoint", "Gone"));
  assert.match(r.points.find((p) => p.path === "/Application/Setpoint").notes, /do not resolve \(also before the upgrade\)/);
});

test("the new address of a device that became a TCP device is in the remark", async () => {
  const r = await run("", "", {
    before: { meter: "modbus.network.MasterDevice" },
    after: { meter: "modbus.network.TCPDevice", meterIp: "127.0.0.1" },
  });
  assert.match(item(r, "14").remark, /Meter \(MasterDevice → TCPDevice, IPAddress 127\.0\.0\.1/);
});

test("what an option left out is Not checked, not N/A", async () => {
  const r = await run("", "", { options: { includeSystem: false, includeVariables: false } });
  for (const no of ["1", "A3", "A5"]) assert.equal(item(r, no).status, "Not checked", no);
  assert.equal(item(r, "13").status, "N/A");
  assert.equal(r.checklist.summary["Not checked"], 3);
  const sheet = (await rows(r, "Database Validation")).flat().join("\n");
  assert.match(sheet, /Not checked = an option was off/);
});

test("the Summary says where the findings that open no item are", async () => {
  const text = (await rows(await run("", ""), "Summary")).flat().join("\n");
  assert.match(text, /Low and Info open no item: they are on the detail sheets/);
});
