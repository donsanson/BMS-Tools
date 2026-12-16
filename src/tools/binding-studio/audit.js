// Validation of every binding in the supplied exports (read-only).
// Ported from 4.0 engine/audit.py. RULES is the single source of truth for the
// engine, the screen, the CSV and the docs.
//
// Severity: blocker = XML publication refused; error = definitely wrong;
//           warning = very likely wrong, review; info = may be intentional.

import { endpointKey, pathKey, pathText, comparePaths, bindingKey, isUnder } from "./domain.js";
import { containerKey, matchKey } from "./matching.js";
import { PAIRS, WARNING_CODES } from "./planner.js";
import { unitGroups, unitSwapper } from "./equipment.js";

export { unitGroups };

const PROGRAM_BASES = new Set(["menta.Program", "menta.Module", "script.Program"]);
const FIELD_READ = new Set(["modbus.point.AnalogInput", "modbus.point.BinaryInput", "modbus.point.BinaryInputBitmask"]);
const FIELD_WRITE = new Set(["modbus.point.BinaryOutput", "modbus.point.AnalogOutput"]);
const REGISTER_POINTS = new Set([
  "modbus.point.AnalogInput",
  "modbus.point.BinaryInput",
  "modbus.point.BinaryOutput",
  "modbus.point.AnalogOutput",
  "modbus.point.AnalogValue",
  "modbus.point.BinaryValue",
]);
const INTERNAL = new Set(["server.point.AV", "server.point.BV", "server.point.MV"]);
const ANALOG = new Set(["server.point.AV", "modbus.point.AnalogInput", "modbus.point.AnalogValue", "modbus.point.AnalogOutput"]);
const BINARY = new Set([
  "server.point.BV",
  "modbus.point.BinaryInput",
  "modbus.point.BinaryInputBitmask",
  "modbus.point.BinaryValue",
  "modbus.point.BinaryOutput",
]);
const COMPATIBLE = new Set(Object.values(PAIRS).flatMap((pairs) => pairs.map(([a, b]) => `${a}>${b}`)));
const ALARM_PROPERTIES = new Set(["AlarmState", "BasicEvaluationState"]);
const BOOLEAN_INPUT = new Set(["system.pt.Boolean"]);
const NUMERIC_INPUT = new Set(["system.pt.Double", "system.pt.Float", "system.pt.Integer", "system.pt.Long"]);
export const SEVERITY_ORDER = Object.freeze({ blocker: 0, error: 1, warning: 2, info: 3 });

/** code -> [severity, category, message] */
export const RULES = Object.freeze({
  cycle: ["blocker", "graph", "Reference loop: values feed back into themselves"],
  multiple_writers: ["blocker", "graph", "Property has more than one incoming reference"],
  standard_export_omits_bindings: ["blocker", "exports", "Standard export omits references; use a Special export to publish"],
  version_not_qualified: ["warning", "exports", "EBO version not covered by regression evidence; WorkStation acceptance required"],
  external_not_supplied: ["warning", "references", "Source is outside the supplied exports; add its export or verify live"],
  broken_reference: ["error", "references", "Source should be inside an exported folder but does not exist"],
  type_declaration_missing: ["info", "exports", "Type declaration not in supplied exports; slot coverage not checked"],
  modbus_type_mismatch: ["warning", "modbus", "Analog/binary mismatch between field point and variable"],
  modbus_name_mismatch: ["warning", "modbus", "Variable name does not match the field point it is bound to; check wiring"],
  modbus_cross_device: ["error", "modbus", "Variable folder belongs to a different device than the bound field point"],
  modbus_wrong_property: ["error", "modbus", "Field point referenced by a property other than Value"],
  unbound_command_point: ["warning", "modbus", "Command point has no source; the device is never commanded"],
  unused_field_point: ["info", "modbus", "Field point is read but nothing in the supplied exports uses it"],
  field_point_multiple_variables: ["info", "modbus", "Field point feeds more than one internal variable"],
  duplicate_register: ["warning", "modbus_config", "Two points on one device read the same register"],
  duplicate_bit: ["warning", "modbus_config", "Two bitmask points use the same bit of one register"],
  register_differs_from_siblings: ["warning", "modbus_config", "Register setting differs from identical sibling devices"],
  analog_binary_mismatch: ["warning", "internal", "Analog value bound to binary variable (or the reverse)"],
  alarm_state_from_non_alarm: ["error", "alarms", "Alarm state read from an object that is not an alarm"],
  monitored_source_not_point: ["error", "trends", "Trend/alarm source is not a value object"],
  program_input_type_mismatch: ["warning", "programs", "Program input data type does not match its source"],
  unbound_program_input: ["warning", "programs", "Program input is not bound; it runs on its initial value"],
  unbound_graphic_binding: ["warning", "graphics", "Graphic binding has no source; the graphic shows no value"],
  unbound_graphic_link: ["info", "graphics", "Graphic link is not connected to a target"],
  graphic_bypasses_internal_variable: [
    "info",
    "graphics",
    "Graphic reads the field point directly although an internal variable mirrors it",
  ],
  // unit 12: server backups and equipment units
  binding_to_deleted_object: ["error", "references", "Binding points at an object that no longer exists (deleted after binding)"],
  binding_invalid: ["warning", "references", "The server marks this binding invalid"],
  bound_to_other_unit: ["warning", "equipment", "Reads another unit's object (copied from that unit?); check it is intended"],
  differs_from_siblings: ["warning", "equipment", "Differs from the same binding in most sibling units"],
});
export const CATEGORIES = Object.freeze(["modbus_read", "modbus_write", "graphics", "programs", "alarms", "trends", "internal", "other"]);

