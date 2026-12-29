// Builds a comparable snapshot (object tree, effective property values,
// bindings, program/graphic content) from an opened backup.

import { formatTimestamp, prettyNumber, valueKey, xmlUnescape, codeText } from "./util.js";

const PROPERTY_CLASS = { 0: "Parameter", 1: "Reference", 2: "Property reference", 3: "Reference list", 6: "Variable" };
const PLATFORM_MEMBERS = [
  "Complete",
  "File",
  "CompilerVersion",
  "GhostObjectGUID",
  "SimulationMode",
  "TypeVersion",
  "Zoning",
  "VariableUpdateMode",
];
// Property.ParameterFlags, as found on the inputs (bound or not) and outputs of real programs.
const PROGRAM_VARIABLE = 0x20000;
const READ_ONLY = 0x1;
const SI_PREFIX = { "-12": "p", "-9": "n", "-6": "µ", "-3": "m", "-2": "c", "-1": "d", 1: "da", 2: "h", 3: "k", 6: "M", 9: "G" };

function rows(db, sql, params = []) {
  const st = db.prepare(sql);
  try {
    st.bind(params);
    const out = [];
    while (st.step()) out.push(st.get());
    return out;
  } finally {
    st.free();
  }
}

function hasTable(db, name) {
  return rows(db, "select 1 from sqlite_master where type='table' and name=?", [name]).length > 0;
}

export function classify(path, type, ancestors) {
  const has = (n) => type === n || ancestors.has(n);
  if (path === "/") return "Server";
  if (path === "/System" || path.startsWith("/System/")) return "System";
  if (type.startsWith("io.point.") || has("io.point.IOPoint")) return "IO Points";
  if (type.startsWith("io.")) return "IO Modules";
  if (has("script.Program") || has("script.Function") || [...ancestors, type].some((a) => a.startsWith("bacnet.b3.script.")))
    return "Script Programs";
  if (has("menta.Program")) return "Function Block Programs";
  if (has("tgml.TGML")) return "Graphics";
  if (type.startsWith("server.point.")) return "Values";
  if (type.startsWith("alarm.")) return "Alarms";
  if (type.startsWith("trend.view.")) return "Trend Charts";
  if (type.startsWith("trend.")) return "Trend Logs";
  if (
    type.startsWith("schedule.") ||
    type.startsWith("system.schedulecommon.") ||
    type === "system.bacnetcommon.DateRange" ||
    type.startsWith("calendar.")
  )
    return "Schedules";
  if (type === "system.base.Folder") return "Folders";
  if (type.startsWith("modbus.") || type.includes(".modbus.")) return "Modbus";
  if (type.startsWith("bacnet.")) return "BACnet";
  if (type.startsWith("lon")) return "LonWorks";
  return "Other";
}

/**
 * @param backup result of openBackup()
 * @param onProgress (msg) => void
 */
