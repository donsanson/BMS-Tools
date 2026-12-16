// Binding Studio engine: the 4.0 and 3.0 regression tests ported, plus the bug fixes of unit 05.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeScope, endpointKey, pathKey, resolve, relative, scopeFromDict, bindingKey } from "../src/tools/binding-studio/domain.js";
import { containerKey, stripAffix } from "../src/tools/binding-studio/matching.js";
import { Project } from "../src/tools/binding-studio/planner.js";
import { rankSuggestions } from "../src/tools/binding-studio/suggest.js";
import { audit, RULES } from "../src/tools/binding-studio/audit.js";
import { readExport } from "../src/tools/binding-studio/reader.js";
import {
  preview,
  renderSelection,
  diffSelection,
  fingerprint,
  buildPackage,
  mappingToJson,
  mappingFromJson,
  createWorkspace,
} from "../src/tools/binding-studio/service.js";
import { exportXml, workspace, MODBUS, APP, DEVICE, FOLDER, TWO_HOP, TYPES, meter } from "./binding-fixture.mjs";

const JSZip = createRequire(import.meta.url)("jszip");
const text = (bytes) => new TextDecoder().decode(bytes);
const byName = (decisions) => Object.fromEntries(decisions.map((d) => [d.destination.path.at(-1), d]));
const proposedKeys = (decisions) => decisions.filter((d) => d.status === "proposed").map((d) => endpointKey(d.destination));
const doc = (body, name = "x", types = "") => readExport(exportXml(body, types), { id: name, name, digest: name });

// ------------------------------------------------------------------ helpers and model

test("references resolve relative to the owning object and round-trip", () => {
  assert.deepEqual(resolve(["S", "A", "B"], "../C"), ["S", "A", "C"]);
  assert.deepEqual(resolve(["S", "A"], "~/System/Tasks", ["S"]), ["S", "System", "Tasks"]);
  assert.deepEqual(resolve(["S", "A"], "/X/Y"), ["X", "Y"]);
  assert.throws(() => resolve(["S"], "../../x"), /escapes root/);
  const owner = ["S", "App", "Fan", "AV"];
  const source = ["S", "Net", "Dev", "AI"];
  assert.deepEqual(resolve(owner, relative(owner, source)), source);
  assert.throws(() => relative(["A", "x"], ["B", "y"]), /Cross-server/);
});

test("matching helpers", () => {
  assert.equal(stripAffix("II-01_INT", "", "_INT"), "II-01");
  assert.equal(stripAffix("II-01", "", "_INT"), null);
  assert.equal(stripAffix("_INT", "", "_INT"), null);
  assert.equal(stripAffix("AI_T1", "AI_"), "T1");
  assert.equal(containerKey("IO LINK 1"), containerKey("IO-LINK-01"));
  assert.equal(containerKey("AS62 AH01 EC FAN-A"), containerKey("AS62-AH01 EC FAN-A"));
  assert.notEqual(containerKey("FAN-1"), containerKey("FAN-11"));
});

test("reader refuses unsafe or inconsistent exports", () => {
  const bad = (xml) => readExport(new TextEncoder().encode(xml), { id: "x", name: "x", digest: "x" });
  assert.throws(() => bad('<!DOCTYPE x><ObjectSet Version="7.1.2.171"/>'), /DTD/);
  assert.throws(() => bad("<Other/>"), /Unsupported XML root/);
  assert.throws(() => bad(text(exportXml("")).replace('Version="7.1.2.171">', 'Version="7.1.1.132">')), /inconsistent/);
  assert.throws(() => doc('<OI NAME="A" TYPE="t"/><OI NAME="A" TYPE="t"/>'), /Duplicate object path/);
  assert.throws(() => doc('<OI NAME="A" TYPE="t"><PI Name="Value"/><PI Name="Value"/></OI>'), /duplicate property/);
  const d = doc(
    '<OI NAME="A" TYPE="t" DESCR="d"><PI Name="RegisterNumber" Value="5"/><PI Name="Task"><Reference Object="~/System/T"/></PI></OI>',
  );
  assert.equal(d.objects[0].properties.get("RegisterNumber"), "5");
  assert.equal(d.bindings[0].source.property, "", "a missing Property is an object reference, never Value");
});

// ------------------------------------------------------------------ 4.0 planner

