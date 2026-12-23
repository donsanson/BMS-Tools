// Script to Function Block. The expected files in test/fixtures/script-to-fbd/out were written by the
// desktop S2FB converter for the made-up scripts in .../in (see make.py there). The port must give the
// same text, apart from the places on the sheet. Two things are set, not compared: the block GUIDs are numbered in order of creation, and
// the packed size of an embedded file is checked against its own data (every zlib packs differently).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { gunzipSync, gzipSync } from "node:zlib";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { convertAll, downloadFiles } from "../src/tools/script-to-fbd/results.js";
import { crossCheck } from "../src/tools/script-to-fbd/crosscheck.js";
import { convertFiles } from "../src/tools/script-to-fbd/convert.js";
import { crossingsOf, piecesOf, shapeOf, sharedWires } from "../src/tools/script-to-fbd/layout.js";
import { lettersOf, swapLetters } from "../src/tools/script-to-fbd/menta.js";
import { backupRows, diagramRows } from "../src/tools/script-to-fbd/diagrams.js";
import { nodeEnv } from "../scripts/node-env.mjs";
import { makeBackup } from "./fixture.mjs";

const DIR = "test/fixtures/script-to-fbd";
export const input = (name) => ({ name, bytes: new Uint8Array(readFileSync(`${DIR}/in/${name}`)) });
export const fixed = () => {
  let n = 0;
  return {
    date: new Date(2026, 0, 2),
    ids: { reset: () => (n = 0), guid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, typeName: () => "udt.aaaa.bbbb" },
  };
};

const unpacked = (xml) =>
  xml.replace(/<FileContents Size="(\d+)"><!\[CDATA\[([A-Za-z0-9+/=]*)\]\]>/g, (_, size, b64) => {
    assert.equal(Number(size), b64.length);
    return `<FileContents><![CDATA[\n${gunzipSync(Buffer.from(b64, "base64")).toString("utf8")}\n]]>`;
  });
const expectedXml = (text) => text.replace(/<FileContents Size="\d+">/g, "<FileContents>");

/**
 * Without the places on the sheet: the web tool routes its wires so that two sources never share a line, the
 * desktop converter does not. Blocks, formulas and which wire goes to which pin stay in.
 */