export async function loadSnapshot(backup, onProgress = () => {}) {
  const { db, info } = backup;
  const tick = async (msg) => {
    onProgress(`${info.fileName}: ${msg}`);
    await new Promise((r) => setTimeout(r, 0));
  };

  // ---------- types ----------
  await tick("reading type definitions");
  const typeById = new Map(),
    typeByName = new Map();
  for (const [id, name, base, display] of rows(db, "select Id, Name, Base, DisplayName from ObjectType")) {
    const t = { id, name, base, display, ancestors: new Set(), props: null };
    typeById.set(id, t);
    typeByName.set(name, t);
    typeByName.set(name.toLowerCase(), typeByName.get(name.toLowerCase()) || t);
  }
  for (const [child, anc] of rows(db, "select ChildId, AncestorId from ObjectTypeAncestor")) {
    const c = typeById.get(child),
      a = typeById.get(anc);
    if (c && a && c !== a) c.ancestors.add(a.name);
  }
  const typeOf = (name) => typeByName.get(name) || typeByName.get(name.toLowerCase()) || null;

  // ---------- units & enums ----------
  const units = new Map();
  for (const [id, cat, name, disp] of rows(db, "select Id, UnitCategoryId, Name, DisplayName from Unit"))
    units.set(cat * 65536 + id, disp || name);
  const unitName = (unitId) => {
    if (unitId === null || unitId === undefined) return "";
    const u = unitId >>> 0;
    const low = u & 0xffff,
      cat = (u >>> 16) & 0xff;
    let prefix = (u >>> 24) & 0xff;
    if (prefix > 127) prefix -= 256;
    if (cat === 1) return "";
    const base = units.get(cat * 65536 + low);
    if (base === undefined) return `unit#${unitId}`;
    return (prefix ? (SI_PREFIX[prefix] ?? `e${prefix}`) : "") + base;
  };
  const propTypes = new Map();
  for (const [id, name, base, enumType] of rows(db, "select Id, Name, Base, EnumType from PropertyType"))
    propTypes.set(name, { id, base, enumType, items: null });
  const enumItemsById = new Map();
  for (const [ptid, value, name] of rows(db, "select PropertyTypeId, Value, Name from EnumItem")) {
    if (!enumItemsById.has(ptid)) enumItemsById.set(ptid, new Map());
    enumItemsById.get(ptid).set(value, name);
  }
  const enumName = (typeName, v) => {
    let pt = propTypes.get(typeName),
      guard = 0;
    while (pt && guard++ < 10) {
      const items = enumItemsById.get(pt.id);
      if (items && items.size) return items.get(v);
      pt = propTypes.get(pt.base);
    }
    return undefined;
  };

  // Decode a stored value into {display, key}
  const decode = (dataType, iv, rv, sv, isNull, typeName) => {
    if (isNull) return { display: "<null>", key: "null", value: null };
    let v;
    if (dataType === 4 || dataType === 5) v = rv;
    else if (dataType === 7) return { display: formatTimestamp(iv), key: "t:" + iv, value: iv, timestamp: true };
    else if (dataType === 1 || dataType === 2 || dataType === 3) v = iv;
    else v = sv ?? iv ?? rv;
    if (v === null || v === undefined) return { display: "<empty>", key: "null", value: null };
    if (typeof v === "number") {
      if (typeName === "system.pt.Boolean") {
        return { display: v ? "True" : "False", key: v ? "n:1" : "n:0", value: !!v };
      }
      const en = Number.isInteger(v) ? enumName(typeName, v) : undefined;
      if (en !== undefined) return { display: en.endsWith(`(${v})`) ? en : `${en} (${v})`, key: "n:" + v, value: v };
      const whole = dataType === 1 || dataType === 2 || dataType === 3;
      return { display: prettyNumber(v, typeName), key: valueKey(v, whole), value: v, whole };
    }
    return { display: String(v), key: valueKey(v), value: v };
  };
  // Defaults stored as text in the type definition
  const decodeDefault = (text, dataType, isNull, typeName) => {
    if (isNull || text === null || text === undefined) return decode(0, null, null, null, true, typeName);
    if (dataType === 7) return decode(7, Number(text), null, null, false, typeName);
    if ([1, 2, 3, 4, 5].includes(dataType) && text !== "" && !Number.isNaN(Number(text))) {
      const n = Number(text);
      return decode(dataType === 4 || dataType === 5 ? 4 : 2, n, n, null, false, typeName);
    }
    return decode(6, null, null, text, false, typeName);
  };

  // A version without this column only loses the knowledge which program variables are inputs.
  const flagsColumn = rows(db, "select 1 from pragma_table_info('Property') where name='ParameterFlags'").length
    ? "ParameterFlags"
    : "null";
  const propDefs = (type) => {
    if (!type) return new Map();
    if (type.props) return type.props;
    const m = new Map();
    const load = (t) => {
      for (const r of rows(
        db,
        `select Name, DisplayName, PropertyClass, TypeName, UnitId, InitValue, InitValueDataType, IsInitValueNull, VRTInitValue, VRTInitValueDataType, IsVRTInitValueNull, ${flagsColumn} from Property where ObjectTypeId=?`,
        [t.id],
      )) {
        const [name, disp, cls, tn, unit, iv, ivdt, ivnull, vrt, vrtdt, vrtnull, flags] = r;
        if (m.has(name)) continue;
        const useVrt = cls === 6 && !vrtnull && vrt !== null;
        m.set(name, {
          name,
          display: disp || name,
          cls,
          typeName: tn,
          unitId: unit,
          // A variable of a program itself that others may write: its inputs, not its outputs.
          input: cls === 6 && (flags & PROGRAM_VARIABLE) !== 0 && (flags & READ_ONLY) === 0,
          dflt: useVrt ? decodeDefault(vrt, vrtdt, false, tn) : decodeDefault(iv, ivdt, ivnull, tn),
        });
      }
    };
    load(type);
    for (const an of type.ancestors) {
      const at = typeOf(an);
      if (at) load(at);
    }
    type.props = m;
    return m;
  };

  // ---------- object tree ----------
  await tick("building object tree");
  const all = rows(db, "select Id, ParentId, TypeName, NAME, DESCR from ObjectInstance");
  const byIdRaw = new Map(),
    kids = new Map();
  for (const r of all) {
    byIdRaw.set(r[0], r);
    if (!kids.has(r[1])) kids.set(r[1], []);
    kids.get(r[1]).push(r);
  }
  const root =
    all.find((r) => r[3] === "~" && r[1] === 0 && String(r[2]).startsWith("server.")) ||
    all.find((r) => r[1] === 0 && String(r[2]).startsWith("server."));
  if (!root) throw new Error(`${info.fileName}: could not find the server root object.`);

  const objects = new Map(); // path -> obj
  const byId = new Map();
  const mkObj = (r, path) => {
    const t = typeOf(r[2]);
    const ancestors = t ? t.ancestors : new Set();
    const o = {
      id: r[0],
      parentId: r[1],
      path,
      name: path === "/" ? info.serverName || "Server" : (r[3] ?? ""),
      type: r[2] ?? "",
      descr: r[4] ?? "",
      typeDisplay: t?.display || "",
      base: t?.base || "",
      ancestors,
      placeholder: String(r[2]).startsWith("system.placeholder."),
    };
    o.category = classify(path, o.type, ancestors);
    objects.set(path, o);
    byId.set(o.id, o);
    return o;
  };
  mkObj(root, "/");
  const stack = [[root[0], ""]];
  while (stack.length) {
    const [id, p] = stack.pop();
    for (const r of kids.get(id) || []) {
      let path = `${p}/${r[3] ?? ""}`;
      if (objects.has(path)) path += `#${r[0]}`;
      mkObj(r, path);
      stack.push([r[0], path]);
    }
  }

  // Resolve any object id (including outside this server) to a comparable path.
  const netPaths = new Map(rows(db, "select Id, Path from ObjectInstancePath where MarkForDelete=0").map((r) => [r[0], r[1]]));
  const normalizeNet = (p) => {
    let m = p.match(/^\/[^/]+\/Servers\/([^/]+)(\/.*)?$/);
    if (m) {
      if (info.serverName && m[1] === info.serverName) return m[2] || "/";
      return `[${m[1]}]${m[2] || ""}`;
    }
    m = p.match(/^\/([^/]+)(\/.*)?$/);
    if (m) {
      if (info.serverName && m[1] === info.serverName) return m[2] || "/";
      return `[${m[1]}]${m[2] || ""}`;
    }
    return p;
  };
  const resolvePath = (id) => {
    if (byId.has(id)) return byId.get(id).path;
    const parts = [];
    let cur = id,
      guard = 0;
    while (guard++ < 200) {
      if (netPaths.has(cur)) return normalizeNet(netPaths.get(cur) + (parts.length ? "/" + parts.reverse().join("/") : ""));
      if (byId.has(cur)) return byId.get(cur).path.replace(/\/$/, "") + "/" + parts.reverse().join("/");
      const r = byIdRaw.get(cur);
      if (!r) break;
      parts.push(r[3] ?? "");
      cur = r[1];
    }
    return `#${id}`;
  };
  const isPlaceholderId = (id) => {
    const r = byIdRaw.get(id);
    return !!r && String(r[2]).startsWith("system.placeholder.");
  };

  // ---------- property values ----------
  await tick("reading property values");
  const props = new Map(); // objId -> Map(name -> pv)
  const propNameById = new Map();
  const getMap = (oid) => {
    if (!props.has(oid)) props.set(oid, new Map());
    return props.get(oid);
  };
  for (const r of rows(
    db,
    "select Id, ObjectInstanceId, Name, PropertyClass, TypeName, UnitId, DataType, IntValue, RealValue, StringValue, NullIs from PropertyInstance",
  )) {
    const [pid, oid, name, cls, tn, unit, dt, iv, rv, sv, nul] = r;
    propNameById.set(pid, name);
    if (!byId.has(oid)) continue;
    const d = decode(dt, iv, rv, sv, nul, tn);
    getMap(oid).set(name, { name, cls, typeName: tn, unitId: unit, unit: unitName(unit), ...d, source: "configured" });
  }
  for (const r of rows(
    db,
    "select ObjectInstanceId, Name, DataType, IntValue, RealValue, StringValue, NullIs from ConfiguredVariableValue",
  )) {
    const [oid, name, dt, iv, rv, sv, nul] = r;
    const o = byId.get(oid);
    if (!o) continue;
    const m = getMap(oid);
    const prev = m.get(name);
    const def = propDefs(typeOf(o.type)).get(name);
    const tn = prev?.typeName || def?.typeName || "";
    const d = decode(dt, iv, rv, sv, nul, tn);
    m.set(name, {
      name,
      cls: prev?.cls ?? def?.cls ?? 6,
      typeName: tn,
      unitId: prev?.unitId ?? def?.unitId,
      unit: unitName(prev?.unitId ?? def?.unitId),
      ...d,
      source: "value",
    });
  }
  if (hasTable(db, "ForcedVariables")) {
    for (const r of rows(db, "select ObjectInstanceId, Name, DataType, IntValue, RealValue, StringValue, NullIs from ForcedVariables")) {
      const [oid, name, dt, iv, rv, sv, nul] = r;
      if (!byId.has(oid)) continue;
      const d = decode(dt, iv, rv, sv, nul, "");
      getMap(oid).set(`${name} [Forced]`, { name: `${name} [Forced]`, cls: 6, typeName: "", unit: "", ...d, source: "forced" });
    }
  }
  // Effective value lookup (configured value, else type default)
  const effective = (o, name) => {
    const inst = props.get(o.id)?.get(name);
    const def = propDefs(typeOf(o.type)).get(name);
    if (inst) return { ...inst, display: inst.display, label: def?.display || name, input: !!def?.input, defined: true };
    if (name.endsWith(" [Forced]")) return { defined: false, display: "(not forced)", key: "notforced", label: name };
    if (def)
      return {
        name,
        cls: def.cls,
        typeName: def.typeName,
        unitId: def.unitId,
        unit: unitName(def.unitId),
        ...def.dflt,
        source: "default",
        label: def.display,
        defined: true,
      };
    return { defined: false, display: "(property does not exist)", key: "absent", label: name };
  };

  // ---------- bindings ----------
  await tick("reading bindings");
  const bindings = [];
  for (const r of rows(
    db,
    "select SubjectId, SubjectPropertyId, TargetId, TargetProperty, Disabled, ValidState, InvalidCode, TransferRate, DeltaFilter, Retransmit from BindingEntry",
  )) {
    const [sid, spid, tid, tprop, disabled, valid, invalid, rate, delta, retransmit] = r;
    if (!byId.has(sid)) continue;
    const target = resolvePath(tid);
    const external = target.startsWith("[");
    bindings.push({
      subject: byId.get(sid).path,
      subjectCategory: byId.get(sid).category,
      property: propNameById.get(spid) ?? `#${spid}`,
      target,
      targetProperty: tprop || "",
      external,
      // Objects on other servers are never inside this backup, so only
      // local placeholders count as unresolved.
      unresolved: !external && isPlaceholderId(tid),
      disabled: !!disabled,
      validState: valid,
      invalidCode: invalid,
      transferRate: rate,
      deltaFilter: delta,
      retransmit,
    });
  }

  // ---------- program / graphic content ----------
  await tick("reading programs and graphics");
  const content = new Map(); // objId -> {kind, text?, files?, iface}
  for (const o of byId.values()) {
    const kind =
      o.category === "Script Programs"
        ? "Script"
        : o.category === "Function Block Programs"
          ? "Function Block"
          : o.category === "Graphics"
            ? "Graphic"
            : null;
    if (!kind) continue;
    const c = { kind, available: false, text: null, files: {}, iface: [] };
    // Interface: inputs/outputs/public variables of the program type
    // Only user-defined members: drop everything the platform base type
    // (menta.Program / script.Program / tgml.TGML) defines, since those change
    // between versions without the engineer touching the program.
    const defs = propDefs(typeOf(o.type));
    const platform = new Set(PLATFORM_MEMBERS);
    for (const an of [o.base, ...o.ancestors]) {
      for (const n of propDefs(typeOf(an)).keys()) platform.add(n);
    }
    for (const d of defs.values()) {
      if (platform.has(d.name)) continue;
      c.iface.push(`${d.name} : ${PROPERTY_CLASS[d.cls] || d.cls} ${d.typeName || ""}`.trim());
    }
    c.iface.sort();
    const u = await backup.udtContent(o.type);
    if (u) {
      c.available = true;
      if (kind === "Script" && u.xml) {
        const m = u.xml.match(/Name\s*=\s*"File"[\s\S]*?<InitValue[^>]*?Value\s*=\s*"([^"]*)"/);
        if (m) {
          const pe = xmlUnescape(m[1]);
          const code = pe.match(/<Code[^>]*>([\s\S]*?)<\/Code>/);
          if (code) c.text = codeText(code[1]).replace(/\r\n?/g, "\n");
        }
      }
      for (const [k, bytes] of Object.entries(u.files)) c.files[k] = bytes;
    }
    content.set(o.id, c);
  }

  return {
    info,
    objects,
    byId,
    props,
    bindings,
    content,
    effective,
    /** Names of the settings the type of an object defines, set or not. */
    typeSettings: (o) => [...propDefs(typeOf(o.type)).values()].filter((d) => d.cls !== 6).map((d) => d.name),
    propNames: (o) => new Set(props.get(o.id)?.keys() || []),
    propClassName: (cls) => PROPERTY_CLASS[cls] ?? (cls === undefined ? "" : String(cls)),
    typeOf,
  };
}