/** One finding. */
export function finding(code, path, property = "", reference = "", related = [], expected = "", message = null) {
  const [severity, category, text] = RULES[code];
  return {
    code,
    severity,
    category,
    path: [...path],
    property,
    message: message || text,
    reference: reference || "",
    related: [...related],
    expected,
  };
}

const last = (path) => path[path.length - 1];
const typeName = (t) => t.slice(t.lastIndexOf(".") + 1);

function slotsOf(decl) {
  if (decl.base === "tgml.TGML") {
    return {
      inputs: new Map(decl.slots.filter((s) => s.kind === "PropertyReference").map((s) => [s.name, ""])),
      links: new Set(decl.slots.filter((s) => s.kind === "ObjectReference").map((s) => s.name)),
    };
  }
  return {
    inputs: new Map(
      decl.slots.filter((s) => s.kind === "Variable" && s.variableReference === "Application").map((s) => [s.name, s.dataType]),
    ),
    links: new Set(),
  };
}

/** Field point and variable names agree: equal when normalized, or one is the other plus an affix. */
function namesAgree(a, b) {
  const na = matchKey(a, "normalized");
  const nb = matchKey(b, "normalized");
  return Boolean(na && nb) && (na === nb || a.startsWith(b) || a.endsWith(b) || b.startsWith(a) || b.endsWith(a));
}

/**
 * @param {import("./planner.js").Project} project
 * @returns {{findings: object[], coverage: object[], checked: [string, number, number][], referencesChecked: number, objectsChecked: number, publishBlocked: boolean, bySeverity: object, byCode: object}}
 */
