// Unit 12: equipment tags, replicate a unit, generate units, sibling validation, server backups.
// Synthetic data only (the real backup is checked in binding-site.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveTag, unitSwapper } from "../src/tools/binding-studio/equipment.js";
import { makeScope, pathText, relative, resolve, samePath } from "../src/tools/binding-studio/domain.js";
import { Project } from "../src/tools/binding-studio/planner.js";
import { readExport } from "../src/tools/binding-studio/reader.js";
import { audit, unitGroups } from "../src/tools/binding-studio/audit.js";
import { candidateUnits, generateUnits } from "../src/tools/binding-studio/generate.js";
import { createWorkspace, generatePackage, preview } from "../src/tools/binding-studio/service.js";
import { readBackup } from "../src/tools/binding-studio/backup.js";
import { rankSuggestions } from "../src/tools/binding-studio/suggest.js";
import { nodeEnv } from "../scripts/node-env.mjs";
import { exportXml } from "./binding-fixture.mjs";

// ------------------------------------------------------------------ equipment tags

test("tag derivation and swapping keep separators and case, never touch longer numbers", () => {
  assert.deepEqual(deriveTag("MV ZA-1", "MV ZA-2"), { from: ["ZA", "1"], to: ["ZA", "2"] });
  assert.deepEqual(deriveTag("FCU 1-ZA-1", "FCU 1-ZB-1"), { from: ["ZA", "1"], to: ["ZB", "1"] });
  assert.deepEqual(deriveTag("L3_Zone 1", "L3_Zone 2"), { from: ["Zone", "1"], to: ["Zone", "2"] });
  assert.equal(deriveTag("Graphics", "Programs"), null); // no number: not a unit tag
  assert.equal(deriveTag("A-1", "A-1"), null);
  assert.equal(deriveTag("FCU-1", "FCU-1-B"), null); // different shapes
  const ka = unitSwapper("MV ZA-1", "MV ZA-2");
  assert.equal(ka.swap("EAF-1-ZA-1_FTR_Alm"), "EAF-1-ZA-2_FTR_Alm");
  assert.equal(ka.swap("FCU-1-ZA-10_Sts"), "FCU-1-ZA-10_Sts");
  assert.equal(ka.swap("Task 3"), "Task 3");
  assert.equal(ka.has("FCU-1-ZA-10"), false);
  const zone = unitSwapper("L3_Zone 1", "L3_Zone 2");
  assert.equal(zone.swap("L3-zone 1"), "L3-zone 2"); // case kept
  assert.equal(zone.swap("Z1_Cmd.Value"), "Z2_Cmd.Value"); // short form
  assert.equal(zone.swap("Z11"), "Z11");
  assert.equal(zone.swap("KeyPlan_Popup.Zone 3.Link"), "KeyPlan_Popup.Zone 3.Link");
  assert.equal(unitSwapper("FCU 1-ZA-1", "FCU 1-ZB-1").swap("fcu-1-za-1"), "fcu-1-zb-1");
  const explicit = unitSwapper("Plant A", "Plant B", [["PA", "PB"]]);
  assert.equal(explicit.swap("PA_Pump"), "PB_Pump");
  assert.equal(explicit.swap("PAX"), "PAX");
  assert.equal(unitSwapper("Pump", "Fan"), null);
});

// ------------------------------------------------------------------ fixture: three fan units

