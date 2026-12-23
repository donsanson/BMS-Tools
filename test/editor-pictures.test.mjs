// Screenshots of the Menta editor, read without guessing (unit 22, step B). Every picture stands next to the .aut it shows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { readPicture } from "../src/tools/script-to-fbd/picture.js";
import { BLOCKS } from "../src/tools/script-to-fbd/blocks.js";
import { convertAll } from "../src/tools/script-to-fbd/results.js";
import { readAut } from "../src/tools/program-tester/programs.js";
import { createSimulator } from "../src/tools/program-tester/simulator.js";

const FOLDER = "test/fixtures/editor-pictures/";
/** The pixels of a PNG as these fixtures are written: 8 bit RGB, rows without a filter. */
function pixelsOf(name) {
  const file = readFileSync(`${FOLDER}${name}.png`);
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  const parts = [];
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at))
    if (file.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(parts));
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = raw[y * (width * 3 + 1) + 1 + x * 3 + c];
  return { width, height, data };
}
const autOf = (name) => readAut(`${name}.aut`, readFileSync(`${FOLDER}${name}.aut`));
const byPlace = (list) => list.sort((a, b) => a.top - b.top || a.left - b.left);

/** The blocks of the .aut and of the picture in the same order. */
function pairs(name, picture) {
  const wanted = byPlace([...autOf(name).diagram.values()].map((b) => ({ ...b, top: b.y, left: b.x + (BLOCKS[b.type].dx ?? 0) })));
  const read = byPlace(picture.blocks.map((b) => ({ ...b, top: b.py - Number(/^(AND|OR|XOR)$/.test(b.type)), left: b.px })));
  assert.deepEqual(
    read.map((b) => b.type),
    wanted.map((b) => b.type),
  );
  return wanted.map((b, i) => [b, read[i]]);
}

const WHOLE = ["room_unit", "valve", "pump_shift", "functions_math", "long_logic", "Cooling", "steps"];
for (const name of WHOLE)
  test(`${name}: blocks, names, formulas, settings and wires as in its .aut`, () => {
    const picture = readPicture(pixelsOf(name));
    assert.equal(picture.problem, "");
    const both = pairs(name, picture);
    const numberOf = new Map(both.map(([b, r]) => [b.id, r.n]));
    for (const [b, r] of both) {
      if (r.name.open) assert.ok(b.name.startsWith(r.name.text) && b.name !== r.name.text, `${b.name}: ${r.name.text}`);
      else assert.equal(r.name.text, b.name);
      if (BLOCKS[b.type].formula) assert.equal(r.formula, b.param.replaceAll("@", ""));
      assert.deepEqual(
        r.inputs,
        b.inputs.map((id) => numberOf.get(id)),
        `${b.type} ${b.name}`,
      );
    }
  });

/** The list with the names that the editor cut, and other open items, filled in as a person does. */
const filled = (list, answers) => {
  let text = list;
  for (const [open, answer] of Object.entries(answers)) {
    assert.ok(text.includes(open), `${open} in\n${text}`);
    text = text.replaceAll(open, answer);
  }
  return text;
};
const programOf = async (list) => {
  const [row] = await convertAll([{ name: "made.txt", bytes: new TextEncoder().encode(list) }]);
  assert.ok(row.files.length, row.details);
  return readAut("made.aut", new TextEncoder().encode(row.files[0].text));
};

test("the list of a picture makes a program that does the same as the one in the picture", async () => {
  const { list } = readPicture(pixelsOf("room_unit"));
  const [cut] = /Any_\?\d+/.exec(list);
  const made = createSimulator(await programOf(filled(list, { [cut]: "Any_On" })));
  const drawn = createSimulator(autOf("room_unit"));
  let on = 0;
  for (let i = 0; i < 60; i++) {
    const values = { Occupied: Number(i % 7 !== 0), Window: Number(i % 11 === 0), Room_T: 18 + (i % 8) };
    for (const sim of [made, drawn]) sim.force(values);
    for (let t = 0; t < 40; t++) {
      for (const sim of [made, drawn]) sim.step();
      for (const out of ["Heat", "Cool", "Fan", "Run_Time"]) {
        assert.equal(made.read(out).value, drawn.read(out).value, `${out}, step ${i}`);
        on += made.read(out).value;
      }
    }
  }
  assert.ok(on > 0);
});

