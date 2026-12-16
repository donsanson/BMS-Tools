// Binding Studio use cases: workspace, preview, selection, diff, package, mapping files.
// Ported from 4.0 engine/service.py + the API workspace/token. Everything runs in memory:
// the workspace is immutable and the 4.0 HMAC token becomes a SHA-256 fingerprint of
// (workspace digest, rules, selection), recomputed before every export.

import { sha256Hex } from "../../core/hash.js";
import { decodeXml } from "../../core/xml.js";
import { readExport } from "./reader.js";
import { Project, WARNING_CODES } from "./planner.js";
import { inferLocations } from "./location.js";
import { TOOL_VERSION, absolute, endpointKey, endpointLabel, compareEndpoints, pathText, scopeToDict, scopeFromDict } from "./domain.js";
import { patch } from "./patcher.js";
import { readBackup, isBackupFile } from "./backup.js";
import { generateUnits } from "./generate.js";

export const LIMITS = Object.freeze({ files: 20, workspaceBytes: 128 * 1024 * 1024 });
export const IMPORT_NOTES =
  "Offline XML validation passed. This is not live EBO validation.\n" +
  "Use a backed-up test server/PCT instance first. Ensure all referenced sources exist.\n" +
  "Review EBO import conflicts/merge placement; retain original server-relative hierarchy.\n" +
  "Import upstream Application changes before dependent Modbus Local changes where applicable.\n" +
  "Check binding errors, live values and existing trends; re-export and compare.\n" +
  "This package adds only the selected references; it does not relocate or delete objects.\n";

/**
 * Read a set of files (exports, at most one backup) and place each export in its real folder.
 * Invalid files are reported and left out; an identical file supplied twice is ignored once.
 */
async function readSet(files, { locations, backupEnv, idPrefix }) {
  if (files.length > LIMITS.files) throw new Error(`At most ${LIMITS.files} exports per workspace`);
  const accepted = [];
  const rejected = [];
  const ignored = [];
  const digests = new Set();
  for (const [i, f] of files.entries()) {
    const digest = await sha256Hex(f.bytes);
    if (digests.has(digest)) {
      ignored.push(f.name);
      continue;
    }
    try {
      // Unique id per file (bug fix: 4.0 keyed documents by file name, and two exports
      // with the same name from different folders could be patched into the wrong file).
      const id = `${idPrefix}${i + 1}`;
      if (isBackupFile(f.name, f.bytes)) {
        if (!backupEnv) throw new Error("Reading a backup needs the backup libraries (not loaded)");
        if (accepted.some((x) => x.doc.readOnly)) throw new Error("Only one server backup per workspace");
        const doc = await readBackup(f.bytes, { id, name: f.name, digest }, backupEnv);
        digests.add(digest);
        accepted.push({ ...f, digest, doc, located: "whole server (backup, read-only)" });
        continue;
      }
      const explicit = locations[f.name] ? absolute(locations[f.name]) : null;
      const doc = readExport(f.bytes, { id, name: f.name, digest, location: explicit });
      digests.add(digest);
      accepted.push({ ...f, digest, doc, located: explicit ? "set by you" : "server root" });
    } catch (e) {
      rejected.push({ name: f.name, message: e.message });
    }
  }
  const place = (found) => {
    for (const [id, { location, how }] of found) {
      const f = accepted.find((x) => x.doc.id === id);
      f.doc = readExport(f.bytes, { id, name: f.name, digest: f.digest, location });
      f.located = `inferred: ${how}`;
    }
    return found.size;
  };
  // Same-object evidence first, pass by pass (a placed export becomes evidence), then references.
  for (
    let pass = 0;
    pass < accepted.length &&
    place(
      inferLocations(
        accepted.map((f) => f.doc),
        { twinsOnly: true },
      ),
    );
    pass++
  );
  place(inferLocations(accepted.map((f) => f.doc)));
  const documents = accepted.map((f) => f.doc);
  let error = null;
  const backup = documents.find((d) => d.readOnly);
  const foreign = backup && documents.find((d) => !d.readOnly && pathText(d.server) !== pathText(backup.server));
  if (foreign) error = `${foreign.name} is from server ${pathText(foreign.server)}, the backup is ${pathText(backup.server)}`;
  return { accepted, rejected, ignored, documents, error };
}

