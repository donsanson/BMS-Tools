// Unit 18: the result says in plain words whether everything is still there and
// what to check; the switches, entered values and update settings of the audit
// reach the check list; the report can be traced back to its backups.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { APP_VERSION } from "../src/core/version.js";
import { compareSnapshots } from "../src/tools/upgrade-validator/compare.js";
import { buildWorkbook, issueRows } from "../src/tools/upgrade-validator/report.js";
import { makeBackup } from "./fixture.mjs";

const env = await nodeEnv();
const BASE = { scale: 690, setpoint: 150, script: "Numeric A\nA = 1\n", binding: true };
const SBO = { revision: "1.9.2.45", udtType: "private.Cabc123", time: "20260101-000000", ...BASE };
const EBO = { revision: "7.1.1.132", udtType: "udt.x.abc999", time: "20260105-000000", ...BASE };

async function run(oldV = {}, newV = {}, options = {}) {
  const a = await openBackup(await makeBackup(env, { ...SBO, ...oldV }), "old.xbk", env);
  const b = await openBackup(await makeBackup(env, { ...EBO, ...newV }), "new.xbk", env);
  try {
    return await compareSnapshots(await loadSnapshot(a), await loadSnapshot(b), options);
  } finally {
    a.close();
    b.close();
  }
}
const items = (r) => [...r.checklist.items, ...r.checklist.additional];
const nok = (r) => items(r).flatMap((i) => (i.status === "NOK" ? [String(i.no)] : []));
const item = (r, no) => items(r).find((i) => String(i.no) === no);

// ---------------- the message ----------------
test("nothing open: all available, no open items", async () => {
  const r = await run();
  assert.equal(r.verdict, "PASS");
  assert.equal(r.outcome.title, "ALL AVAILABLE, NO OPEN ITEMS");
});

test("differences only: all available, with the number of items to check", async () => {
  const one = await run({}, { scale: 400 });
  assert.equal(one.verdict, "REVIEW");
  assert.equal(one.outcome.title, "ALL AVAILABLE, 1 ITEM TO CHECK");
  assert.equal((await run({}, { scale: 400, setpoint: 99 })).outcome.title, "ALL AVAILABLE, 2 ITEMS TO CHECK");
});

test("something lost: items missing, counted in the sentence", async () => {
  const r = await run({}, { dropIo: true, binding: false });
  assert.equal(r.verdict, "FAIL");
  assert.equal(r.outcome.title, "ITEMS MISSING");
  assert.match(r.outcome.text, /1 object and 1 binding /);
});

test("two servers: never without a warning in the title", async () => {
  assert.equal((await run({}, { server: "AS2" })).outcome.title, "ALL AVAILABLE, CHECK THE BACKUPS");
});

test("the availability table counts before, after, missing and added per kind", async () => {
  const r = await run({}, { dropIo: true });
  const row = (label) => r.outcome.availability.find((a) => a.label === label);
  assert.deepEqual(row("IO points"), { label: "IO points", before: 2, after: 1, missing: 1, added: 0 });
  assert.deepEqual(row("Bindings"), { label: "Bindings", before: 2, after: 2, missing: 0, added: 0 });
  assert.equal(row("Modbus objects"), undefined, "kinds the server does not use are left out");
});

// ---------------- switched off, overridden ----------------
for (const [name, before, after, no] of [
  ["trend log switched off", { logEnabled: true }, { logEnabled: false }, "12"],
  ["program switched off", { programEnabled: true }, { programEnabled: false }, "8"],
  ["alarm disabled", { alarmDisabled: false }, { alarmDisabled: true }, "7"],
  ["alarm disabled, no value stored before", { alarmDisabled: null }, { alarmDisabled: true }, "7"],
  ["output overridden", { ioOverride: false }, { ioOverride: true }, "5"],
]) {
  test(`${name}: High and NOK in item ${no}, also without stored values`, async () => {
    for (const options of [{}, { includeVariables: false }]) {
      const r = await run(before, after, options);
      assert.deepEqual(nok(r), [no]);
      assert.equal(r.verdict, "REVIEW");
      assert.equal(r.properties.filter((p) => p.severity === "High").length, 1);
      assert.match(item(r, no).remark, /OPEN: /);
    }
  });
  test(`${name.replace(/,.*/, "")} before and after, or back to normal: not open`, async () => {
    assert.deepEqual(nok(await run(after, after)), []);
    assert.deepEqual(
      nok(await run(after, { ...before })).filter((x) => x !== "7"),
      [],
    );
  });
}

// ---------------- entered BACnet values, update settings ----------------
test("entered BACnet value and default changed: A2", async () => {
  const before = { bacnet: { Value: 840, RelinquishDefault: 5 } };
  assert.deepEqual(nok(await run(before, before)), []);
  assert.deepEqual(nok(await run(before, { bacnet: { Value: 999, RelinquishDefault: 5 } })), ["A2"]);
  assert.deepEqual(nok(await run(before, { bacnet: { Value: 840, RelinquishDefault: 6 } })), ["A2"]);
});

test("binding transfer rate and delta filter changed: item 18 names them", async () => {
  const rate = await run({ logRate: 130 }, {});
  assert.deepEqual(nok(rate), ["18"]);
  assert.match(item(rate, "18").remark, /1 binding with other update settings \(Setpoint_TL\)/);
  assert.match(rate.bindings.find((b) => b.subject === "/Application/Setpoint_TL").notes, /transfer rate 130 → 10/);
  assert.deepEqual(nok(await run({ logDelta: 0.1 }, {})), ["18"]);
});

