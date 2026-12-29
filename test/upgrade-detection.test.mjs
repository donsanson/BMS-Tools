// Unit 14: every fault the comparison finds reaches the check list, and a wrong
// pair of backups is refused or flagged. One synthetic fault per test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup, DB_MEMBER } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { compareSnapshots } from "../src/tools/upgrade-validator/compare.js";
import { checkPair, placeFiles } from "../src/tools/upgrade-validator/pair.js";
import { buildWorkbook } from "../src/tools/upgrade-validator/report.js";
import { makeBackup } from "./fixture.mjs";

const env = await nodeEnv();
const BASE = { scale: 690, setpoint: 150, script: "Numeric A\nA = 1\n", binding: true };
const SBO = { revision: "1.9.2.45", udtType: "private.Cabc123", time: "20260101-000000", ...BASE };
const EBO = { revision: "7.1.1.132", udtType: "udt.x.abc999", time: "20260105-000000", ...BASE };

async function compareBytes(oldBytes, newBytes, options) {
  const a = await openBackup(oldBytes, "old.xbk", env);
  const b = await openBackup(newBytes, "new.xbk", env);
  try {
    return await compareSnapshots(await loadSnapshot(a), await loadSnapshot(b), options);
  } finally {
    a.close();
    b.close();
  }
}
const run = async (oldV = {}, newV = {}, options = {}) =>
  compareBytes(await makeBackup(env, { ...SBO, ...oldV }), await makeBackup(env, { ...EBO, ...newV }), options);
const items = (r) => [...r.checklist.items, ...r.checklist.additional];
const nok = (r) => items(r).flatMap((i) => (i.status === "NOK" ? [String(i.no)] : []));
const item = (r, no) => items(r).find((i) => String(i.no) === no);

// ---------------- planted faults ----------------
// Each: fault in the "after" backup, the row it must produce, the verdict and the items it must make NOK.
const FAULTS = {
  "IO point deleted": { v: { dropIo: true }, row: ["objects", "Missing in new", "Critical"], verdict: "FAIL", nok: ["5"] },
  "value point deleted": { v: { dropTrend: true }, row: ["objects", "Missing in new", "Critical"], verdict: "FAIL", nok: ["10"] },
  "alarm deleted": { v: { dropAlarm: true }, row: ["objects", "Missing in new", "Critical"], verdict: "FAIL", nok: ["7"] },
  "trend log deleted": { v: { dropLog: true }, row: ["objects", "Missing in new", "Critical"], verdict: "FAIL", nok: ["12", "18"] },
  "object renamed": {
    v: { logName: "Renamed_TL" },
    row: ["objects", "Missing in new", "Critical"],
    verdict: "FAIL",
    nok: ["12", "18", "A4"],
  },
  "binding removed": { v: { binding: false }, row: ["bindings", "Missing in new", "Critical"], verdict: "FAIL", nok: ["6", "8", "18"] },
  "IO scaling changed": { v: { scale: 400 }, row: ["properties", "Mismatch", "High"], verdict: "REVIEW", nok: ["5"] },
  "description changed": { v: { descr: "Edited" }, row: ["objects", "Description changed", "Medium"], verdict: "REVIEW", nok: ["5"] },
  "entered setpoint changed": { v: { setpoint: 99 }, row: ["properties", "Mismatch", "Medium"], verdict: "REVIEW", nok: ["A3"] },
  "value forced": { v: { forced: true }, row: ["properties", "Forced in new", "High"], verdict: "REVIEW", nok: ["11"] },
  "IO point forced": { v: { forcedIo: true }, row: ["properties", "Forced in new", "High"], verdict: "REVIEW", nok: ["5"] },
  "alarm type changed": {
    v: { alarmType: "alarm.OutOfRange" },
    row: ["objects", "Type changed", "Medium"],
    verdict: "REVIEW",
    nok: ["A6"],
  },
  "application binding re-pointed": {
    v: { logSource: "Trend helper" },
    row: ["bindings", "Source changed", "High"],
    verdict: "REVIEW",
    nok: ["18"],
  },
  "application binding disabled": {
    v: { logDisabled: true },
    row: ["bindings", "Disabled in new", "High"],
    verdict: "REVIEW",
    nok: ["18"],
  },
  "IO bus binding disabled": {
    v: { programDisabled: true },
    row: ["bindings", "Disabled in new", "High"],
    verdict: "REVIEW",
    nok: ["6", "8", "18"],
  },
};

test("no fault: nothing is NOK", async () => {
  const r = await run();
  assert.equal(r.verdict, "PASS");
  assert.deepEqual(nok(r), []);
  assert.equal(item(r, "A6").status, "OK");
  assert.deepEqual(r.pair.warnings, []);
});

for (const [name, f] of Object.entries(FAULTS)) {
  test(`planted fault: ${name}`, async () => {
    const r = await run({}, f.v);
    const [tab, status, severity] = f.row;
    assert.ok(
      r[tab].some((x) => x.status === status && x.severity === severity),
      `${tab} row "${status}" graded ${severity}`,
    );
    assert.equal(r.verdict, f.verdict);
    assert.deepEqual(nok(r), f.nok);
  });
}

