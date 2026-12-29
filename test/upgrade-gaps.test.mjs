// Unit 24: faults an audit of the validator found passing unseen. Each is planted in a made-up
// backup by changing its database, and must be named by its own item of the check list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup, DB_MEMBER } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { compareSnapshots } from "../src/tools/upgrade-validator/compare.js";
import { makeBackup } from "./fixture.mjs";

const env = await nodeEnv();
const BASE = { scale: 690, setpoint: 150, script: "Numeric A\nA = 1\n", binding: true };
const SBO = { revision: "1.9.2.45", udtType: "private.Cabc123", time: "20260101-000000", ...BASE };
const EBO = { revision: "7.1.1.132", udtType: "udt.x.abc999", time: "20260105-000000", ...BASE };

const idOf = (name) => `(select Id from ObjectInstance where NAME='${name}')`;
const setting = (object, name, { cls = 0, type = "system.pt.Int32", dt = 3, int = null, real = null, text = null }) =>
  `insert into PropertyInstance(ObjectInstanceId,Name,PropertyClass,TypeName,UnitId,DataType,IntValue,RealValue,StringValue,NullIs)
   values (${idOf(object)},'${name}',${cls},'${type}',65537,${dt},${int},${real},${text === null ? null : `'${text}'`},0);`;

/** A made-up backup with `sql` run on its database and `files` removed or renamed. */
async function backup(v, sql = "", edit = () => {}) {
  const zip = await env.JSZip.loadAsync(await makeBackup(env, v));
  const db = new env.SQL.Database(await zip.file(DB_MEMBER).async("uint8array"));
  db.exec(sql || "select 1");
  zip.file(DB_MEMBER, db.export());
  db.close();
  edit(zip);
  return loadSnapshot(await openBackup(await zip.generateAsync({ type: "uint8array" }), "x.xbk", env));
}
const run = async (oldSql, newSql, { v = {}, edit } = {}) =>
  compareSnapshots(await backup({ ...SBO, ...v }, oldSql, edit), await backup({ ...EBO, ...v }, newSql, edit));
const items = (r) => [...r.checklist.items, ...r.checklist.additional];
const nok = (r) => items(r).flatMap((i) => (i.status === "NOK" ? [String(i.no)] : []));
const item = (r, no) => items(r).find((i) => String(i.no) === no);

test("a binding added to an object that was there before: item 18, also when it hides a changed setpoint", async () => {
  const bind = `${setting("Setpoint", "Extra", { cls: 6 })}
    insert into BindingEntry(SubjectId,SubjectPropertyId,TargetId,TargetProperty,Disabled)
      select ObjectInstanceId, Id, ${idOf("PT-01")}, 'Value', 0 from PropertyInstance where ObjectInstanceId=${idOf("Setpoint")} and Name='Value';
    update ConfiguredVariableValue set RealValue=99 where ObjectInstanceId=${idOf("Setpoint")};`;
  const r = await run("", bind);
  assert.equal(r.verdict, "REVIEW");
  assert.deepEqual(nok(r), ["18"]);
  assert.match(item(r, "18").remark, /1 binding added to an object that was there before the upgrade \(Setpoint\)/);
});

test("a binding of an added object is part of that object: not counted again", async () => {
  const both = `insert into ObjectInstance(ParentId,TypeName,NAME,DESCR) values (${idOf("Application")},'server.point.AV','Fresh','');
    ${setting("Fresh", "Value", { cls: 6 })}
    insert into BindingEntry(SubjectId,SubjectPropertyId,TargetId,TargetProperty,Disabled)
      select ObjectInstanceId, Id, ${idOf("PT-01")}, 'Value', 0 from PropertyInstance where ObjectInstanceId=${idOf("Fresh")};`;
  assert.deepEqual(nok(await run("", both)), ["A4"]);
});

test("long whole numbers are compared to the last digit", async () => {
  const number = (n) => setting("PT-01", "InstanceNumber", { int: n });
  assert.deepEqual(nok(await run(number(4194301), number(4194301))), []);
  assert.deepEqual(nok(await run(number(4194301), number(4194302))), ["5"]);
});

test("the same measured number stored with less precision is still the same", async () => {
  const number = (x) => setting("PT-01", "Factor", { dt: 4, type: "system.pt.Float", real: x });
  assert.deepEqual(nok(await run(number(0.1), number(Math.fround(0.1)))), []);
  assert.deepEqual(nok(await run(number(1234567890), number(Math.fround(1234567890)))), []);
  // A whole number in one version, a decimal number in the other: the precision of the decimal one counts.
  const whole = setting("PT-01", "Factor", { int: 1234567890 });
  assert.deepEqual(nok(await run(whole, number(1234567890))), []);
  assert.deepEqual(nok(await run(number(Math.fround(1234567890)), whole)), []);
  assert.deepEqual(nok(await run(whole, number(1234987890))), ["5"]);
});

test("a date that was set by hand is a setting, not a passing time", async () => {
  const stamp = (day, name = "StopTime", cls = 0) =>
    setting("Setpoint_TL", name, { cls, dt: 7, type: "system.pt.Timestamp", int: Date.UTC(2027, 0, day) * 1000 * 256 });
  assert.deepEqual(nok(await run(stamp(1), stamp(1))), []);
  assert.deepEqual(nok(await run(stamp(1), stamp(9))), ["12"]);
  assert.deepEqual(nok(await run(stamp(1, "LastModified"), stamp(9, "LastModified"))), []);
  assert.deepEqual(nok(await run(stamp(1, "LastTransferred", 6), stamp(9, "LastTransferred", 6))), []);
});

