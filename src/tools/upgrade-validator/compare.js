// Compares two snapshots (before / after upgrade) and produces report rows.

import { worst, downgrade, sevRank, diffLines, bytesEqual, decodeText, looksLikeText, valueKey } from "../../core/util.js";
import { BackupError } from "../../core/xbk.js";
import { buildChecklist, isAccount } from "./checklist.js";
import { checkPair } from "./pair.js";
import { buildPointSummary } from "./points.js";
import { buildOutcome } from "./outcome.js";

export const DEFAULT_OPTIONS = {
  includeSystem: true, // compare the /System folder (expected to change across versions)
  includeVariables: true, // compare stored values of variables (setpoints, AV/BV values, ...)
  // Compare the settings of the server object (network, path in the Enterprise Server, ...). Off by
  // default: an upgraded server that is not connected yet differs there from the live one.
  includeServer: false,
};

// Properties that legitimately change on every save/upgrade.
const VOLATILE = new Set([
  "LastModified",
  "LastChange",
  "PasswordChanged",
  "DateFirstRegistered",
  "TimeOfUpgrade",
  "LastLogon",
  "LastLogin",
  "BackupTime",
  "LastBackup",
  "LastRestore",
  "DisplayStartTime",
  "ServerTime",
  "SyncId",
  "Version",
  // BACnet runtime status, refreshed from the field device.
  "Reliability",
  "AckedTransitions",
  "StatusFlags",
  "EventState",
  "LocalDateTime",
  "ObjectTypesSupported",
  "EventTimeStampFault",
  "EventTimeStampNormal",
  "EventTimeStampOffNormal",
  "TimeOfDeviceRestart",
  "LastRestartReason",
]);

// Server-object properties that describe the physical controller, not configuration.
const HARDWARE_IDENTITY =
  /^(HWPlatform|HWVersion|MACAddress|NeuronId\d*|OS|PartNumber|ProductID|SerialNumber|TargetArchitecture|TargetOSName|FullPath|BootloaderVersion|FirmwareVersion|CpuType|ModelName)$/;

// Switches: the value that takes the object out of service, and what that is called.
// Compared even when stored values are left out, like forced values.
const SWITCHES = {
  Enabled: ["n:0", "Switched off in new", "Switched off after the upgrade"],
  DisabledByConfiguration: ["n:1", "Switched off in new", "Disabled after the upgrade"],
  OverrideState: ["n:1", "Overridden in new", "Output overridden after the upgrade"],
};

const TIME_SETTINGS = "/System/Time Settings";
const UPDATE_SETTINGS = [
  ["transferRate", "transfer rate"],
  ["deltaFilter", "delta filter"],
  ["retransmit", "retransmit"],
];

const UDT_BASES = ["script.Program", "script.Function", "menta.Program", "tgml.TGML"];

function udtBase(o) {
  return UDT_BASES.find((b) => o.base === b || o.ancestors.has(b)) || null;
}

function typeRelation(a, b) {
  if (a.type === b.type || a.type.toLowerCase() === b.type.toLowerCase()) return "same";
  if (a.type.startsWith("modbus.folder.") && b.type === "system.base.Folder") return "folder";
  const ua = udtBase(a),
    ub = udtBase(b);
  const isUdt = (t) => t.startsWith("private.") || t.startsWith("udt.");
  if (ua && ua === ub && isUdt(a.type) && isUdt(b.type)) return "migrated";
  return "changed";
}

function friendlyType(o) {
  if (o.type.startsWith("private.") || o.type.startsWith("udt.")) return `${o.typeDisplay || o.base} (${o.type})`;
  return o.type;
}

/**
 * @returns {object} result with rows for every report section + summary
 */
/** Equal, also when one version stores a whole number and the other the same number as a less precise decimal. */
const sameValue = (a, b) =>
  a.key === b.key || (!!a.whole !== !!b.whole && typeof a.value === typeof b.value && valueKey(a.value) === valueKey(b.value));

