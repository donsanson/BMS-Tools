// Unit 13: bind like a reference system, and the new first-time workflows (program task, trend
// suffixes, Reliability slots, IO outputs read back). Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { endpointKey, makeScope, pathText, relative, resolve, samePath } from "../src/tools/binding-studio/domain.js";
import { unitsSwapper } from "../src/tools/binding-studio/equipment.js";
import { Project } from "../src/tools/binding-studio/planner.js";
import { readExport } from "../src/tools/binding-studio/reader.js";
import { createWorkspace, isCertain, preview } from "../src/tools/binding-studio/service.js";
import { rankSuggestions } from "../src/tools/binding-studio/suggest.js";
import { exportXml } from "./binding-fixture.mjs";

// ------------------------------------------------------------------ fixture: two systems built alike

const TYPES =
  '<Types><ObjectType Name="udt.fan" Base="tgml.TGML"><PropertyTab Name="B"><PropertyGroup Name="B">' +
  '<PropertyReference Name="Sts.Value"/><PropertyReference Name="Sts.Reliability"/></PropertyGroup></PropertyTab></ObjectType>' +
  // A floor plan showing every fan: its slots carry the reference's unit names in both systems.
  '<ObjectType Name="udt.plan" Base="tgml.TGML"><PropertyTab Name="B"><PropertyGroup Name="B">' +
  '<PropertyReference Name="EAF-ZA-1_Sts.Value"/><PropertyReference Name="EAF-ZA-2_Sts.Value"/></PropertyGroup></PropertyTab></ObjectType>' +
  '<ObjectType Name="udt.ctrl" Base="menta.Program"><PropertyTab Name="Inputs"><PropertyGroup Name="I">' +
  '<Variable Name="Sts" VariableReference="Application"><Type Value="system.pt.Boolean"/></Variable>' +
  "</PropertyGroup></PropertyTab></ObjectType></Types>";
const oi = (name, type, body = "") => `<OI NAME="${name}" TYPE="${type}">${body}</OI>`;
const folder = (name, body) => oi(name, "system.base.Folder", body);
const ref = (owner, slot, target, property = "Value") =>
  `<PI Name="${slot}"><Reference Object="${relative(owner, target)}"${property ? ` Property="${property}"` : ""}/></PI>`;

/** A system on `server` with fans tagged `tag` ("ZA" or "ZB"); `bound` writes the engineer's bindings. */
function system(server, tag, { bound = true } = {}) {
  const S = [server];
  const unitPath = (n) => [...S, "Application", "Fans", `MV ${tag}-${n}`];
  const ivPath = (n) => [...unitPath(n), "Internal Variables", `EAF-${tag}-${n}_Sts`];
  const ioPath = (n) => [...S, "IO Bus", "IO1", `EAF-${tag}-${n}_Sts`];
  const b = (owner, slot, target, property) => (bound ? ref(owner, slot, target, property) : "");
  const unit = (n) => {
    const g = [...unitPath(n), "Graphics", `${tag}-${n}`];
    const ctrl = [...unitPath(n), "Programs", "Ctrl"];
    return folder(
      `MV ${tag}-${n}`,
      folder("Internal Variables", oi(`EAF-${tag}-${n}_Sts`, "server.point.BV", b(ivPath(n), "Value", ioPath(n)))) +
        folder("Graphics", oi(`${tag}-${n}`, "udt.fan", b(g, "Sts.Value", ivPath(n)) + b(g, "Sts.Reliability", ioPath(n), "Reliability"))) +
        folder(
          "Programs",
          oi(
            "Ctrl",
            "udt.ctrl",
            (bound ? `<PI Name="Task"><Reference Object="~/System/Tasks/Task 3"/></PI>` : "") + b(ctrl, "Sts", ivPath(n)),
          ),
        ),
    );
  };
  const plan = [...S, "Application", "Graphics", "Floor Plan"];
  const app = folder(
    "Application",
    folder("Fans", unit(1) + unit(2)) +
      folder("Graphics", oi("Floor Plan", "udt.plan", b(plan, "EAF-ZA-1_Sts.Value", ivPath(1)) + b(plan, "EAF-ZA-2_Sts.Value", ivPath(2)))),
  );
  const field =
    folder("IO Bus", folder("IO1", oi(`EAF-${tag}-1_Sts`, "io.point.DigitalInput") + oi(`EAF-${tag}-2_Sts`, "io.point.DigitalInput"))) +
    folder("System", folder("Tasks", oi("Task 3", "server.SynchronizedTask")));
  return { app: exportXml(app, TYPES, `/${server}`), field: exportXml(field, "", `/${server}`), unitPath, ivPath, ioPath };
}