const withoutPlaces = (text) =>
  text
    .replace(/^(#\d+\s+"[^"]*"\s+\[)-?\d+,-?\d+,/gm, "$1")
    .replace(/^\{\d+,\d+(?=\r?$)/gm, "{")
    .replace(/^(>\d+:0 = )(\{.*\})/gm, (_, from, wire) => {
      const pins = [...wire.matchAll(/(?<=[;{])\d+,\d+(?=\})/g)].map((m) => m[0]).sort();
      return `${from}${pins.length ? pins.join(" ") : "output"}`;
    });

/**
 * The same formulas whatever letters they have: the web tool gives a formula other letters when its wires cross less
 * that way. Each formula gets letters in the order of its sources, in the .aut and in the report.
 */
const LETTER = /(?<![A-Za-z])[A-Za-z](?![A-Za-z(])/g;
function reletter(formula, letters) {
  const to = new Map(letters.map((l, i) => [l, `<${l === l.toLowerCase() ? "b" : "N"}${i}>`]));
  return formula.replace(LETTER, (l) => to.get(l) ?? l);
}
const inOrder = (formula) => [...new Set(formula.match(LETTER) || [])].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
const withoutLetters = (text) =>
  text
    .replace(/^\[Aut\][\s\S]*?^\}/gm, (sheet) => {
      const from = new Map(); // "block,pin" -> source
      for (const [, source, pins] of sheet.matchAll(/^>(\d+):0 = (.*)$/gm))
        for (const [pin] of pins.matchAll(/\d+,\d+/g)) from.set(pin, Number(source));
      const place = new Map();
      return sheet
        .replace(/^#(\d+) (.*) = (XP[BIR]) \{(.*)\}/gm, (_, id, head, type, formula) => {
          const letters = inOrder(formula);
          const pins = letters.map((_, i) => i).sort((a, b) => from.get(`${id},${a}`) - from.get(`${id},${b}`));
          pins.forEach((pin, i) => place.set(`${id},${pin}`, `${id},p${i}`));
          return `#${id} ${head} = ${type} {${reletter(
            formula,
            pins.map((p) => letters[p]),
          )}}`;
        })
        .replace(
          /^(>\d+:0 = )(\d.*)$/gm,
          (_, start, pins) =>
            start +
            pins
              .replace(/\d+,\d+/g, (p) => place.get(p) ?? p)
              .split(" ")
              .sort()
              .join(" "),
        );
    })
    .replace(/^( {2}.* = .*) {3}\[(.*)\]$/gm, (_, formula, legend) => {
      const said = legend
        .split(", ")
        .map((x) => [x[0], x.slice(2)])
        .sort((a, b) => (a[1] < b[1] ? -1 : 1));
      const at = formula.includes("): ") ? formula.indexOf("): ") : formula.indexOf(" = ");
      return `${formula.slice(0, at)}${reletter(
        formula.slice(at),
        said.map(([l]) => l),
      )} [${said.map(([, n]) => n).join(", ")}]`;
    });
const same = (got, want) => assert.equal(withoutLetters(got), withoutLetters(want));

// said wrongly by the desktop converter: no function is involved
const withoutPublicNote = (report) =>
  report.replace(/^ {2}\(script input "([^"]*)" is passed to a function argument .*the current value of "\1" itself.*\n/gm, "");

const other = [];
after(() => assert.deepEqual(other, ["Cooling", "Cooling 2", "long_logic"], "only these differ from the desktop converter on purpose"));

for (const dir of readdirSync(`${DIR}/out`)) {
  const pida = !dir.endsWith(".nopida");
  const file = dir.replace(".nopida", "");
  test(`${dir}: same files as the desktop converter`, async () => {
    const want = JSON.parse(readFileSync(`${DIR}/out/${dir}/result.json`, "utf8")).programs;
    const got = (await convertFiles([input(file)], { pida, ...fixed() })).programs;
    assert.deepEqual(
      got.map((g) => (g.form ? { name: g.name, form: g.form } : { name: g.name, error: g.error })),
      want.map((w) => (w.form ? { name: w.name, form: w.form } : { name: w.name, error: w.error })),
    );
    for (const g of got) {
      if (!g.form) continue;
      // the desktop converter makes a formula and a loop of a HYST, and gives a helper block the name of an input;
      // that these programs equal their script is tested below
      if (/ = HYST /.test(g.aut) || g.name === "long_logic") {
        other.push(g.fileBase);
        continue;
      }
      const base = `${DIR}/out/${dir}/${g.fileBase}`;
      assert.ok(existsSync(`${base}.aut`));
      same(withoutPlaces(g.aut), withoutPlaces(readFileSync(`${base}.aut`, "latin1")));
      same(g.report, withoutPublicNote(readFileSync(`${base}_report.txt`, "utf8")));
      same(withoutPlaces(unpacked(g.xml)), withoutPlaces(expectedXml(readFileSync(`${DIR}/out/${dir}/FBP_${g.fileBase}.xml`, "utf8"))));
    }
  });
}

// ---------------- the converted diagram does what the script does ----------------

const converted = async (text, options) => (await convertFiles([{ name: "made-up.txt", bytes: Buffer.from(text) }], options)).programs[0];
const INPUTS = readdirSync(`${DIR}/in`);

for (const name of INPUTS)
  test(`${name}: the .aut equals the script in the Program Tester's simulators`, async () => {
    const { programs } = await convertFiles([{ name, bytes: readFileSync(`${DIR}/in/${name}`) }], { pida: false });
    for (const p of programs.filter((x) => x.form)) {
      const r = crossCheck(p);
      assert.deepEqual([p.name, r.problem, r.difference, r.still], [p.name, "", null, []]);
      assert.ok(r.compared > 2500, `${p.name}: ${r.compared} cycles compared`);
    }
  });

test("a converted program holds only blocks and functions of the Menta editor", async () => {
  // the blocks of the editor 7.1 that EBO programs can use (its MentaBlocks.xml and help): not AI, AO, DI, DO, CNT, DOPU,
  // STRIN, STROUT, ERR and TSCH, which are for older controllers
  const blocks = `ACCUM AHYST ALARM AND BI BO COMENT CURVE DATE DELAY DELB DELI DELR ENTH ERROR FILT HOUR HYST II INTEG IO LIMIT MAX MIN
    MINUTE MONTH NCYC NOT OPT OR OSC PI PIDA PIDI PIDP PO POLY PRCNT PULSE PVB PVI PVR RAMP RI RO RST RT SECOND SEQ SHB SHI SHR SR TCYC
    TRIG TSCHI VECTOR WDAY XOR XPB XPI XPR`.split(/\s+/);
  const functions = "LN LOG EXP COS SIN TAN ACOS ASIN ATAN SQRT ABS INT".split(" ");
  let count = 0;
  for (const name of INPUTS)
    for (const { aut } of (await convertFiles([{ name, bytes: readFileSync(`${DIR}/in/${name}`) }])).programs)
      for (const [, type, text] of (aut || "").matchAll(/^#\d+ .* = (\w+) (.*)$/gm)) {
        count++;
        assert.ok(blocks.includes(type), `${name}: block ${type}`);
        if (type.startsWith("XP"))
          for (const [, fn] of text.matchAll(/([A-Za-z_]\w+)\(/g)) assert.ok(functions.includes(fn), `${name}: function ${fn}`);
      }
  assert.ok(count > 100);
});

const LIMITS = (on, off) => `Numeric Input Amps\nBoolean Output Run\nIf Amps ${on} Then Run = On\nIf Amps ${off} Then Run = Off\n`;

test("On at one limit and Off at another is one HYST block, without a loop", async () => {
  for (const [on, off, setting] of [
    [">= 2", "<= 1.5", "(2,1.5)"],
    ["<= 5", ">= 8", "(5,8)"],
  ]) {
    const p = await converted(LIMITS(on, off));
    assert.match(p.aut, new RegExp(`= HYST ${setting.replace(/[().]/g, "\\$&")}`));
    assert.doesNotMatch(p.aut, /DELB|XPB/);
    const r = crossCheck(p);
    assert.deepEqual([r.problem, r.difference, r.still], ["", null, []]);
    assert.match(p.report, /HYST/);
  }
});

test("a limit that a HYST block handles in another way stays a formula", async () => {
  for (const [on, off] of [
    ["> 2", "<= 1.5"], // exactly 2 is On in a HYST
    [">= 2", "< 1.5"],
    [">= 2", "<= 3"], // both true between 2 and 3
  ]) {
    const p = await converted(LIMITS(on, off));
    assert.doesNotMatch(p.aut, /HYST/);
    assert.equal(crossCheck(p).difference, null);
  }
});

test("no two blocks have one name, also when the script uses the names that the converter gives", async () => {
  const scripts = [
    readFileSync(`${DIR}/in/long_logic.txt`, "utf8"), // inputs T1, T2, T3
    readFileSync(`${DIR}/in/wait_steps.txt`, "utf8")
      .replace(/Demand/g, "Line")
      .replace(/Pump/g, "Wait_Time"),
    readFileSync(`${DIR}/in/latch.txt`, "utf8").replace(/Reset/g, "Run_Prev"),
  ];
  for (const text of scripts) {
    const p = await converted(text);
    const names = [...p.aut.matchAll(/^#\d+\s+"([^"]+)"|^([A-Za-z]\w*)~/gm)].map((m) => (m[1] ?? m[2]).toLowerCase());
    assert.deepEqual(
      names.filter((n, i) => names.indexOf(n) !== i),
      [],
    );
    assert.equal(crossCheck(p).difference, null);
  }
});

test("a line break never splits the power sign", async () => {
  const p = await converted("Numeric Input A, B, C, D, E, F, G, H, I\nNumeric Output Y\nY = A + B + C + D + E + F + G + H + I ^ 2");
  assert.match(p.aut.replaceAll("@", ""), /I\*\*2/);
  assert.doesNotMatch(p.aut, /\*@\*/);
  assert.equal(crossCheck(p).problem, "");
});

test("a diagram without a block in one of its columns is drawn", async () => {
  // the desktop converter 1.3.0 stops on this one ("max() iterable argument is empty")
  const p = await converted(`Numeric Input Level
Boolean Output Pump, Alarm
Numeric Output Speed
Numeric Seen, Total, Last
Line1:
If (Pump is Off) or (Alarm) Then Goto Line1
Pump = On
If (Seen = 0) or (Alarm) Then Goto Line1
Line2:
Total = Last
Alarm = Off
Goto Line2`);
  assert.equal(p.error, undefined);
  assert.equal(crossCheck(p).difference, null);
});

test("the cross-check finds a planted fault, with its cycle and inputs", async () => {
  const p = await converted("Numeric Input Level\nBoolean Output Pump\nIf Level >= 7 Then Pump = On Else Pump = Off");
  const { difference } = crossCheck({ ...p, aut: p.aut.replace("A>=7", "A>7") });
  assert.deepEqual([difference.output, difference.script, difference.diagram, difference.inputs], ["Pump", 1, 0, { Level: 7 }]);
});

test("cycles without a certain value are left out, and said", async () => {
  const p = await converted("Numeric Input A, B\nNumeric Output Y\nY = A / B");
  const r = crossCheck(p);
  assert.match(r.unknown, /division by zero/);
  assert.equal(r.difference, null);
  assert.ok(r.compared > 1500 && r.compared < 3000, String(r.compared));
  const grows = crossCheck(await converted("Numeric Input A\nNumeric Output Y, Z\nNumeric T\nT = T * 3 + 1\nY = T * A\nZ = A"));
  assert.equal(grows.difference, null);
  assert.match(grows.unknown, /too large|no result/);
});

// ---------------- results and downloads ----------------

const file = (name, text) => ({ name, bytes: Buffer.from(text) });
const PUMP = "Numeric Input Level\nBoolean Output Pump\nIf Level >= 7 Then Pump = On Else Pump = Off";

test("results: one row per program, with why it was not converted", async () => {
  const rows = await convertAll([
    file("pump.txt", PUMP),
    file("loop.txt", "Numeric Input A\nNumeric Output Y\nWhile A > 1\nY = 1\nEndwhile"),
    input("functions.xml"),
    file("notes.xml", "<a>nothing here</a>"),
  ]);
  const row = (name) => rows.find((r) => r.name === name);
  assert.deepEqual([row("pump").status, row("pump").form, row("pump").file], ["Converted", "simplified", "pump.txt"]);
  assert.equal(row("loop").status, "Refused");
  assert.match(row("loop").details, /line 3/i);
  assert.deepEqual(row("loop").files, []);
  assert.equal(row("notes.xml").status, "Failed");
  assert.match(row("notes.xml").details, /no script program/);
});

test("a function without a program says where it went", async () => {
  const xml = readFileSync(`${DIR}/in/functions.xml`, "utf8");
  const rows = await convertAll([{ name: "functions.xml", bytes: Buffer.from(xml) }]);
  assert.ok(rows.every((r) => r.status === "Converted"));
  const only = xml.replace(/<ObjectType (?=[^>]*script\.Program)[\s\S]*?<\/ObjectType>/g, "");
  assert.notEqual(only, xml);
  const [row] = await convertAll([{ name: "library.xml", bytes: Buffer.from(only) }]);
  assert.deepEqual([row.status, row.form], ["Function", ""]);
});

test("the report names the independent check, and nothing a person of this page does not have", async () => {
  const [row] = await convertAll([file("pump.txt", PUMP)]);
  const report = row.files.find((f) => f.name === "pump_report.txt").text;
  assert.match(report, /INDEPENDENT CHECK: [\s\S]*3,000 of 3,000 cycles: IDENTICAL/);
  assert.match(report, /not loaded in the Menta editor/);
  assert.doesNotMatch(report, /RULEBOOK|S2FB_/);
});

test("a diagram that differs from its script gives no files", async () => {
  const [row] = await convertAll([file("pump.txt", PUMP)], { change: (p) => ({ ...p, aut: p.aut.replace("A>=7", "A>7") }) });
  assert.deepEqual([row.status, row.files.length], ["Failed", 0]);
  assert.match(row.details, /cycle \d+.*Pump.*script 1.*diagram 0.*Level = 7/);
});

test("PIDA is said to be close to the script, not equal", async () => {
  const [row] = await convertAll([input("pid_loop.xml")]);
  assert.deepEqual([row.status, row.form], ["Check", "PIDA block"]);
  assert.match(row.details, /close to/);
  const [exact] = await convertAll([input("pid_loop.xml")], { pida: false });
  assert.notEqual(exact.form, "PIDA block");
});

test("the zip holds the files on screen, the summary and how to load", async () => {
  const rows = await convertAll([file("pump.txt", PUMP), file("pump.txt", PUMP), file("loop.txt", "While 1\nEndwhile")]);
  const files = downloadFiles(rows, { pictures: true, date: new Date(2026, 0, 2, 10, 5) });
  assert.deepEqual(files.map((f) => f.name).sort(), [
    "FBP_pump (2).xml",
    "FBP_pump.xml",
    "HOW TO LOAD IN EBO.txt",
    "pictures/pump (2).svg",
    "pictures/pump.svg",
    "pump (2).aut",
    "pump (2)_report.txt",
    "pump.aut",
    "pump_report.txt",
    "summary.csv",
  ]);
  const at = (name) => files.find((f) => f.name === name).text;
  assert.equal(at("pump.aut"), rows[0].files.find((f) => f.name === "pump.aut").text);
  assert.match(at("pictures/pump.svg"), /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[\s\S]*<style>/);
  const lines = at("summary.csv").split("\r\n");
  assert.equal(lines[0], "\ufeffProgram,From,Result,Form,Details,Files,Converted,Tool version");
  assert.match(lines[1], /^pump,[^,]*,Converted,simplified,/);
  assert.match(lines[1], /2026-01-02 10:05/);
  assert.match(lines[3], /^loop,[^,]*,Refused,/);
});

test("a cell of the summary cannot start a formula in Excel", async () => {
  const [bad] = await convertAll([file("=1+1.txt", PUMP)]);
  const csv = downloadFiles([bad], {}).find((f) => f.name === "summary.csv").text;
  assert.match(csv, /\r\n'=1\+1,/);
});

// ---------------- found by the review: a wrong diagram must never pass as Converted ----------------

const one = async (text, options) => (await convertAll([file("made-up.txt", text)], options))[0];

test("a Numeric input compared with 1 stays a number: 2 is not 1", async () => {
  for (const text of [
    "Numeric Input Mode\nBoolean Output Heat\nIf Mode = 1 Then Heat = On Else Heat = Off",
    "Numeric Input Mode\nBoolean Output Heat\nSelect Case Mode\nCase 1\nHeat = On\nCase Else\nHeat = Off\nEnd Select",
  ]) {
    const p = await converted(text);
    assert.equal(p.P.ins.get("mode").type, "RI");
    assert.equal(crossCheck(p).difference, null);
  }
  // On / off use only: any number that is not 0 counts as On, so a binary input is right
  const on = await converted("Numeric Input Enable\nBoolean Output Run\nIf Enable is On Then Run = On Else Run = Off");
  assert.equal(on.P.ins.get("enable").type, "BI");
});

test("the cross-check gives a Numeric input numbers, also when the diagram has a binary input", async () => {
  const p = await converted("Numeric Input Mode\nBoolean Output Heat\nIf Mode is On Then Heat = On Else Heat = Off");
  const info = { ...p.info, code: p.info.code.replace("is On", "= 1") };
  assert.equal(crossCheck({ ...p, info }).difference?.output, "Heat");
});

test("a Public that the script keeps inside the diagram is a Check: nothing outside can write it any more", async () => {
  const row = await one(
    "Numeric Input Level\nBoolean Public Reset\nBoolean Output Alarm\nIf Level > 5 Then Alarm = On\nIf Reset is On Then\nAlarm = Off\nReset = Off\nEndif",
  );
  assert.equal(row.status, "Check");
  assert.match(row.details, /Reset/);
  assert.match(row.details, /outside/);
});

test("a rare condition in one of two lines is not lost", async () => {
  const alarms = Array.from({ length: 12 }, (_, i) => `Al${i + 1}`);
  const rare = await converted(
    `Boolean Input Cmd, ${alarms.join(", ")}\nBoolean Output Run\nFirst:\nIf ${alarms.map((a) => `${a} is Off`).join(" and ")} Then Run = On Else Run = Cmd\nGoto Second\nSecond:\nRun = Cmd\nGoto First`,
  );
  assert.equal(rare.form, "exact");
  const numbers = await converted(
    "Numeric Input A, B, C, D\nBoolean Input Cmd\nBoolean Output Run\nFirst:\nRun = Cmd\nIf A = 11 and B = 22 and C = 33 and D = 44 Then Run = On\nGoto Second\nSecond:\nRun = Cmd\nGoto First",
  );
  assert.equal(numbers.form, "exact");
  const same = await converted(
    "Numeric Input A\nBoolean Output Run\nFirst:\nIf A > 5 Then Run = On Else Run = Off\nGoto Second\nSecond:\nIf A <= 5 Then\nRun = Off\nElse\nRun = On\nEndif\nGoto First",
  );
  assert.ok(same.form);
  const constant = await converted(
    "Numeric Input A, B, C, D\nNumeric Output Y\nNumeric K\nInit:\nK = 5\nGoto Run\nRun:\nWait 1\nIf A = 11 and B = 22 and C = 33 and D = 44 Then K = 9\nY = K\nGoto Run",
  );
  assert.match(constant.aut, /K_Prev/);
});

test("a PID gain that a one-line If changes is not a constant", async () => {
  const xml = readFileSync(`${DIR}/in/pid_loop.xml`, "utf8");
  const code = /&lt;Code[^&]*&gt;(.*?)&lt;\/Code&gt;/gs;
  const change = (text) =>
    xml.replace(code, (all, b64) => {
      const old = Buffer.from(b64, "base64").toString("utf8");
      if (!/PidCalc\s*\(/i.test(old) || /^\s*Arg\s/im.test(old)) return all;
      const args = /PidCalc\s*\(([^)]*)\)/i.exec(old)[1].split(",");
      const now = old.replace(args.join(","), args.map((a, i) => (i === 2 ? " kP" : a)).join(","));
      return all.replace(b64, Buffer.from(`Numeric kP\nBoolean Input Winter\n${text}\n${now}`).toString("base64"));
    });
  const forms = async (text) =>
    (await convertFiles([{ name: "p.xml", bytes: Buffer.from(change(text)) }])).programs.map((p) => p.form ?? p.error);
  assert.deepEqual(await forms("kP = 0.1"), ["pid"]);
  const [form] = await forms("kP = 0.1\nIf Winter is On Then kP = 0.5");
  assert.notEqual(form, "pid");
});

test("a guarded division stays inside its guard", async () => {
  const p = await converted(
    "Numeric Input A, B\nNumeric Output Y, Z\nIf B <> 0 Then Y = (A+3*B) / B Else Y = 0\nIf B <> 0 Then Z = 2+(A+3*B) / B Else Z = 5",
  );
  const r = crossCheck(p);
  assert.deepEqual([r.difference, r.unknown, r.compared], [null, "", 3000]);
});

test("a wrong output is found although another output has no value", async () => {
  const p = await converted(
    "Numeric Input A, B\nNumeric Output Y\nBoolean Output Alarm\nIf B <> 0 Then Y = A / B Else Y = 0\nIf B = 0 Then Alarm = On Else Alarm = Off",
  );
  assert.equal(crossCheck(p).difference, null);
  const unguarded = p.aut.replace(/\{A!=0\?B\/A:0\}/, "{B/A}"); // no value at B = 0, and only there
  assert.notEqual(unguarded, p.aut);
  assert.match(crossCheck({ ...p, aut: unguarded }).onlyDiagram, /division by zero/);
  const aut = unguarded.replace("{A=0}", "{A=99}");
  assert.notEqual(aut, unguarded);
  assert.equal(crossCheck({ ...p, aut }).difference?.output, "Alarm");
});

test("a program that runs its lines one after the other (FallThru) is refused", async () => {
  const xml = readFileSync(`${DIR}/in/pid_loop.xml`, "utf8");
  const with1 = xml.replace(
    /<OI\b[^>]*?\/?>/g,
    (t) => `${t.replace(/\/>$/, ">")}<PI Name="FlowType" Value="1"/>${t.endsWith("/>") ? "</OI>" : ""}`,
  );
  const rows = await convertAll([{ name: "p.xml", bytes: Buffer.from(with1) }]);
  assert.equal(rows[0].status, "Refused");
  assert.match(rows[0].details, /FallThru/);
});

test("what could not be compared is a Check, not Converted", async () => {
  const row = await one("Numeric Input A\nNumeric Output Y\nY = A / 0");
  assert.deepEqual([row.status, row.files.length], ["Check", 3]);
  assert.equal((await one(PUMP)).status, "Converted");
});

test("line breaks in a name or description do not break the files", async () => {
  const xml = readFileSync(`${DIR}/in/pid_loop.xml`, "utf8").replace(
    'NAME="Heating Loop"',
    'NAME="Supply&#10;fan" DESCR="Supply fan&#10;control"',
  );
  const { programs } = await convertFiles([{ name: "p.xml", bytes: Buffer.from(xml) }], { pida: false });
  const p = programs.find((x) => x.name.includes("\n"));
  assert.equal(p.fileBase, "Supply_fan");
  assert.equal(crossCheck(p).problem, "");
});

test("names Windows does not accept get another file name", async () => {
  const rows = await convertAll([file("CON.txt", PUMP), file("aux.b.txt", PUMP)]);
  assert.deepEqual(
    rows.map((r) => r.files[0].name),
    ["CON_.aut", "aux_.b.aut"],
  );
});

test("two different functions with one name: the programs that call them are refused", async () => {
  const fn = (name, factor) => file(name, `Arg 1 X\nNumeric X\nReturn X * ${factor}`);
  const program = file("prog.txt", "Numeric Input A\nNumeric Output Y\nY = Scale(A)");
  const only = (await convertAll([fn("Scale.txt", 2), program])).find((r) => r.name === "prog");
  assert.equal(only.status, "Converted");
  assert.equal((await convertAll([fn("Scale.txt", 2), fn("scale.txt", 2), program])).find((r) => r.name === "prog").status, "Converted");
  const both = (await convertAll([fn("Scale.txt", 2), fn("scale.txt", 3), program])).find((r) => r.name === "prog");
  assert.equal(both.status, "Refused");
  assert.match(both.details, /scale.*Scale\.txt.*scale\.txt/i);
});

test("a script that grows too large is refused in seconds", async () => {
  const steps = Array.from({ length: 16 }, (_, i) => `If T > ${i} Then T = T * 1.5 + B Else T = T - B`);
  const start = Date.now();
  const row = await one(`Numeric Input A, B\nNumeric Output Y\nNumeric T\nT = A\n${steps.join("\n")}\nY = T`);
  assert.equal(row.status, "Refused");
  assert.match(row.details, /too large/);
  assert.ok(Date.now() - start < 8000);
});

test("an output the script never writes is named; a script without any written output is refused", async () => {
  const row = await one("Numeric Input A\nNumeric Output Y, Fan\nY = A");
  assert.equal(row.status, "Check");
  assert.match(row.details, /never writes.*Fan/);
  assert.match(row.files[1].text, /never writes.*Fan/);
  assert.equal((await one("Numeric Input A\nNumeric B\nB = A")).status, "Refused");
  const publicOnly = await converted("Numeric Input A\nNumeric Public B\nB = A * 2");
  assert.deepEqual([...publicOnly.P.outs.keys()], ["b"]);
});

test("UTF-16 text is read; an If with two Else is refused", async () => {
  const [row] = await convertAll([{ name: "wide.txt", bytes: new Uint8Array(Buffer.from(`\ufeff${PUMP}`, "utf16le")) }]);
  assert.equal(row.status, "Converted");
  const two = await one("Numeric Input A\nNumeric Output Y\nIf A > 1 Then\nY = 1\nElse\nY = 2\nElse\nY = 3\nEndif");
  assert.equal(two.status, "Refused");
});

test("a difference that is only the rounding of 32 bits is said, not failed", async () => {
  const text = "Numeric Input A\nNumeric Output Y\nNumeric T\nT = T + 0.1\nIf T > 1 Then T = 0\nY = T";
  const r = crossCheck(await converted(text));
  assert.equal(r.difference, null);
  assert.ok(r.rounding, "ten times 0.1 is just above or just below 1");
  assert.equal((await one(text)).status, "Check");
});

test("the wires of two sources never lie on each other: they would look connected", async () => {
  for (const name of INPUTS) {
    const { programs } = await convertFiles([{ name, bytes: readFileSync(`${DIR}/in/${name}`) }], { pida: false });
    for (const p of programs.filter((x) => x.form)) {
      const shared = sharedWires(p.diagram.blocks, p.diagram.routes).map((pair) => pair.map((b) => b.name || b.params));
      assert.deepEqual(shared, [], p.name);
    }
  }
});

const crossingsPerWire = ({ blocks, routes }) => crossingsOf(blocks, routes) / blocks.reduce((sum, b) => sum + b.inputs.length, 0);

test("outputs that share no logic are drawn one below the other, without a crossing", async () => {
  const names = ["High", "Low", "Mid"]; // in this order in the diagram
  const p = await converted(
    `Boolean Input ${names.flatMap((n) => [`${n}_A`, `${n}_B`]).join(", ")}\nBoolean Output ${names.join(", ")}\n${names.map((n) => `${n} = ${n}_A and not ${n}_B`).join("\n")}\n`,
  );
  assert.equal(crossingsPerWire(p.diagram), 0);
  const rows = names.map((n) => p.diagram.blocks.filter((b) => b.name.startsWith(n)).map((b) => b.y));
  rows.slice(1).forEach((ys, i) => assert.ok(Math.min(...ys) > Math.max(...rows[i]) + 11, `${names[i + 1]} starts below ${names[i]}`));
});

test("an input stands right before the block that uses it", async () => {
  const p = await converted(
    "Numeric Input A, B\nBoolean Input Allowed\nBoolean Output Run\nNumeric Output Half\nHalf = sqrt(A * A + B * B) / 2\nRun = Off\nIf Half > 5 and Allowed then Run = On\n",
  );
  const [allowed, user] = [(b) => b.name === "Allowed", (b) => b.inputs.some((s) => s?.name === "Allowed")].map((f) =>
    p.diagram.blocks.find(f),
  );
  assert.ok(user.x > allowed.x);
  const between = p.diagram.blocks.filter((b) => b.x > allowed.x + 1 && b.x < user.x);
  assert.deepEqual(
    between.map((b) => b.name || b.params),
    [],
  );
});

test("the made-up programs have few crossing wires", async () => {
  for (const name of INPUTS)
    for (const p of (await convertFiles([{ name, bytes: readFileSync(`${DIR}/in/${name}`) }])).programs.filter((x) => x.form))
      assert.ok(crossingsPerWire(p.diagram) <= 2, `${p.name}: ${crossingsPerWire(p.diagram)} per wire`);
});

test("no wire runs over a block or its name, all wires are straight, and different ones keep apart", async () => {
  for (const name of INPUTS)
    for (const pida of [false, true])
      for (const p of (await convertFiles([{ name, bytes: readFileSync(`${DIR}/in/${name}`) }], { pida })).programs.filter((x) => x.form)) {
        const { blocks, routes } = p.diagram;
        const pieces = piecesOf(blocks, routes).map(({ s, p: [x0, y0], q: [x1, y1] }) => ({ s, x0, y0, x1, y1 }));
        for (const { s, x0, y0, x1, y1 } of pieces) {
          assert.ok(x0 === x1 || y0 === y1, `${p.name}: a slanted wire from ${s.name || s.type}`);
          for (const b of blocks) {
            const { dx, w, h } = shapeOf(b);
            const top = b.y - (b.name ? 2 : 0);
            const over = x0 < b.x + dx + w - 0.5 && x1 > b.x + dx + 0.5 && y0 < b.y + h && y1 > top;
            assert.ok(!over, `${p.name}: the wire from ${s.name || s.type} runs over ${b.name || b.type}`);
          }
        }
        const upright = pieces.filter((w) => w.x0 === w.x1);
        for (const a of upright)
          for (const b of upright)
            assert.ok(a.s === b.s || a.x0 !== b.x0 || a.y0 > b.y1 + 5 || b.y0 > a.y1 + 5, `${p.name}: two wires look like one at ${a.x0}`);
      }
});

test("a formula with other letters for fewer crossings is the same formula", () => {
  assert.equal(swapLetters("{a&(B>C+1)}", 0, 1), "{b&(A>C+1)}");
  assert.equal(swapLetters("{ABS(A-B)+@ABS(C)}", 0, 2), "{ABS(C-B)+@ABS(A)}");
  assert.deepEqual(lettersOf("{SQRT(B)*(A>c)}"), ["A", "B", "c"]);
});

test("a diagram that stays a web of wires is given with a warning", async () => {
  const inputs = Array.from({ length: 20 }, (_, i) => `I${i}`);
  const outputs = Array.from({ length: 20 }, (_, i) => `Q${i}`);
  const script = `Numeric Input ${inputs.join(", ")}\nNumeric Output ${outputs.join(", ")}\n${outputs.map((q, i) => `${q} = ${inputs.map((n, k) => `${n} * ${((i * 5 + k * 7) % 11) + 2}`).join(" + ")}`).join("\n")}\n`;
  const [row] = await convertAll([{ name: "web.txt", bytes: Buffer.from(script) }]);
  assert.equal(row.status, "Check");
  assert.match(row.details, /Hard to read: \d+ blocks/);
});

// ---------------- diagrams that a file already holds ----------------
const AUT = Buffer.from(
  readFileSync(`${DIR}/out/compare.txt/compare.aut`, "latin1").replace("}\r\n[Const]", ":12345\r\n}\r\n[Const]"), // a made-up checksum
  "latin1",
);
const sheet = (name, bytes) => ({ name, bytes: new Uint8Array(bytes) });
const exportOf = (programs, extra = "") => `<?xml version="1.0" encoding="UTF-8"?>
<ObjectSet ExportMode="Special"><Types>
${programs
  .map(
    ({ aut }, i) => `<ObjectType Name            = "udt.p${i}"
  Base            = "menta.Program"
  ><PropertyTab Name = "BASIC"><Parameter Name                  = "AutFile"
  ><InitValue DataType="6" Null="${aut ? 0 : 1}">${aut ? `<FileContents Size="1"><![CDATA[${gzipSync(aut).toString("base64")}]]>\n</FileContents>` : ""}</InitValue></Parameter></PropertyTab></ObjectType>`,
  )
  .join("\n")}${extra}</Types>
<ExportedObjects><OI NAME="Plant &amp; Co" TYPE="system.base.Folder">
${programs.map(({ names }, i) => names.map((n) => `<OI NAME="${n}" TYPE="udt.p${i}"><PI Name="Enabled" Value="1"/></OI>`).join("")).join("")}
<OI NAME="Empty" TYPE="system.base.Folder"/></OI></ExportedObjects></ObjectSet>`;

test("an .aut file comes out byte for byte, with a report and a picture", async () => {
  const bytes = Buffer.concat([AUT, Buffer.from([0xfc])]); // also a letter outside ASCII
  const [row, ...more] = await convertAll([sheet("Cooling.aut", bytes)]);
  assert.equal(more.length, 0);
  assert.deepEqual([row.name, row.status, row.form], ["Cooling", "Copied", "diagram, unchanged"]);
  assert.match(row.details, /3 inputs, 3 outputs/);
  assert.deepEqual(
    row.files.map((f) => f.name),
    ["Cooling.aut", "Cooling_report.txt"],
  );
  assert.deepEqual(Buffer.from(row.files[0].bytes), bytes);
  assert.match(row.files[1].text, /INPUTS[^]*BI {2}Run[^]*OUTPUTS[^]*BO {2}Alarm/);
  const zip = downloadFiles([row], { pictures: true });
  assert.ok(zip.find((f) => f.name === "pictures/Cooling.svg"));
  assert.deepEqual(Buffer.from(zip.find((f) => f.name === "Cooling.aut").bytes), bytes);
});

test("an export: every Function Block program in it, with its folder; scripts beside them are converted", async () => {
  const other = Buffer.from(AUT.toString("latin1").replace("Alarm", "Fault"), "latin1");
  const xml = exportOf([
    { aut: AUT, names: ["Pump", "Pump B"] },
    { aut: other, names: ["Pump"] },
    { aut: null, names: ["Nothing"] },
  ]);
  const rows = await convertAll([sheet("site.xml", Buffer.from(xml)), input("steps.txt")]);
  const row = (n) => rows.filter((r) => r.name === n);
  assert.deepEqual(rows.map((r) => [r.name, r.status]).sort(), [
    ["Nothing", "Failed"],
    ["Pump B", "Copied"],
    ["Pump", "Copied"],
    ["Pump", "Copied"],
    ["steps", "Converted"],
  ]);
  assert.deepEqual(
    row("Pump").map((r) => r.files[0].name),
    ["Pump.aut", "Pump (2).aut"],
  );
  assert.deepEqual(Buffer.from(row("Pump")[1].files[0].bytes), other);
  assert.equal(row("Pump")[0].path, "/Plant & Co/Pump");
  assert.match(row("Nothing")[0].details, /no diagram/);

  const mixed = readFileSync(`${DIR}/in/pid_loop.xml`, "utf8")
    .replace("</Types>", exportOf([{ aut: AUT, names: [] }]).match(/<ObjectType[^]*<\/ObjectType>/)[0] + "</Types>")
    .replace("</ExportedObjects>", '<OI NAME="Pump" TYPE="udt.p0"/></ExportedObjects>');
  const both = await convertAll([sheet("mixed.xml", Buffer.from(mixed))]);
  assert.deepEqual(both.map((r) => [r.name, r.status]).sort(), [
    ["Heating Loop", "Check"],
    ["Pump", "Copied"],
  ]);
});

test("a script and a diagram with one name do not overwrite each other", async () => {
  const rows = await convertAll([input("compare.txt"), sheet("compare.aut", AUT)]);
  const names = rows.flatMap((r) => r.files.map((f) => f.name));
  assert.equal(new Set(names).size, names.length);
});

test("a copy that this tool cannot read in full is given and says so", async () => {
  const text = AUT.toString("latin1");
  const macro = text.replace(
    /^#4 .*$/m,
    `#4 "Logic" [47,73,0,0] '','' = HFB {}\r\n{\r\n#1 "In" [5,5,0,0] '','' = HFDI ()\r\n#2 "Out" [50,5,0,0] '','' = HFDO ()\r\n>1:0 = {{2,0}}\r\n}\r`,
  );
  const odd = text.replace(/^>1:0 /m, "?1:0 ");
  const open = text.replace(/^:\d+\r?\n/m, "");
  const cut = text.slice(0, text.indexOf("[Fin]"));
  const rows = await convertAll([macro, odd, open, cut].map((t, i) => sheet(`d${i}.aut`, Buffer.from(t, "latin1"))));
  assert.deepEqual(
    rows.map((r) => r.status),
    ["Copied", "Check", "Check", "Check"],
  );
  assert.match(rows[0].details, /macro/);
  assert.match(rows[1].details, /cannot read/);
  assert.match(rows[2].details, /checksum/);
  assert.match(rows[3].details, /end of the file is missing/);
  assert.deepEqual(
    downloadFiles(rows, { pictures: true })
      .filter((f) => f.name.endsWith(".svg"))
      .map((f) => f.name),
    ["pictures/d0.svg", "pictures/d2.svg", "pictures/d3.svg"],
  );
});

test("a backup: its Function Block programs with the points they are bound to, and how many scripts were left", async () => {
  const env = await nodeEnv();
  const bytes = await makeBackup(env, {
    revision: "7.0.3.1",
    scale: 1,
    setpoint: 1,
    script: "Numeric Input Input1",
    udtType: "udt.x1",
    diagram: AUT,
  });
  const { programs, scripts } = await backupRows("server.xbk", bytes, env);
  assert.equal(scripts, 1);
  const [row] = diagramRows(programs, new Set(["pump control"]));
  assert.deepEqual([row.name, row.path, row.status], ["Pump control", "/Application/Pump control", "Copied"]);
  assert.equal(row.files[0].name, "Pump control (2).aut");
  assert.deepEqual(Buffer.from(row.files[0].bytes), AUT);
  assert.match(row.files[1].text, /BI {2}Run +<- \/IO Bus\/PT-01\/Value/);
  await assert.rejects(backupRows("bad.xbk", new Uint8Array([1, 2]), env), /not a valid/);
});

test("a damaged diagram fails alone; the import file of this tool reads back", async () => {
  const xml = exportOf([
    { aut: AUT, names: ["Bad"] },
    { aut: AUT, names: ["Short"] },
    { aut: AUT, names: ["Good"] },
  ]);
  const parts = xml.split("<![CDATA[");
  parts[1] = `*${parts[1]}`;
  parts[2] = parts[2].slice(40); // the start is missing
  const rows = await convertAll([sheet("site.xml", Buffer.from(parts.join("<![CDATA[")))]);
  assert.deepEqual(
    rows.map((r) => [r.name, r.status]),
    [
      ["Bad", "Failed"],
      ["Short", "Failed"],
      ["Good", "Copied"],
    ],
  );
  assert.match(rows[0].details, /damaged/);
  const [made] = await convertAll([input("compare.txt")]);
  const [back] = await convertAll([sheet("back.xml", Buffer.from(made.files.find((f) => f.name.endsWith(".xml")).text))]);
  assert.equal(back.files[0].text, made.files[0].text);
});