/**
 * Build an immutable workspace from files. Each export's real parent folder is inferred (see
 * location.js) unless given in `locations`. A server backup (.xbk, unit 12) is read whole and never
 * written; at most one per set, and its server must be the exports' server.
 * A reference system (unit 13): a bound backup or exports of a similar system, read into its own
 * project; rules can bind like it; it is never written.
 * @param {{name: string, bytes: Uint8Array}[]} files
 * @param {{locations?: Record<string, string>, backupEnv?: object, referenceFiles?: {name: string, bytes: Uint8Array}[]}} [options]
 *   locations: file name -> "/Server/Folder" overrides; backupEnv = { SQL, JSZip, gunzip } for reading backups
 * @returns {Promise<object>} { digest, files, documents, rejected, ignored, project, error, reference }
 */
export async function createWorkspace(files, { locations = {}, backupEnv = null, referenceFiles = [] } = {}) {
  const all = [...files, ...referenceFiles];
  if (all.reduce((n, f) => n + f.bytes.length, 0) > LIMITS.workspaceBytes) throw new Error("Exports exceed 128 MB in total");
  const main = await readSet(files, { locations, backupEnv, idPrefix: "doc" });
  let reference = null;
  if (referenceFiles.length) {
    const ref = await readSet(referenceFiles, { locations, backupEnv, idPrefix: "ref" });
    let project = null;
    let error = ref.error;
    try {
      if (ref.documents.length && !error) project = new Project(ref.documents);
    } catch (e) {
      error = e.message;
    }
    reference = Object.freeze({
      files: ref.accepted,
      documents: ref.documents,
      rejected: ref.rejected,
      ignored: ref.ignored,
      project,
      error,
    });
  }
  let project = null;
  let error = main.error;
  try {
    if (main.documents.length && !error) project = new Project(main.documents, { reference: reference?.project });
  } catch (e) {
    error = e.message;
  }
  // The location is part of the identity: it changes paths and the references written.
  const identity = (f, tag = "") => `${tag}${f.digest} ${pathText(f.doc.location)}`;
  const digest = await sha256Hex(
    [...main.accepted.map((f) => identity(f)), ...(reference?.files || []).map((f) => identity(f, "reference "))].join("\n"),
  );
  return Object.freeze({
    digest,
    files: main.accepted,
    documents: main.documents,
    rejected: main.rejected,
    ignored: main.ignored,
    project,
    error,
    reference,
  });
}

/** The project of a workspace, with its reference system (unit 13). */
export const projectOf = (ws) => new Project(ws.documents, { reference: ws.reference?.project || null });

/** Plan the rules and report the existing graph's issues. */
export function preview(ws, scopes) {
  const project = projectOf(ws);
  return { decisions: project.plan(scopes), issues: project.validate() };
}

export const issueSummary = (issues) => ({
  blockers: issues.filter((i) => !WARNING_CODES.has(i.code)).length,
  warnings: issues.filter((i) => WARNING_CODES.has(i.code)).length,
});
export const needsAcknowledgement = (issues) => issues.some((i) => WARNING_CODES.has(i.code));

/**
 * Render the selected proposals into patched copies. Re-plans from the bytes, so a decision
 * passed in from the screen can never authorize a write.
 * @param {string[]} selected endpoint keys
 * @returns {{outputs: {file: object, patched: object}[], edges: object[]}}
 */
export function renderSelection(ws, scopes, selected) {
  const project = projectOf(ws);
  const decisions = project.plan(scopes);
  if (project.validate().some((i) => !WARNING_CODES.has(i.code))) throw new Error("Existing graph has blocking validation findings");
  const available = new Map(decisions.filter((d) => d.status === "proposed").map((d) => [endpointKey(d.destination), d.binding]));
  const keys = [...new Set(selected)];
  if (!keys.length || keys.some((k) => !available.has(k))) throw new Error("Select one or more current valid proposals");
  const edges = keys.map((k) => available.get(k)).sort((a, b) => compareEndpoints(a.destination, b.destination));
  for (const edge of edges) {
    const sourceType = project.object(edge.source.path).type;
    const destinationType = project.object(edge.destination.path).type;
    if (
      sourceType.startsWith("server.point.") &&
      (destinationType === "modbus.point.AnalogValue" || destinationType === "modbus.point.BinaryValue")
    ) {
      const upstream = [
        ...(project.incoming.get(endpointKey(edge.source)) || []),
        ...edges.filter((e) => endpointKey(e.destination) === endpointKey(edge.source)),
      ];
      if (upstream.length !== 1) throw new Error("Select the upstream proposal required by this publishing binding");
    }
    if (project.reaches(edge.destination, edge.source, edges)) throw new Error("Selected bindings introduce a cycle");
  }
  const outputs = [];
  for (const file of ws.files) {
    const changes = edges.filter((e) => project.object(e.destination.path).document === file.doc.id);
    if (changes.length) outputs.push({ file, patched: patch(file.bytes, file.doc, changes) });
  }
  return { outputs, edges };
}