const SERVER = ["Site"];
const P = (...t) => [...SERVER, ...t];
const UNIT = (n) => P("Application", "Fans", `MV ZA-${n}`);
const TYPES =
  '<Types><ObjectType Name="udt.fan" Base="tgml.TGML"><PropertyTab Name="Bindings"><PropertyGroup Name="B">' +
  '<PropertyReference Name="EAF_Sts.Value"/><PropertyReference Name="Flow.Value"/></PropertyGroup></PropertyTab>' +
  '<PropertyTab Name="Links"><PropertyGroup Name="L"><ObjectReference Name="ZA-1.Link"/><ObjectReference Name="ZA-2.Link"/>' +
  '<ObjectReference Name="ZA-3.Link"/></PropertyGroup></PropertyTab></ObjectType>' +
  '<ObjectType Name="udt.ctrl" Base="menta.Program"><PropertyTab Name="Inputs"><PropertyGroup Name="I">' +
  '<Variable Name="Sts" VariableReference="Application"><Type Value="system.pt.Boolean"/></Variable>' +
  "</PropertyGroup></PropertyTab></ObjectType></Types>";
const oi = (name, type, body = "", extra = "") => `<OI NAME="${name}" TYPE="${type}"${extra}>${body}</OI>`;
const folder = (name, body) => oi(name, "system.base.Folder", body);
/** A <PI> with a reference written relative to its owner, like WorkStation does. */
const ref = (owner, slot, target, property = "Value") =>
  `<PI Name="${slot}"><Reference Object="${relative(owner, target)}"${property ? ` Property="${property}"` : ""} DeltaFilter="0" Retransmit="0" TransferRate="10"/></PI>`;

/** Unit n; bound: bind its objects; trendFolder; ctrlSource: what its program input reads. */
function unit(n, { bound = true, trendFolder = "Trend Logs", io = `IO Bus/IO1/EAF-ZA-${n}_Sts`, ctrlSource = null, links = [] } = {}) {
  const u = UNIT(n);
  const iv = [...u, "Internal Variables", `EAF-ZA-${n}_Sts`];
  const g = [...u, "Graphics", `ZA-${n}`];
  const ctrl = [...u, "Programs", "Ctrl"];
  const b = (owner, slot, target, prop) => (bound ? ref(owner, slot, target, prop) : "");
  return folder(
    `MV ZA-${n}`,
    folder(
      "Internal Variables",
      oi(`EAF-ZA-${n}_Sts`, "server.point.BV", b(iv, "Value", P(...io.split("/"))), ` DESCR="Fan ZA-${n} status"`),
    ) +
      folder(
        "Alarms",
        oi(
          `EAF-ZA-${n}_Sts_Alm`,
          "alarm.ChangeOfStateAlarm",
          b([...u, "Alarms", `EAF-ZA-${n}_Sts_Alm`], "MonitoredVariable", iv) + `<PI Name="Message" Value="MV ZA-${n} trip"/>`,
        ),
      ) +
      folder(trendFolder, oi(`EAF-ZA-${n}-Sts_TL`, "trend.TLog", b([...u, trendFolder, `EAF-ZA-${n}-Sts_TL`], "LogPoint", iv))) +
      folder(
        "Graphics",
        oi(
          `ZA-${n}`,
          "udt.fan",
          b(g, "EAF_Sts.Value", iv) +
            (bound && n === 1 ? ref(g, "Flow.Value", P("Plant", "ZA-1 Flow")) : "") +
            links.map((m) => ref(g, `ZA-${m}.Link`, [...UNIT(m), "Graphics", `ZA-${m}`], "")).join(""),
        ),
      ) +
      folder(
        "Programs",
        oi(
          "Ctrl",
          "udt.ctrl",
          (bound ? `<PI Name="Task"><Reference Object="~/System/Tasks/Task 3"/></PI>` : "") +
            (ctrlSource ? ref(ctrl, "Sts", ctrlSource) : b(ctrl, "Sts", iv)),
        ),
      ),
  );
}

