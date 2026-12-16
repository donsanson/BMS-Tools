// Binding Studio site acceptance on real project exports (never committed).
// Reads BS_FIXTURES (default ~/Downloads) and skips when the files are absent.
// Expected numbers are the 4.0 results recorded in BINDING_STUDIO_4_TOOL_CONTEXT.md §11.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { endpointKey, bindingKey, makeScope } from "../src/tools/binding-studio/domain.js";
import { GENERIC } from "../src/tools/binding-studio/scenarios.js";
import { Project, PAIRS } from "../src/tools/binding-studio/planner.js";
import { rankSuggestions } from "../src/tools/binding-studio/suggest.js";
import { audit } from "../src/tools/binding-studio/audit.js";
import { readExport } from "../src/tools/binding-studio/reader.js";
import { createWorkspace, preview, fingerprint, buildPackage } from "../src/tools/binding-studio/service.js";

const JSZip = createRequire(import.meta.url)("jszip");
const FIXTURES = process.env.BS_FIXTURES || join(homedir(), "Downloads");
const SITE_A = ["Application working for context.xml", "Modbus TCP-C.xml", "Modbus TUC-A.xml", "Modbus TUC-B.xml"];
const SITE_B = ["Application Export.xml", "TCP Client.xml"];
const present = (names) => names.every((n) => existsSync(join(FIXTURES, n)));
const cache = new Map();
async function load(names) {
  const k = names.join("|");
  if (!cache.has(k)) cache.set(k, await createWorkspace(names.map((n) => ({ name: n, bytes: readFileSync(join(FIXTURES, n)) }))));
  return cache.get(k);
}
// 4.0 regression numbers cover the Modbus workflows; unit 07 adds application workflows on top.
const modbusOnly = (suggestions) => suggestions.filter((s) => s.scope.scenario in PAIRS);
const tally = (list, key) => list.reduce((m, x) => ((m[key(x)] = (m[key(x)] || 0) + 1), m), {});
const WIRING = new Set([
  "modbus_type_mismatch",
  "modbus_name_mismatch",
  "modbus_cross_device",
  "modbus_wrong_property",
  "analog_binary_mismatch",
  "alarm_state_from_non_alarm",
  "program_input_type_mismatch",
  "monitored_source_not_point",
  "broken_reference",
  "cycle",
  "multiple_writers",
]);

/** Remove every Modbus -> internal variable reference from the Application export. */
function stripModbusReads(ws) {
  const project = new Project(ws.documents);
  const fed = (e) => {
    const s = project.object(e.source.path);
    const d = project.object(e.destination.path);
    return s && d && (s.type.startsWith("modbus.point") || s.type.startsWith("modbus.network")) && d.type.startsWith("server.point");
  };
  const app = ws.documents[0];
  const removed = new Map(app.bindings.filter(fed).map((e) => [endpointKey(e.destination), bindingKey(e)]));
  return { removed, documents: [{ ...app, bindings: app.bindings.filter((e) => !fed(e)) }, ...ws.documents.slice(1)] };
}

const site = (names) => ({ skip: !present(names) && "site exports not present" });

test("SITE_A: suggestions and an idempotent plan", site(SITE_A), async () => {
  const ws = await load(SITE_A);
  const suggestions = modbusOnly(rankSuggestions(ws.project));
  assert.deepEqual(
    tally(suggestions, (s) => s.scope.scenario),
    { tcp_to_iv: 11, device_status_to_iv: 6 },
  );
  assert.equal(suggestions.filter((s) => s.scope.dest_suffix === "_INT").length, 6);
  const dests = new Set(suggestions.map((s) => s.scope.destination.at(-1)));
  for (const d of ["IO LINK 1", "IO LINK 2", "AS62 AH01 EC FAN-A"]) assert.ok(dests.has(d), d);
  assert.deepEqual(
    tally(ws.project.plan(suggestions.map((s) => s.scope)), (d) => d.status),
    { already_bound: 41, occupied: 18, unmatched: 1 },
  );
});