test("suffix rule requires and strips the affix", async () => {
  const ws = await workspace([MODBUS, APP]);
  const decisions = byName(preview(ws, [makeScope(DEVICE, FOLDER, "tcp_to_iv", { dest_suffix: "_INT" })]).decisions);
  assert.deepEqual(Object.fromEntries(Object.entries(decisions).map(([n, d]) => [n, d.status])), {
    "SI-01_INT": "proposed",
    "II-01_INT": "proposed",
    "XA-01_INT": "proposed",
    "SI-01": "unmatched",
    "Device Status": "unmatched",
    "MC-01": "unmatched",
  });
  assert.equal(decisions["XA-01_INT"].binding.reference, "../../../../RTU-A/FAN-01/Register 611/XA-01");
  assert.match(decisions["SI-01_INT"].reason, /prefix\/suffix rule/);
  assert.match(decisions["SI-01"].reason, /does not carry/);
});

test("default rule writes the 3.0 reference attributes", async () => {
  const ws = await workspace([MODBUS, APP]);
  const d = preview(ws, [makeScope(DEVICE, FOLDER, "tcp_to_iv")]).decisions.find((x) => x.status === "proposed");
  assert.deepEqual(d.binding.attributes, [
    ["DeltaFilter", "0"],
    ["Object", d.binding.reference],
    ["Property", "Value"],
    ["Retransmit", "0"],
    ["TransferRate", "10"],
  ]);
  assert.equal(d.reason, "Exact name in explicit scope; review before export");
});

test("reference settings are written and validated", async () => {
  const ws = await workspace([MODBUS, APP]);
  const scope = makeScope(DEVICE, FOLDER, "tcp_to_iv", { dest_suffix: "_INT", delta_filter: "-1", retransmit: "1" });
  const d = preview(ws, [scope]).decisions.find((x) => x.status === "proposed");
  assert.ok(d.binding.attributes.some(([k, v]) => k === "DeltaFilter" && v === "-1"));
  for (const bad of [{ retransmit: "2" }, { delta_filter: "x" }, { transfer_rate: "0" }])
    assert.throws(() => preview(ws, [{ ...scope, ...bad }]));
});

test("device status and read rule share one folder", async () => {
  const ws = await workspace([MODBUS, APP]);
  const scopes = [makeScope(DEVICE, FOLDER, "tcp_to_iv", { dest_suffix: "_INT" }), makeScope(DEVICE, FOLDER, "device_status_to_iv")];
  const { decisions } = preview(ws, scopes);
  const status = decisions.find((d) => d.destination.path.at(-1) === "Device Status");
  assert.equal(status.status, "proposed");
  assert.equal(status.binding.source.property, "Status");
  assert.equal(status.binding.reference, "../../../../RTU-A/FAN-01");
  assert.equal(decisions.filter((d) => d.destination.path.at(-1) === "Device Status").length, 1);
  const { outputs } = renderSelection(ws, scopes, [endpointKey(status.destination)]);
  const edge = readExport(outputs[0].patched.bytes, ws.files[1].doc).bindings[0];
  assert.equal(bindingKey(edge), bindingKey(status.binding));
  assert.throws(() => preview(ws, [makeScope(FOLDER, FOLDER, "device_status_to_iv")]), /Modbus device/);
});

test("command output is explicit only and patches the Modbus export", async () => {
  const ws = await workspace([MODBUS, APP]);
  const scopes = [makeScope(FOLDER, DEVICE, "iv_to_output")];
  const { decisions } = preview(ws, scopes);
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].status, "proposed");
  assert.equal(decisions[0].destination.path.at(-1), "MC-01");
  const { outputs } = renderSelection(ws, scopes, proposedKeys(decisions));
  assert.match(text(outputs[0].patched.bytes), /<PI Name="RegisterNumber" Value="601"\/><PI Name="Value"><Reference/);
  assert.ok(rankSuggestions(ws.project).every((s) => s.scope.scenario !== "iv_to_output"));
});

test("ranked suggestions detect the suffix and the device status", async () => {
  const ws = await workspace([MODBUS, APP]);
  const got = Object.fromEntries(rankSuggestions(ws.project).map((s) => [`${s.scope.scenario}|${s.scope.dest_suffix}`, s]));
  assert.deepEqual(Object.keys(got).sort(), ["device_status_to_iv|", "tcp_to_iv|_INT"]);
  assert.equal(got["tcp_to_iv|_INT"].confidence, "high");
  assert.equal(got["tcp_to_iv|_INT"].counts.proposed, 3);
});

