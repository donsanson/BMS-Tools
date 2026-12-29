// Per-point roll-up: for every point (IO point, value object, BACnet/Modbus
// point) one row that says whether all of its settings, its stored value,
// forcing and its bindings survived the upgrade.

import { worst, sevRank } from "../../core/util.js";

/** Categories whose objects are "points" an engineer checks one by one. */
const POINT_CATEGORIES = new Set(["IO Points", "Values"]);

export function isPoint(category, type) {
  if (POINT_CATEGORIES.has(category)) return true;
  if (category === "BACnet" || category === "Modbus") return /\.point\.|register/i.test(type || "");
  return false;
}

const VALUE_PROPS = ["Value", "RequestedValue", "PresentValue"];

/**
 * @param result the comparison result (objects, properties, bindings already filled)
 * @param pairs matched {o, n} objects
 * @param missing objects only in the old backup
 * @param added objects only in the new backup
 */
export function buildPointSummary(result, pairs, missing, added) {
  const propsByPath = new Map();
  for (const p of result.properties) {
    if (!propsByPath.has(p.path)) propsByPath.set(p.path, []);
    propsByPath.get(p.path).push(p);
  }
  const bindBySubject = new Map();
  for (const b of result.bindings) {
    if (!bindBySubject.has(b.subject)) bindBySubject.set(b.subject, []);
    bindBySubject.get(b.subject).push(b);
  }
  // How many bindings read FROM each point (it is the source).
  const readers = (side, path) => {
    let n = 0;
    for (const b of result.bindings) {
      const src = side === "old" ? b.oldSource : b.newSource;
      if (!src) continue;
      for (const line of src.split("\n")) if (line === path || line.startsWith(path + ":")) n++;
    }
    return n;
  };
  const objSev = new Map(result.objects.map((r) => [r.newPath || r.path, r]));

  const rows = [];
  const add = (o, n) => {
    const ref = n || o;
    if (!isPoint(ref.category, ref.type)) return;
    const path = n ? n.path : o.path;
    const props = n ? propsByPath.get(n.path) || [] : [];
    const settings = props.filter((p) => !p.live && p.cls !== "Variable" && !p.property.endsWith("[Forced]"));
    const settingIssues = settings.filter((p) => sevRank(p.severity) <= sevRank("Medium"));
    const valueRow = VALUE_PROPS.map((v) => props.find((p) => p.property === v)).find(Boolean);
    const forced = props.find((p) => VALUE_PROPS.some((v) => p.property === `${v} [Forced]`));
    const binds = bindBySubject.get(path) || [];
    const bLost = binds.filter((b) => b.status === "Missing in new").length;
    const bChanged = binds.filter((b) => b.status === "Source changed").length;
    const bUnresolved = binds.filter((b) => /unresolved/i.test(b.status) || /does not resolve/i.test(b.notes)).length;
    const bKnown = binds.filter((b) => /unresolved before and after/i.test(b.notes)).length;
    const oRow = objSev.get(path);

    let sev = oRow ? oRow.severity : "OK";
    for (const p of props) sev = worst(sev, p.severity);
    for (const b of binds) sev = worst(sev, b.severity);

    let valueStatus = "";
    if (valueRow) {
      if (valueRow.status === "Match") valueStatus = "Same";
      else if (valueRow.live) valueStatus = "Live value (bound)";
      else if (valueRow.oldSource === "default") valueStatus = "Not stored before";
      else valueStatus = "Different";
    }

    const notes = [];
    if (!n) notes.push("Point not found after the upgrade");
    else if (!o) notes.push("Point added after the upgrade");
    if (settingIssues.length) notes.push(`Settings differ: ${settingIssues.map((p) => p.label || p.property).join(", ")}`);
    if (forced && forced.newValue !== "(not forced)" && forced.newValue !== "(n/a)") {
      notes.push(
        forced.status === "Match" ? `Forced before and after (${forced.newValue})` : `Forced after the upgrade (${forced.newValue})`,
      );
    }
    if (bLost) notes.push(`${bLost} binding(s) lost`);
    if (bChanged) notes.push(`${bChanged} binding(s) re-pointed`);
    if (bUnresolved) notes.push(`${bUnresolved} binding(s) do not resolve`);
    if (bKnown) notes.push(`${bKnown} binding(s) do not resolve (also before the upgrade)`);

    rows.push({
      category: ref.category,
      path,
      name: ref.name,
      type: ref.typeDisplay || ref.type,
      descr: (n || o).descr || "",
      settingsCompared: settings.length,
      settingsDifferent: settingIssues.length,
      oldValue: valueRow ? `${valueRow.oldValue} ${valueRow.oldUnit}`.trim() : "",
      newValue: valueRow ? `${valueRow.newValue} ${valueRow.newUnit}`.trim() : "",
      valueStatus,
      oldForced: forced ? forced.oldValue : "",
      newForced: forced ? forced.newValue : "",
      bindingsBefore: binds.filter((b) => b.oldSource).reduce((s, b) => s + b.oldSource.split("\n").length, 0),
      bindingsAfter: binds.filter((b) => b.newSource).reduce((s, b) => s + b.newSource.split("\n").length, 0),
      oldSources: binds
        .map((b) => b.oldSource)
        .filter(Boolean)
        .join("\n"),
      newSources: binds
        .map((b) => b.newSource)
        .filter(Boolean)
        .join("\n"),
      readByBefore: o ? readers("old", o.path) : 0,
      readByAfter: n ? readers("new", n.path) : 0,
      status: !n ? "Missing in new" : !o ? "Only in new" : sevRank(sev) <= sevRank("Medium") ? "Check" : "Complete",
      severity: !n ? "Critical" : sev,
      notes: notes.join("; ") || "All settings, value and bindings carried over",
    });
  };
  for (const { o, n } of pairs) add(o, n);
  for (const o of missing) add(o, null);
  for (const n of added) add(null, n);
  rows.sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || a.path.localeCompare(b.path));
  return rows;
}