const FIELD =
  folder(
    "IO Bus",
    folder("IO1", oi("EAF-ZA-1_Sts", "io.point.DigitalInput") + oi("EAF-ZA-3_Sts", "io.point.DigitalInput")) +
      folder("IO2", oi("EAF-ZA-2_Sts", "io.point.DigitalInput")) +
      folder("IO3", oi("EAF-ZA-4_Sts", "io.point.DigitalInput")),
  ) +
  folder(
    "Gateway",
    folder("MV-ZA-1", oi("MV-ZA-1_Speed", "io.point.VoltageInput")) +
      folder("MV-ZA-4", oi("MV-ZA-4_Speed", "io.point.VoltageInput")) +
      folder("MV-ZA-5", "") +
      folder("OF-ZA-1", oi("OF-ZA-1_Speed", "io.point.VoltageInput")),
  ) +
  folder("Plant", oi("ZA-1 Flow", "server.point.AV")) +
  folder("System", folder("Tasks", oi("Task 3", "server.SynchronizedTask")));

const APP_BODY = (units) => folder("Application", folder("Fans", units));
const KA1 = unit(1, { links: [2, 3] });
const KA2 = unit(2, {
  bound: false,
  trendFolder: "Trend Log",
  io: "IO Bus/IO2/EAF-ZA-2_Sts",
  ctrlSource: [...UNIT(1), "Internal Variables", "EAF-ZA-1_Sts"],
});
const KA3 = unit(3, { links: [1, 2] });
const docs = (units = KA1 + KA2 + KA3) => [
  readExport(exportXml(FIELD), { id: "f", name: "field.xml", digest: "f" }),
  readExport(exportXml(APP_BODY(units), TYPES), { id: "a", name: "app.xml", digest: "a" }),
];

// ------------------------------------------------------------------ replicate