test("mapping files: 3.0 and 4.0 forms, round trip", () => {
  const old = scopeFromDict({ source: ["S", "A"], destination: ["S", "B"], scenario: "tcp_to_iv" });
  assert.deepEqual(old, makeScope(["S", "A"], ["S", "B"], "tcp_to_iv"));
  const neu = scopeFromDict({ source: "/S/A", destination: "/S/B", scenario: "tcp_to_iv", dest_suffix: "_INT", delta_filter: -1 });
  assert.equal(neu.dest_suffix, "_INT");
  assert.equal(neu.delta_filter, "-1");
  const scopes = [neu, makeScope(["S", "C"], ["S", "D"], "iv_to_local", { name_map: [["a", "b"]] })];
  assert.deepEqual(mappingFromJson(mappingToJson(scopes)), scopes);
  assert.throws(() => mappingFromJson("{"), /not valid JSON/);
});

// ------------------------------------------------------------------ 4.0 audit

test("audit detects every rule once", () => {
  const modbus = exportXml(
    '<OI NAME="Net" TYPE="modbus.network.TCPClientNetwork">' +
      meter("M-01") +
      meter("M-02") +
      meter("M-03", "27") +
      '<OI NAME="Dev" TYPE="modbus.network.TCPDevice"><OI NAME="Cmd" TYPE="modbus.point.BinaryOutput"/></OI></OI>',
  );
  const app = exportXml(
    '<OI NAME="App" TYPE="system.base.Folder"><OI NAME="M 1" TYPE="system.base.Folder">' +
      '<OI NAME="Voltage" TYPE="server.point.AV"><PI Name="Value"><Reference Object="../../../Net/M-01/Group/Voltage" Property="Value"/></PI></OI>' +
      '<OI NAME="Voltage_INT" TYPE="server.point.AV"><PI Name="Value"><Reference Object="../../../Net/M-01/Group/Voltage" Property="Value"/></PI></OI>' +
      '<OI NAME="Current" TYPE="server.point.AV"><PI Name="Value"><Reference Object="../../../Net/M-02/Group/Current" Property="Value"/></PI></OI>' +
      '<OI NAME="Pwr" TYPE="server.point.AV"><PI Name="Value"><Reference Object="../../../Net/M-01/Group/Current" Property="Value"/></PI></OI>' +
      '<OI NAME="Run" TYPE="server.point.AV"><PI Name="Value"><Reference Object="../../../Net/M-01/Register 611/Run" Property="Value"/></PI></OI>' +
      '<OI NAME="Fault" TYPE="server.point.BV"><PI Name="Value"><Reference Object="../../../Net/M-01/Register 611/Fault" Property="Value"/></PI></OI>' +
      '<OI NAME="Mix" TYPE="server.point.AV"><PI Name="Value"><Reference Object="../Fault" Property="Value"/></PI></OI>' +
      '<OI NAME="Alm" TYPE="server.point.BV"><PI Name="Value"><Reference Object="../Fault" Property="AlarmState"/></PI></OI>' +
      "</OI>" +
      '<OI NAME="G" TYPE="udt.g"><PI Name="Temp.Value"><Reference Object="../../Net/M-01/Group/Voltage" Property="Value"/></PI></OI>' +
      '<OI NAME="P" TYPE="udt.p"><PI Name="In1"><Reference Object="../M 1/Voltage" Property="Value"/></PI>' +
      '<PI Name="In2"><Reference Object="../Gone" Property="Value"/></PI>' +
      '<PI Name="Task"><Reference Object="~/System/Tasks/Fast"/></PI></OI>' +
      '<OI NAME="Log" TYPE="trend.TLog"><PI Name="LogPoint"><Reference Object="../../App" Property="Value"/></PI></OI>' +
      '<OI NAME="X" TYPE="udt.unknown"/></OI>',
    TYPES,
  );
  const report = audit(
    new Project([readExport(modbus, { id: "m", name: "m", digest: "m" }), readExport(app, { id: "a", name: "a", digest: "a" })]),
  );
  assert.deepEqual(report.byCode, {
    modbus_cross_device: 1,
    modbus_name_mismatch: 1,
    field_point_multiple_variables: 1,
    modbus_type_mismatch: 1,
    analog_binary_mismatch: 1,
    alarm_state_from_non_alarm: 1,
    program_input_type_mismatch: 1,
    broken_reference: 1,
    external_not_supplied: 1,
    monitored_source_not_point: 1,
    unbound_graphic_binding: 1,
    unbound_graphic_link: 1,
    unbound_program_input: 1,
    unbound_command_point: 1,
    graphic_bypasses_internal_variable: 1,
    type_declaration_missing: 1,
    duplicate_register: 1,
    register_differs_from_siblings: 1,
    unused_field_point: 10,
  });
  const by = Object.fromEntries(report.findings.map((f) => [f.code, f]));
  assert.equal(by.modbus_cross_device.expected, "M-02");
  assert.deepEqual(by.register_differs_from_siblings.path.slice(-3), ["M-03", "Group", "Power"]);
  assert.equal(by.register_differs_from_siblings.expected, "register 37 (used by 2 of 3 identical devices)");
  assert.equal(by.duplicate_register.related.at(-1), "Current");
  assert.equal(by.program_input_type_mismatch.expected, "Boolean");
  const graphic = report.coverage.find((c) => c.path.at(-1) === "G");
  assert.deepEqual([graphic.declared, graphic.bound, graphic.unbound], [3, 1, ["Fan.Value", "Trend.Link"]]);
  const program = report.coverage.find((c) => c.path.at(-1) === "P");
  assert.deepEqual([program.declared, program.bound, program.unbound], [3, 2, ["Run"]]);
  assert.equal(report.findings[0].severity, "error");
  assert.equal(report.publishBlocked, false);
  assert.equal(by.external_not_supplied.reference, "~/System/Tasks/Fast");
  assert.equal(
    report.checked.reduce((n, [, c]) => n + c, 0),
    report.referencesChecked,
  );
  // 25 rules of 4.0 (all above) + 4 of unit 12, which test/binding-equipment.test.mjs covers.
  assert.equal(Object.keys(RULES).length, 29);
});