test("every block of the editor is known by its picture, with its settings", () => {
  const { blocks } = readPicture(pixelsOf("types"));
  const found = new Map(blocks.map((b) => [b.type, b]));
  const wanted =
    "BI RI BO RO II PI IO PO PVB PVI PVR AND OR XOR NOT SR TRIG PULSE HYST DELAY AHYST LIMIT MAX MIN PRCNT FILT CURVE VECTOR POLY";
  const more = "ENTH DELB DELI DELR SHB SHR SHI RAMP ACCUM INTEG RT PIDI SEQ ALARM NCYC OSC PIDP PIDA HOUR MINUTE SECOND";
  for (const type of `${wanted} ${more}`.split(" ")) assert.ok(found.has(type), type);
  assert.equal(blocks.length, 50);
  assert.deepEqual(found.get("HYST").settings, ["12.5", "-3.75"]);
  assert.deepEqual(found.get("PIDA").settings, ["10", "-20", "100", "165"]);
  assert.deepEqual(found.get("SEQ").settings, ["3", "1", "45", "6.7"]);
  assert.deepEqual(found.get("ALARM").settings, ["12", "34", "5"]);
});

test("points that the editor does not draw are asked for", () => {
  const { list, questions } = readPicture(pixelsOf("types"));
  assert.match(list, /= CURVE \(1,\?\)/);
  assert.match(list, /= VECTOR \(0,100,\?\)/);
  assert.match(list, /= POLY \(\?\)/);
  assert.ok(questions.some((q) => /CURVE.*2 points/.test(q.text)));
});

test("a value the editor may have rounded is not taken for certain", () => {
  const { blocks, questions } = readPicture(pixelsOf("values"));
  const values = blocks.map((b) => b.settings[0]);
  for (const v of ["0", "1", "10", "0.5", "-7", "20", "600", "4747", "6969", "1000000", "12345.6", "-32767"])
    assert.ok(values.includes(v), v);
  assert.equal(values.filter((v) => v === "?").length, 3); // two times 0.00, and one longer than its box
  assert.ok(!values.includes("0.00"));
  assert.ok(questions.some((q) => /3\.14 .*decimals/.test(q.text)));
});

test("every letter of a formula is read", () => {
  const read = readPicture(pixelsOf("formulas")).blocks.map((b) => b.formula);
  for (const text of [
    "ABCDEFGHIJKLMNOPQRST",
    "ghijklmnopqrstuvwxyz",
    "<>&|^?:().0123456789",
    "(A!=0)&((A>1)|b)+(c|b)?12.5:-3.75",
    "A**2+EXP(B)",
  ])
    assert.ok(read.includes(text), `${text} in ${read.join("  ")}`);
});

test("every letter of a name is read, and a name that the editor cut stays open", () => {
  const names = readPicture(pixelsOf("names")).blocks.map((b) => b.name);
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_";
  for (const c of letters)
    assert.ok(
      names.some((n) => n.text === `H${c}H${c}${c}H` && !n.open),
      c,
    );
  assert.ok(names.some((n) => n.text === "Fan_Start_" && n.open));
});

test("a picture that shows only a part of the diagram says what is cut", () => {
  const { questions, list } = readPicture(pixelsOf("Fan_Start_Stop"));
  assert.ok(
    questions.some((q) => /edge/.test(q.text)),
    JSON.stringify(questions),
  );
  assert.match(list, /^\? = \?/m); // a line of its own, so that it cannot be overlooked
});

/** A copy with other pixels: `at(x, y)` gives the color. */
const redrawn = ({ width, height }, at) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
  return { width, height, data };
};
const colorAt = ({ width, data }, x, y) => data.slice((y * width + x) * 4, (y * width + x) * 4 + 3);