test("replicate a unit: tag swapped everywhere, moved objects found by name, links between units, add-only", () => {
  const project = new Project(docs());
  const decisions = project.plan([makeScope(UNIT(1), UNIT(2), "replicate_equipment")]);
  const at = (...rel) =>
    decisions.find(
      (d) =>
        pathText(d.destination.path.slice(UNIT(2).length)) === "/" + rel.slice(0, -1).join("/") && d.destination.property === rel.at(-1),
    );
  const src = (d) => pathText(d.binding.source.path);

  const iv = at("Internal Variables", "EAF-ZA-2_Sts", "Value");
  assert.equal(iv.status, "proposed");
  assert.equal(src(iv), "/Site/IO Bus/IO2/EAF-ZA-2_Sts"); // unit 2 is on another IO module
  assert.match(iv.reason, /found by name in another folder: review/);
  assert.equal(iv.match.score, 0.9);

  const trend = at("Trend Log", "EAF-ZA-2-Sts_TL", "LogPoint"); // "Trend Log", not "Trend Logs"
  assert.equal(trend.status, "proposed");
  assert.equal(src(trend), pathText([...UNIT(2), "Internal Variables", "EAF-ZA-2_Sts"]));

  assert.equal(at("Alarms", "EAF-ZA-2_Sts_Alm", "MonitoredVariable").status, "proposed");
  assert.equal(src(at("Graphics", "ZA-2", "EAF_Sts.Value")), pathText([...UNIT(2), "Internal Variables", "EAF-ZA-2_Sts"]));
  const task = at("Programs", "Ctrl", "Task");
  assert.equal(src(task), "/Site/System/Tasks/Task 3");
  assert.match(task.reason, /shared object/);
  assert.equal(task.binding.source.property, "");
  assert.ok(!task.binding.attributes.some(([k]) => k === "Property"));

  // Links: the slot naming another unit keeps it; the template's link to this unit becomes a link back.
  assert.equal(src(at("Graphics", "ZA-2", "ZA-3.Link")), pathText([...UNIT(3), "Graphics", "ZA-3"]));
  const back = at("Graphics", "ZA-2", "ZA-1.Link");
  assert.equal(src(back), pathText([...UNIT(1), "Graphics", "ZA-1"]));
  assert.match(back.reason, /link back to the template/);

  // A copied folder still reading the template's object is preserved and explained.
  const copied = at("Programs", "Ctrl", "Sts");
  assert.equal(copied.status, "occupied");
  assert.match(copied.reason, /Still bound to the template's object/);

  // Missing counterpart: unit 2 has no "ZA-2 Flow".
  const flow = at("Graphics", "ZA-2", "Flow.Value");
  assert.equal(flow.status, "unmatched");
  assert.match(flow.reason, /Counterpart of \/Site\/Plant\/ZA-1 Flow not found/);

  // Every proposal's reference resolves to its source; settings are the template reference's own
  // (the template's Task reference has none, the others DeltaFilter/Retransmit/TransferRate).
  for (const d of decisions.filter((x) => x.status === "proposed")) {
    assert.ok(samePath(resolve(d.destination.path, d.binding.reference, SERVER), d.binding.source.path));
    const settings = d.binding.attributes.filter(([k]) => k !== "Object" && k !== "Property").map(([k]) => k);
    assert.deepEqual(settings, d === task ? [] : ["DeltaFilter", "Retransmit", "TransferRate"]);
  }
  assert.deepEqual(
    decisions.reduce((m, d) => ((m[d.status] = (m[d.status] || 0) + 1), m), {}),
    { proposed: 7, occupied: 1, unmatched: 1 },
  );
});

test("replicate: an already bound unit is idempotent; nested or tagless folders are refused", () => {
  const project = new Project(docs());
  const again = project.plan([makeScope(UNIT(1), UNIT(3), "replicate_equipment")]);
  assert.ok(again.every((d) => d.status === "already_bound" || d.status === "unmatched"));
  assert.throws(() => project.plan([makeScope(UNIT(1), [...UNIT(1), "Alarms"], "replicate_equipment")]), /not inside each other/);
  assert.throws(() => project.plan([makeScope(UNIT(1), P("Plant"), "replicate_equipment")]), /add a tag map/);
});

test("a destination only in a server backup is 'export needed', never selectable", async () => {
  const [field, app] = docs();
  const project = new Project([field, { ...app, readOnly: true }]);
  const decisions = project.plan([makeScope(UNIT(1), UNIT(2), "replicate_equipment")]);
  assert.ok(!decisions.some((d) => d.status === "proposed"));
  const d = decisions.find((x) => x.status === "export_needed");
  assert.match(d.reason, /Only in the server backup: export \/Site\/Application\/Fans\/MV ZA-2/);
  assert.ok(d.binding);
});

test("Modbus analog command: AV writes an AnalogOutput", async () => {
  const ws = await createWorkspace([
    {
      name: "m.xml",
      bytes: exportXml(
        '<OI NAME="Net" TYPE="modbus.network.MasterNetwork"><OI NAME="Dev" TYPE="modbus.network.TCPDevice">' +
          '<OI NAME="FCU-1_Cmd" TYPE="modbus.point.BinaryOutput"/><OI NAME="FCU-1_SpdCntrl" TYPE="modbus.point.AnalogOutput"/></OI></OI>',
      ),
    },
    {
      name: "a.xml",
      bytes: exportXml(folder("IV", oi("FCU-1_Cmd", "server.point.BV") + oi("FCU-1_SpdCntrl", "server.point.AV"))),
    },
  ]);
  const { decisions } = preview(ws, [makeScope(P("IV"), P("Net", "Dev"), "iv_to_output")]);
  assert.deepEqual(
    decisions.map((d) => [d.destination.path.at(-1), d.status]),
    [
      ["FCU-1_Cmd", "proposed"],
      ["FCU-1_SpdCntrl", "proposed"],
    ],
  );
});

// ------------------------------------------------------------------ validation

test("sibling units: missing and cross-unit bindings are found; navigation links are not", () => {
  const project = new Project(docs());
  // The gateway's unit folders are units too (same shape); the empty MV-ZA-5 and OF-ZA-1 (type word) are not.
  assert.deepEqual(
    unitGroups(project).map((g) => g.map((u) => u.at(-1))),
    [
      ["MV-ZA-1", "MV-ZA-4"],
      ["MV ZA-1", "MV ZA-2", "MV ZA-3"],
    ],
  );
  const report = audit(project);
  const cross = report.findings.filter((f) => f.code === "bound_to_other_unit");
  assert.equal(cross.length, 1);
  assert.deepEqual(cross[0].path.slice(-2), ["Programs", "Ctrl"]);
  assert.equal(cross[0].expected, "MV ZA-1");
  const differs = report.findings.filter((f) => f.code === "differs_from_siblings");
  // Unit 2 lacks what units 1 and 3 have: variable, alarm, trend log, graphic value, program task.
  assert.deepEqual(differs.map((f) => `${f.path.at(-1)}#${f.property}`).sort(), [
    "Ctrl#Task",
    "EAF-ZA-2-Sts_TL#LogPoint",
    "EAF-ZA-2_Sts#Value",
    "EAF-ZA-2_Sts_Alm#MonitoredVariable",
    "ZA-2#EAF_Sts.Value",
  ]);
  assert.ok(differs.every((f) => f.path.includes("MV ZA-2")));
});

test("replicate suggestions: each unit gets the sibling that adds most", () => {
  const project = new Project(docs());
  const rep = rankSuggestions(project).filter((s) => s.scope.scenario === "replicate_equipment");
  assert.deepEqual(
    rep.map((s) => [s.scope.source.at(-1), s.scope.destination.at(-1)]),
    [["MV ZA-1", "MV ZA-2"]],
  );
  assert.match(rep[0].evidence, /bindings of sibling unit "MV ZA-1" would be added/);
});

// ------------------------------------------------------------------ generate

async function generationWorkspace() {
  // Whole application + field + the template unit exported alone (it lives in /Site/Application/Fans).
  const app = exportXml(
    APP_BODY(
      KA1.replace(
        '<OI NAME="Internal Variables" TYPE="system.base.Folder">',
        '<OI NAME="Internal Variables" TYPE="system.base.Folder">' +
          oi(
            "MV-ZA-1_Speed",
            "server.point.AV",
            ref([...UNIT(1), "Internal Variables", "MV-ZA-1_Speed"], "Value", P("Gateway", "MV-ZA-1", "MV-ZA-1_Speed")),
          ),
      ) +
        KA2 +
        KA3,
    ),
    TYPES,
  );
  const template = exportXml(
    unit(1, { links: [2, 3] }).replace(
      '<OI NAME="Internal Variables" TYPE="system.base.Folder">',
      '<OI NAME="Internal Variables" TYPE="system.base.Folder">' +
        oi(
          "MV-ZA-1_Speed",
          "server.point.AV",
          ref([...UNIT(1), "Internal Variables", "MV-ZA-1_Speed"], "Value", P("Gateway", "MV-ZA-1", "MV-ZA-1_Speed")),
        ),
    ),
    TYPES,
  );
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...template]);
  return createWorkspace([
    { name: "field.xml", bytes: exportXml(FIELD) },
    { name: "application.xml", bytes: app },
    { name: "MV ZA-1.xml", bytes: bom },
  ]);
}