const read = (sys, id) => [
  readExport(sys.field, { id: `${id}f`, name: "field.xml", digest: `${id}f` }),
  readExport(sys.app, { id: `${id}a`, name: "app.xml", digest: `${id}a` }),
];
const REF = system("Ref", "ZA");
const counts = (decisions) => decisions.reduce((m, d) => ((m[d.status] = (m[d.status] || 0) + 1), m), {});

// ------------------------------------------------------------------ reference system

test("unitsSwapper: each text by its own unit, never one swap after another", () => {
  const sw = unitsSwapper([
    ["MV ZA-1", "MV ZA-2"],
    ["MV ZA-2", "MV ZA-3"],
  ]);
  assert.equal(sw.swap("EAF-ZA-1_Sts"), "EAF-ZA-2_Sts");
  assert.equal(sw.swap("EAF-ZA-2_Sts"), "EAF-ZA-3_Sts");
  assert.equal(sw.swap("Floor Plan"), "Floor Plan");
  assert.equal(unitsSwapper([["Pump", "Fan"]]), null);
});

test("from reference, same names on another server: every binding rebuilt on this server; idempotent", () => {
  const target = system("Site", "ZA", { bound: false });
  const reference = new Project(read(REF, "r"));
  const project = new Project(read(target, "t"), { reference });
  const decisions = project.plan([makeScope(["Ref", "Application"], ["Site", "Application"], "from_reference")]);
  assert.deepEqual(counts(decisions), { proposed: 12 });
  for (const d of decisions) {
    assert.equal(d.match.method, "reference");
    assert.equal(d.binding.source.path[0], "Site", "never a reference to the reference system");
    assert.ok(samePath(resolve(d.destination.path, d.binding.reference, ["Site"]), d.binding.source.path));
  }
  const at = (path, property) => decisions.find((d) => endpointKey(d.destination) === endpointKey({ path, property }));
  assert.equal(pathText(at(target.ivPath(2), "Value").binding.source.path), pathText(target.ioPath(2)));
  const health = at([...target.unitPath(1), "Graphics", "ZA-1"], "Sts.Reliability");
  assert.equal(health.binding.source.property, "Reliability");
  const task = at([...target.unitPath(1), "Programs", "Ctrl"], "Task");
  assert.equal(pathText(task.binding.source.path), "/Site/System/Tasks/Task 3");

  // The same system already bound: nothing to add.
  const bound = new Project(read(system("Site", "ZA"), "b"), { reference });
  const again = bound.plan([makeScope(["Ref", "Application"], ["Site", "Application"], "from_reference")]);
  assert.deepEqual(counts(again), { already_bound: 12 });
});

test("from reference needs a reference system", () => {
  const project = new Project(read(system("Site", "ZA", { bound: false }), "t"));
  assert.throws(() => project.plan([makeScope(["Ref", "Application"], ["Site", "Application"], "from_reference")]), /reference/i);
});

test("reference suggestions: renamed units by their nearest name, then the rest with the unit names learned", () => {
  const target = system("Site", "ZB", { bound: false });
  const project = new Project(read(target, "t"), { reference: new Project(read(REF, "r")) });
  const sug = rankSuggestions(project).filter((s) => s.scope.scenario === "from_reference");
  // Listed by what they add; planned deepest first, so the units decide before the folder-wide rule.
  assert.deepEqual(sug.map((s) => `${pathText(s.scope.source)} -> ${pathText(s.scope.destination)}`).sort(), [
    "/Ref/Application -> /Site/Application",
    "/Ref/Application/Fans/MV ZA-1 -> /Site/Application/Fans/MV ZB-1",
    "/Ref/Application/Fans/MV ZA-2 -> /Site/Application/Fans/MV ZB-2",
  ]);
  const wide = sug.find((s) => s.scope.destination.length === 2);
  assert.deepEqual(wide.scope.unit_map, [
    ["MV ZA-1", "MV ZB-1"],
    ["MV ZA-2", "MV ZB-2"],
  ]);

  const decisions = project.plan(sug.map((s) => s.scope));
  assert.deepEqual(counts(decisions), { proposed: 12 });
  const at = (path, property) => decisions.find((d) => endpointKey(d.destination) === endpointKey({ path, property }));
  assert.equal(pathText(at(target.ivPath(1), "Value").binding.source.path), "/Site/IO Bus/IO1/EAF-ZB-1_Sts");
  assert.equal(pathText(at([...target.unitPath(2), "Graphics", "ZB-2"], "Sts.Value").binding.source.path), pathText(target.ivPath(2)));
  // The floor plan's slots keep the reference's names (the type was not renamed); their sources follow the units.
  const plan = ["Site", "Application", "Graphics", "Floor Plan"];
  assert.equal(pathText(at(plan, "EAF-ZA-2_Sts.Value").binding.source.path), pathText(target.ivPath(2)));
});