const stem = (name) => name.replace(/\.[^.]*$/, "");
export const boundFileName = (n, name) => `${String(n).padStart(2, "0")}_${stem(name)}_bound.xml`;

/** Unified diff of one patched file, built from the insertion offsets (3 lines of context). */
export function unifiedDiff(fromName, toName, patched, context = 3) {
  const { original, edits } = patched;
  const lineStarts = [0];
  for (let i = original.indexOf("\n"); i !== -1; i = original.indexOf("\n", i + 1)) lineStarts.push(i + 1);
  const lineOf = (offset) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const lines = original.split("\n");
  const lineEnd = (i) => (i + 1 < lineStarts.length ? lineStarts[i + 1] - 1 : original.length);
  const clean = (l) => l.replace(/\r$/, "");
  // A "unit" is the set of original lines touched by edits; edits sharing a line form one unit.
  const units = [];
  for (const e of edits) {
    const first = lineOf(e.start);
    const last = lineOf(Math.max(e.start, e.end - 1));
    const u = units[units.length - 1];
    if (u && first <= u.last) {
      u.last = Math.max(u.last, last);
      u.edits.push(e);
    } else units.push({ first, last, edits: [e] });
  }
  for (const u of units) {
    let text = "";
    let at = lineStarts[u.first];
    for (const e of u.edits) {
      text += original.slice(at, e.start) + e.insert;
      at = e.end;
    }
    u.newLines = (text + original.slice(at, lineEnd(u.last))).split("\n");
  }
  // Units closer than 2 × context lines share one hunk; only their own lines are -/+.
  const hunks = [];
  for (const u of units) {
    const h = hunks[hunks.length - 1];
    if (h && u.first - h.units[h.units.length - 1].last <= 2 * context) h.units.push(u);
    else hunks.push({ units: [u] });
  }
  const out = [`--- ${fromName}`, `+++ ${toName}`];
  let shift = 0;
  for (const h of hunks) {
    const a = Math.max(0, h.units[0].first - context);
    const b = Math.min(lines.length - 1, h.units[h.units.length - 1].last + context);
    const body = [];
    let added = 0;
    let i = a;
    for (const u of h.units) {
      for (; i < u.first; i++) body.push(" " + clean(lines[i]));
      for (; i <= u.last; i++) body.push("-" + clean(lines[i]));
      for (const l of u.newLines) body.push("+" + clean(l));
      added += u.newLines.length - (u.last - u.first + 1);
    }
    for (; i <= b; i++) body.push(" " + clean(lines[i]));
    out.push(`@@ -${a + 1},${b - a + 1} +${a + 1 + shift},${b - a + 1 + added} @@`, ...body);
    shift += added;
  }
  return out.join("\n") + "\n";
}

/** Diff of every patched file for the current selection. */
export function diffSelection(ws, scopes, selected) {
  const { outputs, edges } = renderSelection(ws, scopes, selected);
  const diff = outputs.map((o, i) => unifiedDiff(o.file.name, boundFileName(i + 1, o.file.name), o.patched)).join("\n");
  return { diff, count: edges.length };
}

/** Fingerprint of exactly these files, rules and selection (the 4.0 validation token). */
export async function fingerprint(ws, scopes, selected) {
  return sha256Hex(JSON.stringify([ws.digest, scopes.map(scopeToDict), [...new Set(selected)].sort()]));
}

const bindingDict = (e) => ({
  source: { path: pathText(e.source.path), property: e.source.property },
  destination: { path: pathText(e.destination.path), property: e.destination.property },
  reference: e.reference,
  attributes: Object.fromEntries(e.attributes),
});

/**
 * Build the reviewed package as ZIP bytes. Same gates as 4.0 build_package_zip, plus the
 * validation fingerprint: the ZIP is only built for exactly what was validated.
 * @returns {Promise<{bytes: Uint8Array, fileName: string}>}
 */
