// Programs from a list of blocks and wires (unit 23, step 2).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { convertAll, downloadFiles } from "../src/tools/script-to-fbd/results.js";
import { LIST_GUIDE, isBlockList } from "../src/tools/script-to-fbd/block-list.js";
import { crossingsOf, layOut } from "../src/tools/script-to-fbd/layout.js";
import { BLOCKS } from "../src/tools/script-to-fbd/blocks.js";
import { readAut } from "../src/tools/program-tester/programs.js";
import { createSimulator } from "../src/tools/program-tester/simulator.js";

const bytes = (text) => new TextEncoder().encode(text);
const make = async (text, name = "made.txt") => (await convertAll([{ name, bytes: bytes(text) }]))[0];
const fixture = (name) => make(readFileSync(`test/fixtures/block-list/${name}.txt`, "utf8"), `${name}.txt`);
const refused = async (text, ...parts) => {
  const row = await make(text);
  assert.equal(row.status, "Refused", row.details);
  assert.deepEqual(row.files, []);
  for (const part of parts) assert.ok(row.details.includes(part), `"${part}" not in: ${row.details}`);
};
const programOf = (row) => readAut(row.files[0].name, bytes(row.files[0].text));
const started = (row, inputs) => {
  const sim = createSimulator(programOf(row));
  sim.force(inputs);
  sim.step();
  return sim;
};
const value = (sim, name) => sim.read(name).value;

test("the fan start and stop program works as its drawing says", async () => {
  const row = await fixture("fan_start_stop");
  assert.equal(row.status, "Made", row.details);
  assert.equal(row.name, "Fan_Start_Stop");
  const on = {
    Start_Request: 1,
    Supply_Run: 0,
    Exhaust_Run: 0,
    Temp_Valid: 1,
    Fault_Latched: 0,
    Permissive_OK: 1,
    Room_Temp: 25,
    Speed_Cmd: 30,
  };
  const sim = started(row, on);
  sim.run(40);
  assert.equal(value(sim, "Fan_Start"), 0, "waits 45 s before a start");
  sim.run(10);
  assert.equal(value(sim, "Fan_Start"), 1);
  sim.force({ Start_Request: 0, Supply_Run: 1, Room_Temp: 20 });
  sim.run(360);
  assert.equal(value(sim, "Fan_Start"), 1, "runs at least 420 s");
  sim.run(70);
  assert.equal(value(sim, "Fan_Start"), 0);
  assert.equal(value(sim, "Stop_Failure"), 0);
  sim.run(40);
  assert.equal(value(sim, "Stop_Failure"), 1, "still running 20 s after the stop");
});

test("the fan speed program follows its steps and its ramp", async () => {
  const row = await fixture("fan_speed");
  assert.equal(row.status, "Made", row.details);
  const sim = started(row, { Run_Proven: 1, Room_Temp: 29 });
  sim.run(50);
  const now = value(sim, "Speed_Cmd");
  assert.ok(now >= 48 && now <= 52, String(now));
  sim.run(60);
  assert.equal(value(sim, "Speed_Cmd"), 100);
  sim.force({ Run_Proven: 0 });
  sim.step();
  assert.equal(value(sim, "Speed_Cmd"), 0);
});

test("a list gives the .aut, a report and a picture, and says what was not checked", async () => {
  const row = await fixture("fan_speed");
  assert.deepEqual(
    row.files.map((f) => f.name),
    ["Fan_Speed.aut", "Fan_Speed_report.txt"],
  );
  const report = row.files[1].text;
  for (const part of ["Room_Temp", "Speed_Cmd", "Min_Speed = 35", "Profile", "compare"]) assert.ok(report.includes(part), part);
  assert.match(row.details, /[Cc]ompare the picture with your drawing/);
  assert.ok(downloadFiles([row], { pictures: true }).some((f) => f.name === "pictures/Fan_Speed.svg" && f.text.includes("Ramp")));
  assert.ok(!row.files[0].text.includes("script2fbd"));
});

test("the inputs reach the pins they are written for, by order and by name", async () => {
  const row = await make("P = BI\nQ = BI\nX = SR <- R:P, S:Q\nY = SR <- P, Q\nA = BO <- X\nB = BO <- Y");
  assert.equal(row.status, "Check", "both sides can be on together");
  const sim = started(row, { P: 0, Q: 1 });
  sim.run(3);
  assert.deepEqual([value(sim, "A"), value(sim, "B")], [1, 0]);
});