// ---------------- time zone, accounts ----------------
test("time zone is compared whenever server settings are, and never called identical unread", async () => {
  const [a, b] = [{ timeZone: "(UTC+05:30) Kolkata" }, { timeZone: "(UTC) Dublin" }];
  for (const includeSystem of [true, false]) {
    const r = await run(a, b, { includeServer: true, includeSystem });
    assert.match(item(r, "1").remark, /Time zone \/ NTP differ/);
    assert.equal(item(r, "1").status, "NOK");
  }
  assert.match(item(await run({}, {}, { includeServer: true }), "1").remark, /Time zone \/ NTP not found in the backups/);
});

test("a lost user account is missing, an unread System folder says so", async () => {
  const before = { user: "engineer", timeZone: "x" };
  const r = await run(before, { timeZone: "x" });
  assert.deepEqual(nok(r), ["A5"]);
  assert.equal(r.outcome.title, "ITEMS MISSING");
  assert.ok(r.outcome.availability.some((a) => a.label === "Users and groups" && a.missing === 1));
  assert.equal(item(await run(before, before), "A5").status, "OK");
  assert.match(item(await run(before, before, { includeSystem: false }), "A5").remark, /^Not compared/);
});

test("users and groups are counted without their permissions; a lost permission is still missing", async () => {
  const rows = (r) => r.outcome.availability.filter((a) => /^(Users|Permissions)/.test(a.label));
  const users = { label: "Users and groups", before: 1, after: 1, missing: 0, added: 0 };
  const added = await run({ user: "engineer" }, { user: "engineer", permission: "New in EBO" });
  assert.deepEqual(rows(added), [users], "a permission added by the new version is not an added user");
  assert.equal(added.verdict, "PASS");
  assert.match(item(added, "A5").remark, /^1 user or group before the upgrade, 0 missing\./);

  const lost = await run({ user: "engineer", permission: "Read" }, { user: "engineer" });
  assert.equal(lost.outcome.title, "ITEMS MISSING");
  assert.deepEqual(rows(lost), [users, { label: "Permissions and user settings", before: 1, after: 0, missing: 1, added: 0 }]);
  assert.match(item(lost, "A5").remark, /1 permission or user setting missing/);
});

// ---------------- safety net, options ----------------
test("a Medium finding no item covers is reported once, in the last item", async () => {
  const r = await run({}, { appDescr: "Edited" });
  assert.deepEqual(nok(r), ["A6"]);
  assert.equal(item(r, "A6").evidence.length, 1);
});

test("what was switched off is listed, and not called compared", async () => {
  const r = await run({}, {}, { includeVariables: false, includeSystem: false });
  assert.equal(r.outcome.notCompared.length, 3);
  assert.match(item(r, "A3").remark, /^Not compared/);
  assert.equal((await run({}, {}, { includeServer: true })).outcome.notCompared.length, 0);
});

test("changed setpoints are named with both values", async () => {
  assert.match(item(await run({}, { setpoint: 99 }), "A3").remark, /OPEN: Setpoint 150 → 99\./);
});

test("every open item says what to do", async () => {
  for (const i of items(await run())) assert.ok(i.action, `item ${i.no}`);
});

// ---------------- report ----------------
const sheet = async (r, opts) => {
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(r, env.ExcelJS, opts));
  const lines = [];
  wb.getWorksheet("Summary").eachRow((row) => lines.push([...new Set(row.values.filter((v) => v !== undefined).map(String))].join(" | ")));
  return { wb, text: lines.join("\n") };
};

test("the Summary comes first: result, what is there, what to check, what was not checked", async () => {
  const r = await run({}, { scale: 400, dropIo: true });
  const { wb, text } = await sheet(r);
  assert.equal(wb.worksheets[0].name, "Summary");
  assert.equal(wb.worksheets[1].name, "Database Validation");
  const at = (t) => {
    const i = text.indexOf(t);
    assert.ok(i >= 0, t);
    return i;
  };
  const order = ["ITEMS MISSING", "Is everything still there?", "What to check", "Not checked", "Backups compared"].map(at);
  assert.deepEqual(
    order,
    [...order].sort((x, y) => x - y),
  );
  assert.match(text, /IO points \| 2 \| 1 \| 0 \| 1 missing/);
  assert.match(text, /Server settings/);
});

test("the report names the tool version, the options and the SHA-256 of both files", async () => {
  const r = await run();
  const { text } = await sheet(r, { includeMatches: false });
  assert.ok(text.includes(APP_VERSION));
  assert.ok(text.includes(r.old.fileHash));
  assert.match(r.old.fileHash, /^[0-9a-f]{64}$/);
  assert.notEqual(r.old.fileHash, r.new.fileHash);
  assert.ok(text.includes(r.new.fileHash));
  assert.match(text, /only differences/i);
});

test("one version number everywhere", () => {
  assert.equal(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version, APP_VERSION);
});

test("platform objects that change with the version are kept apart from the findings of the site", async () => {
  const r = await run({ timeZone: "x", user: "engineer" }, { user: "engineer" });
  assert.equal(r.verdict, "PASS");
  assert.equal(r.outcome.findings.site.High, 0);
  assert.equal(r.outcome.findings.system.High, 2, "the time settings objects are gone from the System folder");
  const { text } = await sheet(r);
  assert.match(text, /High \| 0 \| 2 /);
  const mixed = await run({ timeZone: "x" }, { setpoint: 99 });
  const rows = issueRows(mixed);
  assert.equal(rows[0].item, "Value");
  assert.ok(
    rows.slice(1).every((x) => x.category === "System"),
    "findings of the site come before the System folder",
  );
});