test("SITE_A: rebuilds all 41 Modbus bindings exactly", site(SITE_A), async () => {
  const { removed, documents } = stripModbusReads(await load(SITE_A));
  const project = new Project(documents);
  // The EC fans were engineered with DeltaFilter -1 / Retransmit 1.
  const scopes = modbusOnly(rankSuggestions(project)).map((s) =>
    s.scope.dest_suffix === "_INT" ? { ...s.scope, delta_filter: "-1", retransmit: "1" } : s.scope,
  );
  const got = new Map(
    project
      .plan(scopes)
      .filter((d) => d.status === "proposed")
      .map((d) => [endpointKey(d.destination), bindingKey(d.binding)]),
  );
  assert.equal(removed.size, 41);
  assert.deepEqual(got, removed);
});

test("SITE_A: audit", site(SITE_A), async () => {
  const report = audit((await load(SITE_A)).project);
  assert.deepEqual(report.byCode, {
    unbound_command_point: 1,
    unbound_graphic_binding: 129,
    unbound_program_input: 10,
    external_not_supplied: 370,
    graphic_bypasses_internal_variable: 2,
    unbound_graphic_link: 3,
  });
  assert.equal(report.publishBlocked, false);
  const ats = report.coverage.find((c) => c.path.at(-1) === "ATS");
  assert.deepEqual([ats.bound, ats.declared], [0, 77]);
});

test("SITE_B: rebuilds 190 and finds the two missing bindings", site(SITE_B), async () => {
  const { removed, documents } = stripModbusReads(await load(SITE_B));
  const project = new Project(documents);
  const got = new Map(
    project
      .plan(rankSuggestions(project).map((s) => s.scope))
      .filter((d) => d.status === "proposed")
      .map((d) => [endpointKey(d.destination), d]),
  );
  assert.equal(removed.size, 190);
  for (const [k, b] of removed) assert.equal(bindingKey(got.get(k).binding), b);
  assert.deepEqual(
    [...got]
      .filter(([k]) => !removed.has(k))
      .map(([, d]) => d.destination.path.at(-1))
      .sort(),
    ["Relay output status", "Switch input state"],
  );
});

test("SITE_B: the package adds exactly the two missing bindings; audit finds the wrong register", site(SITE_B), async () => {
  const ws = await load(SITE_B);
  assert.equal(ws.project.objects.size, 724);
  assert.equal(ws.project.bindings.length, 496);
  const scopes = modbusOnly(rankSuggestions(ws.project)).map((s) => s.scope);
  assert.equal(scopes.length, 4);
  const { decisions } = preview(ws, scopes);
  assert.deepEqual(
    tally(decisions, (d) => d.status),
    { already_bound: 190, proposed: 2 },
  );
  const selected = decisions.filter((d) => d.status === "proposed").map((d) => endpointKey(d.destination));
  const token = await fingerprint(ws, scopes, selected);
  await assert.rejects(buildPackage(ws, scopes, selected, { token, JSZip }), /Acknowledge/);
  const { bytes } = await buildPackage(ws, scopes, selected, { token, acknowledge: true, JSZip });
  const zip = await JSZip.loadAsync(bytes);
  const after = readExport(await zip.file("01_Application Export_bound.xml").async("uint8array"), ws.documents[0]);
  const before = new Set(ws.documents[0].bindings.map(bindingKey));
  const added = after.bindings.map(bindingKey).filter((k) => !before.has(k));
  assert.deepEqual(
    added.sort(),
    decisions
      .filter((d) => d.status === "proposed")
      .map((d) => bindingKey(d.binding))
      .sort(),
  );
  assert.equal(after.bindings.length, ws.documents[0].bindings.length + 2);
  const report = audit(ws.project);
  assert.deepEqual(report.byCode, {
    // Unit 12: the same two unbound PQM-4-1B variables, now also seen as differing from the 3 sibling meters.
    differs_from_siblings: 2,
    external_not_supplied: 57,
    unused_field_point: 2,
    duplicate_register: 1,
    register_differs_from_siblings: 1,
  });
  assert.deepEqual(
    report.findings
      .filter((f) => f.code === "differs_from_siblings")
      .map((f) => f.path.slice(-2).join("/"))
      .sort(),
    ["PQM-4-1B/Relay output status", "PQM-4-1B/Switch input state"],
  );
  const wrong = report.findings.find((f) => f.code === "register_differs_from_siblings");
  assert.deepEqual(wrong.path.slice(-3), ["PQM-4-4B", "Modbus Register Group", "Total active power"]);
  assert.equal(wrong.expected, "register 37 (used by 3 of 4 identical devices)");
});

