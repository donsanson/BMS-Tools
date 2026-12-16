// A server backup (.xbk) as a read-only Document (unit 12): the whole server's objects,
// bindings and type slots, in the same shape as reader.js produces from an XML export.
// A backup can never be written; XML exports of folders own their objects (shadowing) and
// receive the written references.

import { openBackup, DB_MEMBER } from "../../core/xbk.js";
import { absolute, relative, sortAttributes } from "./domain.js";

const SLOT_KIND = { 1: "ObjectReference", 2: "PropertyReference", 6: "Variable" };
const VARIABLE_REFERENCE = { 0: "No", 1: "Application", 2: "Central" };
const isPlaceholder = (type) => String(type).startsWith("system.placeholder.");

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

/**
 * Read a backup into a Document.
 * @param {Uint8Array} bytes .xbk bytes
 * @param {{id: string, name: string, digest: string}} meta
 * @param {object} env { SQL, JSZip, gunzip } (core/env.js getBackupEnv, scripts/node-env.mjs)
 * @returns {Promise<object>} Document with readOnly: true, plus deleted[] and invalid[] for validation
 */
export async function readBackup(bytes, { id, name, digest }, env) {
  // A downloaded backup often arrives as a .zip holding the .xbk: open the one backup inside.
  const outer = await env.JSZip.loadAsync(bytes).catch(() => null);
  if (outer && !outer.file(DB_MEMBER)) {
    const inner = Object.keys(outer.files).filter((n) => /\.xbk$/i.test(n) && !outer.files[n].dir);
    if (inner.length !== 1) throw new Error(`${name}: expected one .xbk backup inside, found ${inner.length}`);
    bytes = await outer.file(inner[0]).async("uint8array");
  }
  const backup = await openBackup(bytes, name, env);
  try {
    const { db, info } = backup;
    const serverPath = info.systemServerPath || info.serverPath || (info.serverName ? `/${info.serverName}` : "");
    if (!serverPath) throw new Error(`${name}: the backup does not name its server`);
    const server = absolute(serverPath.replace(/\/+$/, ""));
    const version = info.revision;

    // Object tree from the server root ("~"). Placeholders (deleted objects) are not objects.
    const all = rows(db, "select Id, ParentId, TypeName, NAME, DESCR from ObjectInstance");
    const kids = new Map();
    for (const r of all) (kids.get(r[1]) || kids.set(r[1], []).get(r[1])).push(r);
    const root = all.find((r) => r[3] === "~" && r[1] === 0 && String(r[2]).startsWith("server."));
    if (!root) throw new Error(`${name}: could not find the server root object`);
    const pathById = new Map([[root[0], server]]);
    // Every object's type, also placeholders below a placeholder (never visited by the walk).
    const typeById = new Map(all.map((r) => [r[0], r[2]]));
    const objects = [];
    const byId = new Map();
    const stack = [root[0]];
    while (stack.length) {
      const parent = stack.pop();
      const seen = new Set();
      for (const [oid, , type, objName, descr] of kids.get(parent) || []) {
        if (isPlaceholder(type) || !objName || objName.includes("/") || seen.has(objName)) continue;
        seen.add(objName);
        const path = [...pathById.get(parent), objName];
        pathById.set(oid, path);
        const obj = { path, type: type || "", document: id, description: descr || "", properties: new Map() };
        if (path[server.length] === "System") obj.system = true; // server configuration, not application
        objects.push(obj);
        byId.set(oid, obj);
        stack.push(oid);
      }
    }

    // Plain property values (RegisterNumber, BitIndex, ...), as an export's <PI Name Value>.
    const propertyName = new Map();
    for (const [pid, oid, pname, , iv, rv, sv, isNull] of rows(
      db,
      "select Id, ObjectInstanceId, Name, DataType, IntValue, RealValue, StringValue, NullIs from PropertyInstance",
    )) {
      propertyName.set(pid, pname);
      const obj = byId.get(oid);
      if (!obj || isNull) continue;
      const value = sv ?? (rv !== null && rv !== undefined ? String(rv) : iv !== null && iv !== undefined ? String(iv) : null);
      if (value !== null) obj.properties.set(pname, value);
    }

    // A target outside this server's tree: its network path ("/Other/Application/X").
    const netPath = new Map(rows(db, "select Id, Path from ObjectInstancePath where MarkForDelete=0"));
    const parentOf = new Map(all.map((r) => [r[0], r]));
    const externalPath = (tid) => {
      const parts = [];
      let cur = tid;
      for (let guard = 0; guard < 200 && cur; guard++) {
        const known = netPath.get(cur);
        if (known && known.startsWith("/")) {
          const tokens = known.split("/").filter(Boolean);
          const m = /^\/[^/]+\/Servers\/(.+)$/.exec(known); // "/Enterprise/Servers/AS/..." -> "/AS/..."
          return [...(m ? m[1].split("/") : tokens), ...parts.reverse()];
        }
        const r = parentOf.get(cur);
        if (!r) break;
        parts.push(r[3]);
        cur = r[1];
      }
      return null;
    };

    // Bindings: subject (destination object + property) reads target (source object + property).
    const bindings = [];
    const deleted = [];
    const invalid = [];
    const unresolved = [];
    for (const [sid, spid, tid, tprop, locked, , valid, code, rate, delta, retransmit] of rows(
      db,
      "select SubjectId, SubjectPropertyId, TargetId, TargetProperty, Locked, Disabled, ValidState, InvalidCode, TransferRate, DeltaFilter, Retransmit from BindingEntry",
    )) {
      const dest = byId.get(sid);
      // Bindings inside /System (security groups' workspace lists, server performance logs) are server
      // configuration, never exported with an application; System objects stay as sources (tasks).
      if (!dest || dest.path[server.length] === "System") continue;
      const property = propertyName.get(spid);
      if (!property) continue;
      if (isPlaceholder(typeById.get(tid))) {
        deleted.push({ path: dest.path, property, target: pathById.get(tid) || null });
        continue;
      }
      const target = pathById.get(tid) || externalPath(tid);
      if (!target) {
        unresolved.push({ path: dest.path, property, reference: `#${tid}`, reason: "Target not found in the backup" });
        continue;
      }
      const reference = target[0] === dest.path[0] ? relative(dest.path, target) : "/" + target.join("/");
      const attributes = [["Object", reference]];
      if (tprop) attributes.push(["Property", tprop]);
      if (delta !== null && delta !== undefined) attributes.push(["DeltaFilter", String(delta)]);
      if (retransmit !== null && retransmit !== undefined) attributes.push(["Retransmit", String(retransmit)]);
      if (rate !== null && rate !== undefined) attributes.push(["TransferRate", String(rate)]);
      if (locked) attributes.push(["Locked", "1"]);
      const binding = {
        source: { path: target, property: tprop || "" },
        destination: { path: dest.path, property },
        reference,
        attributes: sortAttributes(attributes),
      };
      bindings.push(binding);
      if (valid) invalid.push({ path: dest.path, property, code });
    }

    // Type slots of user-defined types (graphics, programs, modules), as an export's <Types>.
    const used = new Set(objects.map((o) => o.type).filter((t) => t.startsWith("udt.")));
    const types = [];
    for (const [tid, tname, base, display] of rows(db, "select Id, Name, Base, DisplayName from ObjectType")) {
      if (!used.has(tname)) continue;
      const groups = rows(db, "select TabNo from PropertyGroup where ObjectTypeId=? order by Id", [tid]).map((r) => r[0]);
      const tabs = rows(db, "select Name from PropertyTab where ObjectTypeId=? order by Id", [tid]).map((r) => r[0]);
      const slots = [];
      for (const [pname, cls, typeName, groupNo, vref] of rows(
        db,
        "select Name, PropertyClass, TypeName, GroupNo, VRTVariableReference from Property where ObjectTypeId=? order by Id",
        [tid],
      )) {
        if (!SLOT_KIND[cls]) continue;
        const tabNo = groups[groupNo - 1];
        slots.push({
          name: pname,
          kind: SLOT_KIND[cls],
          tab: tabs[tabNo - 1] || "",
          variableReference: cls === 6 ? (VARIABLE_REFERENCE[vref] ?? "") : "",
          readOnly: false,
          dataType: cls === 6 ? typeName || "" : "",
        });
      }
      types.push({ name: tname, base, displayName: display || "", slots });
    }

    return {
      id,
      name,
      digest,
      server,
      location: server,
      version,
      runtime: version,
      exportMode: "Backup",
      readOnly: true,
      objects,
      bindings,
      unresolved,
      deleted,
      invalid,
      types,
      roots: [server],
    };
  } finally {
    backup.close();
  }
}

/** Is this file a backup (ZIP) rather than an XML export? */
export const isBackupFile = (name, bytes) =>
  /\.xbk$/i.test(name) || (bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04);