test("generate a unit from a template export: names, descriptions, values and references re-targeted", async () => {
  const ws = await generationWorkspace();
  assert.equal(ws.error, null);
  const file = ws.files.find((f) => f.name === "MV ZA-1.xml");
  assert.equal(pathText(file.doc.location), "/Site/Application/Fans");
  assert.deepEqual(candidateUnits(file.doc, ws.project), [{ name: "MV ZA-4", found: 2, tagged: 3 }]);

  const [g] = generateUnits(file.bytes, file.doc, ["MV ZA-4"], ws.project);
  assert.deepEqual([...g.bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]); // BOM kept
  assert.equal(pathText(g.unit), "/Site/Application/Fans/MV ZA-4");
  assert.ok(
    g.text.includes('NAME="EAF-ZA-4_Sts_Alm"') && g.text.includes('DESCR="Fan ZA-4 status"') && g.text.includes('Value="MV ZA-4 trip"'),
  );
  assert.ok(!/NAME="[^"]*ZA-1/.test(g.text));
  assert.ok(g.text.includes('<ObjectType Name="udt.fan"')); // types copied
  // The flow reference has no ZA-4 counterpart: left out, and its now-empty property with it.
  assert.deepEqual(
    g.dropped.map((d) => [d.property, pathText(d.target)]),
    [["Flow.Value", "/Site/Plant/ZA-4 Flow"]],
  );
  assert.ok(!g.text.includes('<PI Name="Flow.Value"')); // (the type still declares the slot)
  const doc = readExport(g.bytes, { id: "g", name: "g", digest: "g", location: file.doc.location });
  const reads = Object.fromEntries(
    doc.bindings.map((b) => [`${b.destination.path.at(-1)}#${b.destination.property}`, pathText(b.source.path)]),
  );
  assert.equal(reads["EAF-ZA-4_Sts#Value"], "/Site/IO Bus/IO3/EAF-ZA-4_Sts"); // found by name
  assert.equal(reads["MV-ZA-4_Speed#Value"], "/Site/Gateway/MV-ZA-4/MV-ZA-4_Speed");
  assert.equal(reads["EAF-ZA-4_Sts_Alm#MonitoredVariable"], "/Site/Application/Fans/MV ZA-4/Internal Variables/EAF-ZA-4_Sts");
  assert.equal(reads["Ctrl#Task"], "/Site/System/Tasks/Task 3");
  assert.equal(reads["ZA-4#ZA-2.Link"], "/Site/Application/Fans/MV ZA-2/Graphics/ZA-2"); // shared: kept
  assert.equal(doc.bindings.length, g.references);
  assert.throws(() => generateUnits(file.bytes, file.doc, ["MV ZA-2"], ws.project), /already exists; replicate/);
});