test("the entered value of a program input without a binding: item 8; an output is a running value", async () => {
  const value = (x) =>
    `insert into ConfiguredVariableValue values (${idOf("Control")},'Delay',5,null,${x},null,0);
     insert into Property(ObjectTypeId,PropertyClass,Name,TypeName,UnitId,IsInitValueNull,IsVRTInitValueNull,ParameterFlags)
       values (8,6,'Delay','system.pt.Float',65537,1,1,FLAGS);`;
  const [input, output] = [133132, 137229].map((f) => (x) => value(x).replace("FLAGS", f));
  assert.deepEqual(nok(await run(input(30), input(30))), []);
  const r = await run(input(30), input(5));
  assert.deepEqual(nok(r), ["8"]);
  assert.match(item(r, "8").remark, /OPEN: entered input values different: Control Delay 30 → 5/);
  assert.deepEqual(nok(await run(output(30), output(5))), []);
  // The value of a variable can be written too, but it is a setpoint, not a program input.
  const flag = "update Property set ParameterFlags=133132 where ObjectTypeId=5;";
  const setpoint = await run(flag, `${flag} update ConfiguredVariableValue set RealValue=99 where ObjectInstanceId=${idOf("Setpoint")};`);
  assert.deepEqual(nok(setpoint), ["A3"]);
  assert.doesNotMatch(setpoint.properties.find((p) => p.path === "/Application/Setpoint" && p.property === "Value").notes, /program input/);
});

test("switched off after the upgrade, where the old backup did not have the switch at all", async () => {
  const off = (object, name, int) => setting(object, name, { cls: name === "Enabled" ? 6 : 0, dt: 1, type: "system.pt.Boolean", int });
  assert.deepEqual(nok(await run("", off("PT-01_Alm", "DisabledByConfiguration", 1))), ["7"]);
  assert.deepEqual(nok(await run("", off("Setpoint_TL", "Enabled", 0))), ["12"]);
  assert.deepEqual(nok(await run("", off("Setpoint_TL", "Enabled", 1))), []);
});

test("a value forced before and after, but to another value: open for every kind of object", async () => {
  const forced = (x) => `insert into ForcedVariables values (${idOf("BV-01")},'Value',5,null,${x},null,0);`;
  const v = { bacnet: { Value: 1 } };
  assert.deepEqual(nok(await run(forced(3), forced(3), { v })), []);
  assert.deepEqual(nok(await run(forced(3), forced(4), { v })), ["A2"]);
});

test("a user in another group, or a permission with other rights: A5 names it", async () => {
  const v = { user: "engineer", permission: "Read" };
  const group = (g) =>
    setting("engineer", "GroupMembership", {
      cls: 3,
      dt: 6,
      text: `<ReferenceList><Reference Object="../../Groups/${g}"/></ReferenceList>`,
    });
  const rights = (n) => setting("Read", "PermissionFlags", { int: n });
  assert.deepEqual(nok(await run(group("A") + rights(1), group("A") + rights(1), { v })), []);
  const moved = await run(group("Operators"), group("Administrators"), { v });
  assert.deepEqual(nok(moved), ["A5"]);
  assert.match(item(moved, "A5").remark, /1 access right different \(engineer\)/);
  assert.deepEqual(nok(await run(rights(1), rights(127), { v })), ["A5"]);
});

test("a graphic or program without any content in both backups is not called identical", async () => {
  const v = { diagram: "x" };
  const edit = (zip) => zip.remove("UDT/pu/udt/x/fbd1___AutFile.cdata");
  assert.deepEqual(nok(await run("", "", { v })), []);
  assert.deepEqual(nok(await run("", "", { v, edit })), ["8"]);
});

test("another default in the new version, used by an object that never set it, is shown", async () => {
  const dflt = (
    n,
  ) => `insert into Property(ObjectTypeId,PropertyClass,Name,DisplayName,TypeName,UnitId,InitValue,InitValueDataType,IsInitValueNull,IsVRTInitValueNull)
    values (3,0,'Poll','Poll time','system.pt.Int32',65537,'${n}',3,0,1);`;
  const r = await run(dflt(10), dflt(60));
  const row = r.properties.find((p) => p.property === "Poll");
  assert.equal(row?.severity, "Low");
  assert.match(row.notes, /default of the new version/i);
  assert.equal(r.verdict, "PASS");
  assert.equal(
    (await run(dflt(10), dflt(10))).properties.find((p) => p.property === "Poll"),
    undefined,
  );
});

test("a server name with an underscore is read whole", async () => {
  const s = await backup({ ...SBO, server: "AS_1" });
  assert.equal(s.info.serverName, "AS_1");
  assert.equal(s.info.serverPath, "/Site/Servers/AS_1");
  const alone = await backup({ ...EBO }, "", (zip) => {
    zip.remove("_Site_Servers_AS1.servername");
    zip.file("_AS_1.servername", "");
  });
  assert.equal(alone.info.serverName, "AS_1");
});

test("a server in a folder below Servers is the same server when it stands alone after the upgrade", async () => {
  const named = (name) => (zip) => {
    zip.remove("_Site_Servers_AS1.servername");
    zip.file(name, "");
  };
  const pair = async (before, after) => compareSnapshots(await backup(SBO, "", named(before)), await backup(EBO, "", named(after)));
  assert.deepEqual((await pair("_Site_Servers_West_AS1.servername", "_AS1.servername")).pair.warnings, []);
  assert.equal((await pair("_Site_Servers_West_AS1.servername", "_AS2.servername")).pair.warnings.length, 1);
  assert.equal((await pair("_Site_Servers_AS_1.servername", "_AS_2.servername")).pair.warnings.length, 1);
});
