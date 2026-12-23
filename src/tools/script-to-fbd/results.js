// What the screen shows and downloads: a row per program with its files, the zip's extra files, the picture.
import { readSheet } from "../program-tester/diagram.js";
import { draw } from "../program-tester/drawing.js";
import { APP_VERSION } from "../../core/version.js";
import { isBlockList, listRow } from "./block-list.js";
import { FORMS, convertFiles } from "./convert.js";
import { crossCheck } from "./crosscheck.js";
import { diagramRows, diagramsIn } from "./diagrams.js";
import { HOW_TO } from "./files.js";
import { crossingsOf } from "./layout.js";
import { textOf } from "./parse.js";

const count = (n) => n.toLocaleString("en-US");
const number = (v) => String(+Number(v).toPrecision(6));

/** Per wire; the diagrams of engineers have less than one. */
const MOST_CROSSINGS = 2;

/** A diagram whose wires nobody can follow; `advice`: what to do about it. */
function hardToRead({ blocks, routes }, advice) {
  const wires = blocks.reduce((sum, b) => sum + b.inputs.filter(Boolean).length, 0);
  if (crossingsOf(blocks, routes) <= MOST_CROSSINGS * wires) return [];
  return [`Hard to read: ${blocks.length} blocks with many crossing wires, because its outputs share much logic. ${advice}`];
}

/** What a person must look at before use, whatever the comparison says. */
function pointsToCheck({ P, form, diagram }) {
  const points = [];
  const silent = [...P.decls].filter(([k, d]) => d.role === "out" && !P.outs.has(k)).map(([, d]) => d.name);
  if (silent.length) points.push(`The script never writes ${silent.join(", ")}: no output block for it.`);
  if (P.inside.length && form !== "exact")
    points.push(
      `Kept inside the diagram: Public ${P.inside.join(", ")}. A graphic, an operator or another program outside cannot read or write it there any more.`,
    );
  points.push(...hardToRead(diagram, "Split the script into smaller programs if engineers must follow the diagram."));
  return points;
}

/**
 * What the independent check found: {ok, check: a person must look at it, short: for the table, report: lines for
 * the report}.
 */
function verdictOf(program) {
  if (program.form === "pid") {
    const short = "The PIDA block is close to the script's PID, not identical: see the check in the report.";
    return {
      ok: true,
      check: true,
      short,
      report: ["not made: a PIDA block follows the script's PID closely, it is not equal in every cycle."],
    };
  }
  const r = crossCheck(program);
  if (r.difference) {
    const { cycle, output, script, diagram, inputs } = r.difference;
    const values = Object.entries(inputs).map(([k, v]) => `${k} = ${number(v)}`);
    const short = `The diagram differs from the script in cycle ${cycle}: ${output}, script ${number(script)}, diagram ${number(diagram)}, with ${values.join(", ")}.`;
    return { ok: false, short, report: [] };
  }
  if (r.problem || !r.compared) {
    const why = r.problem || r.unknown;
    return {
      ok: true,
      check: true,
      short: `Not checked by the independent simulators (${why}): test it before use.`,
      report: [`NOT POSSIBLE (${why}).`, "The converter's own check above passed. Test this program before use."],
    };
  }
  const report = [
    `the .aut in the Program Tester's block simulator next to the script in its script simulator, random inputs,`,
    `every output compared in ${count(r.compared)} of ${count(r.cycles)} cycles: IDENTICAL outputs`,
  ];
  let short = `Equal to the script in ${count(r.compared)} cycles.`;
  if (r.unknown) {
    report.push(`The other cycles have no certain value (${r.unknown}).`);
    short += ` ${count(r.cycles - r.compared)} cycles have no certain value (${r.unknown}).`;
  }
  if (r.still.length) {
    report.push(`Never changed during the check, so test these by hand: ${r.still.join(", ")}`);
    short += ` Test by hand, never changed: ${r.still.join(", ")}.`;
  }
  if (r.rounding) {
    const { cycle, output, script, diagram } = r.rounding;
    const seen = `${output} in cycle ${count(cycle)}: script ${number(script)}, diagram ${number(diagram)}`;
    report.push(
      `Compared with all digits. With the 32 bits of a controller a value right at a limit can fall on the other side (${seen}).`,
    );
    short += ` With the rounding of a controller a value right at a limit can differ (${seen}).`;
  }
  if (r.onlyDiagram) {
    report.push(`WARNING: in some of them the script has a value and the diagram has none (${r.onlyDiagram}).`);
    short += " In some of them only the diagram has none.";
  }
  return { ok: true, check: r.still.length > 0 || r.onlyDiagram !== "" || r.rounding !== null, short, report };
}

/** The report of the converter, with the independent check and without what only the desktop tool has. */
const fullReport = (text, lines) =>
  `${text.replace(" See RULEBOOK section 12.", "").replace("opt in with S2FB_PIDA=1", "switch on the PIDA option to use it")}
INDEPENDENT CHECK: ${lines.join("\n  ")}
LOAD CHECK: the .aut was not loaded in the Menta editor. Step 4 of "HOW TO LOAD IN EBO" (File > Save) is that check.
`;

