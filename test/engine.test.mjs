import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { compareSnapshots } from "../src/tools/upgrade-validator/compare.js";
import { buildWorkbook, issueRows } from "../src/tools/upgrade-validator/report.js";
import { codeText, diffLines, valueKey } from "../src/core/util.js";
import { makeBackup } from "./fixture.mjs";

const env = await nodeEnv();

async function run(oldV, newV, opts) {
  const base = { scale: 690, setpoint: 150, script: "Numeric A\nA = 1\n", binding: true };
  const a = await openBackup(await makeBackup(env, { revision: "1.9.2.45", udtType: "private.Cabc123", ...base, ...oldV }), "old.xbk", env);
  const b = await openBackup(await makeBackup(env, { revision: "7.1.1.132", udtType: "udt.x.abc999", ...base, ...newV }), "new.xbk", env);
  const r = await compareSnapshots(await loadSnapshot(a), await loadSnapshot(b), opts);
  a.close();
  b.close();
  return r;
}

test("identical backups pass, private->udt program type is treated as a migration", async () => {
  const r = await run({}, {});
  assert.equal(r.verdict, "PASS");
  assert.equal(r.old.product, "SmartStruxure (SBO)");
  assert.equal(r.new.product, "EcoStruxure Building Operation (EBO)");
  const prog = r.programs.find((p) => p.path === "/Application/Control");
  assert.equal(prog.status, "Identical");
  assert.match(prog.details, /Script source identical/);
  const obj = r.objects.find((o) => o.path === "/Application/Control");
  assert.equal(obj.severity, "OK");
});

test("detects missing objects, changed config, lost bindings, code changes and forced values", async () => {
  const r = await run({}, { dropTrend: true, scale: 400, setpoint: 99, binding: false, script: "Numeric A\nA = 2\n", forced: true });
  assert.equal(r.verdict, "FAIL");
  const missing = r.objects.find((o) => o.path === "/Application/Trend helper");
  assert.equal(missing.status, "Missing in new");
  assert.equal(missing.severity, "Critical");

  const scale = r.properties.find((p) => p.path === "/IO Bus/PT-01" && p.property === "EngTopOfScale");
  assert.equal(scale.status, "Mismatch");
  assert.equal(scale.severity, "High");
  assert.equal(scale.oldValue, "690");
  assert.equal(scale.oldUnit, "kPa");

  const sp = r.properties.find((p) => p.path === "/Application/Setpoint" && p.property === "Value");
  assert.equal(sp.severity, "Medium");
  assert.ok(r.properties.some((p) => p.property === "Value [Forced]" && p.severity === "High"));

  const bind = r.bindings.find((b) => b.subject === "/Application/Control");
  assert.equal(bind.status, "Missing in new");

  const prog = r.programs.find((p) => p.path === "/Application/Control");
  assert.equal(prog.status, "Code differs");
  assert.equal(r.codeDiffs.length, 1);
  assert.ok(issueRows(r).length >= 5);
});

test("enum values and units are decoded", async () => {
  const r = await run({}, {});
  const ch = r.properties.find((p) => p.property === "InputChannelNumber");
  assert.equal(ch.oldValue, "In2 (2)");
  const io = r.ioPoints.find((p) => p.point === "PT-01");
  assert.equal(io.oldChannel, "In2 (2)");
});

test("excel report builds", async () => {
  const r = await run({}, { scale: 1 });
  const bytes = await buildWorkbook(r, env.ExcelJS);
  assert.ok(bytes.length > 5000);
  const wb = new env.ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  for (const s of ["Summary", "Issues", "IO Points", "Objects", "Properties", "Bindings", "Programs & Graphics"])
    assert.ok(wb.getWorksheet(s), `sheet ${s}`);
});

test("rejects files that are not backups", async () => {
  await assert.rejects(() => openBackup(new Uint8Array([1, 2, 3]), "x.xbk", env), /not a valid/);
  const zip = new env.JSZip();
  zip.file("hello.txt", "hi");
  await assert.rejects(async () => openBackup(await zip.generateAsync({ type: "uint8array" }), "y.xbk", env), /configuration\.db/);
});

test("helpers", () => {
  assert.equal(valueKey(0.1), valueKey(Math.fround(0.1)));
  assert.equal(valueKey(true), valueKey(1));
  assert.equal(valueKey('<Reference Object="../a" />\n'), valueKey('<Reference Object="../a"/>'));
  const d = diffLines("a\nb\nc", "a\nB\nc");
  assert.equal(d.changed, 1);
  assert.equal(d.rows[1].op, "~");
});

test("script code is read whether the backup stores it as base64 or as plain text", () => {
  assert.equal(codeText(Buffer.from("Numeric A\r\nA = 1").toString("base64")), "Numeric A\r\nA = 1");
  assert.equal(
    codeText("&apos;Returns On\n  If A &gt; 1 Then\n    Return (On)\n  Endif\r"),
    "'Returns On\n  If A > 1 Then\n    Return (On)\n  Endif\r",
  );
  assert.equal(codeText("Numeric A\nA = B + 1"), "Numeric A\nA = B + 1");
});