test("a picture that is not at its original size is refused, with what to do", () => {
  const picture = pixelsOf("steps");
  for (const f of [0.8, 1.25, 1.5, 2]) {
    const size = { width: Math.floor(picture.width * f), height: Math.floor(picture.height * f) };
    const { problem, blocks } = readPicture(redrawn(size, (x, y) => colorAt(picture, Math.floor(x / f), Math.floor(y / f))));
    assert.match(problem, /normal zoom/, String(f));
    assert.deepEqual(blocks, []);
  }
});

test("a picture without a diagram, or of a running simulation, is refused", () => {
  assert.match(readPicture(redrawn({ width: 60, height: 60 }, () => [255, 255, 255])).problem, /no blocks/i);
  const picture = pixelsOf("steps");
  const [b] = readPicture(picture).blocks.filter((x) => x.type === "DELI");
  const inBox = (x, y) => x > b.px + 10 && x < b.px + 40 && y > b.py + 28 && y < b.py + 42;
  assert.match(readPicture(redrawn(picture, (x, y) => (inBox(x, y) ? [192, 192, 192] : colorAt(picture, x, y)))).problem, /simulation/i);
});

test("in a picture with other smoothing or noise nothing is read as something else", () => {
  const picture = pixelsOf("long_logic");
  const right = readPicture(picture).blocks;
  let seed = 7;
  const noise = () => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5) * 50;
  for (const change of [(v) => 255 * (v / 255) ** 1.8, (v) => 255 * (v / 255) ** 0.6, (v) => v + noise()]) {
    const { blocks } = readPicture(redrawn(picture, (x, y) => [...colorAt(picture, x, y)].map(change)));
    assert.equal(blocks.length, right.length);
    blocks.forEach((b, i) => {
      if (!b.type) return;
      assert.equal(b.type, right[i].type);
      if (!b.name.open) assert.equal(b.name.text, right[i].name.text);
      if (b.formula) assert.equal(b.formula, right[i].formula);
      b.settings.forEach((v, k) => v !== "?" && assert.equal(v, right[i].settings[k]));
      b.inputs.forEach((n, k) => n && assert.equal(n, right[i].inputs[k]));
    });
  }
});

test("a wire with a gap, and a branch without a dot, stay open", () => {
  const picture = pixelsOf("steps");
  const motor = readPicture(picture).blocks.find((b) => b.type === "BO");
  const gap = redrawn(picture, (x, y) =>
    x > motor.px - 60 && x < motor.px - 50 && y > motor.py ? [255, 255, 255] : colorAt(picture, x, y),
  );
  const cut = readPicture(gap);
  assert.deepEqual(cut.blocks.find((b) => b.type === "BO").inputs, [null]);
  assert.match(cut.list, /Motor\s+= BO <- \?/);
  const branch = redrawn(picture, (x, y) =>
    x === motor.px - 55 && y > motor.py + 17 && y < motor.py + 40 ? [0, 0, 0] : colorAt(picture, x, y),
  );
  assert.deepEqual(readPicture(branch).blocks.find((b) => b.type === "BO").inputs, [null]);
});

test("a list without open items makes its program at once", async () => {
  const { list } = readPicture(pixelsOf("pump_shift"));
  const p = await programOf(list);
  assert.deepEqual(p.outputs.map((o) => o.name).sort(), ["Overlap", "Pump_A", "Pump_B"]);
});

test("two blocks whose names the editor cut to the same start stay apart, and no file comes out", async () => {
  const { list } = readPicture(pixelsOf("names"));
  const cut = [...list.matchAll(/^(\S+\?\d+)/gm)].map((m) => m[1]);
  assert.equal(new Set(cut).size, cut.length);
  assert.equal(cut.filter((name) => name.startsWith("Fan_Start_?")).length, 3);
  assert.ok(cut.some((name) => name.startsWith("HaHaaH?"))); // the same as HAHAAH in a list
  const [row] = await convertAll([{ name: "made.txt", bytes: new TextEncoder().encode(`${list}Out = BO <- ${cut[0]}\n`) }]);
  assert.deepEqual(row.files, []);
  assert.equal(row.status, "Refused");
});
