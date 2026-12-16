// Generate equipment units from a template unit's export (unit 12).
//
// Input: a Special export of ONE unit folder (e.g. "FCU 1-A-01", with its graphic, programs,
// alarms, trend logs and variables, and their references). Output per new unit: the same export
// in which the equipment tag is swapped in every object name, description and plain value, and
// every reference is re-targeted: inside the unit -> the new unit's object; outside, carrying the
// tag -> the new unit's object (must exist in the workspace, else the reference is left out and
// listed); outside without the tag -> unchanged (shared: tasks, schedules, plant values).
// <Types> and every other byte are copied unchanged. Audited before it is returned.

import { decodeXml, parseXml, elements, attr, signature } from "../../core/xml.js";
import { readExportText } from "./reader.js";
import { isUnder, pathKey, pathText, relative, resolve, samePath } from "./domain.js";
import { deriveTag, runs, tagSwapper, unitSwapper } from "./equipment.js";

const escapeAttr = (value, quote) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "&#10;")
    .replace(/\r/g, "&#13;")
    .replace(/\t/g, "&#9;")
    .replace(quote === '"' ? /"/g : /'/g, quote === '"' ? "&quot;" : "&apos;");

/** Replace attribute values inside one opening tag, keeping everything else (order, spacing, quotes). */
function rewriteTag(tag, changes) {
  let out = tag;
  for (const [name, value] of changes) {
    const re = new RegExp(`(\\s${name}\\s*=\\s*)(["'])((?:(?!\\2)[\\s\\S])*)\\2`);
    const m = re.exec(out);
    if (!m) throw new Error(`Attribute ${name} not found in ${tag.slice(0, 60)}`);
    out = out.slice(0, m.index) + m[1] + m[2] + escapeAttr(value, m[2]) + m[2] + out.slice(m.index + m[0].length);
  }
  return out;
}

/** The new unit's path for a path inside the template unit. */
const inNewUnit = (path, template, unitPath, swapper) => [...unitPath, ...path.slice(template.length).map((t) => swapper.swap(t))];

/**
 * @param {string} text template export text (UTF-8, Special, one root folder = the template unit)
 * @param {object} doc the template export parsed at its real location (reader.js)
 * @param {string} unitName new unit folder name, e.g. "FCU 1-A-02"
 * @param {import("./planner.js").Project} project the workspace (to check outside targets exist)
 * @param {{tagMap?: [string, string][]}} [options]
 * @returns {{text: string, unit: string[], references: number, dropped: {path: string[], property: string, target: string[]}[], retargeted: number, shared: number}}
 */
export function generateUnit(text, doc, unitName, project, { tagMap = [] } = {}) {
  if (doc.exportMode !== "Special") throw new Error("Generate: the template must be a Special export (with its references)");
  if (doc.roots.length !== 1) throw new Error("Generate: export exactly one unit folder as the template");
  const template = doc.roots[0];
  const swapper = unitSwapper(template.at(-1), unitName, tagMap);
  if (!swapper) throw new Error(`Generate: "${template.at(-1)}" and "${unitName}" do not differ by one equipment tag; add a tag map`);
  const unitPath = [...template.slice(0, -1), unitName];
  if (project.object(unitPath)) throw new Error(`Generate: ${pathText(unitPath)} already exists; replicate its bindings instead`);
  const server = doc.server;
  const root = parseXml(text);
  const exported = elements(root, "ExportedObjects")[0];

  const edits = []; // { start, end, insert }
  const dropped = [];
  let references = 0;
  let retargeted = 0;
  let shared = 0;
  const walk = (node, oldPath) => {
    for (const oi of elements(node, "OI")) {
      const path = [...oldPath, attr(oi, "NAME")];
      const newPath = inNewUnit(path, template, unitPath, swapper);
      const changes = [];
      for (const name of ["NAME", "DESCR"]) {
        const v = attr(oi, name);
        if (v !== null && swapper.swap(v) !== v) changes.push([name, swapper.swap(v)]);
      }
      if (changes.length) edits.push({ start: oi.start, end: oi.openEnd, insert: rewriteTag(text.slice(oi.start, oi.openEnd), changes) });
      for (const pi of elements(oi, "PI")) {
        const value = attr(pi, "Value");
        const refs = elements(pi, "Reference");
        const piChanges = value !== null && swapper.swap(value) !== value ? [["Value", swapper.swap(value)]] : [];
        if (piChanges.length)
          edits.push({ start: pi.start, end: pi.openEnd, insert: rewriteTag(text.slice(pi.start, pi.openEnd), piChanges) });
        const keep = [];
        for (const ref of refs) {
          const object = attr(ref, "Object", "");
          let target;
          try {
            target = resolve(path, object, server);
          } catch {
            keep.push(ref); // unresolved in the template too: copied as it is
            continue;
          }
          let newTarget;
          if (isUnder(target, template)) newTarget = inNewUnit(target, template, unitPath, swapper);
          else {
            const swapped = isUnder(target, server) ? [...server, ...target.slice(server.length).map((t) => swapper.swap(t))] : target;
            if (samePath(swapped, target)) {
              newTarget = target;
              shared++;
            } else if (project.counterpart(target, swapped, server)) newTarget = project.counterpart(target, swapped, server).path;
            else {
              dropped.push({ path: newPath, property: attr(pi, "Name"), target: swapped });
              edits.push({ start: ref.start, end: ref.end, insert: "" });
              continue;
            }
          }
          keep.push(ref);
          references++;
          const style = object.startsWith("~/") ? "server" : object.startsWith("/") ? "absolute" : "relative";
          const newObject =
            style === "relative"
              ? relative(newPath, newTarget)
              : style === "absolute"
                ? pathText(newTarget)
                : "~/" + newTarget.slice(server.length).join("/");
          if (!samePath(resolve(newPath, newObject, server), newTarget))
            throw new Error("Generated reference failed independent resolution");
          const property = attr(ref, "Property");
          const refChanges = [];
          if (newObject !== object) refChanges.push(["Object", newObject]);
          if (property !== null && swapper.swap(property) !== property) refChanges.push(["Property", swapper.swap(property)]);
          if (!samePath(newTarget, target) && !isUnder(target, template)) retargeted++;
          if (refChanges.length)
            edits.push({ start: ref.start, end: ref.openEnd, insert: rewriteTag(text.slice(ref.start, ref.openEnd), refChanges) });
        }
        // A property whose only reference was left out (and that holds no value) is left out too.
        const onlyRefs = pi.children.every((c) => (c.type === "text" && !c.value.trim()) || refs.includes(c));
        if (refs.length && !keep.length && value === null && onlyRefs) {
          for (let i = edits.length - 1; i >= 0; i--) if (edits[i].start >= pi.start && edits[i].end <= pi.end) edits.splice(i, 1);
          edits.push({ start: pi.start, end: pi.end, insert: "" });
        }
      }
      walk(oi, path);
    }
  };
  walk(exported, doc.location);

  edits.sort((a, b) => a.start - b.start);
  for (let i = 1; i < edits.length; i++) if (edits[i].start < edits[i - 1].end) throw new Error("Generate: overlapping edits");
  let out = "";
  let at = 0;
  for (const e of edits) {
    out += text.slice(at, e.start) + e.insert;
    at = e.end;
  }
  out += text.slice(at);

  // Audit 1: the output reads at the same location; objects are the template's, renamed.
  const generated = readExportText(out, { ...doc, id: `${doc.id}-gen`, name: `${unitName}.xml` });
  const want = new Set(doc.objects.map((o) => pathKey(inNewUnit(o.path, template, unitPath, swapper))));
  if (generated.objects.length !== doc.objects.length || generated.objects.some((o) => !want.has(pathKey(o.path))))
    throw new Error("Generate: the objects are not exactly the template's objects renamed");
  if (JSON.stringify(generated.types) !== JSON.stringify(doc.types)) throw new Error("Generate: types changed");
  if (generated.bindings.length !== references) throw new Error("Generate: unexpected reference count");
  // Audit 2: with names, descriptions, values and references masked (and the left-out references
  // removed from the template), the two documents are the same tree.
  const mask = (rootNode) => {
    const visit = (n) => {
      if (n.tag === undefined) return;
      for (const k of ["NAME", "DESCR", "Value", "Object", "Property"]) if (n.attrs?.has(k)) n.attrs.set(k, "*");
      for (const c of n.children || []) visit(c);
    };
    visit(rootNode);
    return rootNode;
  };
  const before = parseXml(text);
  const removeDropped = (node, oldPath) => {
    for (const oi of elements(node, "OI")) {
      const path = [...oldPath, attr(oi, "NAME")];
      const newPath = inNewUnit(path, template, unitPath, swapper);
      for (const pi of [...elements(oi, "PI")]) {
        const gone = dropped.filter((d) => samePath(d.path, newPath) && d.property === attr(pi, "Name"));
        if (!gone.length) continue;
        for (const ref of [...elements(pi, "Reference")]) {
          let target = null;
          try {
            target = resolve(path, attr(ref, "Object", ""), server);
          } catch {
            continue;
          }
          const swapped = isUnder(target, server) ? [...server, ...target.slice(server.length).map((t) => swapper.swap(t))] : target;
          if (gone.some((d) => samePath(d.target, swapped))) pi.children.splice(pi.children.indexOf(ref), 1);
        }
        const empty = pi.children.every((c) => c.type === "text" && !c.value.trim());
        if (!elements(pi, "Reference").length && attr(pi, "Value") === null && empty) oi.children.splice(oi.children.indexOf(pi), 1);
      }
      removeDropped(oi, path);
    }
  };
  removeDropped(elements(before, "ExportedObjects")[0], doc.location);
  if (signature(mask(before)) !== signature(mask(parseXml(out)))) throw new Error("Generate: unrelated XML content changed");
  return { text: out, unit: unitPath, references, dropped, retargeted, shared };
}

/** Generate several units; bytes keep the template's UTF-8 BOM. */
export function generateUnits(bytes, doc, unitNames, project, options = {}) {
  const decoded = decodeXml(bytes);
  if (decoded.encoding !== "utf-8") throw new Error("Generate supports UTF-8 exports only");
  return unitNames.map((name) => {
    const result = generateUnit(decoded.text, doc, name, project, options);
    const body = new TextEncoder().encode(result.text);
    const out = decoded.bom ? new Uint8Array([0xef, 0xbb, 0xbf, ...body]) : body;
    return { name, ...result, bytes: out };
  });
}

/**
 * New units the template could be generated for: the template reads outside objects in a folder
 * named with its tag ("Gateway/FCU-1-A-01"); each sibling of that folder whose name differs
 * by the tag ("FCU-1-A-02") names a unit ("FCU 1-A-02") that has no folder yet. Offered only when
 * most of the template's tagged outside references have a counterpart for that unit, and never
 * when the difference includes the equipment type word ("AHU-1-A-01").
 * @returns {{name: string, found: number, tagged: number}[]}
 */
export function candidateUnits(doc, project) {
  const template = doc.roots[0];
  const parent = template.slice(0, -1);
  const outside = doc.bindings.map((b) => b.source.path).filter((t) => !isUnder(t, template) && isUnder(t, doc.server));
  const folders = new Map();
  for (const t of outside) for (let i = doc.server.length + 1; i < t.length; i++) folders.set(pathKey(t.slice(0, i)), t.slice(0, i));
  const names = new Set();
  for (const folder of folders.values()) {
    for (const o of project.objects.values()) {
      if (o.path.length !== folder.length || !samePath(o.path.slice(0, -1), folder.slice(0, -1)) || samePath(o.path, folder)) continue;
      const tag = deriveTag(folder.at(-1), o.path.at(-1));
      if (!tag || runs(folder.at(-1)).indexOf(tag.from[0]) === 0) continue; // the type word changed
      const name = tagSwapper(tag).swap(template.at(-1));
      if (name !== template.at(-1) && !project.object([...parent, name])) names.add(name);
    }
  }
  const out = [];
  for (const name of [...names].sort()) {
    const swapper = unitSwapper(template.at(-1), name);
    if (!swapper) continue;
    let tagged = 0;
    let found = 0;
    for (const t of outside) {
      const swapped = [...doc.server, ...t.slice(doc.server.length).map((x) => swapper.swap(x))];
      if (samePath(swapped, t)) continue;
      tagged++;
      if (project.counterpart(t, swapped, doc.server)) found++;
    }
    if (tagged && found * 2 > tagged) out.push({ name, found, tagged });
  }
  return out;
}