for (const [label, names] of [
  ["SITE_A", SITE_A],
  ["SITE_B", SITE_B],
]) {
  test(`${label}: wiring rules have no false positives`, site(names), async () => {
    const report = audit((await load(names)).project);
    assert.deepEqual(
      report.findings.filter((f) => WIRING.has(f.code)),
      [],
    );
    assert.equal(
      report.checked.reduce((n, [, c]) => n + c, 0),
      report.referencesChecked,
    );
  });
}

test("mutation: a rewired meter is caught", site(SITE_B), async () => {
  const ws = await load(SITE_B);
  const app = ws.documents[0];
  const edge = app.bindings.find((e) => e.source.path.at(-3) === "PQM-4-1B" && e.source.path.at(-2) === "Modbus Register Group");
  const wrong = [...edge.source.path.slice(0, -3), "PQM-4-2B", ...edge.source.path.slice(-2)];
  const moved = { ...edge, source: { ...edge.source, path: wrong } };
  const report = audit(new Project([{ ...app, bindings: app.bindings.map((e) => (e === edge ? moved : e)) }, ...ws.documents.slice(1)]));
  assert.deepEqual(
    report.findings.filter((f) => WIRING.has(f.code)).map((f) => [f.code, f.path.join("/"), f.expected]),
    [["modbus_cross_device", edge.destination.path.join("/"), "PQM-4-2B"]],
  );
});

test("mutation: swapped points inside a device are caught", site(SITE_A), async () => {
  const ws = await load(SITE_A);
  const app = ws.documents[0];
  const [a, b] = app.bindings.filter(
    (e) =>
      ["SI-62EF01-01", "II-62EF01-01"].includes(e.source.path.at(-1)) &&
      e.destination.path.at(-2) === "AS62-EF01" &&
      e.destination.path.includes("Interface"),
  );
  const swapped = new Map([
    [a, { ...a, source: b.source }],
    [b, { ...b, source: a.source }],
  ]);
  const report = audit(new Project([{ ...app, bindings: app.bindings.map((e) => swapped.get(e) || e) }, ...ws.documents.slice(1)]));
  assert.deepEqual(
    new Set(report.findings.filter((f) => f.code === "modbus_name_mismatch").map((f) => f.path.at(-1))),
    new Set(["SI-62EF01-01", "II-62EF01-01"]),
  );
});

test("mutation: a bitmask bit wired to an analog variable is caught", site(SITE_A), async () => {
  const ws = await load(SITE_A);
  const app = ws.documents[0];
  const bit = app.bindings.find((e) => e.source.path.at(-1) === "XI-62EF01-01");
  const toAv = app.bindings.find((e) => e.source.path.at(-1) === "SI-62EF01-01");
  const rewired = { ...toAv, source: bit.source };
  const report = audit(new Project([{ ...app, bindings: app.bindings.map((e) => (e === toAv ? rewired : e)) }, ...ws.documents.slice(1)]));
  const codes = new Set(report.findings.filter((f) => f.path.join("/") === toAv.destination.path.join("/")).map((f) => f.code));
  assert.deepEqual(codes, new Set(["modbus_type_mismatch", "modbus_name_mismatch"]));
});

// ---------------------------------------------------------------- unit 07: all application bindings (SITE_C)
const SITE_C = ["Application for binding.xml", "Modbus for binding.xml"];
const SITE_C_GRAPHIC = ["Test AHU without bind.xml", "Test AHU with bind.xml"];
const sameEdge = (a, b) =>
  a && b && a.source.path.join("/") === b.source.path.join("/") && a.source.property === b.source.property && a.reference === b.reference;

test(
  "SITE_C: a graphic exported alone is bound like the engineer did, with no wrong proposals",
  site([...SITE_C, ...SITE_C_GRAPHIC]),
  async () => {
    const file = (n) => ({ name: n, bytes: readFileSync(join(FIXTURES, n)) });
    const truthWs = await createWorkspace([file(SITE_C_GRAPHIC[1]), file(SITE_C[0])]);
    const truth = new Map(truthWs.documents[0].bindings.map((b) => [endpointKey(b.destination), b]));
    const ws = await createWorkspace([file(SITE_C_GRAPHIC[0]), file(SITE_C[0])]);
    const S = ws.documents[0].server;
    assert.deepEqual(ws.documents[0].location, [...S, "Application", "Graphics"]);
    const scope = makeScope([...S, "Application"], [...S, "Application", "Graphics"], "point_to_graphic", { matching: "similar" });
    const mine = preview(ws, [scope]).decisions.filter(
      (d) => d.destination.path.at(-1) === ws.documents[0].roots[0].at(-1) && d.status === "proposed",
    );
    assert.equal(mine.length, 61);
    assert.deepEqual(
      mine.filter((d) => !sameEdge(d.binding, truth.get(endpointKey(d.destination)))).map((d) => d.destination.property),
      [],
    );
  },
);