test("item 18 names the re-pointed and disabled points", async () => {
  assert.match(item(await run({}, { logSource: "Trend helper" }), "18").remark, /1 binding re-pointed to another source \(Setpoint_TL\)/);
  assert.match(item(await run({}, { logDisabled: true }), "18").remark, /1 binding disabled after the upgrade \(Setpoint_TL\)/);
});

test("a binding disabled before and after is noted, not an issue", async () => {
  const r = await run({ logDisabled: true }, { logDisabled: true });
  const b = r.bindings.find((x) => x.subject === "/Application/Setpoint_TL");
  assert.equal(b.status, "Match");
  assert.equal(b.severity, "Info");
  assert.match(b.notes, /disabled before and after/);
  assert.deepEqual(nok(r), []);
});

// ---------------- server settings (an option: an upgraded server that is not connected yet differs there) ----------------
const ON_SITE = { external: true, serverProps: { FullPath: "/Site/Servers/AS1", DefaultGW: "10.0.0.1", ProjectIdentifier: null } };
const ON_BENCH = { external: true, serverProps: { FullPath: "/AS1", DefaultGW: "" } };

test("server settings are left out unless asked for, and the result says so", async () => {
  const r = await run(ON_SITE, ON_BENCH);
  assert.equal(r.options.includeServer, false);
  assert.equal(r.verdict, "PASS");
  assert.deepEqual(nok(r), []);
  assert.equal(item(r, "1").status, "Not checked");
  assert.match(item(r, "1").remark, /^Not compared: .*Version 1\.9\.2\.45 → 7\.1\.1\.132/);
  assert.equal(r.properties.filter((p) => p.category === "Server").length, 0);
  assert.match(item(r, "18").remark, /1 binding read from other servers \(AS9 1\), unchanged/);
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(r, env.ExcelJS));
  const summary = [];
  wb.getWorksheet("Summary").eachRow((row) => summary.push(row.getCell(1).text));
  assert.ok(summary.some((t) => /^- Server settings: .*option off/.test(t)));
});

test("server settings compared on request: standalone server and lost gateway are open", async () => {
  const r = await run(ON_SITE, ON_BENCH, { includeServer: true });
  assert.equal(r.verdict, "REVIEW");
  assert.deepEqual(nok(r), ["1", "18"]);
  assert.match(item(r, "1").remark, /now standalone \/AS1/);
  assert.match(item(r, "1").remark, /10\.0\.0\.1 not in the new database/);
  const gone = r.properties.find((p) => p.property === "ProjectIdentifier");
  assert.equal(gone.severity, "Info", "a setting that had no value is not a loss");
});

// ---------------- Modbus and script functions ----------------
test("a Modbus device that became another type is named in items 13 and 14", async () => {
  const same = { meter: "modbus.network.MasterDevice" };
  const r = await run(same, { meter: "modbus.network.TCPDevice", meterIp: "127.0.0.1", meterFolder: "system.base.Folder" });
  assert.deepEqual(nok(r), ["13", "14"]);
  assert.match(item(r, "13").remark, /Meter \(MasterDevice → TCPDevice, IPAddress 127\.0\.0\.1/);
  assert.ok(item(r, "14").evidence.some((e) => e.includes("127.0.0.1")));
  const folder = r.objects.find((o) => o.path === "/Meter/Points");
  assert.equal(folder.severity, "OK", "the upgrade turns Modbus folders into plain folders");
});

test("a Modbus item with nothing set in either backup is N/A, not OK", async () => {
  const same = { meter: "modbus.network.MasterDevice" };
  const r = await run(same, same);
  assert.equal(item(r, "13").status, "OK");
  assert.equal(item(r, "14").status, "N/A");
  assert.equal(item(r, "16").status, "OK");
});

test("script function code is compared", async () => {
  const code = { functionCode: "Function Range\nReturn 1\n" };
  assert.deepEqual(nok(await run(code, code)), []);
  const r = await run(code, { functionCode: "Function Range\nReturn 2\n" });
  assert.deepEqual(nok(r), ["8"]);
  assert.equal(r.programs.find((p) => p.path === "/Application/Range").status, "Code differs");
});

// ---------------- pairing ----------------
test("the same backup chosen twice is refused, whatever the file name", async () => {
  const bytes = await makeBackup(env, SBO);
  await assert.rejects(() => compareBytes(bytes, bytes), /same backup was chosen twice/i);
});

test("backups open and pair without Web Crypto (a site served over plain http)", async (t) => {
  const real = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  t.after(() => Object.defineProperty(globalThis, "crypto", real));
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  const sbo = await info(SBO);
  assert.ok(checkPair(sbo, await info(SBO)).refuse);
  assert.equal(checkPair(sbo, await info(EBO)).refuse, null);
});

const info = async (v) => {
  const b = await openBackup(await makeBackup(env, v), "x.xbk", env);
  b.close();
  return b.info;
};
test("wrong pairs warn", async () => {
  const sbo = await info(SBO),
    ebo = await info(EBO);
  const warn = (a, b) => checkPair(a, b).warnings.join("\n");
  assert.deepEqual(checkPair(sbo, ebo), { refuse: null, warnings: [], differentServers: false });
  assert.match(warn(ebo, sbo), /wrong way round/);
  assert.match(warn(await info({ ...SBO, time: "20260201-000000" }), ebo), /taken after/);
  assert.match(warn(sbo, await info({ ...EBO, server: "AS2" })), /AS1.*AS2/);
  assert.match(warn(sbo, await info({ ...SBO, time: "20260105-000000" })), /same version/i);
  assert.match(warn(sbo, await info({ ...SBO, revision: "1.9.4.29", time: "20260105-000000" })), /both backups are SmartStruxure/i);
  assert.match(warn(await info({ ...EBO, revision: "3.2.1.5", time: "20260101-000000" }), ebo), /both backups are EcoStruxure/i);
});

test("different servers never pass", async () => {
  const r = await run({}, { server: "AS2" });
  assert.equal(r.verdict, "REVIEW");
  assert.equal(r.pair.warnings.length, 1);
});

test("the Excel report shows the pairing warnings first", async () => {
  const r = await run({}, { server: "AS2" });
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(r, env.ExcelJS));
  const text = (sheet, rows) => rows.map((n) => wb.getWorksheet(sheet).getCell(`A${n}`).text).join("\n");
  assert.match(text("Database Validation", [3]), /server names differ/i);
  assert.equal(wb.getWorksheet("Database Validation").getCell("D4").value, "Status (OK/NOK)");
  assert.match(text("Summary", [3]), /server names differ/i);
});