// ------------------------------------------------------------------ package

test("ZIP package contents and gates", async () => {
  const ws = await workspace([MODBUS, APP]);
  const scopes = [makeScope(DEVICE, FOLDER, "tcp_to_iv", { dest_suffix: "_INT" })];
  const selected = proposedKeys(preview(ws, scopes).decisions);
  const token = await fingerprint(ws, scopes, selected);
  const { bytes, fileName } = await buildPackage(ws, scopes, selected, { token, user: "engineer@site", JSZip });
  assert.match(fileName, /^EBO-binding-package-\d{8}T\d{6}Z\.zip$/);
  const zip = await JSZip.loadAsync(bytes);
  assert.deepEqual(Object.keys(zip.files), ["01_in1_bound.xml", "manifest.json", "changes.diff", "IMPORT_NOTES.txt", "COMPLETE"]);
  const bound = readExport(await zip.file("01_in1_bound.xml").async("uint8array"), { id: "o", name: "o", digest: "o" });
  assert.equal(bound.bindings.length, 3);
  assert.match(await zip.file("manifest.json").async("string"), /"created_by": "engineer@site"/);
  await assert.rejects(buildPackage(ws, scopes, [], { token: await fingerprint(ws, scopes, []), JSZip }), /Select/);
  await assert.rejects(buildPackage(ws, scopes, selected.slice(1), { token, JSZip }), /changed since validation/);
});

// ------------------------------------------------------------------ 3.0 regression

const TWO_HOP_SCOPES = [
  makeScope(["Site", "Network", "AHU"], ["Site", "AnyApp", "AHU"], "tcp_to_iv"),
  makeScope(["Site", "AnyApp", "AHU"], ["Site", "Local", "AHU"], "iv_to_local"),
];