test("SITE_C: graphics, trend logs, alarms and program inputs are rebuilt from names", site(SITE_C), async () => {
  const ws = await load(SITE_C);
  const S = ws.documents[0].server;
  const app = ws.documents[0];
  const results = {};
  for (const [scenario, folder] of [
    ["point_to_graphic", "Graphics"],
    ["point_to_trend", "Trend Log"],
    ["point_to_alarm", "Alarms"],
    ["point_to_program", "Programs"],
  ]) {
    const scope = makeScope([...S, "Application"], [...S, "Application", folder], scenario, { matching: "similar" });
    const covered = new Set(GENERIC[scenario].destinations(ws.project, scope).map((d) => endpointKey(d.endpoint)));
    const removed = new Map(
      app.bindings.filter((b) => covered.has(endpointKey(b.destination))).map((b) => [endpointKey(b.destination), b]),
    );
    const project = new Project([
      { ...app, bindings: app.bindings.filter((b) => !removed.has(endpointKey(b.destination))) },
      ...ws.documents.slice(1),
    ]);
    const proposed = project.plan([scope]).filter((d) => d.status === "proposed");
    results[scenario] = [proposed.length, proposed.filter((d) => sameEdge(d.binding, removed.get(endpointKey(d.destination)))).length];
  }
  // [proposed, equal to the engineer's binding]. Differences are deliberate engineering choices
  // (an alarm watching a derived "_Mismatch" variable, a trend log TZI logging TI) or "similar" program inputs.
  assert.deepEqual(results, {
    point_to_graphic: [105, 105],
    point_to_trend: [26, 25],
    point_to_alarm: [43, 37],
    point_to_program: [43, 41],
  });
});

// SITE_D: an old graphic with its bindings and its replacement (unit 08). Kept in the git-ignored
// .local-test/site-d (or BS_FIXTURES_D).
const SITE_D_DIR = process.env.BS_FIXTURES_D || join(import.meta.dirname, "..", ".local-test", "site-d");
const SITE_D = ["application bind.xml", "graphics folder.xml", "new heat.xml", "old heat bind.xml"];
test(
  "SITE_D: the replacement graphic takes the old graphic's bindings",
  { skip: !SITE_D.every((n) => existsSync(join(SITE_D_DIR, n))) && "site exports not present" },
  async () => {
    const ws = await createWorkspace(SITE_D.map((n) => ({ name: n, bytes: readFileSync(join(SITE_D_DIR, n)) })));
    const S = ws.documents[0].server;
    assert.deepEqual(
      ws.files.map((f) => f.doc.location.slice(S.length).join("/")),
      ["", "Application", "Application/Graphics/Test", "Application/Graphics"],
    );
    const copy = rankSuggestions(ws.project).filter((s) => s.scope.scenario === "copy_bindings");
    assert.equal(copy.length, 1);
    const decisions = preview(ws, [copy[0].scope]).decisions;
    // Slot and point names are in context/local.md; here: how each slot matched, and that every
    // proposal reads a source the reference graphic reads, with the same property.
    const proposed = decisions.filter((d) => d.status === "proposed");
    assert.deepEqual(
      tally(proposed, (d) => d.match.method),
      { element: 1, exact: 2, normalized: 1, numbers: 1 },
    );
    const old = new Set(
      ws.project.bindings.filter((b) => b.destination.path.join("/") === copy[0].scope.source.join("/")).map((b) => endpointKey(b.source)),
    );
    assert.deepEqual(
      proposed.filter((d) => !old.has(endpointKey(d.binding.source))),
      [],
    );
    assert.deepEqual(
      tally(decisions, (d) => d.status),
      { already_bound: 3, occupied: 1, proposed: 5, unmatched: 3 },
    );
  },
);