test("workspace with a reference system: read separately, part of the identity, never written", async () => {
  const files = [
    { name: "field.xml", bytes: system("Site", "ZB", { bound: false }).field },
    { name: "app.xml", bytes: system("Site", "ZB", { bound: false }).app },
  ];
  const referenceFiles = [
    { name: "ref-field.xml", bytes: REF.field },
    { name: "ref-app.xml", bytes: REF.app },
  ];
  const plain = await createWorkspace(files);
  const ws = await createWorkspace(files, { referenceFiles });
  assert.equal(plain.reference, null);
  assert.ok(ws.reference.project, ws.reference.error);
  assert.deepEqual(
    ws.reference.documents.map((d) => d.id),
    ["ref1", "ref2"],
  );
  assert.equal(ws.documents.length, 2);
  assert.notEqual(ws.digest, plain.digest);
  const scopes = rankSuggestions(ws.project).map((s) => s.scope);
  const { decisions } = preview(ws, scopes);
  const proposed = decisions.filter((d) => d.status === "proposed");
  assert.ok(proposed.length >= 12);
  // Written only into this system's exports: every destination and source is on this server.
  assert.ok(proposed.every((d) => ws.documents.some((doc) => doc.id === ws.project.object(d.destination.path).document)));
  assert.ok(proposed.every((d) => d.binding.source.path[0] === "Site"));
});

// ------------------------------------------------------------------ first-time workflows

test("program task: every program under a folder runs on the chosen task; the source must be a task", () => {
  const project = new Project(read(system("Site", "ZA", { bound: false }), "t"));
  const decisions = project.plan([makeScope(["Site", "System", "Tasks", "Task 3"], ["Site", "Application"], "program_task")]);
  assert.deepEqual(counts(decisions), { proposed: 2 });
  for (const d of decisions) {
    assert.equal(d.destination.property, "Task");
    assert.equal(d.binding.source.property, "");
    assert.ok(!d.binding.attributes.some(([k]) => k === "Property"));
  }
  assert.throws(
    () => project.plan([makeScope(["Site", "IO Bus", "IO1", "EAF-ZA-1_Sts"], ["Site", "Application"], "program_task")]),
    /task object/,
  );
});

const SMALL_TYPES =
  '<Types><ObjectType Name="udt.ahu" Base="tgml.TGML"><PropertyTab Name="B"><PropertyGroup Name="B">' +
  '<PropertyReference Name="AHU_Temp.Reliability"/></PropertyGroup></PropertyTab></ObjectType></Types>';
const small = () =>
  new Project([
    readExport(
      exportXml(
        folder(
          "IO",
          oi("AHU_Temp", "io.point.VoltageInput") + oi("Valve", "io.point.VoltageOutput") + oi("Pump_Cmd", "io.point.DigitalOutput"),
        ) +
          folder(
            "App",
            oi("AHU_Temp", "server.point.AV") +
              oi("Valve", "server.point.AV") +
              oi("Pump_Cmd", "server.point.BV") +
              oi("AHU_Temp_Trend", "trend.TLogInterval") +
              oi("AHU", "udt.ahu"),
          ),
        SMALL_TYPES,
      ),
      { id: "s", name: "s.xml", digest: "s" },
    ),
  ]);
const decided = (decisions, name, property) =>
  decisions.find((d) => d.destination.path.at(-1) === name && d.destination.property === property);

test("trend log named with a suffix logs its point", () => {
  const d = decided(small().plan([makeScope(["Site", "App"], ["Site", "App"], "point_to_trend")]), "AHU_Temp_Trend", "LogPoint");
  assert.equal(d.status, "proposed");
  assert.equal(pathText(d.binding.source.path), "/Site/App/AHU_Temp");
});

test("graphic Reliability slot reads the IO point's Reliability", () => {
  const d = decided(small().plan([makeScope(["Site", "IO"], ["Site", "App"], "point_to_graphic")]), "AHU", "AHU_Temp.Reliability");
  assert.equal(d.status, "proposed");
  assert.equal(pathText(d.binding.source.path), "/Site/IO/AHU_Temp");
  assert.equal(d.binding.source.property, "Reliability");
});