test("generated package: ZIP with one file per unit, manifest and notes", async () => {
  const ws = await generationWorkspace();
  const { JSZip } = await nodeEnv();
  const pkg = await generatePackage(ws, "MV ZA-1.xml", ["MV ZA-4", " MV ZA-4 "], { JSZip, now: new Date("2026-12-09T10:00:00Z") });
  const zip = await JSZip.loadAsync(pkg.bytes);
  assert.deepEqual(Object.keys(zip.files).sort(), ["IMPORT_NOTES.txt", "MV ZA-4.xml", "manifest.json"]);
  const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
  assert.equal(manifest.outputs[0].import_into, "/Site/Application/Fans");
  assert.equal(manifest.outputs[0].left_out[0].missing_target, "/Site/Plant/ZA-4 Flow");
  assert.equal(pkg.fileName, "EBO-generated-units-20261209T100000Z.zip");
  await assert.rejects(generatePackage(ws, "field.xml", ["X 1"], { JSZip }), /one root|tag|template/i);
});

// ------------------------------------------------------------------ server backup

/** A small but real .xbk: a SQLite configuration database and the server name files, zipped. */
async function makeBackup() {
  const { SQL, JSZip } = await nodeEnv();
  const db = new SQL.Database();
  db.exec(`
    create table ObjectInstance (Id integer, ParentId integer, TypeName text, NAME text, DESCR text);
    create table PropertyInstance (Id integer, ObjectInstanceId integer, Name text, DataType integer, IntValue integer, RealValue real, StringValue text, NullIs integer);
    create table ObjectInstancePath (Id integer, Path text, MarkForDelete integer);
    create table BindingEntry (SubjectId integer, SubjectPropertyId integer, TargetId integer, TargetProperty text, Locked integer, Disabled integer, ValidState integer, InvalidCode integer, TransferRate integer, DeltaFilter real, Retransmit integer);
    create table ObjectType (Id integer, Name text, Base text, DisplayName text);
    create table Property (Id integer, ObjectTypeId integer, Name text, PropertyClass integer, TypeName text, GroupNo integer, VRTVariableReference integer);
    create table PropertyGroup (Id integer, ObjectTypeId integer, TabNo integer);
    create table PropertyTab (Id integer, ObjectTypeId integer, Name text);
    insert into ObjectInstance values
      (1, 0, 'server.AS-P-3', '~', ''), (2, 1, 'system.base.Folder', 'Application', ''),
      (3, 2, 'server.point.AV', 'T1', 'Room temperature'), (4, 2, 'udt.g', 'G1', ''),
      (5, 1, 'modbus.network.MasterNetwork', 'Net', ''), (6, 5, 'modbus.network.TCPDevice', 'Dev', ''),
      (7, 6, 'modbus.point.AnalogInput', 'T1', ''), (8, 2, 'system.placeholder.Nonexist', 'Gone', ''),
      (9, 1, 'system.base.Folder', 'System', ''), (10, 9, 'system.base.Folder', 'Groups', ''),
      (11, 2, 'server.point.BV', 'Bad', '');
    insert into PropertyInstance values
      (100, 3, 'Value', 4, null, 21.5, null, 0), (101, 4, 'T1.Value', 0, null, null, null, 1),
      (102, 4, 'Missing.Value', 0, null, null, null, 1), (103, 7, 'RegisterNumber', 2, 12, null, null, 0),
      (104, 10, 'Workspaces', 0, null, null, null, 1), (105, 11, 'Value', 2, 0, null, null, 0);
    insert into BindingEntry values
      (3, 100, 7, 'Value', 0, 0, 0, 0, 10, 0, 0), (4, 101, 3, 'Value', 0, 0, 0, 0, 10, -1, 1),
      (4, 102, 8, 'Value', 0, 0, 1, 5, 10, 0, 0), (10, 104, 4, '', 0, 0, 0, 0, 10, 0, 0),
      (11, 105, 7, 'Value', 1, 0, 1, 3, 10, 0, 0);
    insert into ObjectType values (50, 'udt.g', 'tgml.TGML', 'Room graphic');
    insert into PropertyGroup values (60, 50, 1), (61, 50, 2);
    insert into PropertyTab values (70, 50, 'Bindings'), (71, 50, 'Links');
    insert into Property values (80, 50, 'T1.Value', 2, 'system.pt.Simple', 1, null), (81, 50, 'Missing.Value', 2, 'system.pt.Simple', 1, null), (82, 50, 'Trend.Link', 1, 'system.Object', 2, null);
  `);
  const zip = new JSZip();
  zip.file("Configuration/configuration.db", db.export());
  zip.file("7.1.2.171.serverrevision", "");
  zip.file("System/Names/me", "guid-1");
  zip.file("System/SystemServerNames", "guid-1|/Site\n");
  db.close();
  return zip.generateAsync({ type: "uint8array" });
}