// ------------------------------------------------------------------ SITE_E (unit 12)
// A server backup (.xbk inside the downloaded .zip) of an equipment-first application: fans and
// lighting zones built from one template unit each, and a Modbus gateway with one folder per FCU.
// The real area code and level of SITE_E stay out of the public repo: .local-test/site-codes.json
// ({ "SITE_E": { "area": "..", "level": ".." } }, see context/local.md); the tests skip without it.
const SITE_E_CODES = (() => {
  try {
    return JSON.parse(readFileSync(new URL("../.local-test/site-codes.json", import.meta.url), "utf8")).SITE_E;
  } catch {
    return null;
  }
})();
const A = SITE_E_CODES?.area;
const L = SITE_E_CODES?.level;
const SITE_E = "backups (31).zip";
const siteE = { skip: (!present([SITE_E]) && "site backup not present") || (!SITE_E_CODES && "site codes not present") };
let siteEProject = null;
async function loadSiteE() {
  if (siteEProject) return siteEProject;
  const { nodeEnv } = await import("../scripts/node-env.mjs");
  // The download as it arrived: a .zip holding the .xbk (the reader opens the backup inside).
  const ws = await createWorkspace([{ name: SITE_E, bytes: readFileSync(join(FIXTURES, SITE_E)) }], { backupEnv: await nodeEnv() });
  siteEProject = ws;
  return ws;
}
const unitPath = (ws, ...t) => [...ws.documents[0].server, "Application", ...t];

test("SITE_E: backup reads whole; validation finds the units that differ and cross-unit bindings", siteE, async () => {
  const ws = await loadSiteE();
  const doc = ws.documents[0];
  assert.equal(doc.readOnly, true);
  assert.deepEqual([doc.objects.length, doc.bindings.length, doc.deleted.length, doc.invalid.length], [1521, 1080, 24, 0]);
  const report = audit(ws.project);
  assert.equal(report.publishBlocked, false);
  for (const [code, n] of Object.entries({
    binding_to_deleted_object: 24,
    bound_to_other_unit: 13,
    differs_from_siblings: 9,
    duplicate_register: 13,
    unbound_command_point: 51,
    unused_field_point: 68,
  }))
    assert.equal(report.byCode[code], n, code);
  const differs = tally(
    report.findings.filter((f) => f.code === "differs_from_siblings"),
    (f) => f.path.slice(2, 4).join("/"),
  );
  assert.deepEqual(differs, { "Lighting/L3_Zone 6": 4, [`MV Fans/MV ${A}-2`]: 5 }); // zone 6 graphic reads zone 5; unit 2 trends unbound
  const cross = tally(
    report.findings.filter((f) => f.code === "bound_to_other_unit"),
    (f) => f.expected,
  );
  assert.deepEqual(cross, { "L3_Zone 1": 7, "L3_Zone 5": 5, [`MV ${A}-1`]: 1 });
});

test("SITE_E: replicating a fan unit rebuilds the engineer's bindings exactly", siteE, async () => {
  const ws = await loadSiteE();
  const doc = ws.documents[0];
  const isIn = (b, u) => b.destination.path.length > u.length && u.every((t, i) => b.destination.path[i] === t);
  for (const [n, expected] of [
    [`MV ${A}-3`, 64],
    [`MV ${A}-6`, 64],
  ]) {
    const unit = unitPath(ws, "MV Fans", n);
    const removed = doc.bindings.filter((b) => isIn(b, unit));
    const project = new Project([{ ...doc, bindings: doc.bindings.filter((b) => !isIn(b, unit)) }]);
    const decisions = project.plan([makeScope(unitPath(ws, "MV Fans", `MV ${A}-1`), unit, "replicate_equipment")]);
    const made = new Set(
      decisions
        .filter((d) => d.binding && d.status === "export_needed")
        .map((d) => endpointKey(d.binding.source) + endpointKey(d.binding.destination)),
    );
    assert.equal(removed.length, expected);
    assert.ok(
      removed.every((b) => made.has(endpointKey(b.source) + endpointKey(b.destination))),
      n,
    );
    assert.equal(made.size, expected);
  }
  // Fan unit 2 as it is: the five trend logs its siblings have.
  const decisions = ws.project.plan([
    makeScope(unitPath(ws, "MV Fans", `MV ${A}-1`), unitPath(ws, "MV Fans", `MV ${A}-2`), "replicate_equipment"),
  ]);
  const added = decisions.filter((d) => d.status === "export_needed");
  assert.deepEqual(
    added.map((d) => d.destination.path.at(-2) + "#" + d.destination.property),
    Array(5).fill("Trend Logs#LogPoint"),
  );
  assert.equal(decisions.filter((d) => d.status === "already_bound").length, 59);
});

