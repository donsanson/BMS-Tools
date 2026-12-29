// Upgrade Validator acceptance on real upgrade projects (backups never committed).
// UV_FIXTURES names a JSON file { "SITE_1": { "old": "…xbk", "new": "…xbk" }, "SITE_2": … } with
// paths relative to it (default .local-test/upgrade-sites.json, git-ignored); absent sites skip.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup, DB_MEMBER } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { compareSnapshots } from "../src/tools/upgrade-validator/compare.js";

const CONFIG = resolve(process.env.UV_FIXTURES || fileURLToPath(new URL("../.local-test/upgrade-sites.json", import.meta.url)));
const SITES = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, "utf8")) : {};
// NOK items: server settings left out (the default), and compared.
const EXPECTED = {
  SITE_1: { nok: [], withServer: ["1", "18"] },
  SITE_2: { nok: ["11", "18", "A4"], withServer: ["1", "11", "18", "A4"] },
  SITE_3: { nok: [], withServer: ["1", "18"] },
  SITE_4: { nok: [], withServer: ["1", "18"] },
  SITE_5: { nok: [], withServer: ["1", "18"] },
  SITE_6: { nok: [], withServer: ["1", "18"] },
  SITE_7: { nok: [], withServer: ["1", "18"] },
  SITE_8: { nok: ["5", "11", "13", "14", "18", "A3", "A4"], withServer: ["1", "5", "11", "13", "14", "18", "A3", "A4"] },
};
const PLANTED = ["SITE_1", "SITE_2"]; // faults need a site with IO, alarms, trend logs and setpoints

const env = await nodeEnv();
const rows = (db, sql) => db.exec(sql)[0]?.values ?? [];
const open = async (bytes) => loadSnapshot(await openBackup(bytes, "x.xbk", env));
const nok = (r) => [...r.checklist.items, ...r.checklist.additional].flatMap((i) => (i.status === "NOK" ? [String(i.no)] : []));

/**
 * One fault each, planted in the database of the "after" backup. `t` picks targets that exist on
 * both sides outside /System: most ObjectInstance rows are type-library templates, not server objects.
 * Expected: the tab, status and severity of the row that must appear for the target.
 */
const FAULTS = {
  "value point deleted": [(db, t) => t.remove(t.leaf(/^server\.point\.AV$/)), "objects", "Missing in new", "Critical"],
  "IO point deleted": [(db, t) => t.remove(t.leaf(/^io\.point\./)), "objects", "Missing in new", "Critical"],
  "trend log deleted": [(db, t) => t.remove(t.leaf(/^trend\./)), "objects", "Missing in new", "Critical"],
  "alarm deleted": [(db, t) => t.remove(t.leaf(/^alarm\./)), "objects", "Missing in new", "Critical"],
  "object renamed": [
    (db, t) => t.run(t.leaf(/^server\.point\.BV$/), (o) => ["update ObjectInstance set NAME=NAME||'_REN' where Id=?", [o.id]]),
    "objects",
    "Missing in new",
    "Critical",
  ],
  "description changed": [
    (db, t) => t.run(t.leaf(/^io\.point\./), (o) => ["update ObjectInstance set DESCR='planted' where Id=?", [o.id]]),
    "objects",
    "Description changed",
    "Medium",
  ],
  "entered setpoint changed": [
    (db, t) => {
      const o = t.valued().find((x) => x.type === "server.point.AV" && !t.bound.has(x.id));
      return t.run(o, () => [
        "update ConfiguredVariableValue set RealValue=RealValue*3+7 where ObjectInstanceId=? and Name='Value'",
        [o.id],
      ]);
    },
    "properties",
    "Mismatch",
    "Medium",
  ],
  "IO scaling changed": [
    (db, t) => {
      const ids = rows(db, "select ObjectInstanceId from PropertyInstance where Name='EngTopOfScale' and RealValue is not null");
      const o = ids.map(([id]) => t.shared(id)).find(Boolean);
      return t.run(o, () => [
        "update PropertyInstance set RealValue=RealValue*2+1 where ObjectInstanceId=? and Name='EngTopOfScale'",
        [o.id],
      ]);
    },
    "properties",
    "Mismatch",
    "High",
  ],
  "value forced": [
    (db, t) => {
      const forced = new Set(rows(db, "select ObjectInstanceId from ForcedVariables").flat());
      const o = t.valued().find((x) => x.type.startsWith("server.point.") && !forced.has(x.id));
      const cols = "ObjectInstanceId, Name, DataType, IntValue, RealValue, StringValue, NullIs";
      return t.run(o, () => [
        `insert into ForcedVariables (${cols}) select ${cols} from ConfiguredVariableValue where ObjectInstanceId=? and Name='Value'`,
        [o.id],
      ]);
    },
    "properties",
    "Forced in new",
    "High",
  ],
  "binding removed": [(db, t) => t.binding(() => true, "delete from BindingEntry where Id=?"), "bindings", "Missing in new", "Critical"],
  "IO binding re-pointed": [
    (db, t) => t.binding((b) => b.io, "update BindingEntry set TargetId=$other where Id=?"),
    "bindings",
    "Source changed",
    "High",
  ],
  "application binding re-pointed": [
    (db, t) => t.binding((b) => !b.io, "update BindingEntry set TargetId=$other where Id=?"),
    "bindings",
    "Source changed",
    "High",
  ],
  "IO binding disabled": [
    (db, t) => t.binding((b) => b.io, "update BindingEntry set Disabled=1 where Id=?"),
    "bindings",
    "Disabled in new",
    "High",
  ],
  "application binding disabled": [
    (db, t) => t.binding((b) => !b.io, "update BindingEntry set Disabled=1 where Id=?"),
    "bindings",
    "Disabled in new",
    "High",
  ],
  "binding added to a variable that was there": [
    (db, t) => {
      const o = t.valued().find((x) => x.type.startsWith("server.point.") && !t.bound.has(x.id));
      const source = t.leaf(/^io\.point\./);
      return t.run(o, () => [
        `insert into BindingEntry(SubjectId,SubjectPropertyId,TargetId,TargetProperty,Disabled)
           select ObjectInstanceId, Id, ${source.id}, 'Value', 0 from PropertyInstance where ObjectInstanceId=? and Name='Value'`,
        [o.id],
      ]);
    },
    "bindings",
    "Only in new",
    "Medium",
  ],
  "user put in another group": [
    (db, t) => {
      const [[id]] = rows(db, "select ObjectInstanceId from PropertyInstance where Name='GroupMembership'").filter(([i]) => t.pathOf(i));
      db.run(
        "update PropertyInstance set StringValue=replace(StringValue,'Groups/','Groups/X') where ObjectInstanceId=? and Name='GroupMembership'",
        [id],
      );
      return t.pathOf(id);
    },
    "properties",
    "Mismatch",
    "Medium",
  ],
};