test("two-hop preview and package preserve everything else", async () => {
  const ws = await workspace(TWO_HOP);
  const { decisions } = preview(ws, [...TWO_HOP_SCOPES].reverse());
  assert.deepEqual(
    decisions.map((d) => d.status),
    ["proposed", "proposed"],
  );
  const selected = proposedKeys(decisions);
  const { outputs } = renderSelection(ws, TWO_HOP_SCOPES, selected);
  assert.equal(outputs.length, 2);
  assert.match(text(outputs[0].patched.bytes), /<!--preserve--><\?test preserve\?>/);
  assert.match(text(outputs[1].patched.bytes), /<PI Name="RegisterNumber" Value="40001"\/>/);
  assert.equal(
    outputs.reduce((n, o) => n + readExport(o.patched.bytes, o.file.doc).bindings.length, 0),
    2,
  );
  const { diff, count } = diffSelection(ws, TWO_HOP_SCOPES, selected);
  assert.equal(count, 2);
  assert.match(diff, /^\+.*<Reference DeltaFilter="0" Object="\.\.\/\.\.\/\.\.\/Network\/AHU\/Temp"/m);
});

test("partial selection requires the upstream proposal", async () => {
  const ws = await workspace(TWO_HOP);
  const { decisions } = preview(ws, TWO_HOP_SCOPES);
  assert.throws(() => renderSelection(ws, TWO_HOP_SCOPES, [endpointKey(decisions.at(-1).destination)]), /upstream/);
});

test("normalized matching and explicit names are opt-in", async () => {
  const ws = await workspace([TWO_HOP[0].replaceAll('NAME="Temp"', 'NAME="T-EMP"'), ...TWO_HOP.slice(1)]);
  assert.equal(preview(ws, TWO_HOP_SCOPES.slice(0, 1)).decisions[0].status, "unmatched");
  assert.equal(preview(ws, [{ ...TWO_HOP_SCOPES[0], matching: "normalized" }]).decisions[0].status, "proposed");
  assert.equal(preview(ws, [{ ...TWO_HOP_SCOPES[0], name_map: [["Temp", "T-EMP"]] }]).decisions[0].status, "proposed");
});

test("existing Value variants are preserved when a reference is added", async () => {
  for (const value of [
    '<PI Name="Value" Value="0"/>',
    '<PI Name="Value" Value="0"></PI>',
    '<PI Name="Value">  <!--keep--><?keep data?></PI>',
  ]) {
    const app = TWO_HOP[1].replace('DESCR="Keep &amp; this"/>', `DESCR="Keep &amp; this">${value}</OI>`);
    const ws = await workspace([TWO_HOP[0], app, TWO_HOP[2]]);
    const { decisions } = preview(ws, TWO_HOP_SCOPES.slice(0, 1));
    const { outputs } = renderSelection(ws, TWO_HOP_SCOPES.slice(0, 1), [endpointKey(decisions[0].destination)]);
    assert.match(text(outputs[0].patched.bytes), /DESCR="Keep &amp; this"/, value);
    assert.equal(readExport(outputs[0].patched.bytes, outputs[0].file.doc).bindings.length, 1, value);
  }
});

test("external sources require acknowledgement before export", async () => {
  const app = TWO_HOP[1].replace(
    'DESCR="Keep &amp; this"/>',
    'DESCR="Keep &amp; this"><PI Name="Value"><Reference Object="/Site/External" Property="Value"/></PI></OI>',
  );
  const ws = await workspace([TWO_HOP[0], app, TWO_HOP[2]]);
  const scopes = TWO_HOP_SCOPES.slice(1);
  const selected = proposedKeys(preview(ws, scopes).decisions);
  const token = await fingerprint(ws, scopes, selected);
  await assert.rejects(buildPackage(ws, scopes, selected, { token, JSZip }), /Acknowledge/);
  await buildPackage(ws, scopes, selected, { token, acknowledge: true, JSZip });
});

test("sibling servers below one enterprise cannot cross-bind", async () => {
  const ws = await workspace(TWO_HOP.map((b, i) => exportXml(b, "", i === 0 ? "/Enterprise/AS1" : "/Enterprise/AS2")));
  assert.throws(
    () => preview(ws, [makeScope(["Enterprise", "AS1", "Network", "AHU"], ["Enterprise", "AS2", "AnyApp", "AHU"], "tcp_to_iv")]),
    /server boundary/,
  );
});

test("existing cycles are reported without flagging downstream consumers", () => {
  const d = doc('<OI NAME="A" TYPE="t"/><OI NAME="B" TYPE="t"/><OI NAME="C" TYPE="t"/>');
  const e = (s, t) => ({
    source: { path: ["Site", s], property: "Value" },
    destination: { path: ["Site", t], property: "Value" },
    reference: `/Site/${s}`,
    attributes: [],
  });
  const project = new Project([{ ...d, bindings: [e("A", "B"), e("B", "A"), e("B", "C")] }]);
  const cyclic = new Set(
    project
      .validate()
      .filter((i) => i.code === "cycle")
      .map((i) => pathKey(i.path)),
  );
  assert.deepEqual([...cyclic].sort(), ["/Site/A", "/Site/B"]);
});

