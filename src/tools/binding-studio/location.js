// Where does an export really live? Objects exported from a sub-folder (one graphic, one
// program folder) are written directly under the server in the file, but their relative
// references are relative to the folder they came from. Pure functions.

import { pathKey, pathText, resolve, isUnder } from "./domain.js";

/** Relative references of a document: [{ owner (path inside the export, without the location), reference }]. */
function relativeReferences(doc) {
  const rel = (path) => path.slice(doc.location.length);
  const out = [];
  for (const b of doc.bindings)
    if (!b.reference.startsWith("/") && !b.reference.startsWith("~/")) out.push({ owner: rel(b.destination.path), reference: b.reference });
  for (const u of doc.unresolved)
    if (!u.reference.startsWith("/") && !u.reference.startsWith("~/")) out.push({ owner: rel(u.path), reference: u.reference });
  return out;
}

/**
 * Infer each export's real parent folder from the other exports.
 * 1. A top-level object with the same name and type exists exactly once (deeper) in another export → its parent.
 * 2. Otherwise, when references escape the server root, the folder that resolves the most relative
 *    references to supplied objects (and strictly more than the runner-up).
 * 3. Otherwise the server root.
 * Only exports whose own place is settled count as evidence: an export that will itself move (its
 * top-level objects exist deeper elsewhere) would place others wrongly. Call again until nothing
 * changes (see service.js).
 * @param {object[]} documents parsed at their current location
 * @param {{twinsOnly?: boolean}} [options] only use rule 1 (used for the first passes)
 * @returns {Map<string, {location: string[], how: string}>} by document id, only where the location changes
 */
export function inferLocations(documents, { twinsOnly = false } = {}) {
  const result = new Map();
  const unsettled = new Set(documents.filter((d) => atRoot(d) && hasDeeperTwin(d, documents)));
  for (const doc of documents) {
    if (!atRoot(doc) || doc.readOnly) continue; // set explicitly, already placed, or a whole-server backup
    const others = documents.filter((d) => d !== doc && !unsettled.has(d) && pathKey(d.server) === pathKey(doc.server));
    if (!others.length || !doc.roots.length) continue;
    const otherObjects = new Map();
    for (const d of others) for (const o of d.objects) otherObjects.set(pathKey(o.path), o);

    // 1. Same top-level object elsewhere.
    const rootObjects = doc.objects.filter((o) => doc.roots.some((r) => pathKey(r) === pathKey(o.path)));
    const parents = new Set();
    let matched = true;
    for (const root of rootObjects) {
      // otherObjects is keyed by path, so the same object in a backup and in an export counts once.
      const twins = [...otherObjects.values()].filter(
        (o) => o.path.at(-1) === root.path.at(-1) && o.type === root.type && o.path.length > root.path.length,
      );
      if (twins.length !== 1) {
        matched = false;
        break;
      }
      parents.add(pathKey(twins[0].path.slice(0, -1)));
    }
    if (matched && parents.size === 1) {
      const location = [...parents][0].slice(1).split("/"); // names never contain "/"
      result.set(doc.id, { location, how: `same object found in another export` });
      continue;
    }

    // 2. Folder that resolves the escaping references.
    if (twinsOnly || !doc.unresolved.length) continue;
    const refs = relativeReferences(doc);
    const folders = new Map();
    for (const o of otherObjects.values())
      if (o.path.length > doc.server.length) folders.set(pathKey(o.path.slice(0, -1)), o.path.slice(0, -1));
    let best = null;
    let second = 0;
    for (const folder of folders.values()) {
      if (!isUnder(folder, doc.server)) continue;
      let hits = 0;
      for (const r of refs) {
        try {
          if (otherObjects.has(pathKey(resolve([...folder, ...r.owner], r.reference, doc.server)))) hits++;
        } catch {
          // escapes from this folder too: not a candidate for this reference
        }
      }
      if (!best || hits > best.hits) {
        second = best ? best.hits : 0;
        best = { folder, hits };
      } else if (hits > second) second = hits;
    }
    if (best && best.hits > 0 && best.hits > second)
      result.set(doc.id, { location: best.folder, how: `${best.hits} of ${refs.length} references resolve there` });
  }
  return result;
}

const atRoot = (doc) => doc.location.length === doc.server.length;

/** Does a top-level object of this export exist deeper in another export of the same server? */
function hasDeeperTwin(doc, documents) {
  const roots = doc.objects.filter((o) => doc.roots.some((r) => pathKey(r) === pathKey(o.path)));
  return documents.some(
    (d) =>
      d !== doc &&
      pathKey(d.server) === pathKey(doc.server) &&
      d.objects.some((o) => roots.some((r) => o.path.at(-1) === r.path.at(-1) && o.type === r.type && o.path.length > r.path.length)),
  );
}

export const locationText = (doc) => pathText(doc.location);