test("IO to variable: an analog output is read back, a binary output never is", () => {
  const decisions = small().plan([makeScope(["Site", "IO"], ["Site", "App"], "io_to_iv")]);
  assert.equal(decided(decisions, "Valve", "Value").status, "proposed");
  assert.equal(pathText(decided(decisions, "Valve", "Value").binding.source.path), "/Site/IO/Valve");
  assert.notEqual(decided(decisions, "Pump_Cmd", "Value").status, "proposed");
});

// ------------------------------------------------------------------ never assume (unit 13)

const UNIT_TYPES =
  '<Types><ObjectType Name="udt.p" Base="menta.Program"><PropertyTab Name="Inputs"><PropertyGroup Name="I">' +
  '<Variable Name="Sts" VariableReference="Application"><Type Value="system.pt.Boolean"/></Variable>' +
  "</PropertyGroup></PropertyTab></ObjectType></Types>";
const twoUnits = () =>
  new Project([
    readExport(
      exportXml(
        folder(
          "Units",
          folder("Unit 1", oi("Sts", "server.point.BV") + oi("Ctrl", "udt.p")) +
            folder("Unit 2", oi("Sts", "server.point.BV") + oi("Ctrl", "udt.p")),
        ),
        UNIT_TYPES,
      ),
      { id: "u", name: "u.xml", digest: "u" },
    ),
  ]);
const U = (n, ...t) => ["Site", "Units", `Unit ${n}`, ...t];

test("a unit never reads a sibling unit's own object unless you choose it", () => {
  const project = twoUnits();
  const [refused] = project.plan([makeScope(U(1), U(2), "point_to_program")]);
  assert.equal(refused.status, "other_unit");
  assert.match(refused.reason, /Reads Unit 1's own object, not Unit 2's/);
  assert.equal(refused.binding, null);
  assert.equal(pathText(refused.candidates[0].path), pathText(U(1, "Sts")));
  // The destination stays free for a later rule, which takes the unit's own object.
  const decisions = project.plan([makeScope(U(1), U(2), "point_to_program"), makeScope(U(2), U(2), "point_to_program")]);
  assert.deepEqual(counts(decisions), { proposed: 1 });
  assert.equal(pathText(decisions[0].binding.source.path), pathText(U(2, "Sts")));
  // Your explicit choice is yours.
  const chosen = project.plan([makeScope(U(1), U(2), "point_to_program", { name_map: [["Sts", pathText(U(1, "Sts"))]] })]);
  assert.equal(chosen[0].status, "proposed");
});

test("a copy never points a new object at another equipment's own or named points", () => {
  const field = folder("IO", oi("Fan-1_Sts", "io.point.DigitalInput") + oi("Fan-2_Sts", "io.point.DigitalInput"));
  const fan = (n, bound) =>
    folder(
      `Fan ${n}`,
      oi("Sts", "server.point.BV") +
        oi("Ctrl", "udt.p", bound ? ref(["Site", "Fans", `Fan ${n}`, "Ctrl"], "Sts", ["Site", "Fans", `Fan ${n}`, "Sts"]) : "") +
        oi("Ctrl2", "udt.p", bound ? ref(["Site", "Fans", `Fan ${n}`, "Ctrl2"], "Sts", ["Site", "IO", `Fan-${n}_Sts`]) : ""),
    );
  const project = new Project([
    readExport(exportXml(field + folder("Fans", fan(1, true) + fan(2, false)), UNIT_TYPES), { id: "c", name: "c.xml", digest: "c" }),
  ]);
  const F = (n, ...t) => ["Site", "Fans", `Fan ${n}`, ...t];
  const own = project.plan([makeScope(F(1, "Ctrl"), F(2, "Ctrl"), "copy_bindings")]);
  assert.equal(own[0].status, "other_unit");
  const named = project.plan([makeScope(F(1, "Ctrl2"), F(2, "Ctrl2"), "copy_bindings")]);
  assert.equal(named[0].status, "other_unit");
  assert.match(named[0].reason, /named after Fan 1/);
  // ... and copies between equipment are not suggested at all (Replicate is).
  assert.ok(!rankSuggestions(project).some((s) => s.scope.scenario === "copy_bindings"));
  assert.ok(rankSuggestions(project).some((s) => s.scope.scenario === "replicate_equipment"));
});