test("files handed over by the desktop app fill before, then after", () => {
  assert.deepEqual(placeFiles(["a", "b"], {}), { old: "a", new: "b" });
  assert.deepEqual(placeFiles(["a", "b"], { old: true, new: true }), { old: "a", new: "b" });
  assert.deepEqual(placeFiles(["a"], {}), { old: "a" });
  assert.deepEqual(placeFiles(["a"], { old: true }), { new: "a" });
  assert.deepEqual(placeFiles([], {}), {});
});

test("a zip that holds one .xbk opens; none or several are refused", async () => {
  const bytes = await makeBackup(env, SBO);
  const wrap = (...names) => {
    const zip = new env.JSZip();
    for (const n of names) zip.file(n, bytes);
    return zip.generateAsync({ type: "uint8array" });
  };
  const b = await openBackup(await wrap("AS1/AS1.xbk"), "download.zip", env);
  b.close();
  assert.equal(b.info.serverName, "AS1");
  assert.equal(b.info.fileName, "download.zip");
  await assert.rejects(async () => openBackup(await wrap("a.xbk", "b.xbk"), "two.zip", env), /2 \.xbk backups inside/);
});

// ---------------- broken files ----------------
test("broken files are refused with a clear message", async () => {
  const good = await makeBackup(env, SBO);
  const withDb = async (change) => {
    const zip = await env.JSZip.loadAsync(good);
    zip.file(DB_MEMBER, change(await zip.file(DB_MEMBER).async("uint8array")));
    return zip.generateAsync({ type: "uint8array" });
  };
  const cases = {
    empty: [new Uint8Array(0), /not a valid \.xbk/],
    text: [new TextEncoder().encode("this is not a backup"), /not a valid \.xbk/],
    "half a zip": [good.slice(0, good.length >> 1), /not a valid \.xbk/],
    "garbage database": [await withDb(() => new Uint8Array(4096).fill(7)), /database could not be opened/],
    "truncated database": [await withDb((d) => d.slice(0, d.length >> 1)), /database could not be opened/],
  };
  for (const [name, [bytes, message]] of Object.entries(cases))
    await assert.rejects(() => openBackup(bytes, "broken.xbk", env), message, name);
});

// ---------------- command line ----------------
test("CLI exit codes: 0 pass or review, 1 fail, 2 refused; warnings on stderr", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "uv-cli-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const save = async (name, v) => {
    writeFileSync(join(dir, name), await makeBackup(env, v));
    return join(dir, name);
  };
  const before = await save("before.xbk", SBO);
  const cli = (a, b) =>
    spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url)), a, b, join(dir, "out.xlsx")], {
      encoding: "utf8",
    });
  assert.equal(cli(before, await save("after.xbk", EBO)).status, 0);
  assert.equal(cli(before, await save("lost.xbk", { ...EBO, dropIo: true })).status, 1);

  const other = cli(before, await save("other.xbk", { ...EBO, server: "AS2" }));
  assert.equal(other.status, 0);
  assert.match(other.stderr, /server names differ/i);

  const twice = cli(before, await save("copy.xbk", SBO));
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /same backup was chosen twice/i);

  writeFileSync(join(dir, "broken.xbk"), "not a zip");
  assert.equal(cli(before, join(dir, "broken.xbk")).status, 2);
});