export async function buildPackage(ws, scopes, selected, { token, acknowledge = false, user = "", JSZip, now = new Date() }) {
  if (token !== (await fingerprint(ws, scopes, selected)))
    throw new Error("Files, rules or selection changed since validation; validate again");
  const { decisions, issues } = preview(ws, scopes);
  if (needsAcknowledgement(issues) && !acknowledge)
    throw new Error("Acknowledge compatibility and external dependency warnings before exporting");
  const { outputs, edges } = renderSelection(ws, scopes, selected);
  const files = new Map();
  const artifacts = [];
  for (const [i, o] of outputs.entries()) {
    const name = boundFileName(i + 1, o.file.name);
    decodeXml(o.patched.bytes); // the bytes we ship must decode with the same strict reader
    files.set(name, o.patched.bytes);
    artifacts.push({ file: name, source: o.file.name, sha256: await sha256Hex(o.patched.bytes) });
  }
  const manifest = {
    tool_version: TOOL_VERSION,
    profile: "ObjectSet property-reference schema",
    status: "offline_validated_requires_workstation_acceptance",
    created_utc: now.toISOString().replace(/\.\d+Z$/, "Z"),
    created_by: user,
    inputs: ws.files.map((f) => ({ file: f.name, sha256: f.digest })),
    outputs: artifacts,
    selected_bindings: edges.map(bindingDict),
    scopes: scopes.map(scopeToDict),
    issues: issues.map((i) => ({ code: i.code, path: pathText(i.path) })),
    decisions: decisions.map((d) => ({
      destination: endpointLabel(d.destination),
      status: d.status,
      reason: d.reason,
      binding: d.binding ? bindingDict(d.binding) : null,
    })),
    external_dependencies_acknowledged: acknowledge,
  };
  const enc = (s) => new TextEncoder().encode(s);
  files.set("manifest.json", enc(JSON.stringify(manifest, null, 2)));
  files.set("changes.diff", enc(outputs.map((o, i) => unifiedDiff(o.file.name, boundFileName(i + 1, o.file.name), o.patched)).join("\n")));
  files.set("IMPORT_NOTES.txt", enc(IMPORT_NOTES));
  files.set("COMPLETE", enc("Offline package complete\n"));
  const zip = new JSZip();
  for (const [name, data] of files) zip.file(name, data, { date: now });
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  // Verify what we return, not what we meant.
  const check = await JSZip.loadAsync(bytes);
  for (const [name, data] of files) {
    const back = await check.file(name)?.async("uint8array");
    if (!back || back.length !== data.length || back.some((b, i) => b !== data[i])) throw new Error("Package verification failed");
  }
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  return { bytes, fileName: `EBO-binding-package-${stamp}.zip` };
}

/**
 * Generate equipment units from a template unit's export (unit 12) as a ZIP: one "<unit>.xml" per
 * unit (import each into the template's parent folder), manifest.json and IMPORT_NOTES.txt.
 * @param {string} templateName file name of the template export in the workspace
 * @param {string[]} unitNames new unit folder names
 */
export async function generatePackage(ws, templateName, unitNames, { JSZip, tagMap = [], user = "", now = new Date() }) {
  const file = ws.files.find((f) => f.name === templateName);
  if (!file || file.doc.readOnly) throw new Error("Choose an XML export of one unit folder as the template");
  if (!ws.project) throw new Error(ws.error || "No project");
  const names = [...new Set(unitNames.map((n) => n.trim()).filter(Boolean))];
  if (!names.length) throw new Error("Name at least one new unit");
  const units = generateUnits(file.bytes, file.doc, names, ws.project, { tagMap });
  const files = new Map();
  const outputs = [];
  for (const u of units) {
    const name = `${u.name.replace(/[\\/:*?"<>|]/g, "_")}.xml`;
    files.set(name, u.bytes);
    outputs.push({
      file: name,
      unit: pathText(u.unit),
      import_into: pathText(u.unit.slice(0, -1)),
      sha256: await sha256Hex(u.bytes),
      references: u.references,
      retargeted: u.retargeted,
      shared: u.shared,
      left_out: u.dropped.map((d) => ({ object: pathText(d.path), property: d.property, missing_target: pathText(d.target) })),
    });
  }
  const manifest = {
    tool_version: TOOL_VERSION,
    workflow: "generate_equipment",
    status: "offline_validated_requires_workstation_acceptance",
    created_utc: now.toISOString().replace(/\.\d+Z$/, "Z"),
    created_by: user,
    template: { file: file.name, sha256: file.digest, unit: pathText(file.doc.roots[0]) },
    outputs,
  };
  const enc = (s) => new TextEncoder().encode(s);
  files.set("manifest.json", enc(JSON.stringify(manifest, null, 2)));
  files.set(
    "IMPORT_NOTES.txt",
    enc(
      "Each XML file creates one new unit: a copy of the template unit with its equipment tag swapped in\n" +
        "names, descriptions, values and references. Import each file into the folder named in manifest.json\n" +
        "(import_into) on a backed-up test server first. References whose target did not exist are left out\n" +
        "and listed per unit (left_out): bind them, or add the missing objects and replicate. Check the new\n" +
        "unit's graphic, alarms and trends live before deployment.\n",
    ),
  );
  const zip = new JSZip();
  for (const [name, data] of files) zip.file(name, data, { date: now });
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const check = await JSZip.loadAsync(bytes);
  for (const [name, data] of files) {
    const back = await check.file(name)?.async("uint8array");
    if (!back || back.length !== data.length || back.some((b, i) => b !== data[i])) throw new Error("Package verification failed");
  }
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  return { bytes, fileName: `EBO-generated-units-${stamp}.zip`, units: outputs };
}