test("migration into renamed folders: each object found inside its own unit, never guessed across units", () => {
  const renamed = (bytes) =>
    new TextEncoder().encode(
      new TextDecoder()
        .decode(bytes)
        .replaceAll('NAME="Internal Variables"', 'NAME="Points"')
        .replaceAll('NAME="Programs"', 'NAME="Logic"'),
    );
  const target = system("Site", "ZA", { bound: false });
  const project = new Project(
    [
      readExport(target.field, { id: "tf", name: "f.xml", digest: "tf" }),
      readExport(renamed(target.app), { id: "ta", name: "a.xml", digest: "ta" }),
    ],
    { reference: new Project(read(REF, "r")) },
  );
  const decisions = project.plan([makeScope(["Ref", "Application"], ["Site", "Application"], "from_reference")]);
  assert.deepEqual(counts(decisions), { proposed: 12 });
  // "Ctrl" exists in both units: found in its own unit, not refused as ambiguous.
  const sts = decisions.find((d) => d.destination.property === "Sts" && d.destination.path.includes("MV ZA-2"));
  assert.equal(pathText(sts.destination.path), "/Site/Application/Fans/MV ZA-2/Logic/Ctrl");
  assert.equal(pathText(sts.binding.source.path), "/Site/Application/Fans/MV ZA-2/Points/EAF-ZA-2_Sts");
  assert.equal(sts.match.score, 0.9); // moved: shown for review, not selected automatically
});

test("Bind automatically selects only certain proposals", () => {
  const scopes = [makeScope(["S", "A"], ["S", "B"], "point_to_graphic"), makeScope(["S", "T"], ["S", "B"], "program_task")];
  const row = (status, match, rule = 0) => ({ status, match, rule });
  assert.equal(isCertain(row("proposed", { method: "exact", score: 1 }), scopes), true);
  assert.equal(isCertain(row("proposed", null), scopes), true); // Modbus rules: exact or the rule's affix
  assert.equal(isCertain(row("proposed", { method: "normalized", score: 0.95 }), scopes), true);
  assert.equal(isCertain(row("proposed", { method: "similar", score: 0.8 }), scopes), false);
  assert.equal(isCertain(row("proposed", { method: "replicate", score: 0.9 }), scopes), false);
  assert.equal(isCertain(row("proposed", { method: "explicit", score: 1 }, 1), scopes), false); // inferred task
  assert.equal(isCertain(row("other_unit", { method: "exact", score: 1 }), scopes), false);
});

test("an alarm reads the property your existing alarms of that type read, when they all agree", () => {
  const A = (...t) => ["Site", "App", ...t];
  const project = new Project([
    readExport(
      exportXml(
        folder(
          "App",
          oi("Pump-1_Comm_Loss", "server.point.BV") +
            oi("Pump-2_Comm_Loss", "server.point.BV") +
            oi("Pump-2_Temp", "server.point.AV") +
            oi(
              "Pump-1_Comm_Loss_Alm",
              "alarm.EnumerationAlarm",
              ref(A("Pump-1_Comm_Loss_Alm"), "MonitoredVariable", A("Pump-1_Comm_Loss"), "VALIDATION"),
            ) +
            oi("Pump-2_Comm_Loss_Alm", "alarm.EnumerationAlarm") +
            oi("Pump-2_Temp_Alm", "alarm.OutOfRangeAlarm"),
        ),
      ),
      { id: "e", name: "e.xml", digest: "e" },
    ),
  ]);
  const decisions = project.plan([makeScope(A(), A(), "point_to_alarm")]);
  assert.equal(decided(decisions, "Pump-2_Comm_Loss_Alm", "MonitoredVariable").binding.source.property, "VALIDATION");
  assert.equal(decided(decisions, "Pump-2_Temp_Alm", "MonitoredVariable").binding.source.property, "Value"); // no evidence
});

test("an enumeration alarm with no bound example is proposed for review, never selected automatically", () => {
  const A = (...t) => ["Site", "App", ...t];
  const project = new Project([
    readExport(exportXml(folder("App", oi("Pump-2_Comm_Loss", "server.point.BV") + oi("Pump-2_Comm_Loss_Alm", "alarm.EnumerationAlarm"))), {
      id: "n",
      name: "n.xml",
      digest: "n",
    }),
  ]);
  const d = decided(project.plan([makeScope(A(), A(), "point_to_alarm")]), "Pump-2_Comm_Loss_Alm", "MonitoredVariable");
  assert.equal(d.status, "proposed");
  assert.match(d.reason, /by default/);
  assert.equal(isCertain({ status: d.status, match: d.match, rule: 0 }, [makeScope(A(), A(), "point_to_alarm")]), false);
});
