// The Script and Function Block programs of a backup, ready to be tested.
import { readDiagram, readNotes } from "./diagram.js";
import { parseScript } from "./script-parser.js";

/** Blocks whose value is On or Off. */
const DIGITAL = ["BI", "BO", "PVB"];
const DIGITAL_POINT = /digital|\.BV$/i;
const ROLE = { BI: "inputs", RI: "inputs", BO: "outputs", RO: "outputs", PVB: "settings", PVR: "settings", PVI: "settings" };

/**
 * @param {object} snapshot from `loadSnapshot`
 * @returns {Array<{path: string, name: string, kind: string, cycle: number|null, problem: string,
 *   inputs: object[], outputs: object[], settings: object[], values: Map, diagram: Map|null, code: string|null}>}
 *   `cycle` in seconds (period of its task), null when the backup does not say;
 *   inputs, outputs, settings = [{name, saved, forced, point, digital}], null = no value, `point` = path it is bound to;
 *   `from` = "program", or "points" when the backup holds no program inputs (see below);
 *   Function Block programs also have notes (the texts in the diagram);
 *   scripts also have flowType (0 Looping, 1 FallThru), isFunction and functions (name → code);
 *   `problem` = why the program cannot be read ("" when it can)
 */
export function readPrograms(snapshot) {
  const tasks = new Map(snapshot.bindings.filter((b) => b.property === "Task").map((b) => [b.subject, b.target]));
  const bound = new Map(snapshot.bindings.filter((b) => !b.disabled).map((b) => [`${b.subject}\n${b.property.toLowerCase()}`, b]));
  // An output is usually bound at the other end: the point reads the program.
  const readers = new Map();
  for (const b of snapshot.bindings) {
    if (b.disabled || !b.targetProperty) continue;
    const key = `${b.target}\n${b.targetProperty.toLowerCase()}`;
    readers.set(key, [...(readers.get(key) || []), { path: b.subject, property: b.property, external: false }]);
  }
  /** The points an input, output or setting is bound to. */
  const pointsOf = (path, name) => {
    const key = `${path}\n${name.toLowerCase()}`;
    const b = bound.get(key);
    return b ? [{ path: b.target, property: b.targetProperty, external: b.external }] : readers.get(key) || [];
  };
  const programs = [];
  for (const [id, content] of snapshot.content) {
    const o = snapshot.byId.get(id);
    if (content.kind === "Graphic" || o.path.startsWith("/System/")) continue;
    const p = {
      path: o.path,
      name: o.name,
      kind: content.kind,
      cycle: null,
      problem: "",
      from: "program",
      inputs: [],
      outputs: [],
      settings: [],
    };
    Object.assign(p, { values: savedValues(snapshot, o), diagram: null, code: content.text ?? null });
    const task = snapshot.objects.get(tasks.get(o.path));
    const period = task && number(snapshot.effective(task, "Period").value);
    if (period) p.cycle = period / 1000;

    const seen = new Set();
    const add = (role, name, digital) => {
      if (!role || !name || seen.has(name.toLowerCase())) return;
      seen.add(name.toLowerCase());
      const key = name.toLowerCase();
      if (!p.values.has(key)) p.values.set(key, { saved: null, forced: null });
      const points = pointsOf(p.path, name);
      p[role].push(
        Object.assign(p.values.get(key), {
          name,
          point: points.map((x) => (x.property ? `${x.path}/${x.property}` : x.path)).join(", "),
          digital: digital ?? DIGITAL_POINT.test(snapshot.objects.get(points[0]?.path)?.type || ""),
        }),
      );
    };
    try {
      if (content.kind === "Function Block") {
        if (!content.files.AutFile) throw new Error("The backup holds no diagram for this program.");
        const text = new TextDecoder("latin1").decode(content.files.AutFile);
        p.diagram = readDiagram(text);
        p.notes = readNotes(text);
        for (const b of p.diagram.values()) add(ROLE[b.type], b.name, DIGITAL.includes(b.type));
      } else {
        if (p.code === null) throw new Error("The backup holds no code for this program.");
        const script = parseScript(p.code);
        for (const { role, name } of script.declared) if (role !== "local") add(role, name);
        p.isFunction = script.args.length > 0;
        p.flowType = number(snapshot.effective(o, "FlowType").value) ?? 0;
        p.functions = new Map();
        for (const f of script.functions) {
          const target = snapshot.objects.get(bound.get(`${p.path}\n${f.toLowerCase()}`)?.target);
          const text = snapshot.content.get(target?.id)?.text;
          if (text != null) p.functions.set(f.toLowerCase(), text);
        }
      }
    } catch (e) {
      p.problem = e.message;
    }
    programs.push(p);
  }
  // Scripts hold no values of their own, and a server that was upgraded but did
  // not run yet saves every program input as 0. That is no reading: take the
  // value of the bound points instead.
  const unread = programs.flatMap((p) => p.inputs).every((i) => !i.saved);
  for (const p of programs)
    if (unread || p.kind === "Script") {
      p.from = "points";
      for (const i of p.kind === "Script" ? [...p.inputs, ...p.outputs, ...p.settings] : p.inputs) {
        const [at] = pointsOf(p.path, i.name);
        const point = at && !at.external && snapshot.objects.get(at.path);
        i.saved = point ? number(snapshot.effective(point, at.property || "Value").value) : null;
      }
    }
  return programs.sort((a, b) => a.path.localeCompare(b.path));
}

/** Names are not case sensitive in a program: keys are in lower case. */
function savedValues(snapshot, o) {
  const values = new Map();
  const at = (name) => {
    const key = name.toLowerCase();
    if (!values.has(key)) values.set(key, { saved: null, forced: null });
    return values.get(key);
  };
  for (const name of snapshot.propNames(o)) {
    const value = number(snapshot.effective(o, name).value);
    if (name.endsWith(" [Forced]")) at(name.slice(0, -9)).forced = value;
    else at(name).saved = value;
  }
  return values;
}

function number(v) {
  if (typeof v === "boolean") return Number(v);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