test("SITE_E: suggestions cover the gateway FCUs and the incomplete fan", siteE, async () => {
  const ws = await loadSiteE();
  const suggestions = rankSuggestions(ws.project);
  const reads = suggestions.filter((s) => s.scope.scenario === "tcp_to_iv");
  assert.equal(reads.length, 14); // 13 FCUs in Interface/Modbus-ComA + the first FCU in its equipment folder
  assert.ok(reads.every((s) => s.scope.source.at(-2) === "Modbus Device"));
  assert.ok(reads.some((s) => s.scope.matching === "normalized")); // "FCU <l>-<area>-2_Sts" ↔ "FCU-<l>-<area>-2_Sts"
  const rep = suggestions.filter((s) => s.scope.scenario === "replicate_equipment");
  assert.deepEqual(
    rep.map((s) => [s.scope.source.at(-1), s.scope.destination.at(-1), s.counts.export_needed]),
    [[`MV ${A}-1`, `MV ${A}-2`, 5]],
  );
  // First FCU commands: Cmd (BinaryOutput), SpdCntrl and VlvCntrl (AnalogOutput).
  const iv = unitPath(ws, "FCU", `FCU ${L}-${A}-1`, "Internal Variables", "Interface");
  const device = [...ws.documents[0].server, "Modbus Serial Client", "Modbus Device", `FCU-${L}-${A}-1`];
  const commands = ws.project.plan([makeScope(iv, device, "iv_to_output")]);
  assert.deepEqual(
    commands.map((d) => [d.destination.path.at(-1), d.status]),
    [
      [`FCU-${L}-${A}-1_Cmd`, "export_needed"],
      [`FCU-${L}-${A}-1_SpdCntrl`, "export_needed"],
      [`FCU-${L}-${A}-1_VlvCntrl`, "export_needed"],
    ],
  );
});

// ------------------------------------------------------------------ SITE_E as a reference (unit 13)

test("SITE_E: a similar system (other server, renamed units, nothing bound) is bound like the reference", siteE, async () => {
  const orig = (await loadSiteE()).documents[0];
  const S = orig.server.length;
  const NEW = ["SITE_E_COPY"];
  // Simulated twin: application bindings removed, the server renamed and fans "<area>-n" renamed "BB-n".
  const mp = (path) =>
    path[0] === orig.server[0] ? [...NEW, ...path.slice(S).map((t) => t.replace(new RegExp(`${A}-`, "g"), "BB-"))] : path;
  const mapB = (b) => ({
    ...b,
    source: { ...b.source, path: mp(b.source.path) },
    destination: { ...b.destination, path: mp(b.destination.path) },
  });
  const inApp = (b) => b.destination.path[S] === "Application";
  const target = {
    ...orig,
    id: "t",
    digest: "t",
    readOnly: false,
    server: NEW,
    location: NEW,
    roots: [NEW],
    objects: orig.objects.map((o) => ({ ...o, path: mp(o.path), document: "t" })),
    bindings: orig.bindings.filter((b) => !inApp(b)).map(mapB),
  };
  const truth = orig.bindings.filter(inApp).map(mapB);
  const project = new Project([target], { reference: new Project([orig]) });
  const scopes = rankSuggestions(project).map((s) => s.scope);
  const got = new Map(
    project
      .plan(scopes)
      .filter((d) => d.status === "proposed")
      .map((d) => [endpointKey(d.destination), d]),
  );
  const ok = truth.filter((b) => {
    const d = got.get(endpointKey(b.destination));
    return d && endpointKey(d.binding.source) === endpointKey(b.source);
  }).length;
  const missed = truth.filter((b) => !got.has(endpointKey(b.destination))).length;
  // 2026-12-10: 1059 of 1071 (98.9%), 1 left open; the 11 that differ are the site's own defects (zones
  // reading zone 1's program output, zone 6's graphic reading zone 5): never copied, each unit reads
  // its own objects; the slot whose only evidence was such a defect is left to the engineer.
  assert.ok(ok / truth.length >= 0.98, `${ok} of ${truth.length} reproduced`);
  assert.ok(missed <= 5, `${missed} missed`);
});