test("an unverified transport role is blocked", async () => {
  const ws = await workspace([TWO_HOP[0].replace("TCPDevice", "SerialDevice"), ...TWO_HOP.slice(1)]);
  assert.equal(preview(ws, TWO_HOP_SCOPES.slice(0, 1)).decisions[0].status, "unsupported_role");
});

test("a selection can only authorize current proposals", async () => {
  const ws = await workspace(TWO_HOP);
  assert.throws(
    () => renderSelection(ws, TWO_HOP_SCOPES, [endpointKey({ path: ["Site", "AnyApp"], property: "Value" })]),
    /current valid proposals/,
  );
});

test("diff marks only the lines that change, even when changes are close together", async () => {
  const app = APP.replaceAll("<OI ", "\n<OI ");
  const ws = await workspace([MODBUS, app]);
  const scopes = [makeScope(DEVICE, FOLDER, "tcp_to_iv", { dest_suffix: "_INT" })];
  const { diff } = diffSelection(ws, scopes, proposedKeys(preview(ws, scopes).decisions));
  const lines = diff.split("\n");
  const minus = lines.filter((l) => l.startsWith("-") && !l.startsWith("---"));
  const plus = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++"));
  assert.deepEqual(
    minus.map((l) => /NAME="([^"]+)"/.exec(l)[1]),
    ["SI-01_INT", "II-01_INT", "XA-01_INT"],
  );
  assert.equal(plus.length, 3);
  assert.ok(plus.every((l) => l.includes("<Reference")));
  assert.equal(lines.filter((l) => l.startsWith("@@")).length, 1);
});

// ------------------------------------------------------------------ unit 05 bug fixes

test("bug fix: exports with the same file name are patched into the right file", async () => {
  const ws = await workspace(TWO_HOP, ["Export.xml", "Export.xml", "Export.xml"]);
  const selected = proposedKeys(preview(ws, TWO_HOP_SCOPES).decisions);
  const { outputs } = renderSelection(ws, TWO_HOP_SCOPES, selected);
  assert.deepEqual(
    outputs.map((o) => o.file.doc.id),
    ["doc2", "doc3"],
  );
  assert.match(text(outputs[0].patched.bytes), /NAME="AnyApp"/);
  assert.match(text(outputs[1].patched.bytes), /NAME="Local"/);
});

test("bug fix: an explicit name map works with a source prefix/suffix rule", async () => {
  const net = TWO_HOP[0].replace('NAME="Temp"', 'NAME="AI_T-EMP"');
  const ws = await workspace([net, ...TWO_HOP.slice(1)]);
  const rule = { ...TWO_HOP_SCOPES[0], source_prefix: "AI_", name_map: [["Temp", "AI_T-EMP"]] };
  assert.equal(preview(ws, [rule]).decisions[0].status, "proposed");
  assert.equal(preview(ws, [{ ...rule, name_map: [["Temp", "T-EMP"]] }]).decisions[0].status, "proposed", "the stripped name still works");
});

test("bug fix: an identical export added twice is ignored once, not validated twice", async () => {
  const ws = await createWorkspace([
    { name: "a.xml", bytes: exportXml(TWO_HOP[0], "", "/Site", "7.2.0.1") },
    { name: "copy.xml", bytes: exportXml(TWO_HOP[0], "", "/Site", "7.2.0.1") },
  ]);
  assert.deepEqual(ws.ignored, ["copy.xml"]);
  assert.equal(ws.project.validate().filter((i) => i.code === "version_not_qualified").length, 1);
});

test("invalid files are reported and valid ones kept", async () => {
  const ws = await createWorkspace([
    { name: "good.xml", bytes: exportXml(TWO_HOP[0]) },
    { name: "bad.xml", bytes: new TextEncoder().encode("<nope/>") },
  ]);
  assert.equal(ws.documents.length, 1);
  assert.deepEqual(ws.rejected, [{ name: "bad.xml", message: "Unsupported XML root/namespace" }]);
});