test("SR with both inputs on together: the row says that it changes over", async () => {
  const row = await make("P = BI\nQ = BI\nX = SR <- P, Q\nA = BO <- X");
  assert.match(row.details, /X.*both inputs.*changes over/);
});

test("every block of the table can be written, and is read back", async () => {
  const kinds = { "on/off": "Flag", number: "Level", whole: "Count" };
  for (const [type, b] of Object.entries(BLOCKS)) {
    const settings = {
      XPB: " {A>1}",
      XPR: " {A*2}",
      XPI: " {A*2}",
      DELAY: " (5,0)",
      HYST: " (5,3)",
      TRIG: " (0)",
      RAMP: " (1)",
      RT: " (1)",
      PVB: " (1)",
      PVR: " (1.5)",
      PVI: " (2)",
      LIMIT: " (0,5)",
      PRCNT: " (0,20)",
      AHYST: " (5,3)",
      FILT: " (10)",
      NCYC: " (0,9)",
      OSC: " (10,4)",
      CURVE: " (1, 0,10, 20,50)",
      VECTOR: " (0,20, 10,30,50)",
      POLY: " (1, -2, 3.5E-2)",
      SEQ: " (4,0,1000,2)",
      ALARM: " (5,0,3)",
      PO: " (0.5)",
    };
    if (type === "PIDI") settings[type] = " (1,60)";
    else if (type.startsWith("PID")) settings[type] = " (1,0,100,60)";
    const pins = b.formula ? ["Level"] : b.pins.map((p) => (p.name ? `${p.name}:${kinds[p.type]}` : kinds[p.type]));
    const wires = pins.length ? ` <- ${pins.join(", ")}` : "";
    const end = !b.out ? "" : b.out.type === "on/off" ? "End = BO <- It\n" : "Out = XPR {A} <- It\nEnd = RO <- Out\n";
    const row = await make(
      `Flag = BI\nLevel = RI\nCount = XPI {A} <- Level\nReal = XPR {A} <- Count\nUse = RO <- Real\n It = ${type}${settings[type] ?? ""}${wires}\n${end}`,
    );
    assert.ok(["Made", "Check"].includes(row.status), `${type}: ${row.details}`);
    const it = [...programOf(row).diagram.values()].find((x) => x.name === "It");
    assert.equal(it.type, type);
    const sim = started(row, { Flag: 1, Level: 7, ...(!b.pins.length && /^([BRIP]I|RST|ERROR|TSCHI)$/.test(type) && { It: 1 }) });
    if (b.out) assert.equal(typeof value(sim, "End"), "number", type);
  }
});

test("mistakes are named with their line, all at once", async () => {
  await refused("A = RI\nB = XYZ <- A\nC = BO <- D", "Line 2", "XYZ", "Line 3", '"D"');
});

test("a block of the editor that this tool does not write is told apart from one that does not exist", async () => {
  await refused("A = RI\nM = OPT (2) <- A\nC = RO <- M", "OPT", "learns");
  await refused("A = RI\nM = TON (5) <- A\nC = RO <- M", "TON", "no block");
});

test("open, double and extra inputs are refused", async () => {
  await refused("A = BI\nX = AND <- A\nC = BO <- X", "Line 2", "2 inputs", "1");
  await refused("A = BI\nX = NOT <- A, A\nC = BO <- X", "Line 2", "1 input");
  await refused("A = RI\nX = XPR {A+B} <- A\nC = RO <- X", "Line 2", "2 inputs");
  await refused("A = BI\nX = SR <- S:A, S:A\nC = BO <- X", "Line 2", '"S"', "twice");
  await refused("A = BI\nX = SR <- S:A, Q:A\nC = BO <- X", "Line 2", '"Q"');
  await refused("A = BI\nC = BO", "Line 2", "1 input");
});

test("On/Off and numbers are not mixed: the editor would say nothing", async () => {
  await refused("A = RI\nX = NOT <- A\nC = BO <- X", "Line 2", "On/Off", "XPB");
  await refused("A = BI\nC = RO <- A", "Line 2", "number", "XPR");
  await refused("A = RI\nX = DELI <- A\nC = BO <- X", "Line 2", "whole", "XPI");
  // the editor shows 1 hour as 1.4e-45 then
  await refused("A = HOUR\nC = RO <- A", "Line 2", "number", "XPR {A}");
  assert.equal((await make("A = HOUR\nX = XPR {A} <- A\nC = RO <- X")).files.length, 2);
});

