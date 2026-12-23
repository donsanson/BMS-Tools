// Function Block programs that a file already holds as a diagram: .aut files, XML exports and server backups.
// The text of the diagram is copied byte for byte; this tool only reads it to describe and draw it.
import { loadSnapshot } from "../../core/model.js";
import { openBackup } from "../../core/xbk.js";
import { readSheet } from "../program-tester/diagram.js";
import { pointFinder } from "../program-tester/programs.js";
import { claimName } from "./convert.js";
import { textOf, unescape } from "./parse.js";

export const isBackup = (name) => /\.(xbk|zip)$/i.test(name);
/** The editor writes one byte per letter (Windows code page). */
const autTextOf = (bytes) => new TextDecoder("latin1").decode(bytes);

async function gunzip(bytes) {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const ATTRIBUTES = String.raw`(?:[^>"]|"[^"]*")*`;
const attribute = (head, name) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(head)?.[1];

/** The objects of an export with their type and their path in it. */
function objectsOf(xml) {
  const objects = [];
  const path = [];
  const from = Math.max(0, xml.indexOf("<ExportedObjects>"));
  for (const [tag, head] of xml.slice(from).matchAll(new RegExp(`<OI\\b(${ATTRIBUTES})>|</OI>`, "g"))) {
    if (head === undefined) path.pop();
    else {
      const name = unescape(attribute(head, "NAME") ?? "");
      objects.push({ name, type: attribute(head, "TYPE"), path: `/${[...path, name].join("/")}` });
      if (!tag.endsWith("/>")) path.push(name);
    }
  }
  return objects;
}

/**
 * The diagrams in one .aut or .xml file.
 * @param {{name: string, bytes: Uint8Array}} file
 * @returns {Promise<{programs: {name: string, file: string, path: string, bytes: Uint8Array|null, damaged?: boolean}[], scripts: boolean}>}
 *   bytes null = the file names the program without its diagram; scripts: the file is to be read for scripts too
 */
export async function diagramsIn({ name: file, bytes }) {
  if (/^\s*\[Aut\]/.test(autTextOf(bytes.subarray(0, 200))) || /\.aut$/i.test(file))
    return { programs: [{ name: file.replace(/(?<=.)\.[^.]*$/, ""), file, path: "", bytes }], scripts: false };
  const xml = textOf(bytes);
  const programs = [];
  let scripts = !xml.includes("<ObjectSet");
  let objects;
  for (const [, head, body] of xml.matchAll(new RegExp(`<ObjectType\\b(${ATTRIBUTES})>([^]*?)</ObjectType>`, "g"))) {
    const base = attribute(head, "Base");
    if (base?.startsWith("script.")) scripts = true;
    if (base !== "menta.Program") continue;
    objects ??= objectsOf(xml);
    const type = attribute(head, "Name");
    const parameter = /<Parameter\s+Name\s*=\s*"AutFile"[^]*?<\/Parameter>/.exec(body)?.[0] ?? "";
    const data = /<!\[CDATA\[([^]*?)\]\]>/.exec(parameter)?.[1];
    let diagram = null;
    let damaged = false;
    try {
      const packed = data && Uint8Array.from(atob(data.replace(/\s/g, "")), (c) => c.charCodeAt(0));
      if (packed?.length) diagram = await gunzip(packed);
    } catch {
      damaged = true;
    }
    for (const o of objects.filter((x) => x.type === type)) programs.push({ name: o.name, file, path: o.path, bytes: diagram, damaged });
  }
  return { programs, scripts: scripts || !programs.length };
}

/**
 * The Function Block programs of a backup. Needs the libraries of the page, so it does not run in the worker.
 * @returns {Promise<{programs: object[], scripts: number}>} scripts: how many script programs and functions it holds
 */
export async function backupRows(file, bytes, env) {
  const backup = await openBackup(bytes, file, env);
  try {
    const snapshot = await loadSnapshot(backup);
    const { pointsOf } = pointFinder(snapshot);
    const programs = [];
    let scripts = 0;
    for (const [id, content] of snapshot.content) {
      const { name, path } = snapshot.byId.get(id);
      if (path.startsWith("/System/")) continue;
      if (content.kind === "Script") scripts++;
      if (content.kind !== "Function Block") continue;
      const points = (signal) => pointsOf(path, signal).map((p) => (p.property ? `${p.path}/${p.property}` : p.path));
      programs.push({ name, file, path, bytes: content.files.AutFile ?? null, points });
    }
    return { programs: programs.sort((a, b) => a.path.localeCompare(b.path)), scripts };
  } finally {
    backup.close();
  }
}

const SIGNAL = /^#\d+\s+"([^"]+)".*?=\s*(BI|RI|BO|RO|PV[BRI])\s*\((.*)\)\s*$/;
/** The named signals of a diagram, also those inside macro blocks: [{name, type, value}]. */
function signalsOf(text) {
  const found = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = SIGNAL.exec(line);
    if (m && !found.has(m[1].toLowerCase())) found.set(m[1].toLowerCase(), { name: m[1], type: m[2], value: m[3] });
  }
  return [...found.values()];
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `points`: what to look at before use; `remark`: what the picture leaves out. */
function doubts(text) {
  const points = [];
  let drawable = true;
  let remark = "";
  try {
    const macros = readSheet(text).pages.length - 1;
    if (macros) remark = `It has ${plural(macros, "macro block")}, each drawn with its own page below the first one.`;
  } catch (e) {
    drawable = false;
    points.push(`This tool cannot read all of the diagram (${e.message.replace(/\.$/, "")}): look at it in the editor before use.`);
  }
  if (!text.includes("[Fin]")) points.push("The end of the file is missing: get it again from its source.");
  else if (!/^:\d+\s*$/m.test(text)) points.push("It has no checksum line yet: File > Save in the editor adds it.");
  return { points, remark, drawable };
}

/** Name, how it is used and where it is bound. */
const signalLine = ({ type, name, value }, points) => {
  const bound = points?.(name) ?? [];
  const setting = type.startsWith("PV") ? ` = ${value}` : "";
  const arrow = type.endsWith("O") ? "->" : "<-";
  return `  ${type}  ${`${name}${setting}`.padEnd(22)}${bound.length ? ` ${arrow} ${bound.join(", ")}` : ""}`.trimEnd();
};

/**
 * @param {object[]} programs from `diagramsIn` and `backupRows`
 * @param {Set<string>} taken file names that are in use (lower case, without ending); the new ones are added
 * @returns {object[]} rows as `convertAll` gives them, with `path` and `drawable`
 */
export function diagramRows(programs, taken) {
  return programs.map(({ name, file, path, bytes, damaged, points }) => {
    const row = { name, file, path, status: "Failed", form: "", details: "The file holds no diagram for this program.", files: [] };
    if (damaged) return { ...row, details: "The diagram of this program is damaged in the file: export it again." };
    if (!bytes) return row;
    const text = autTextOf(bytes);
    if (!text.includes("[Aut]")) return { ...row, details: "The diagram of this program is damaged or is no Function Block diagram." };
    const signals = signalsOf(text);
    const group = (end) => signals.filter((s) => s.type.endsWith(end) && !s.type.startsWith("PV"));
    const [inputs, outputs, settings] = [group("I"), group("O"), signals.filter((s) => s.type.startsWith("PV"))];
    const check = doubts(text);
    const summary = `The same diagram as in the file: ${plural(inputs.length, "input")}, ${plural(outputs.length, "output")}.`;
    const base = claimName(name, taken);
    const list = (title, some) => [title, ...(some.length ? some.map((s) => signalLine(s, points)) : ["  none"])];
    const report = [
      `function block report - ${name}`,
      "=".repeat(60),
      `source : ${file}${path ? `, ${path}` : ""}`,
      "diagram: copied from the source without a change",
      ...(check.remark ? [`picture: ${check.remark}`] : []),
      "",
      ...list(points ? "INPUTS (with their binding in the backup):" : "INPUTS (bind manually in EBO):", inputs),
      ...list(points ? "OUTPUTS (with their binding in the backup):" : "OUTPUTS (bind manually in EBO):", outputs),
      ...list("SETTINGS:", settings),
      ...(check.points.length ? ["", "TO CHECK:", ...check.points.map((p) => `  ${p}`)] : []),
      "",
    ].join("\n");
    return {
      ...row,
      status: check.points.length ? "Check" : "Copied",
      form: "diagram, unchanged",
      details: [summary, check.remark, ...check.points].filter(Boolean).join(" "),
      drawable: check.drawable,
      files: [
        { name: `${base}.aut`, text, bytes },
        { name: `${base}_report.txt`, text: report },
      ],
    };
  });
}