function targets(db, oldSnap, newSnap) {
  const parents = new Set([...newSnap.objects.values()].map((o) => o.parentId));
  const shared = (id) => {
    const o = newSnap.byId.get(id);
    return o && !o.placeholder && oldSnap.objects.has(o.path) && !o.path.startsWith("/System") ? o : null;
  };
  const all = [...newSnap.byId.keys()].map(shared).filter(Boolean);
  const run = (o, statement) => {
    db.run(...statement(o));
    return o.path;
  };
  return {
    shared,
    run,
    pathOf: (id) => newSnap.byId.get(id)?.path,
    bound: new Set(rows(db, "select SubjectId from BindingEntry").flat()),
    leaf: (type) => all.find((o) => type.test(o.type) && !parents.has(o.id)),
    remove: (o) => run(o, () => ["delete from ObjectInstance where Id=?", [o.id]]),
    valued: () =>
      rows(db, "select ObjectInstanceId from ConfiguredVariableValue where Name='Value' and RealValue is not null")
        .map(([id]) => shared(id))
        .filter(Boolean),
    /** First enabled binding between shared objects that `want` accepts and that is the only one of its property. */
    binding(want, sql) {
      const list = rows(db, "select Id, SubjectId, SubjectPropertyId, TargetId from BindingEntry where Disabled=0");
      const single = (b) => list.filter((x) => x[1] === b[1] && x[2] === b[2]).length === 1;
      const b = list.find((x) => {
        const [s, t] = [shared(x[1]), shared(x[3])];
        return s && t && want({ io: s.path.startsWith("/IO Bus") || t.path.startsWith("/IO Bus") }) && single(x);
      });
      const other = all.find((o) => o.type.startsWith("server.point.") && o.id !== b[3] && o.id !== b[1]);
      db.run(sql.replace("$other", String(other.id)), [b[0]]);
      return newSnap.byId.get(b[1]).path;
    },
  };
}

for (const [label, expected] of Object.entries(EXPECTED)) {
  const site = SITES[label];
  const files = site && [site.old, site.new].map((p) => resolve(dirname(CONFIG), p));
  const skip = !files?.every((f) => existsSync(f)) && `${label} backups not on this machine`;
  test(`${label}: real upgrade and planted faults`, { skip }, async (t) => {
    const [oldBytes, newBytes] = files.map((f) => readFileSync(f));
    const oldSnap = await open(oldBytes),
      newSnap = await open(newBytes);
    const base = await compareSnapshots(oldSnap, newSnap);

    await t.test("expected check list", () => {
      assert.deepEqual(nok(base), expected.nok);
      assert.equal(base.verdict, expected.nok.length ? "REVIEW" : "PASS");
      assert.deepEqual(base.pair.warnings, []);
    });
    await t.test("expected check list with server settings", async () => {
      const r = await compareSnapshots(oldSnap, newSnap, { includeServer: true });
      assert.deepEqual(nok(r), expected.withServer);
      assert.equal(r.verdict, "REVIEW");
    });
    await t.test("the same backup twice is refused", () => assert.rejects(() => compareSnapshots(newSnap, newSnap), /chosen twice/));

    for (const [name, [plant, tab, status, severity]] of PLANTED.includes(label) ? Object.entries(FAULTS) : []) {
      await t.test(`planted: ${name}`, async () => {
        const zip = await env.JSZip.loadAsync(newBytes);
        const db = new env.SQL.Database(await zip.file(DB_MEMBER).async("uint8array"));
        const path = plant(db, targets(db, oldSnap, newSnap));
        zip.file(DB_MEMBER, db.export());
        db.close();
        const r = await compareSnapshots(oldSnap, await open(await zip.generateAsync({ type: "uint8array", compression: "STORE" })));
        const row = r[tab].find((x) => (x.path || x.subject) === path && x.status === status);
        assert.equal(row?.severity, severity, `${tab} row "${status}"`);
        assert.equal(r.verdict, severity === "Critical" ? "FAIL" : "REVIEW");
        // Reported by at least one NOK item: the fault is named in its evidence.
        const named = [...r.checklist.items, ...r.checklist.additional].filter(
          (i) => i.status === "NOK" && i.evidence.some((e) => e.includes(path)),
        );
        assert.ok(named.length, "a NOK item names the faulty object");
        assert.ok(!named.every((i) => i.no === "A6"), "caught by its own item, not only by the safety net");
      });
    }
  });
}