export function audit(project) {
  const O = (path) => project.object(path);
  const base = (obj) => project.types.get(obj.type)?.base || "";
  const deviceOf = (path) => {
    for (let i = path.length - 1; i > 0; i--) {
      const obj = O(path.slice(0, i));
      if (obj?.type === "modbus.network.TCPDevice") return obj;
    }
    return null;
  };
  const category = (edge) => {
    const src = O(edge.source.path);
    const dst = O(edge.destination.path);
    if (!dst) return "other";
    const b = base(dst);
    if (b === "tgml.TGML") return "graphics";
    if (PROGRAM_BASES.has(b)) return "programs";
    if (dst.type.startsWith("alarm.")) return "alarms";
    if (dst.type.startsWith("trend.")) return "trends";
    if (dst.type.startsWith("modbus.point.")) return "modbus_write";
    if (src && (src.type.startsWith("modbus.point.") || src.type.startsWith("modbus.network."))) return "modbus_read";
    if (dst.type.startsWith("server.point.")) return "internal";
    return "other";
  };

  const findings = [];
  const flagged = new Set(); // binding keys with at least one finding
  const flag = (edge, f) => {
    findings.push(f);
    if (edge) flagged.add(bindingKey(edge));
  };

  // 1. Graph/export findings (the export gate). External sources are re-reported per reference below.
  for (const issue of project.validate()) {
    if (issue.code === "external_not_supplied") continue;
    if (issue.code in RULES) findings.push(finding(issue.code, issue.path));
    else {
      const severity = WARNING_CODES.has(issue.code) ? "warning" : "blocker";
      findings.push({
        code: issue.code,
        severity,
        category: "graph",
        path: [...issue.path],
        property: "",
        message: issue.code,
        reference: "",
        related: [],
        expected: "",
      });
    }
  }

  // 2. Every reference: does its source exist, and is it the right kind of source?
  const roots = project.documents.flatMap((d) => d.roots);
  const consumers = new Map();
  for (const edge of project.bindings) {
    const k = pathKey(edge.source.path);
    if (!consumers.has(k)) consumers.set(k, []);
    consumers.get(k).push(edge);
  }
  const deviceKeys = new Map(); // server + container key -> device path keys
  for (const obj of project.objects.values()) {
    if (obj.type !== "modbus.network.TCPDevice") continue;
    const k = `${obj.path[0]}\n${containerKey(last(obj.path))}`;
    if (!deviceKeys.has(k)) deviceKeys.set(k, new Set());
    deviceKeys.get(k).add(pathKey(obj.path));
  }
  for (const edge of project.bindings) {
    const src = O(edge.source.path);
    const dst = O(edge.destination.path);
    if (!src) {
      const inside = roots.some((r) => isUnder(edge.source.path, r));
      flag(
        edge,
        finding(
          inside ? "broken_reference" : "external_not_supplied",
          edge.destination.path,
          edge.destination.property,
          edge.reference,
          edge.source.path,
        ),
      );
      continue;
    }
    if (!dst) continue;
    const s = src.type;
    const d = dst.type;
    const prop = edge.source.property;
    if (s.startsWith("modbus.point.") && prop !== "Value" && prop !== "")
      flag(edge, finding("modbus_wrong_property", dst.path, edge.destination.property, edge.reference, src.path, "Value"));
    const modbusEdge = (s.startsWith("modbus.point.") && INTERNAL.has(d)) || (INTERNAL.has(s) && d.startsWith("modbus.point."));
    if (modbusEdge && edge.destination.property === "Value" && prop === "Value") {
      if (!COMPATIBLE.has(`${s}>${d}`) && ((ANALOG.has(s) && BINARY.has(d)) || (BINARY.has(s) && ANALOG.has(d))))
        flag(
          edge,
          finding("modbus_type_mismatch", dst.path, "Value", edge.reference, src.path, `${typeName(s)} -> ${ANALOG.has(s) ? "AV" : "BV"}`),
        );
      if (!namesAgree(last(src.path), last(dst.path)))
        flag(edge, finding("modbus_name_mismatch", dst.path, "Value", edge.reference, src.path, last(src.path)));
      const field = s.startsWith("modbus.point.") ? src : dst;
      const variable = field === src ? dst : src;
      const device = deviceOf(field.path);
      if (device && variable.path.length > 1) {
        const owners = deviceKeys.get(`${variable.path[0]}\n${containerKey(variable.path[variable.path.length - 2])}`);
        if (owners && !owners.has(pathKey(device.path)))
          flag(edge, finding("modbus_cross_device", dst.path, edge.destination.property, edge.reference, src.path, last(device.path)));
      }
    } else if (INTERNAL.has(d) && INTERNAL.has(s) && prop === "Value" && edge.destination.property === "Value") {
      if ((ANALOG.has(s) && BINARY.has(d)) || (BINARY.has(s) && ANALOG.has(d)))
        flag(edge, finding("analog_binary_mismatch", dst.path, "Value", edge.reference, src.path));
    }
    if (ALARM_PROPERTIES.has(prop) && !s.startsWith("alarm."))
      flag(edge, finding("alarm_state_from_non_alarm", dst.path, edge.destination.property, edge.reference, src.path));
    if ((edge.destination.property === "LogPoint" || edge.destination.property === "MonitoredVariable") && s.startsWith("system.")) {
      const f = finding("monitored_source_not_point", dst.path, edge.destination.property, edge.reference, src.path);
      if (d.startsWith("alarm.")) f.category = "alarms";
      flag(edge, f);
    }
  }

  // 3. Declared slots of graphics and programs: coverage and input data types.
  const incomingByObject = new Map();
  for (const edge of project.bindings) {
    const k = pathKey(edge.destination.path);
    if (!incomingByObject.has(k)) incomingByObject.set(k, new Map());
    incomingByObject.get(k).set(edge.destination.property, edge);
  }
  const coverage = [];
  for (const obj of project.objects.values()) {
    if (obj.system) continue; // a backup's /System folder (type libraries, workspaces) is not application
    const decl = project.types.get(obj.type);
    if (!decl) {
      if (obj.type.startsWith("udt.")) findings.push(finding("type_declaration_missing", obj.path));
      continue;
    }
    const { inputs, links } = slotsOf(decl);
    if (!inputs.size && !links.size) continue;
    const bound = incomingByObject.get(pathKey(obj.path)) || new Map();
    const names = new Set([...inputs.keys(), ...links]);
    const unbound = [...names].filter((n) => !bound.has(n)).sort();
    coverage.push({
      path: obj.path,
      base: decl.base,
      typeName: decl.displayName || obj.type,
      declared: names.size,
      bound: names.size - unbound.length,
      unbound,
    });
    for (const name of unbound) {
      const code = links.has(name)
        ? "unbound_graphic_link"
        : decl.base === "tgml.TGML"
          ? "unbound_graphic_binding"
          : "unbound_program_input";
      findings.push(finding(code, obj.path, name));
    }
    for (const [name, dataType] of inputs) {
      const edge = bound.get(name);
      const src = edge ? O(edge.source.path) : null;
      if (!src || edge.source.property !== "Value") continue;
      if ((BOOLEAN_INPUT.has(dataType) && ANALOG.has(src.type)) || (NUMERIC_INPUT.has(dataType) && BINARY.has(src.type)))
        flag(edge, finding("program_input_type_mismatch", obj.path, name, edge.reference, src.path, typeName(dataType)));
    }
  }

  // 4. Modbus field-bus coverage.
  for (const obj of project.objects.values()) {
    if (FIELD_READ.has(obj.type)) {
      const used = consumers.get(pathKey(obj.path)) || [];
      if (!used.length) findings.push(finding("unused_field_point", obj.path, "Value"));
      const variables = used.filter((e) => INTERNAL.has(O(e.destination.path)?.type));
      if (variables.length > 1)
        findings.push(finding("field_point_multiple_variables", obj.path, "Value", "", variables[1].destination.path));
    }
    if (FIELD_WRITE.has(obj.type) && !project.incoming.get(endpointKey({ path: obj.path, property: "Value" })))
      findings.push(finding("unbound_command_point", obj.path, "Value"));
  }
  for (const edge of project.bindings) {
    const src = O(edge.source.path);
    const dst = O(edge.destination.path);
    if (src && dst && src.type.startsWith("modbus.point.") && base(dst) === "tgml.TGML") {
      const mirror = (consumers.get(pathKey(src.path)) || []).filter((e) => INTERNAL.has(O(e.destination.path)?.type));
      if (mirror.length)
        flag(
          edge,
          finding("graphic_bypasses_internal_variable", dst.path, edge.destination.property, edge.reference, mirror[0].destination.path),
        );
    }
  }

  // 5. Modbus register configuration. Absent properties are EBO defaults, compared as such.
  const byDevice = new Map(); // device key -> [device path, points]
  for (const obj of project.objects.values()) {
    if (!REGISTER_POINTS.has(obj.type) && obj.type !== "modbus.point.BinaryInputBitmask") continue;
    const device = deviceOf(obj.path);
    if (!device) continue;
    const k = pathKey(device.path);
    if (!byDevice.has(k)) byDevice.set(k, [device.path, []]);
    byDevice.get(k)[1].push(obj);
  }
  const prop = (o, name, fallback = null) => (o.properties.has(name) ? o.properties.get(name) : fallback);
  const signatureOf = (o) =>
    JSON.stringify([prop(o, "RegisterNumber"), prop(o, "RegisterType", "default"), prop(o, "ReadFunctionCode", "default")]);
  for (const [, points] of byDevice.values()) {
    const seen = new Map();
    const bits = new Map();
    for (const o of points) {
      if (o.type === "modbus.point.BinaryInputBitmask") {
        const k = JSON.stringify([pathKey(o.path.slice(0, -1)), prop(o, "BitIndex", "default")]);
        if (!bits.has(k)) bits.set(k, []);
        bits.get(k).push(o);
      } else if (prop(o, "RegisterNumber") !== null) {
        const k = JSON.stringify([signatureOf(o), ANALOG.has(o.type)]);
        if (!seen.has(k)) seen.set(k, []);
        seen.get(k).push(o);
      }
    }
    for (const group of seen.values())
      for (const o of group.slice(1))
        findings.push(
          finding(
            "duplicate_register",
            o.path,
            "RegisterNumber",
            "",
            group[0].path,
            `register ${prop(o, "RegisterNumber")} already used by ${last(group[0].path)}`,
          ),
        );
    for (const group of bits.values())
      for (const o of group.slice(1)) findings.push(finding("duplicate_bit", o.path, "BitIndex", "", group[0].path));
  }
  // Sibling devices = same set of point names (same model, e.g. four identical meters).
  const families = new Map();
  for (const [device, points] of byDevice.values()) {
    const names = [...new Set(points.filter((o) => REGISTER_POINTS.has(o.type)).map((o) => last(o.path)))].sort();
    if (names.length < 3) continue;
    const k = JSON.stringify([device[0], names]);
    if (!families.has(k)) families.set(k, { names, devices: [] });
    families.get(k).devices.push(device);
  }
  for (const { names, devices } of families.values()) {
    if (devices.length < 3) continue; // a majority needs at least three devices
    const points = new Map(
      devices.map((dev) => [
        pathKey(dev),
        new Map(
          byDevice
            .get(pathKey(dev))[1]
            .filter((o) => REGISTER_POINTS.has(o.type))
            .map((o) => [last(o.path), o]),
        ),
      ]),
    );
    for (const name of names) {
      const values = new Map();
      for (const dev of devices) {
        const o = points.get(pathKey(dev)).get(name);
        if (o) values.set(signatureOf(o), (values.get(signatureOf(o)) || 0) + 1);
      }
      const [majority, count] = [...values].reduce((best, e) => (e[1] > best[1] ? e : best));
      if (count * 2 <= devices.length) continue;
      for (const dev of devices) {
        const o = points.get(pathKey(dev)).get(name);
        if (o && signatureOf(o) !== majority)
          findings.push(
            finding(
              "register_differs_from_siblings",
              o.path,
              "RegisterNumber",
              "",
              [],
              `register ${JSON.parse(majority)[0]} (used by ${count} of ${devices.length} identical devices)`,
            ),
          );
      }
    }
  }

  // 6. Equipment units (unit 12): sibling folders whose names differ by one tag (Fan A-1 … A-6).
  for (const doc of project.documents) {
    for (const d of doc.deleted || []) findings.push(finding("binding_to_deleted_object", d.path, d.property, "", d.target || []));
    for (const d of doc.invalid || []) findings.push(finding("binding_invalid", d.path, d.property, "", [], `code ${d.code}`));
  }
  for (const group of unitGroups(project)) {
    const ref = group[0];
    const masked = new Map(); // unit key -> Map(signature -> source value)
    for (const u of group) {
      const toRef = u === ref ? null : unitSwapper(last(u), last(ref));
      const mask = (text) => (toRef ? toRef.swap(text) : text);
      const sigs = new Map();
      for (const edge of project.bindings) {
        if (!isUnder(edge.destination.path, u)) continue;
        const dst = O(edge.destination.path);
        // Signature by object NAME and kind: units may lay out folders and IO modules differently, and
        // each unit's graphic/program may have its own type name (compare the base, e.g. menta.Program).
        const kind = dst ? project.types.get(dst.type)?.base || dst.type : "";
        // A slot that names another unit ("Plan.Zone 3.Link") is navigation between units,
        // different in every unit by design: not part of the siblings' common pattern.
        const namesSibling = group.some((o) => o !== u && unitSwapper(last(o), last(u))?.has(edge.destination.property));
        if (!namesSibling)
          sigs.set(`${mask(last(edge.destination.path))}\n${kind}\n${mask(edge.destination.property)}`, [
            `${mask(last(edge.source.path))}#${edge.source.property}`,
            edge,
          ]);
        // A source that carries another unit's tag, while neither the slot nor the source names this unit.
        const srcText = pathText(edge.source.path.slice(1));
        for (const other of group) {
          if (other === u) continue;
          const theirs = unitSwapper(last(other), last(u));
          const mine = unitSwapper(last(u), last(other));
          if (!theirs || !mine) continue;
          const namesOther = theirs.has(edge.destination.property) || theirs.has(pathText(edge.destination.path.slice(u.length)));
          if (theirs.has(srcText) && !mine.has(last(edge.source.path)) && !namesOther) {
            flag(
              edge,
              finding(
                "bound_to_other_unit",
                edge.destination.path,
                edge.destination.property,
                edge.reference,
                edge.source.path,
                last(other),
              ),
            );
            break;
          }
        }
      }
      masked.set(pathKey(u), sigs);
    }
    if (group.length < 3) continue; // a majority needs at least three units
    const all = new Set([...masked.values()].flatMap((m) => [...m.keys()]));
    for (const sig of all) {
      const values = new Map();
      for (const m of masked.values()) if (m.has(sig)) values.set(m.get(sig)[0], (values.get(m.get(sig)[0]) || 0) + 1);
      const present = [...values.values()].reduce((a, b) => a + b, 0);
      if (present * 2 <= group.length) continue; // not the siblings' pattern
      const [major, count] = [...values].reduce((best, e) => (e[1] > best[1] ? e : best));
      for (const u of group) {
        const fromRef = u === ref ? null : unitSwapper(last(ref), last(u));
        const unmask = (text) => (fromRef ? fromRef.swap(text) : text);
        const [name, , property] = sig.split("\n");
        const mine = masked.get(pathKey(u)).get(sig);
        if (!mine) {
          const object = [...project.objects.values()].find((o) => isUnder(o.path, u) && last(o.path) === unmask(name));
          findings.push(
            finding(
              "differs_from_siblings",
              object ? object.path : u,
              unmask(property),
              "",
              [],
              `unbound; ${count} of ${group.length} units read ${unmask(major)}`,
            ),
          );
        } else if (mine[0] !== major && count * 2 > group.length) {
          flag(
            mine[1],
            finding(
              "differs_from_siblings",
              mine[1].destination.path,
              mine[1].destination.property,
              mine[1].reference,
              mine[1].source.path,
              `${count} of ${group.length} units read ${unmask(major)}`,
            ),
          );
        }
      }
    }
  }

  // 7. Summary: every reference counted once in its category.
  const totals = new Map();
  const withFindings = new Map();
  for (const edge of project.bindings) {
    const cat = category(edge);
    totals.set(cat, (totals.get(cat) || 0) + 1);
    if (flagged.has(bindingKey(edge))) withFindings.set(cat, (withFindings.get(cat) || 0) + 1);
  }
  const checked = CATEGORIES.filter((c) => totals.get(c)).map((c) => [c, totals.get(c), withFindings.get(c) || 0]);
  const order = (a, b) =>
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
    (a.category < b.category ? -1 : a.category > b.category ? 1 : 0) ||
    (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
    comparePaths(a.path, b.path) ||
    (a.property < b.property ? -1 : a.property > b.property ? 1 : 0);
  findings.sort(order);
  const count = (key) => findings.reduce((m, f) => ((m[f[key]] = (m[f[key]] || 0) + 1), m), {});
  return {
    findings,
    coverage: coverage.sort((a, b) => comparePaths(a.path, b.path)),
    checked,
    referencesChecked: project.bindings.length,
    objectsChecked: project.objects.size,
    publishBlocked: findings.some((f) => f.severity === "blocker"),
    bySeverity: count("severity"),
    byCode: count("code"),
  };
}

/** CSV of the findings (UTF-8 with BOM so Excel opens it correctly). */
export function auditCsv(report) {
  const cell = (v) => {
    const s = String(v ?? "");
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [["Severity", "Category", "Code", "Path", "Property", "Message", "Reference", "Related", "Expected"]];
  for (const f of report.findings)
    rows.push([
      f.severity,
      f.category,
      f.code,
      pathText(f.path),
      f.property,
      f.message,
      f.reference,
      f.related.length ? pathText(f.related) : "",
      f.expected,
    ]);
  return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
