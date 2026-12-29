// Reading Building Operation backup archives (.xbk) - works in browser and Node.
//
// An .xbk is a ZIP archive containing:
//   Configuration/configuration.db  SQLite DB with all objects/properties/bindings
//   UDT/...                         user defined types: program code, graphics
//   empty marker files whose names carry metadata, e.g. "1.9.2.45.serverrevision"
//
// `env` supplies the libraries so the same code runs everywhere:
//   { JSZip, SQL /* initialised sql.js */, gunzip: async (Uint8Array) => Uint8Array }

import { sha256Hex } from "./hash.js";

export const DB_MEMBER = "Configuration/configuration.db";

export class BackupError extends Error {}

export function productFor(revision) {
  const major = parseInt(String(revision).split(".")[0], 10);
  if (!Number.isFinite(major)) return "Unknown";
  return major < 2 ? "SmartStruxure (SBO)" : "EcoStruxure Building Operation (EBO)";
}

function parseMarkers(names, info) {
  for (const n of names) {
    if (n.includes("/")) continue;
    const strip = (suffix) => n.slice(0, -suffix.length);
    if (n.endsWith(".serverrevision")) info.revision = strip(".serverrevision");
    else if (n.endsWith(".backuptime")) {
      const raw = strip(".backuptime");
      const m = raw.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/);
      info.backupTime = m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]} UTC` : raw;
    } else if (n.endsWith(".servername")) {
      // "_Site_Servers_AS_1" or, standing alone, "_AS_1": a name may hold underscores itself.
      const [, site, name] = strip(".servername").match(/^_?(?:(.+?)_Servers_)?(.*?)_*$/);
      info.serverPath = site ? `/${site}/Servers/${name}` : `/${name}`;
      info.serverName = name;
    } else if (n.endsWith(".servertype")) info.serverType = strip(".servertype");
    else if (n.endsWith(".serverserialnr")) info.serial = strip(".serverserialnr");
  }
  info.product = productFor(info.revision);
}

async function maybeGunzip(bytes, env) {
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      return await env.gunzip(bytes);
    } catch {
      return bytes;
    }
  }
  return bytes;
}

/**
 * Open a backup.
 * @param {ArrayBuffer|Uint8Array} data  raw .xbk bytes
 * @param {string} fileName
 */
export async function openBackup(data, fileName, env, onProgress = () => {}) {
  let zip;
  try {
    zip = await env.JSZip.loadAsync(data);
  } catch {
    throw new BackupError(`${fileName}: not a valid .xbk archive (could not read it as ZIP).`);
  }
  let names = Object.keys(zip.files);
  // A download may be a .zip that holds the .xbk: open the one backup inside.
  const inner = zip.file(DB_MEMBER) ? [] : names.filter((n) => /\.xbk$/i.test(n) && !zip.files[n].dir);
  if (inner.length > 1) throw new BackupError(`${fileName}: ${inner.length} .xbk backups inside. Unzip it and choose one of them.`);
  if (inner.length) {
    try {
      zip = await env.JSZip.loadAsync(await zip.file(inner[0]).async("uint8array"));
    } catch {
      throw new BackupError(`${fileName}: ${inner[0]} inside is not a valid .xbk archive (could not read it as ZIP).`);
    }
    names = Object.keys(zip.files);
  }
  const info = {
    fileName,
    serverName: "",
    serverPath: "",
    revision: "",
    backupTime: "",
    serverType: "",
    serial: "",
    product: "Unknown",
    dbSize: 0,
    dbHash: "",
    fileHash: "",
  };
  parseMarkers(names, info);
  // Server path as the server names itself ("guid|/Server" lines; "me" holds its own guid).
  // Separate field: newer backups have no ".servername" marker, and existing fields stay as they were.
  info.systemServerPath = "";
  try {
    const me = (await zip.file("System/Names/me")?.async("string"))?.trim();
    const table = (await zip.file("System/SystemServerNames")?.async("string")) || "";
    for (const line of table.split(/\r?\n/)) {
      const [guid, path] = line.split("|");
      if (me && guid === me && path?.startsWith("/")) info.systemServerPath = path.trim();
    }
  } catch {
    /* optional metadata */
  }
  const dbFile = zip.file(DB_MEMBER);
  if (!dbFile) {
    throw new BackupError(`${fileName}: no ${DB_MEMBER} inside. This does not look like a Building Operation server backup.`);
  }
  onProgress(`Reading database from ${fileName}`);
  const dbBytes = await dbFile.async("uint8array");
  info.dbSize = dbBytes.length;
  // Web Crypto is missing on plain http:// hosts; the fingerprints are then left empty.
  if (globalThis.crypto?.subtle) {
    info.dbHash = await sha256Hex(dbBytes);
    info.fileHash = await sha256Hex(data);
  }
  let db;
  try {
    db = new env.SQL.Database(dbBytes);
    db.exec("select count(*) from ObjectInstance");
  } catch (e) {
    throw new BackupError(`${fileName}: configuration database could not be opened (${e.message}).`);
  }

  // UDT index: lower-case stem -> { xml|suffix: {zip, name} }
  const udt = new Map();
  const add = (z, member) => {
    const base = member.split("/").pop();
    let stem, key;
    if (base.endsWith(".xml")) {
      stem = base.slice(0, -4);
      key = "xml";
    } else if (base.endsWith(".cdata") && base.includes("___")) {
      const i = base.indexOf("___");
      stem = base.slice(0, i);
      key = base.slice(i + 3, -6);
    } else return;
    const e = udt.get(stem.toLowerCase()) || {};
    if (!e[key] || e[key].nested) e[key] = { zip: z, name: member, nested: z !== zip };
    udt.set(stem.toLowerCase(), e);
  };
  for (const n of names) {
    if (!n.startsWith("UDT/") || n.endsWith("/")) continue;
    if (n.toLowerCase().endsWith(".zip")) {
      try {
        const inner = await env.JSZip.loadAsync(await zip.file(n).async("uint8array"));
        for (const iname of Object.keys(inner.files)) if (!inner.files[iname].dir) add(inner, iname);
      } catch {
        /* ignore unreadable nested archive */
      }
    } else add(zip, n);
  }

  async function udtContent(typeName) {
    const stem = typeName.split(".").pop().toLowerCase();
    const cands = typeName.startsWith("private.") ? [stem, stem.replace(/^c/, "")] : [stem];
    for (const s of cands) {
      const e = udt.get(s);
      if (!e) continue;
      const out = { xml: null, files: {} };
      for (const [key, ref] of Object.entries(e)) {
        const bytes = await ref.zip.file(ref.name).async("uint8array");
        if (key === "xml") out.xml = new TextDecoder().decode(bytes);
        else out.files[key] = await maybeGunzip(bytes, env);
      }
      return out;
    }
    return null;
  }

  return { info, db, udtContent, close: () => db.close() };
}