test("the letters of a formula get the case of their input", async () => {
  const row = await make("Go = BI\nT = RI\nX = XPB {A&b>3} <- Go, T\nC = BO <- X");
  const x = [...programOf(row).diagram.values()].find((b) => b.name === "X");
  assert.match(x.param, /^(a&B>3|b&A>3)$/);
});

test("a loop needs a block that remembers", async () => {
  await refused("A = BI\nX = XPB {a|b} <- A, X\nC = BO <- X", "X", "loop", "DELB");
  const row = await make("A = BI\nX = XPB {a|b} <- A, Last\nLast = DELB <- X\nC = BO <- X");
  assert.equal(row.status, "Made", row.details);
});

test("settings are checked", async () => {
  await refused("A = BI\nX = DELAY (5) <- A\nC = BO <- X", "Line 2", "DelayOn, DelayOff");
  await refused("A = BI\nX = DELAY (5,-1) <- A\nC = BO <- X", "Line 2", "DelayOff");
  await refused("A = BI\nX = TRIG (4) <- A\nC = BO <- X", "Line 2", "Mode");
  await refused("A = BI\nX = NOT (1) <- A\nC = BO <- X", "Line 2", "no settings");
  await refused("A = RI\nX = XPR <- A\nC = RO <- X", "Line 2", "{");
  await refused("A = RI\nX = XPR {A+} <- A\nC = RO <- X", "Line 2", "ormula");
  await refused("A = RI\nX = HYST (3,3) <- A\nC = BO <- X", "Line 2", "differ");
  await refused(
    "A = RI\nX = PIDP (1,100,0,60) <- MV:A, SP:A, Mode:M, G:A, Ti:A, Td:A, DZ:A, TSg:X\nM = PVI (1)\nC = RO <- X",
    "Line 2",
    "UMin",
  );
});

test("settings of the curves, limits and stages are checked", async () => {
  const wrong = (block, ...parts) => refused(`A = RI\nX = ${block} <- A\nB = XPR {A} <- X\nC = RO <- B`, "Line 2", ...parts);
  await wrong("LIMIT (5,1)", "MinValue", "MaxValue");
  await wrong("PRCNT (5,5)", "differ");
  await wrong("AHYST (5,5)", "differ");
  await wrong("CURVE (1,0,5)", "two points");
  await wrong("CURVE (1,0,5,3)", "without a y");
  await wrong("CURVE (1,9,5,3,1)", "order of x");
  await wrong("CURVE (2,0,5,3,1)", "Limit");
  await wrong("CURVE", "x1");
  await wrong("VECTOR (5,0,1,2)", "Xmin");
  await wrong("VECTOR (0,5,1)", "two values");
  await wrong("SEQ (17,0,0,0)", "Stages");
  await wrong("SEQ (4,0,-1,0)", "Period");
  await refused("A = BI\nX = ALARM (1.5,0,3) <- A\nC = BO <- X", "DelayOn", "whole");
  await refused("A = BI\nX = ALARM (1,0,12) <- A\nC = BO <- X", "Priority");
});