test("server backup: objects, values, bindings, slots; deleted/invalid reported; System bindings left out", async () => {
  const env = await nodeEnv();
  const doc = await readBackup(await makeBackup(), { id: "b", name: "Site.xbk", digest: "d" }, env);
  assert.deepEqual(doc.server, ["Site"]);
  assert.equal(doc.readOnly, true);
  assert.equal(doc.version, "7.1.2.171");
  assert.deepEqual(doc.objects.map((o) => pathText(o.path)).sort(), [
    "/Site/Application",
    "/Site/Application/Bad",
    "/Site/Application/G1",
    "/Site/Application/T1",
    "/Site/Net",
    "/Site/Net/Dev",
    "/Site/Net/Dev/T1",
    "/Site/System",
    "/Site/System/Groups",
  ]);
  const t1 = doc.objects.find((o) => pathText(o.path) === "/Site/Net/Dev/T1");
  assert.equal(t1.properties.get("RegisterNumber"), "12");
  assert.equal(doc.objects.find((o) => o.path.at(-1) === "Groups").system, true);
  assert.deepEqual(
    doc.bindings.map((b) => [pathText(b.destination.path), b.destination.property, b.reference]),
    [
      ["/Site/Application/T1", "Value", "../../Net/Dev/T1"],
      ["/Site/Application/G1", "T1.Value", "../T1"],
      ["/Site/Application/Bad", "Value", "../../Net/Dev/T1"],
    ],
  );
  assert.deepEqual(Object.fromEntries(doc.bindings[1].attributes), {
    DeltaFilter: "-1",
    Object: "../T1",
    Property: "Value",
    Retransmit: "1",
    TransferRate: "10",
  });
  assert.deepEqual(
    doc.deleted.map((d) => [pathText(d.path), d.property]),
    [["/Site/Application/G1", "Missing.Value"]],
  );
  assert.deepEqual(
    doc.invalid.map((d) => [pathText(d.path), d.code]),
    [[["Site", "Application", "Bad"].join("/").replace(/^/, "/"), 3]],
  );
  assert.deepEqual(
    doc.types[0].slots.map((s) => [s.name, s.kind, s.tab]),
    [
      ["T1.Value", "PropertyReference", "Bindings"],
      ["Missing.Value", "PropertyReference", "Bindings"],
      ["Trend.Link", "ObjectReference", "Links"],
    ],
  );
  const report = audit(new Project([doc]));
  assert.equal(report.byCode.binding_to_deleted_object, 1);
  assert.equal(report.byCode.binding_invalid, 1);
});