/**
 * @param {{name: string, bytes: Uint8Array}[]} files
 * @param {{pida?: boolean, onProgress?: Function, change?: (program: object) => object}} [options] change: for the tests
 *   A .txt can also be a list of blocks and wires, see `listRow`. Files that hold diagrams (.aut, exports) give those as they are. Backups: see `backupRows`.
 * @returns {Promise<{name: string, file: string, path?: string, status: "Converted"|"Made"|"Copied"|"Check"|"Failed"|"Refused"|"Function", form: string,
 *   details: string, files: {name: string, text: string, bytes?: Uint8Array}[]}[]>} plain data, so a worker can send it
 */
export async function convertAll(files, { change = (p) => p, ...options } = {}) {
  const diagrams = [];
  const scripts = [];
  const lists = [];
  const unreadable = [];
  for (const f of files)
    try {
      const text = /\.txt$/i.test(f.name) ? textOf(f.bytes) : "";
      if (isBlockList(text)) {
        lists.push({ name: f.name, text });
        continue;
      }
      const found = await diagramsIn(f);
      diagrams.push(...found.programs);
      if (found.scripts) scripts.push(f);
    } catch (e) {
      unreadable.push({ file: f.name, error: `cannot read file: ${e.message}` });
    }
  const { programs, functions, problems } = await convertFiles(scripts, options);
  const rows = programs.map((p) => {
    const row = { name: p.name, file: p.info.source, status: "Failed", form: "", details: "", files: [] };
    if (p.error) return { ...row, status: p.refused ? "Refused" : "Failed", details: p.error.replace(/^line 0: /, "") };
    const { ok, check, short, report } = verdictOf(change(p));
    const points = pointsToCheck(p);
    if (points.length) report.push("TO CHECK:", ...points);
    const form = FORMS[p.form];
    if (!ok) return { ...row, form, details: short };
    const parts = [
      { name: `${p.fileBase}.aut`, text: p.aut },
      { name: `${p.fileBase}_report.txt`, text: fullReport(p.report, report) },
      { name: `FBP_${p.fileBase}.xml`, text: p.xml },
    ];
    return { ...row, status: check || points.length ? "Check" : "Converted", form, details: [short, ...points].join(" "), files: parts };
  });
  for (const f of functions)
    rows.push({
      name: f.names.join(", "),
      file: f.file,
      status: "Function",
      form: "",
      details: "Built into the programs that call it. It is not a program of its own.",
      files: [],
    });
  for (const f of [...problems, ...unreadable])
    rows.push({ name: f.file, file: f.file, status: "Failed", form: "", details: f.error, files: [] });
  const taken = namesOf(rows);
  const webby = (diagram) => hardToRead(diagram, "Make smaller programs of it if engineers must follow the diagram.");
  for (const f of lists) rows.push(listRow(f, taken, { ...options, webby }));
  return [...rows, ...diagramRows(diagrams, taken)];
}

/** The file names in use, see `diagramRows`. */
export const namesOf = (rows) =>
  new Set(rows.filter((r) => r.files.length).map((r) => r.files[0].name.replace(/\.aut$/, "").toLowerCase()));

/** The diagram as SVG text, styled by the page; `title`: with the program's title in it. */
export function drawingOf(row, { title = false } = {}) {
  const { text } = row.files[0];
  const pages = readSheet(text).pages.map((p) => (title ? p : { ...p, notes: [] }));
  return draw({ name: row.name, pages }).svg;
}

const STYLE = `<style>svg{background:#fff;font:11px "Segoe UI",sans-serif}text{fill:#132019}.pt-note{fill:#56645b;font-size:12px}
.pt-page-title{font-weight:700;font-size:14px}.pt-page{stroke:#d5dcd7}.pt-type{fill:#56645b;font-size:10px}.pt-wire{fill:none;stroke:#7d8b82;stroke-width:1.25}.pt-block rect{fill:#fff;stroke:#7d8b82}</style>`;

/** The diagram as a file of its own. */
const pictureOf = (row) =>
  drawingOf(row, { title: true }).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ').replace(">", `>${STYLE}`);

const cell = (text) => {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** Everything for the zip: the files of each program, the summary, how to load, and the pictures. */
export function downloadFiles(rows, { pictures = false, date = new Date() }) {
  const files = rows.flatMap((r) => r.files);
  if (pictures)
    for (const r of rows.filter((x) => x.files.length && x.drawable !== false))
      files.push({ name: `pictures/${r.files[0].name.replace(/\.aut$/, ".svg")}`, text: pictureOf(r) });
  const two = (n) => String(n).padStart(2, "0");
  const when = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
  const lines = [
    ["Program", "From", "Result", "Form", "Details", "Files", "Converted", "Tool version"],
    ...rows.map((r) => [
      r.name,
      r.path ? `${r.file}: ${r.path}` : r.file,
      r.status,
      r.form,
      r.details,
      r.files.map((f) => f.name).join("; "),
      when,
      APP_VERSION,
    ]),
  ];
  files.push({ name: "summary.csv", text: `\ufeff${lines.map((l) => l.map(cell).join(",")).join("\r\n")}\r\n` });
  if (rows.some((r) => r.files.length)) files.push({ name: "HOW TO LOAD IN EBO.txt", text: HOW_TO });
  return files;
}