test("an alarm gets empty texts, a curve keeps its points, and the report says what was not measured", async () => {
  const row = await make(
    "Trip = BI\nAl = ALARM (5,0,3) <- Trip\nT = RI\nCv = CURVE (1, 0,80, 20,30) <- T\nN = II\nLamp = BO <- Al\nSp = RO <- Cv\nNo = IO <- N",
  );
  assert.equal(row.status, "Made", row.details);
  const [aut, report] = row.files.map((f) => f.text);
  assert.match(aut, /= ALARM \(5,0,3,'','','',''\)/);
  assert.match(aut, /= CURVE \(1,0,80,20,30\)/);
  assert.match(aut, /= II \(0,3,,0,0\.5,60,/);
  assert.match(report, /DelayOn 5, DelayOff 0, Priority 3/);
  assert.match(report, /x1 0, y1 80, x2 20, y2 30/);
  assert.match(report, /Al.*alarm.*in EBO/);
  assert.match(report, /II: .*not be measured/);
  assert.match(report, /INPUTS[^]*II {2}N[^]*OUTPUTS[^]*IO {2}No/);
});

test("the report of a pulse output says what its value means", async () => {
  const row = await make("A = RI\nP = PO (0.5) <- A");
  assert.equal(row.status, "Made", row.details);
  assert.match(row.files[1].text, /P: .*1 while .*pulse.*longer than a cycle/);
});

test("a filter breaks a loop, a limit does not", async () => {
  const row = await make("A = RI\nS = XPR {A*0.5+B*0.5} <- A, F\nF = FILT (5) <- S\nC = RO <- F");
  assert.equal(row.status, "Made", row.details);
  await refused("A = RI\nS = XPR {A*0.5+B*0.5} <- A, F\nF = LIMIT (0,5) <- S\nC = RO <- F", "loop");
});

test("a formula stays under the 500 characters of the Function Block Editor", async () => {
  await refused(`A = RI\nX = XPR {${Array(260).fill("A").join("+")}} <- A\nC = RO <- X`, "Line 2", "500");
});

test("a PID block wants its inputs by name, because its order is easy to mistake", async () => {
  await refused("A = RI\nM = PVI (1)\nX = PIDA (1,0,100,0) <- A,A,M,A,A,A,A,X\nC = RO <- X", "Line 3", "MV:");
});

test("names: once each, whatever the capitals; outputs give nothing to other blocks", async () => {
  await refused("A = BI\na = BI\nC = BO <- A", "Line 2", "Line 1");
  await refused("A = BI\nC = BO <- A\nD = BO <- C", "Line 3", "output");
  await refused("A-1 = BI\nC = BO <- A", "Line 1");
  await refused(`${"N".repeat(28)} = BI\nC = BO <- ${"N".repeat(28)}`, "Line 1", "27");
});

test("a block that goes nowhere is refused, an input that is not used is said", async () => {
  await refused("A = BI\nX = NOT <- A\nC = BO <- A", "Line 2", "nowhere");
  const row = await make("A = BI\nB = BI\nC = BO <- A");
  assert.equal(row.status, "Check");
  assert.match(row.details, /B.*not used/);
  await refused("A = BI", "output");
});

test("an output that waits for another day is not said to be stuck", async () => {
  const row = await make("D = DATE\nX = XPB {A=17} <- D\nC = BO <- X");
  assert.equal(row.status, "Made", row.details);
});

test("a value that cannot be calculated is said", async () => {
  const row = await make("A = RI\nX = XPR {1/(A-A)} <- A\nC = RO <- X");
  assert.equal(row.status, "Check");
  assert.match(row.details, /C.*division by zero/);
});

test("a script is not taken for a list, and a list not for a script", () => {
  assert.ok(isBlockList("# note\nA = BI\nB = BO <- A"));
  assert.ok(isBlockList("A=XPB {1}\r\nB=bo<-A"));
  for (const script of ["Numeric Input A\nNumeric Output B\nB = MAX(A, 3)", "Numeric Input Hr\nBinary Output Go\nGo = Hr <-5"])
    assert.ok(!isBlockList(script), script);
});

test("the guide is itself a list that can be made, and names every block", async () => {
  const row = await make(LIST_GUIDE);
  assert.equal(row.status, "Made", row.details);
  for (const type of Object.keys(BLOCKS)) assert.match(LIST_GUIDE, new RegExp(`\\b${type}\\b`));
});

test("a delay in the middle of a path stands between its neighbours, and no wire runs over a block", async () => {
  const row = await make("A = BI\nX = NOT <- A\nD = DELB <- X\nY = NOT <- D\nC = BO <- Y");
  const at = new Map([...programOf(row).diagram.values()].map((b) => [b.name, b.x]));
  assert.ok(at.get("X") < at.get("D") && at.get("D") < at.get("Y"), JSON.stringify([...at]));
});

test("a program with a latch in a loop has few crossing wires, wherever its lines stand in the list", async () => {
  const lines = readFileSync("test/fixtures/block-list/fan_start_stop.txt", "utf8").split(/\r?\n/);
  for (const text of [lines, [...lines].reverse()]) {
    const { diagram } = programOf(await make(text.join("\n")));
    const blocks = new Map([...diagram.values()].map((b) => [b.id, { ...b, params: `{${b.param}}` }]));
    for (const b of blocks.values()) b.inputs = b.inputs.map((id) => blocks.get(id));
    const { routes } = layOut([...blocks.values()]);
    assert.ok(crossingsOf([...blocks.values()], routes) <= 3, String(crossingsOf([...blocks.values()], routes)));
  }
});

test("the Program Tester opens an .aut file", async () => {
  const p = programOf(await fixture("fan_speed"));
  assert.equal(p.name, "Fan_Speed");
  assert.deepEqual(p.inputs.map((i) => i.name).sort(), ["Room_Temp", "Run_Proven"]);
  assert.deepEqual(p.settings.map((i) => i.name).sort(), ["Min_Speed", "Zero"]);
  assert.match(readAut("x.aut", bytes("nothing")).problem, /not a Function Block diagram/);
});