test("workspace: a backup with an export of one of its folders; the export owns its objects and gets the writes", async () => {
  const env = await nodeEnv();
  const ws = await createWorkspace(
    [
      { name: "Site.xbk", bytes: await makeBackup() },
      { name: "app.xml", bytes: exportXml(folder("Application", oi("T1", "server.point.AV") + oi("T2", "server.point.AV"))) },
    ],
    { backupEnv: env },
  );
  assert.equal(ws.error, null);
  assert.equal(ws.files[0].located, "whole server (backup, read-only)");
  assert.equal(ws.project.object(P("Application", "T2")).document, ws.files[1].doc.id);
  assert.equal(ws.project.shadowed.length, 1);
  // A second backup, a backup without libraries, or an export of another server are refused.
  const again = await createWorkspace(
    [
      { name: "a.xbk", bytes: await makeBackup() },
      { name: "b.xbk", bytes: new Uint8Array([...(await makeBackup()), 0]) },
    ],
    { backupEnv: env },
  );
  assert.match(again.rejected[0].message, /Only one server backup/);
  // A download that holds the backup inside a .zip is opened; a .zip without one is refused.
  const { JSZip } = env;
  const wrap = new JSZip();
  wrap.file("Site/Site_20261209.xbk", await makeBackup());
  const zipped = await createWorkspace([{ name: "backups.zip", bytes: await wrap.generateAsync({ type: "uint8array" }) }], {
    backupEnv: env,
  });
  assert.equal(zipped.error, null);
  assert.equal(zipped.documents[0].objects.length, 9);
  const empty = new JSZip();
  empty.file("readme.txt", "no backup");
  const none = await createWorkspace([{ name: "other.zip", bytes: await empty.generateAsync({ type: "uint8array" }) }], { backupEnv: env });
  assert.match(none.rejected[0].message, /expected one \.xbk backup inside, found 0/);
  const noEnv = await createWorkspace([{ name: "a.xbk", bytes: await makeBackup() }]);
  assert.match(noEnv.rejected[0].message, /backup libraries/);
  const other = await createWorkspace(
    [
      { name: "a.xbk", bytes: await makeBackup() },
      { name: "x.xml", bytes: exportXml(folder("Application", ""), "", "/Other") },
    ],
    { backupEnv: env },
  );
  assert.match(other.error, /from server \/Other, the backup is \/Site/);
});