export async function compareSnapshots(oldS, newS, options = {}, onProgress = () => {}) {
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const pair = checkPair(oldS.info, newS.info);
  if (pair.refuse) throw new BackupError(pair.refuse);
  const tick = async (m) => {
    onProgress(m);
    await new Promise((r) => setTimeout(r, 0));
  };
  // The time zone is a server setting that is stored in the System folder.
  const inScope = (o) => opt.includeSystem || o.category !== "System" || (opt.includeServer && o.path.startsWith(TIME_SETTINGS));
  const sysAdj = (o, sev) => (o.category === "System" ? downgrade(sev) : sev);

  const real = (s) => [...s.objects.values()].filter((o) => !o.placeholder && inScope(o));
  const oldObjs = real(oldS),
    newObjs = real(newS);

  // ---------------- object matching ----------------
  await tick("Matching objects");
  const pairs = []; // {o, n, how}
  const newByPath = new Map(newObjs.map((o) => [o.path, o]));
  const newByLower = new Map();
  for (const o of newObjs) {
    const k = o.path.toLowerCase();
    newByLower.set(k, newByLower.has(k) ? null : o);
  }
  const usedNew = new Set();
  const unmatchedOld = [];
  for (const o of oldObjs) {
    let n = newByPath.get(o.path);
    let how = "path";
    if (!n || usedNew.has(n)) {
      n = newByLower.get(o.path.toLowerCase());
      how = "case";
    }
    if (n && !usedNew.has(n)) {
      usedNew.add(n);
      pairs.push({ o, n, how });
    } else unmatchedOld.push(o);
  }
  // Moved objects: unique name + category among the leftovers.
  const leftoverNew = newObjs.filter((n) => !usedNew.has(n));
  const keyOf = (x) => `${x.category}|${x.name.toLowerCase()}`;
  const countBy = (arr) => arr.reduce((m, x) => m.set(keyOf(x), (m.get(keyOf(x)) || 0) + 1), new Map());
  const oldCounts = countBy(unmatchedOld),
    newCounts = countBy(leftoverNew);
  const newByKey = new Map(leftoverNew.map((x) => [keyOf(x), x]));
  const missing = [];
  for (const o of unmatchedOld) {
    const k = keyOf(o);
    const n = newByKey.get(k);
    if (n && oldCounts.get(k) === 1 && newCounts.get(k) === 1 && o.category !== "Folders") {
      usedNew.add(n);
      pairs.push({ o, n, how: "moved" });
    } else missing.push(o);
  }
  const added = newObjs.filter((n) => !usedNew.has(n));
  const pathMap = new Map(pairs.map((p) => [p.o.path, p.n.path])); // old path -> new path

  // ---------------- objects ----------------
  const objectRows = [];
  const objSeverity = new Map(); // new or old path -> severity (for IO sheet)
  for (const { o, n, how } of pairs) {
    const notes = [];
    let status = "Match",
      sev = "OK";
    if (how === "moved") {
      status = "Moved";
      sev = worst(sev, "Medium");
      notes.push(`Found at ${n.path}`);
    }
    if (how === "case") notes.push("Path differs only in letter case");
    const rel = typeRelation(o, n);
    if (rel === "changed" && o.path === "/") {
      status = "Type changed";
      sev = worst(sev, "Low");
      notes.push(`Server platform type ${o.type} -> ${n.type} (expected when the hardware/platform model changes)`);
    } else if (rel === "changed") {
      status = status === "Match" ? "Type changed" : status;
      sev = worst(sev, sysAdj(o, "Medium"));
      notes.push(`Type ${o.type} -> ${n.type}`);
    } else if (rel === "migrated") {
      notes.push("Private type re-hosted as a shared UDT by the upgrade (expected)");
    } else if (rel === "folder") {
      notes.push("Modbus folder turned into a plain folder by the upgrade (expected)");
    }
    if ((o.descr || "") !== (n.descr || "")) {
      status = status === "Match" ? "Description changed" : status;
      sev = worst(sev, sysAdj(o, "Medium"));
    }
    objectRows.push({
      category: o.category,
      path: o.path,
      newPath: n.path,
      name: o.name,
      oldType: friendlyType(o),
      newType: friendlyType(n),
      oldTypeDisplay: o.typeDisplay,
      newTypeDisplay: n.typeDisplay,
      oldDescr: o.descr,
      newDescr: n.descr,
      status,
      severity: sev,
      notes: notes.join("; "),
    });
    objSeverity.set(n.path, sev);
  }
  for (const o of missing) {
    const sev = isAccount({ path: o.path, oldType: o.type }) ? "Critical" : sysAdj(o, "Critical");
    objectRows.push({
      category: o.category,
      path: o.path,
      newPath: "",
      name: o.name,
      oldType: friendlyType(o),
      newType: "",
      oldTypeDisplay: o.typeDisplay,
      newTypeDisplay: "",
      oldDescr: o.descr,
      newDescr: "",
      status: "Missing in new",
      severity: sev,
      notes: "Object exists before the upgrade but not after it",
    });
    objSeverity.set(o.path, sev);
  }
  for (const n of added) {
    objectRows.push({
      category: n.category,
      path: "",
      newPath: n.path,
      name: n.name,
      oldType: "",
      newType: friendlyType(n),
      oldTypeDisplay: "",
      newTypeDisplay: n.typeDisplay,
      oldDescr: "",
      newDescr: n.descr,
      status: "Only in new",
      severity: "Info",
      notes: "Object added after the upgrade",
    });
    objSeverity.set(n.path, "Info");
  }

  // Properties written through a binding hold live values (they are
  // overwritten at runtime), so a difference there is not a configuration change.
  const boundProps = new Set();
  for (const b of oldS.bindings) boundProps.add(`${pathMap.get(b.subject) ?? b.subject}\u0000${b.property}`);
  for (const b of newS.bindings) boundProps.add(`${b.subject}\u0000${b.property}`);

  // Settings whose type default is another one in the new version: an object that never set them now
  // works with the new default. The same for every pair of the same types.
  const defaultsOfTypes = new Map();
  const changedDefaults = (o, n) => {
    const types = `${o.type}\u0000${n.type}`;
    if (!defaultsOfTypes.has(types)) {
      const isSet = (v) => v.defined && v.source === "default" && v.key !== "null" && v.key !== "s:" && !v.timestamp;
      const bare = (x) => ({ id: null, type: x.type }); // no object: its type only
      const differs = (name) => {
        const [a, b] = [oldS.effective(bare(o), name), newS.effective(bare(n), name)];
        return !VOLATILE.has(name) && isSet(a) && isSet(b) && !sameValue(a, b);
      };
      defaultsOfTypes.set(types, oldS.typeSettings(o).filter(differs));
    }
    return defaultsOfTypes.get(types);
  };

  // ---------------- properties ----------------
  await tick("Comparing property values");
  const propertyRows = [];
  const propSevByObj = new Map();
  for (const { o, n } of pairs) {
    if (o.category === "Server" && !opt.includeServer) continue;
    const names = new Set([...oldS.propNames(o), ...newS.propNames(n)]);
    const onlyDefault = new Set(o.category === "System" ? [] : changedDefaults(o, n).filter((name) => !names.has(name)));
    for (const name of onlyDefault) names.add(name);
    const rowsFor = [];
    // Description is a property too as far as the engineer is concerned.
    rowsFor.push({
      name: "Description",
      label: "Description",
      cls: "Object",
      a: { display: o.descr || "", key: "s:" + (o.descr || ""), defined: true, source: "object" },
      b: { display: n.descr || "", key: "s:" + (n.descr || ""), defined: true, source: "object" },
    });
    for (const name of [...names].sort((x, y) => x.localeCompare(y))) {
      const a = oldS.effective(o, name),
        b = newS.effective(n, name);
      const cls = a.defined ? a.cls : b.cls;
      if (!opt.includeVariables && cls === 6 && !name.endsWith("[Forced]") && !SWITCHES[name]) continue;
      rowsFor.push({ name, label: a.label || b.label || name, cls, a, b });
    }
    let objSev = "OK";
    for (const r of rowsFor) {
      const { a, b, cls, name } = r;
      let status,
        sev,
        note = "";
      const clsName = typeof cls === "string" ? cls : oldS.propClassName(cls);
      const bound = boundProps.has(`${n.path}\u0000${name}`);
      if (!a.defined && !b.defined) continue;
      if (!a.defined) {
        status = "Only in new";
        sev = "Info";
        note = "Property introduced by the new version";
        if (name.endsWith("[Forced]")) {
          status = "Forced in new";
          sev = "High";
          note = "Value is forced/overridden after the upgrade";
        } else if (b.key === SWITCHES[name]?.[0] && !bound) {
          [, status, note] = SWITCHES[name];
          sev = "High";
        }
      } else if (!b.defined) {
        if (name.endsWith("[Forced]")) {
          status = "Not forced in new";
          sev = "Medium";
          note = "Value was forced before the upgrade";
        } else if (o.category === "Server" && HARDWARE_IDENTITY.test(name)) {
          status = "Missing in new";
          sev = "Info";
          note = "Hardware identity property not present in the new version/platform";
        } else if (a.key === "null" || a.key === "s:") {
          status = "Missing in new";
          sev = "Info";
          note = "Had no value before the upgrade; property no longer exists";
        } else {
          status = "Missing in new";
          sev = cls === 6 ? "Medium" : "High";
          note = "Configured before the upgrade; property no longer exists";
        }
      } else if (sameValue(a, b)) {
        status = "Match";
        sev = "OK";
        const bothSet = a.source !== "default" && b.source !== "default" && a.key !== "null";
        if (bothSet && (a.unit || "") !== (b.unit || "")) {
          status = "Unit changed";
          if (!a.unit) {
            sev = "Low";
            note = `Unit assigned by the new version (${b.unit}); value unchanged`;
          } else if (!b.unit) {
            sev = "Medium";
            note = `Unit ${a.unit} dropped; value unchanged`;
          } else {
            sev = "High";
            note = `${a.unit} -> ${b.unit} with the same number - check engineering units`;
          }
        }
      } else {
        status = "Mismatch";
        const oldUnset = a.source === "default" || a.key === "null";
        if (onlyDefault.has(name)) {
          status = "Default changed";
          sev = "Low";
          note = "Never set: works with the default of the new version, which is another one";
        } else if (((a.timestamp || b.timestamp) && cls === 6) || VOLATILE.has(name)) {
          sev = "Info";
          note = "Volatile value (timestamp/counter) - expected to change";
        } else if (o.category === "Server" && HARDWARE_IDENTITY.test(name)) {
          sev = "Info";
          note = "Reported by the physical controller - differs when the new backup is from database mode or new hardware";
        } else if (b.key === SWITCHES[name]?.[0] && !bound) {
          [, status, note] = SWITCHES[name];
          sev = "High";
        } else if (name.endsWith("[Forced]")) {
          sev = "High";
          note = "Forced before the upgrade too, to another value";
        } else if (cls !== 6 && (a.key === "null" || a.key === "s:") && a.source !== "object") {
          sev = "Info";
          note = "Not set before the upgrade; filled in by the new version";
        } else if (cls === 6 && bound) {
          sev = "Info";
          note = "Live value written by a binding - expected to differ between backups";
        } else if (cls === 6 && oldUnset) {
          sev = "Info";
          note = "No value was stored before the upgrade";
        } else if (cls === 6 && a.input && / Programs$/.test(o.category)) {
          sev = "Medium";
          note = "Entered value of a program input (no binding writes it)";
        } else if (cls === 6 && o.category === "BACnet" && /^(Value|RelinquishDefault)$/.test(name)) {
          sev = "Medium";
          note = "Stored BACnet value differs - check it if it was entered by hand";
        } else if (cls === 6) {
          // Stored values of variables: setpoints on value objects matter,
          // program/IO runtime states are expected to move.
          sev = o.category === "Values" || o.category === "Schedules" ? "Medium" : "Low";
          note = "Stored value differs (variable - may be overwritten at runtime)";
        } else if (name === "Description") {
          sev = "Medium";
        } else {
          sev = "High";
          note = "Configuration value differs";
        }
        if (a.source === "default" && b.source !== "default" && status === "Mismatch")
          note = (note ? note + "; " : "") + "Old value is the type default";
        if (b.source === "default" && a.source !== "default") note = (note ? note + "; " : "") + "New value fell back to the type default";
      }
      sev = sysAdj(o, sev);
      objSev = worst(objSev, sev);
      propertyRows.push({
        category: o.category,
        path: n.path,
        oldPath: o.path,
        property: name,
        label: r.label,
        cls: clsName,
        oldValue: a.defined ? a.display : "(n/a)",
        newValue: b.defined ? b.display : "(n/a)",
        oldUnit: a.defined ? a.unit || "" : "",
        newUnit: b.defined ? b.unit || "" : "",
        oldSource: a.source || "",
        newSource: b.source || "",
        status,
        severity: sev,
        notes: note,
        bound,
        entered: !!a.input && !bound,
        live: bound || VOLATILE.has(name),
      });
    }
    propSevByObj.set(n.path, objSev);
  }

  // ---------------- bindings ----------------
  await tick("Comparing bindings");
  const mapPath = (p) => pathMap.get(p) ?? p;
  const bindKey = (subject, prop) => `${subject}\u0000${prop}`;
  const scopeB = (b) => opt.includeSystem || b.subjectCategory !== "System";
  const oldB = new Map(),
    newB = new Map();
  for (const b of oldS.bindings.filter(scopeB)) {
    const k = bindKey(mapPath(b.subject), b.property);
    if (!oldB.has(k)) oldB.set(k, []);
    oldB.get(k).push(b);
  }
  for (const b of newS.bindings.filter(scopeB)) {
    const k = bindKey(b.subject, b.property);
    if (!newB.has(k)) newB.set(k, []);
    newB.get(k).push(b);
  }
  const fmtT = (b, mapped) => `${mapped ? mapPath(b.target) : b.target}${b.targetProperty ? ":" + b.targetProperty : ""}`;
  const keptObjects = new Set(pairs.map((p) => p.n.path));
  const bindingRows = [];
  for (const k of new Set([...oldB.keys(), ...newB.keys()])) {
    const ol = oldB.get(k) || [],
      nl = newB.get(k) || [];
    const ref = nl[0] || ol[0];
    const [subject, prop] = k.split("\u0000");
    const oT = ol.map((b) => fmtT(b, true)).sort(),
      nT = nl.map((b) => fmtT(b, false)).sort();
    let status,
      sev,
      note = "";
    const sysB = ref.subjectCategory === "System";
    if (!nl.length) {
      status = "Missing in new";
      sev = "Critical";
      note = "Binding lost in the upgrade";
    } else if (!ol.length) {
      status = "Only in new";
      sev = "Info";
      note = "Binding added after the upgrade";
      if (keptObjects.has(subject)) {
        sev = "Medium";
        note = "Binding added to an object that was there before the upgrade: its value now comes from the source";
      }
    } else if (oT.join("|") === nT.join("|")) {
      status = "Match";
      sev = "OK";
    } else {
      status = "Source changed";
      sev = "High";
      note = "Bound to a different object/property";
    }
    if (nl.some((b) => b.external) || ol.some((b) => b.external)) {
      note = (note ? note + "; " : "") + "Source is on another server (cannot be checked from this backup)";
    }
    const oUn = ol.some((b) => b.unresolved),
      nUn = nl.some((b) => b.unresolved);
    if (nUn && !ol.length) {
      sev = "Medium";
      status = "Only in new (unresolved)";
      note = "Binding added after the upgrade points to an object that does not exist on this server";
    } else if (nUn && !oUn && nl.length) {
      sev = worst(sev, "High");
      note = (note ? note + "; " : "") + "Source does not resolve after the upgrade";
      if (status === "Match") status = "Unresolved in new";
    } else if (nUn && oUn) {
      sev = worst(sev, "Low");
      note = (note ? note + "; " : "") + "Source unresolved before and after (pre-existing)";
    }
    const off = (l) => l.filter((b) => b.disabled).length;
    if (ol.length && off(nl) > off(ol)) {
      sev = worst(sev, "High");
      note = (note ? note + "; " : "") + "Binding disabled after the upgrade";
      if (status === "Match") status = "Disabled in new";
    } else if (off(nl) && off(ol)) {
      sev = worst(sev, "Info");
      note = (note ? note + "; " : "") + "Binding disabled before and after";
    }
    const update = (l, field) => [...new Set(l.map((b) => b[field] ?? 0))].sort().join(", ");
    const changed = UPDATE_SETTINGS.filter(([field]) => ol.length && nl.length && update(ol, field) !== update(nl, field));
    if (changed.length) {
      sev = worst(sev, "Medium");
      note =
        (note ? note + "; " : "") +
        `Update settings changed: ${changed.map(([field, label]) => `${label} ${update(ol, field)} → ${update(nl, field)}`).join(", ")}`;
      if (status === "Match") status = "Update settings changed";
    }
    if (sysB) sev = downgrade(sev);
    bindingRows.push({
      category: ref.subjectCategory,
      subject,
      property: prop,
      oldSource: oT.join("\n"),
      newSource: nT.join("\n"),
      status,
      severity: sev,
      notes: note,
      addedToKept: status === "Only in new" && keptObjects.has(subject),
    });
  }
  bindingRows.sort((x, y) => x.subject.localeCompare(y.subject) || x.property.localeCompare(y.property));

  // ---------------- programs & graphics ----------------
  await tick("Comparing program code and graphics");
  const programRows = [];
  const codeDiffs = [];
  const progPairs = pairs.filter(({ o }) => oldS.content.has(o.id));
  for (const { o, n } of progPairs) {
    const a = oldS.content.get(o.id),
      b = newS.content.get(n.id);
    const checks = [];
    let sev = "OK",
      status = "Identical";
    if (!b) {
      status = "Not a program in new";
      sev = "Critical";
    } else if (!a.available || !b.available) {
      status = "Content unavailable";
      sev = "Medium";
      checks.push(`content in backup: old=${a.available ? "yes" : "no"}, new=${b.available ? "yes" : "no"}`);
    } else {
      // Interface (inputs / outputs / public variables)
      const ia = new Set(a.iface),
        ib = new Set(b.iface);
      const lost = [...ia].filter((x) => !ib.has(x)),
        gained = [...ib].filter((x) => !ia.has(x));
      if (lost.length) {
        sev = worst(sev, "High");
        status = "Interface changed";
        checks.push(`Removed: ${lost.join(", ")}`);
      }
      if (gained.length) {
        sev = worst(sev, "Medium");
        if (status === "Identical") status = "Interface changed";
        checks.push(`Added: ${gained.join(", ")}`);
      }
      if (a.kind === "Script") {
        if (a.text === null || b.text === null) {
          sev = worst(sev, "Medium");
          if (status === "Identical") status = "Content unavailable";
          checks.push("Script source could not be decoded");
        } else if (a.text === b.text) checks.push(`Script source identical (${a.text.split("\n").length} lines)`);
        else {
          const d = diffLines(a.text, b.text);
          sev = worst(sev, "High");
          status = "Code differs";
          checks.push(`Script source differs: ${d.changed} line(s) changed`);
          codeDiffs.push({ path: n.path, kind: "Script", file: "Source", diff: d });
        }
      }
      const keys = new Set([...Object.keys(a.files), ...Object.keys(b.files)]);
      if (!keys.size && a.kind !== "Script") {
        sev = worst(sev, "Medium");
        if (status === "Identical") status = "Content unavailable";
        checks.push("no content in either backup: compare it in WorkStation");
      }
      for (const f of [...keys].sort()) {
        const x = a.files[f],
          y = b.files[f];
        if (!x || !y) {
          sev = worst(sev, "High");
          status = "Code differs";
          checks.push(`${f}: ${x ? "missing in new" : "only in new"}`);
          continue;
        }
        if (bytesEqual(x, y)) {
          checks.push(`${f}: identical (${x.length.toLocaleString("en-US")} bytes)`);
          continue;
        }
        const label = a.kind === "Graphic" ? "Graphic content" : f;
        if (looksLikeText(x) && looksLikeText(y)) {
          const d = diffLines(decodeText(x), decodeText(y));
          if (d.changed === 0) {
            checks.push(`${label}: identical text (line endings differ)`);
            continue;
          }
          checks.push(`${label}: ${d.changed} line(s) differ`);
          codeDiffs.push({ path: n.path, kind: a.kind, file: f, diff: d });
        } else checks.push(`${label}: binary content differs (${x.length} vs ${y.length} bytes)`);
        sev = worst(sev, a.kind === "Graphic" ? "Medium" : "High");
        status = "Code differs";
      }
    }
    sev = sysAdj(o, sev);
    programRows.push({
      category: o.category,
      kind: a.kind,
      path: n.path,
      oldType: o.type,
      newType: n.type,
      status,
      severity: sev,
      details: checks.join("\n"),
    });
  }
  for (const o of missing.filter((x) => oldS.content.has(x.id))) {
    programRows.push({
      category: o.category,
      kind: oldS.content.get(o.id).kind,
      path: o.path,
      oldType: o.type,
      newType: "",
      status: "Missing in new",
      severity: "Critical",
      details: "Program/graphic does not exist after the upgrade",
    });
  }
  for (const nobj of added.filter((x) => newS.content.has(x.id))) {
    programRows.push({
      category: nobj.category,
      kind: newS.content.get(nobj.id).kind,
      path: nobj.path,
      oldType: "",
      newType: nobj.type,
      status: "Only in new",
      severity: "Info",
      details: "Added after the upgrade",
    });
  }

  // ---------------- IO points (side by side) ----------------
  const ioRows = [];
  const pick = (s, ob, names) => {
    for (const nm of names) {
      const v = s.effective(ob, nm);
      if ((v.defined && v.source !== "default") || (v.defined && nm === names[names.length - 1])) return v;
    }
    return null;
  };
  const ioField = (s, ob) => {
    if (!ob) return {};
    const ch = pick(s, ob, ["InputChannelNumber", "OutputChannelNumber", "ChannelNumber", "Channel"]);
    const g = (nm) => {
      const v = s.effective(ob, nm);
      return v.defined ? v.display : "";
    };
    const val = s.effective(ob, "Value");
    return {
      module: ob.path.split("/").slice(-2, -1)[0] || "",
      type: ob.type.replace(/^io\.point\./, ""),
      descr: ob.descr,
      channel: ch ? ch.display : "",
      elec: [g("ElecBottomOfScale"), g("ElecTopOfScale")].filter(Boolean).join(" .. "),
      eng: [g("EngBottomOfScale"), g("EngTopOfScale")].filter(Boolean).join(" .. "),
      unit: val.defined ? val.unit || "" : "",
    };
  };
  const ioPair = (o, n) => {
    const ref = n || o;
    if (ref.category !== "IO Points") return;
    const A = ioField(oldS, o),
      B = ioField(newS, n);
    const sev = worst(objSeverity.get(n?.path ?? o.path) || "OK", n ? propSevByObj.get(n.path) || "OK" : "OK");
    ioRows.push({
      point: ref.name,
      oldPath: o?.path || "",
      newPath: n?.path || "",
      oldModule: A.module || "",
      newModule: B.module || "",
      oldType: A.type || "",
      newType: B.type || "",
      oldDescr: A.descr ?? "",
      newDescr: B.descr ?? "",
      oldChannel: A.channel || "",
      newChannel: B.channel || "",
      oldElec: A.elec || "",
      newElec: B.elec || "",
      oldEng: A.eng || "",
      newEng: B.eng || "",
      oldUnit: A.unit || "",
      newUnit: B.unit || "",
      status: !n ? "Missing in new" : !o ? "Only in new" : sevRank(sev) <= sevRank("Medium") ? "Differences" : "Match",
      severity: sev,
    });
  };
  for (const { o, n } of pairs) ioPair(o, n);
  for (const o of missing) ioPair(o, null);
  for (const n of added) ioPair(null, n);
  ioRows.sort((x, y) => (x.newPath || x.oldPath).localeCompare(y.newPath || y.oldPath));

  // ---------------- unresolved references ----------------
  const phs = (s) =>
    new Map(
      [...s.objects.values()]
        .filter((o) => o.placeholder && inScope(o) && o.type === "system.placeholder.Nonexist")
        .map((o) => [o.path, o]),
    );
  const pOld = phs(oldS),
    pNew = phs(newS);
  const usersOf = (s) => {
    const users = new Map();
    for (const b of s.bindings) {
      if (!users.has(b.target)) users.set(b.target, []);
      users.get(b.target).push(`${b.subject} · ${b.property}`);
    }
    return users;
  };
  const [oldUsers, newUsers] = [usersOf(oldS), usersOf(newS)];
  const referenceRows = [];
  for (const p of new Set([...pOld.keys(), ...pNew.keys()])) {
    const inO = pOld.has(p),
      inN = pNew.has(p);
    const resolvedInNew = !inN && newS.objects.has(mapPath(p)) && !newS.objects.get(mapPath(p)).placeholder;
    let status, sev;
    if (inO && inN) {
      status = "Unresolved before and after";
      sev = "Low";
    } else if (inN) {
      status = "New unresolved reference";
      sev = "Medium";
    } else {
      status = resolvedInNew ? "Resolved after upgrade" : "No longer referenced";
      sev = "Info";
    }
    const ref = pNew.get(p) || pOld.get(p);
    const users = (inN ? newUsers : oldUsers).get(p) || [];
    referenceRows.push({
      category: ref.category,
      path: p,
      status,
      severity: sysAdj(ref, sev),
      used: users.length > 0,
      notes: `No object exists at this path. ${users.length ? `Used by ${users.join("; ")}` : "No binding uses it: a left-over, or a link inside a graphic, chart or list"}`,
    });
  }
  referenceRows.sort((x, y) => sevRank(x.severity) - sevRank(y.severity) || x.path.localeCompare(y.path));

  // ---------------- summary ----------------
  await tick("Summarising");
  const cats = new Map();
  const cat = (c) => {
    if (!cats.has(c))
      cats.set(c, {
        category: c,
        oldCount: 0,
        newCount: 0,
        matched: 0,
        missing: 0,
        added: 0,
        objectIssues: 0,
        propsCompared: 0,
        propMismatches: 0,
        worst: "OK",
      });
    return cats.get(c);
  };
  for (const o of oldObjs) cat(o.category).oldCount++;
  for (const n of newObjs) cat(n.category).newCount++;
  for (const r of objectRows) {
    const c = cat(r.category);
    if (r.status === "Missing in new") c.missing++;
    else if (r.status === "Only in new") c.added++;
    else c.matched++;
    if (sevRank(r.severity) <= sevRank("Low")) c.objectIssues++;
    c.worst = worst(c.worst, r.severity);
  }
  for (const r of propertyRows) {
    const c = cat(r.category);
    c.propsCompared++;
    if (sevRank(r.severity) <= sevRank("Low")) c.propMismatches++;
    c.worst = worst(c.worst, r.severity);
  }
  for (const r of [...bindingRows, ...programRows]) cat(r.category).worst = worst(cat(r.category).worst, r.severity);

  const all = [...objectRows, ...propertyRows, ...bindingRows, ...programRows, ...referenceRows];
  const sevCounts = Object.fromEntries(["Critical", "High", "Medium", "Low", "Info", "OK"].map((s) => [s, 0]));
  for (const r of all) sevCounts[r.severity]++;

  const catOrder = [
    "Server",
    "IO Modules",
    "IO Points",
    "Values",
    "Script Programs",
    "Function Block Programs",
    "Graphics",
    "Alarms",
    "Trend Logs",
    "Trend Charts",
    "Schedules",
    "Folders",
    "BACnet",
    "Modbus",
    "LonWorks",
    "Other",
    "System",
  ];
  const categories = [...cats.values()].sort((a, b) => (catOrder.indexOf(a.category) + 1 || 99) - (catOrder.indexOf(b.category) + 1 || 99));

  const result = {
    generated: new Date().toISOString(),
    options: opt,
    old: oldS.info,
    new: newS.info,
    pair: { warnings: pair.warnings },
    sevCounts,
    categories,
    totals: {
      oldObjects: oldObjs.length,
      newObjects: newObjs.length,
      matched: pairs.length,
      missing: missing.length,
      added: added.length,
      moved: pairs.filter((p) => p.how === "moved").length,
      properties: propertyRows.length,
      propMismatches: propertyRows.filter((r) => sevRank(r.severity) <= sevRank("Low")).length,
      bindingsOld: [...oldB.values()].reduce((s, l) => s + l.length, 0),
      bindingsNew: [...newB.values()].reduce((s, l) => s + l.length, 0),
      bindingsMissing: bindingRows.filter((r) => r.status === "Missing in new").length,
      programs: programRows.length,
      programsDiffer: programRows.filter((r) => sevRank(r.severity) <= sevRank("Medium")).length,
    },
    objects: objectRows.sort(
      (a, b) => sevRank(a.severity) - sevRank(b.severity) || (a.path || a.newPath).localeCompare(b.path || b.newPath),
    ),
    properties: propertyRows,
    bindings: bindingRows,
    programs: programRows,
    codeDiffs,
    ioPoints: ioRows,
    references: referenceRows,
  };
  result.points = buildPointSummary(result, pairs, missing, added);
  result.checklist = buildChecklist(result);
  result.outcome = buildOutcome(result, pair.differentServers);
  result.verdict = result.outcome.verdict;
  return result;
}