/** Rules -> mapping file text (4.0 form). */
export const mappingToJson = (scopes) => JSON.stringify(scopes.map(scopeToDict), null, 2) + "\n";

/** Mapping file text (3.0 or 4.0 form) -> rules. */
export function mappingFromJson(text) {
  let raw;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("The mapping file is not valid JSON");
  }
  if (!Array.isArray(raw)) throw new Error("A mapping file is a JSON list of rules");
  return raw.map(scopeFromDict);
}

/**
 * Decision rows for the review table: everything the engineer needs to judge one destination.
 * @returns {{key: string, status: string, reason: string, destination: object, source: object|null, reference: string, attributes: object, existing: object[], consumers: number}[]}
 */
export function decisionRows(project, decisions) {
  const describe = (e) => {
    const obj = project.object(e.path);
    return { path: e.path, property: e.property, type: obj?.type || "", description: obj?.description || "" };
  };
  return decisions.map((d) => {
    const existing = (project.incoming.get(endpointKey(d.destination)) || []).map((b) => ({
      path: b.source.path,
      property: b.source.property,
      reference: b.reference,
    }));
    return {
      key: endpointKey(d.destination),
      status: d.status,
      reason: d.reason,
      destination: describe(d.destination),
      source: d.binding ? describe(d.binding.source) : null,
      reference: d.binding?.reference || "",
      attributes: d.binding ? Object.fromEntries(d.binding.attributes) : {},
      existing,
      consumers: d.binding ? (project.outgoing.get(endpointKey(d.binding.source)) || []).length : 0,
      rule: d.rule,
      label: d.label,
      match: d.match || null,
      // A candidate with its own property (program output, copied binding) is chosen as "/path#Property".
      candidates: (d.candidates || []).map((c) => ({ ...c, path: pathText(c.path) + (c.property ? `#${c.property}` : "") })),
    };
  });
}

/**
 * A proposal certain enough to select without asking (unit 13, "Bind automatically"): the same name
 * (exact, ignoring case/separators, or the rule's prefix/suffix), the same object of a replicated or
 * reference unit at its own path, or your explicit choice. Not certain, so left for review: similar
 * names, objects found by name in another folder, the same element of a copied slot, and a task
 * chosen because most programs use it.
 */
export function isCertain(row, scopes) {
  if (row.status !== "proposed") return false;
  if (scopes[row.rule]?.scenario === "program_task") return false;
  return !row.match || row.match.score >= 0.95;
}

/** Containers for the rule pickers: every object that holds other objects. */
/** Graphics and programs (objects with bindable slots), for the copy workflow's pickers. */
export function bindableObjects(project) {
  return [...project.objects.values()]
    .filter((o) => project.types.get(o.type)?.slots.some((s) => s.kind === "PropertyReference" || s.variableReference === "Application"))
    .map((o) => pathText(o.path))
    .sort();
}

export function containers(project) {
  const parents = new Set();
  for (const obj of project.objects.values()) if (obj.path.length > 1) parents.add(pathText(obj.path.slice(0, -1)));
  return [...parents]
    .filter((p) => project.objects.has(p))
    .sort()
    .map((p) => ({ path: p, type: project.objects.get(p).type, isDevice: project.objects.get(p).type === "modbus.network.TCPDevice" }));
}
