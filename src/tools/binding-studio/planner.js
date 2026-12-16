// Conservative planning and graph validation; never changes an existing edge.
// Ported from 4.0 engine/planner.py. Statuses, reasons and rules are unchanged.

import {
  endpointKey,
  pathKey,
  comparePaths,
  compareEndpoints,
  isUnder,
  pathText,
  relative,
  resolve,
  samePath,
  sortAttributes,
} from "./domain.js";
import { matchKey, stripAffix, containerKey } from "./matching.js";
import { GENERIC, isLinkTarget } from "./scenarios.js";
import { CandidateIndex, choose, methodLabel, MATCHING } from "./candidates.js";
import { deriveTag, unitGroups, unitSwapper, unitsSwapper } from "./equipment.js";

// Capability table deliberately limited to proven roles. Unknown semantics are never permission to write.
export const PAIRS = Object.freeze({
  tcp_to_iv: [
    ["modbus.point.AnalogInput", "server.point.AV"],
    ["modbus.point.BinaryInput", "server.point.BV"],
    ["modbus.point.BinaryInputBitmask", "server.point.BV"],
  ],
  iv_to_local: [
    ["server.point.AV", "modbus.point.AnalogValue"],
    ["server.point.BV", "modbus.point.BinaryValue"],
  ],
  iv_to_output: [
    ["server.point.BV", "modbus.point.BinaryOutput"],
    ["server.point.AV", "modbus.point.AnalogOutput"], // unit 12: speed/valve commands
  ],
  device_status_to_iv: [["modbus.network.TCPDevice", "server.point.BV"]],
});
// Replicate equipment (unit 12) maps a template unit's bindings, not names; program task (unit 13) gives
// every program the chosen task. Both have their own planner.
export const SCENARIOS = Object.freeze([
  ...Object.keys(PAIRS),
  ...Object.keys(GENERIC),
  "replicate_equipment",
  "program_task",
  "graphic_links",
  "from_reference",
]);
const TASK_PROGRAMS = new Set(["menta.Program", "script.Program"]);
export const UPSTREAM = Object.freeze(["tcp_to_iv", "device_status_to_iv"]); // planned before publishing scenarios
const FEEDS_VARIABLES = Object.freeze(["io_to_iv", "program_output_to_iv", "point_to_iv"]); // also planned first
const OPEN = new Set(["unmatched", "ambiguous"]);
export const WARNING_CODES = Object.freeze(new Set(["external_not_supplied", "version_not_qualified"]));
export const QUALIFIED_VERSIONS = Object.freeze(["7.1.2.171", "7.1.1.132"]);
export const WRAPPERS = Object.freeze(["modbus.point.ModbusRegisterGroup", "modbus.point.BitmaskOutputRegister"]);
const pairSet = (scenario) => new Set(PAIRS[scenario].map(([a, b]) => `${a}>${b}`));
export const sourceTypes = (scenario) => new Set(PAIRS[scenario].map(([a]) => a));
export const destinationTypes = (scenario) => new Set(PAIRS[scenario].map(([, b]) => b));

/** Attributes of a proposed <Reference>. Defaults reproduce 3.0 exactly. An object reference (a link,
 * a task: sourceProperty "") has no Property attribute, as WorkStation writes it. */
export function referenceAttributes(scope, sourceProperty = "Value") {
  if (!/^-?\d+(\.\d+)?$/.test(scope.delta_filter)) throw new Error("DeltaFilter must be numeric");
  if (scope.retransmit !== "0" && scope.retransmit !== "1") throw new Error("Retransmit must be 0 or 1");
  if (!/^[1-9]\d{0,5}$/.test(scope.transfer_rate)) throw new Error("TransferRate must be a positive integer");
  return [
    ["DeltaFilter", scope.delta_filter],
    ...(sourceProperty === "" ? [] : [["Property", sourceProperty]]),
    ["Retransmit", scope.retransmit],
    ["TransferRate", scope.transfer_rate],
  ];
}

const decision = (destination, status, reason, binding = null) => ({ destination, status, reason, binding });
const push = (map, key, value) => (map.has(key) ? map.get(key).push(value) : map.set(key, [value]));

export class Project {
  /**
   * @param {Iterable<object>} documents parsed exports (reader.js) and at most one backup (backup.js)
   * @param {{reference?: Project}} [options] a bound similar system to bind like (unit 13); never written
   */
  constructor(documents, { reference = null } = {}) {
    this.reference = reference;
    this.documents = [];
    this.objects = new Map(); // pathKey -> object
    this.bindings = [];
    this.incoming = new Map(); // endpointKey -> bindings
    this.outgoing = new Map(); // endpointKey -> bindings
    this.servers = new Map(); // document id -> server path
    this.types = new Map(); // type name -> declaration
    this.shadowed = []; // { document, root, by, objects } parts of a larger export replaced by a dedicated export
    const seen = new Set();
    const docs = [];
    for (const doc of documents) {
      if (seen.has(doc.digest)) continue; // identical export supplied twice
      seen.add(doc.digest);
      docs.push(doc);
    }
    // An object belongs to the export whose root containing it is deepest, so a single graphic
    // exported on its own replaces the same graphic inside the full Application export.
    const rootOwner = new Map(); // root path key -> document id
    for (const doc of docs) for (const r of doc.roots) rootOwner.set(pathKey(r), rootOwner.has(pathKey(r)) ? null : doc.id);
    const ownerOf = (path) => {
      for (let i = path.length; i > 0; i--) {
        const k = pathKey(path.slice(0, i));
        if (rootOwner.has(k)) return rootOwner.get(k);
      }
      return null;
    };
    for (const doc of docs) {
      this.documents.push(doc);
      this.servers.set(doc.id, doc.server);
      for (const decl of doc.types) if (!this.types.has(decl.name)) this.types.set(decl.name, decl);
      const skipped = new Set();
      for (const obj of doc.objects) {
        const key = pathKey(obj.path);
        const owner = ownerOf(obj.path);
        if (owner && owner !== doc.id) {
          skipped.add(key);
          continue;
        }
        if (this.objects.has(key)) throw new Error("Overlapping exports require explicit reconciliation");
        this.objects.set(key, obj);
      }
      if (skipped.size) {
        const by = docs.find((d) => d.id === ownerOf(doc.objects.find((o) => skipped.has(pathKey(o.path))).path));
        this.shadowed.push({ document: doc.id, by: by.id, objects: skipped.size });
      }
      for (const edge of doc.bindings) {
        if (skipped.has(pathKey(edge.destination.path))) continue;
        this.bindings.push(edge);
        push(this.incoming, endpointKey(edge.destination), edge);
        push(this.outgoing, endpointKey(edge.source), edge);
      }
    }
  }

  object(path) {
    return this.objects.get(pathKey(path)) || null;
  }

  /** Graph/export issues: [{ code, path }]. Same codes as 3.0/4.0. */
  validate() {
    const issues = [];
    for (const doc of this.documents) {
      if (!QUALIFIED_VERSIONS.includes(doc.version)) issues.push({ code: "version_not_qualified", path: doc.server });
      if (doc.exportMode === "Standard") issues.push({ code: "standard_export_omits_bindings", path: doc.server });
    }
    for (const edges of this.incoming.values())
      if (edges.length > 1) issues.push({ code: "multiple_writers", path: edges[0].destination.path });
    for (const edge of this.bindings)
      if (!this.objects.has(pathKey(edge.source.path))) issues.push({ code: "external_not_supplied", path: edge.source.path });

    // Iterative strongly connected components (Kosaraju), O(V+E), bounded stack.
    const vertex = new Map();
    const adjacency = new Map();
    const reverse = new Map();
    for (const edge of this.bindings) {
      const s = endpointKey(edge.source);
      const d = endpointKey(edge.destination);
      vertex.set(s, edge.source);
      vertex.set(d, edge.destination);
      push(adjacency, s, d);
      push(reverse, d, s);
    }
    const order = [];
    const seen = new Set();
    const sorted = [...vertex.keys()].sort((a, b) => compareEndpoints(vertex.get(a), vertex.get(b)));
    for (const v of sorted) {
      if (seen.has(v)) continue;
      seen.add(v);
      const stack = [[v, 0]];
      while (stack.length) {
        const top = stack[stack.length - 1];
        const next = (adjacency.get(top[0]) || [])[top[1]++];
        if (next === undefined) {
          order.push(top[0]);
          stack.pop();
        } else if (!seen.has(next)) {
          seen.add(next);
          stack.push([next, 0]);
        }
      }
    }
    seen.clear();
    for (const v of order.reverse()) {
      if (seen.has(v)) continue;
      const component = [];
      const todo = [v];
      seen.add(v);
      while (todo.length) {
        const node = todo.pop();
        component.push(node);
        for (const n of reverse.get(node) || [])
          if (!seen.has(n)) {
            seen.add(n);
            todo.push(n);
          }
      }
      if (component.length > 1 || (adjacency.get(v) || []).includes(v)) {
        for (const k of component.sort((a, b) => compareEndpoints(vertex.get(a), vertex.get(b))))
          issues.push({ code: "cycle", path: vertex.get(k).path });
      }
    }
    return issues;
  }

  /** True when `target` is reachable from `start` through existing and `extra` edges. */
  reaches(start, target, extra = []) {
    const adjacency = new Map();
    for (const edge of extra) push(adjacency, endpointKey(edge.source), edge.destination);
    const goal = endpointKey(target);
    const todo = [start];
    const seen = new Set();
    while (todo.length) {
      const here = todo.pop();
      const key = endpointKey(here);
      if (key === goal) return true;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const e of this.outgoing.get(key) || []) todo.push(e.destination);
      for (const d of adjacency.get(key) || []) todo.push(d);
    }
    return false;
  }

  /**
   * The object at `swapped`; else the only object of the original's type under `within` whose name is
   * the swapped name (exact, then ignoring case and separators), searched from the nearest existing
   * folder of the wanted path outwards. Unit names carry their tag, so they
   * are unique on a server; anything else is not guessed (null). `type`: the original's type when the
   * original is not in this project (a reference system, unit 13).
   * @returns {{path: string[], moved: boolean} | null}
   */
  counterpart(original, swapped, within, type = this.object(original)?.type) {
    if (this.object(swapped)) return { path: swapped, moved: false };
    if (!type) return null;
    if (!this.nameIndex) {
      this.nameIndex = new Map();
      for (const o of this.objects.values()) {
        push(this.nameIndex, `=${o.path.at(-1)}\n${o.type}`, o);
        push(this.nameIndex, `~${matchKey(o.path.at(-1), "normalized")}\n${o.type}`, o);
      }
    }
    // Nearest first (unit 13): the deepest folder of the wanted path that exists, then outwards to
    // `within`. A name every unit has ("Auto_Man") is unique inside its own unit folder even when the
    // folders inside the unit were renamed. Several at the nearest level that has any: not guessed.
    const keys = [`=${swapped.at(-1)}\n${type}`, `~${matchKey(swapped.at(-1), "normalized")}\n${type}`];
    for (let level = swapped.length - 1; level >= within.length; level--) {
      const folder = swapped.slice(0, level);
      if (level > within.length && !this.object(folder)) continue;
      for (const key of keys) {
        const found = (this.nameIndex.get(key) || []).filter((o) => isUnder(o.path, folder));
        if (found.length === 1) return { path: found[0].path, moved: true };
        if (found.length > 1) return null;
      }
    }
    return null;
  }

  checkScope(scope) {
    if (!SCENARIOS.includes(scope.scenario)) throw new Error("Unsupported scenario");
    if (scope.scenario === "from_reference") {
      // The source folder is in the reference system (unit 13), which may be another server.
      if (!this.reference) throw new Error("Add a reference system (a bound backup or exports) to bind like it");
      if (!this.reference.object(scope.source)) throw new Error("Source folder not in the reference system");
      if (!this.object(scope.destination)) throw new Error("Scope container not in supplied exports");
      if (!MATCHING.includes(scope.matching)) throw new Error("Unknown matching criterion");
      referenceAttributes(scope);
      return;
    }
    if (!scope.source.length || !scope.destination.length || scope.source[0] !== scope.destination[0])
      throw new Error("Scope crosses server boundary");
    for (const path of [scope.source, scope.destination])
      if (!this.object(path)) throw new Error("Scope container not in supplied exports");
    if (!samePath(this.servers.get(this.object(scope.source).document), this.servers.get(this.object(scope.destination).document)))
      throw new Error("Scope crosses server boundary");
    if (!MATCHING.includes(scope.matching)) throw new Error("Unknown matching criterion");
    if (scope.scenario === "copy_bindings" && (isUnder(scope.source, scope.destination) || isUnder(scope.destination, scope.source)))
      throw new Error("Copy: the reference and the new object must be different and not inside each other");
    if (scope.scenario === "replicate_equipment" && (isUnder(scope.source, scope.destination) || isUnder(scope.destination, scope.source)))
      throw new Error("Replicate: the template unit and the other unit must be different folders, not inside each other");
    referenceAttributes(scope);
  }

  statusTargets(scope) {
    return [...this.objects.values()].filter(
      (o) => isUnder(o.path, scope.destination) && o.type === "server.point.BV" && o.path[o.path.length - 1] === scope.status_point,
    );
  }

  hasAncestor(path, type) {
    for (let i = 1; i < path.length; i++) if (this.object(path.slice(0, i))?.type === type) return true;
    return false;
  }

  makeEdge(source, destination, scope, sourceProperty = "Value") {
    const reference = relative(destination.path, source.path);
    if (!samePath(resolve(destination.path, reference), source.path)) throw new Error("Generated path failed independent resolution");
    return {
      source,
      destination,
      reference,
      attributes: sortAttributes([...referenceAttributes(scope, sourceProperty), ["Object", reference]]),
    };
  }

  /**
   * Decide every destination point covered by the rules.
   * @param {object[]} scopes
   * @returns {object[]} decisions { destination, status, reason, binding }
   */
  plan(scopes) {
    const proposals = [];
    const decisions = [];
    const destinations = new Set();
    // Destinations owned by device-status scopes are decided there, not by a read scope on the same folder.
    const claimed = new Set();
    for (const scope of scopes) {
      if (scope.scenario !== "device_status_to_iv") continue;
      this.checkScope(scope);
      for (const t of this.statusTargets(scope)) claimed.add(endpointKey({ path: t.path, property: "Value" }));
    }
    // Rules that feed internal variables are planned before rules that read them.
    // Modbus reads first (4.0 order), then the other rules that feed internal variables, then copies
    // from a reference object (the most specific evidence), then the rest.
    const stage = (s) =>
      UPSTREAM.includes(s.scenario)
        ? 0
        : FEEDS_VARIABLES.includes(s.scenario)
          ? 1
          : s.scenario === "copy_bindings" || s.scenario === "replicate_equipment" || s.scenario === "from_reference"
            ? 2
            : 3;
    // Rules learned from a reference: units (deeper destinations) before the folder-wide rule, which
    // then only decides what the unit rules left open (unit 13).
    const depth = (s) => (s.scenario === "from_reference" ? s.destination.length : 0);
    const ordered = [...scopes].sort((a, b) => stage(a) - stage(b) || depth(b) - depth(a));
    const refused = new Map(); // destination key -> refusal, kept only if no later rule decides it
    for (const scope of ordered) {
      this.checkScope(scope);
      const start = decisions.length;
      this.planScope(scope, proposals, decisions, destinations, claimed);
      // Never assume (unit 13): a proposal that reads another unit's own object is withdrawn, so a
      // later rule (replicate, reference) can still decide the destination from its own unit.
      for (let i = decisions.length - 1; i >= start; i--) {
        const why = decisions[i].status === "proposed" && this.otherUnit(decisions[i], scope);
        if (!why) continue;
        const [d] = decisions.splice(i, 1);
        proposals.splice(proposals.indexOf(d.binding), 1);
        const key = endpointKey(d.destination);
        destinations.delete(key);
        refused.set(key, {
          ...d,
          status: "other_unit",
          reason: `${why}; refused. Use Replicate or Bind like a reference, or choose the source yourself`,
          candidates: [
            { ...d.binding.source, type: this.object(d.binding.source.path)?.type, method: d.match?.method, score: d.match?.score },
          ],
          binding: null,
          rule: scopes.indexOf(scope),
        });
      }
      // Each decision records which rule decided it and the name an explicit choice refers to.
      for (let i = 0; i < decisions.length; i++) {
        if (i < start && decisions[i].retakenBy !== scope) continue;
        delete decisions[i].retakenBy;
        decisions[i].rule = scopes.indexOf(scope);
        decisions[i].label ??=
          decisions[i].destination.property === "Value" ? decisions[i].destination.path.at(-1) : decisions[i].destination.property;
      }
    }
    // A refused destination no later rule proposed shows why it was refused, not just "unmatched".
    for (const [key, d] of refused) {
      if (!destinations.has(key)) decisions.push(d);
      else {
        const i = decisions.findIndex((x) => endpointKey(x.destination) === key);
        if (i >= 0 && decisions[i].status === "unmatched") decisions[i] = d;
      }
    }
    // A destination that only exists in a server backup cannot be written (unit 12): the engineer
    // exports its folder and adds the export, which then owns the object.
    const readOnly = new Set(this.documents.filter((d) => d.readOnly).map((d) => d.id));
    if (readOnly.size)
      for (const d of decisions) {
        if (d.status !== "proposed" || !readOnly.has(this.object(d.destination.path)?.document)) continue;
        d.status = "export_needed";
        d.reason = `Only in the server backup: export ${pathText(d.destination.path.slice(0, -1))} (Special) and add it to write this binding`;
      }
    return decisions;
  }

  /** The unit folder (one of a group of sibling units) a path lies in, or null. */
  unitOf(path) {
    if (!this._units) {
      this._units = new Map();
      for (const group of unitGroups(this)) for (const u of group) this._units.set(pathKey(u), { path: u, group });
    }
    for (let i = path.length - 1; i > 0; i--) {
      const u = this._units.get(pathKey(path.slice(0, i)));
      if (u) return u;
    }
    return null;
  }

  /**
   * Why a proposal reads another unit's own object, or "" (unit 13). A unit's bindings read its own
   * objects or shared ones; a sibling unit's object only when the slot names that unit (a link to
   * its graphic). A copy points its destination at the sources of the reference object as they
   * are: refused when they belong to the reference's own equipment (a folder with a number around
   * it) and the destination lies elsewhere. Explicit choices are the engineer's and never refused.
   */
  otherUnit(d, scope) {
    if (d.match?.method === "explicit") return "";
    const source = d.binding.source.path;
    const mine = this.unitOf(d.destination.path);
    const theirs = this.unitOf(source);
    if (mine && theirs && mine.path !== theirs.path && mine.group === theirs.group) {
      const names = unitSwapper(theirs.path.at(-1), mine.path.at(-1));
      if (!names?.has(d.destination.property)) return `Reads ${theirs.path.at(-1)}'s own object, not ${mine.path.at(-1)}'s`;
    }
    if (scope.scenario === "copy_bindings") {
      const owner = this.equipmentOf(scope.source);
      if (owner && !isUnder(d.destination.path, owner)) {
        if (isUnder(source, owner)) return `Copies a reference to ${owner.at(-1)}'s own object onto another equipment`;
        // A point outside the folder but named after it ("…/IO Bus/IO6/Fan-A-1_Speed").
        const theirs = this.equipmentOf(d.destination.path);
        const tag = theirs && theirs.length === owner.length ? unitSwapper(owner.at(-1), theirs.at(-1)) : null;
        if (tag && source.some((t) => tag.has(t)))
          return `Copies a reference to an object named after ${owner.at(-1)} onto another equipment`;
      }
    }
    return "";
  }

  /** The innermost folder around a path whose name carries a number (an equipment folder), or null. */
  equipmentOf(path) {
    for (let i = path.length - 1; i > 1; i--) {
      const folder = path.slice(0, i);
      if (/\d/.test(folder.at(-1)) && this.object(folder)?.type === "system.base.Folder") return folder;
    }
    return null;
  }

  /** Plan one rule (Modbus workflows here; device status and application workflows delegate). */
  planScope(scope, proposals, decisions, destinations, claimed) {
    if (scope.scenario === "device_status_to_iv") {
      this.planDeviceStatus(scope, proposals, decisions, destinations);
      return;
    }
    if (scope.scenario === "replicate_equipment" || scope.scenario === "from_reference") {
      this.planReplicate(scope, proposals, decisions, destinations);
      return;
    }
    if (scope.scenario === "program_task") {
      this.planProgramTask(scope, proposals, decisions, destinations);
      return;
    }
    if (scope.scenario === "graphic_links") {
      this.planGraphicLinks(scope, proposals, decisions, destinations);
      return;
    }
    if (scope.scenario in GENERIC) {
      this.planGeneric(scope, proposals, decisions, destinations, claimed);
      return;
    }
    const pairs = pairSet(scope.scenario);
    const fromTypes = sourceTypes(scope.scenario);
    const aliases = new Map(scope.name_map);
    if (aliases.size !== scope.name_map.length || scope.name_map.some(([a, b]) => !a || !b))
      throw new Error("Duplicate/empty destination name mapping");
    const affix = Boolean(scope.dest_prefix || scope.dest_suffix);
    const keyMode = scope.matching === "similar" ? "normalized" : scope.matching; // similar = normalized index + fallback
    const sources = new Map(); // stripped key -> objects
    const sourcesByName = new Map(); // real name key -> objects (explicit name map)
    for (const obj of this.objects.values()) {
      if (!isUnder(obj.path, scope.source) || !fromTypes.has(obj.type)) continue;
      const name = obj.path[obj.path.length - 1];
      const stem = stripAffix(name, scope.source_prefix, scope.source_suffix);
      const key = stem ? matchKey(stem, keyMode) : "";
      if (key) push(sources, key, obj);
      push(sourcesByName, matchKey(name, keyMode), obj);
    }
    let targets = [...this.objects.values()].filter(
      (o) =>
        isUnder(o.path, scope.destination) &&
        (o.type.startsWith("server.point.") || o.type.startsWith("modbus.point.")) &&
        !WRAPPERS.includes(o.type),
    );
    if (scope.scenario === "iv_to_output") targets = targets.filter((o) => destinationTypes("iv_to_output").has(o.type));
    for (const target of targets.sort((a, b) => comparePaths(a.path, b.path))) {
      const endpoint = { path: target.path, property: "Value" };
      const key = endpointKey(endpoint);
      if (claimed.has(key)) continue;
      if (destinations.has(key)) throw new Error("Destination occurs in overlapping scopes");
      destinations.add(key);
      const ownName = target.path[target.path.length - 1];
      const explicit = aliases.has(ownName);
      const name = explicit ? aliases.get(ownName) : stripAffix(ownName, scope.dest_prefix, scope.dest_suffix);
      const compatible = (s) => pairs.has(`${s.type}>${target.type}`);
      let candidates = [];
      let match = null;
      if (explicit && name.startsWith("/")) {
        const chosen = this.object(name.slice(1).split("/"));
        candidates = chosen && compatible(chosen) ? [chosen] : [];
      } else if (name) {
        const k = matchKey(name, keyMode);
        // Bug fix (4.0): an explicit map names the real source point, so it is looked up by the
        // real name first; the stripped key is the fallback (4.0 only used the stripped key).
        candidates = ((explicit && sourcesByName.get(k)) || sources.get(k) || []).filter(compatible);
        if (scope.matching === "similar" && !explicit && candidates.length !== 1) {
          const index = new CandidateIndex(
            [...this.objects.values()].filter((o) => isUnder(o.path, scope.source) && fromTypes.has(o.type)),
            (o) => stripAffix(o.path[o.path.length - 1], scope.source_prefix, scope.source_suffix),
          );
          const ranked = index.rank(name, {
            mode: "similar",
            context: target.path.slice(scope.destination.length, -1),
            destination: target.path,
            accepts: compatible,
          });
          const verdict = choose(ranked);
          candidates = verdict.pick ? [verdict.pick.obj] : ranked.map((r) => r.obj);
          if (verdict.pick) match = { method: verdict.pick.method, score: verdict.pick.score };
        }
      }
      const existing = this.incoming.get(key) || [];
      if (existing.length) {
        const identical =
          existing.length === 1 &&
          candidates.length === 1 &&
          endpointKey(existing[0].source) === endpointKey({ path: candidates[0].path, property: "Value" });
        decisions.push(
          decision(
            endpoint,
            identical ? "already_bound" : "occupied",
            "Existing reference preserved; destination cannot be overwritten",
            identical ? existing[0] : null,
          ),
        );
        continue;
      }
      if (!name) {
        decisions.push(decision(endpoint, "unmatched", "Destination name does not carry the scope prefix/suffix rule"));
        continue;
      }
      if (candidates.length !== 1) {
        decisions.push(
          decision(
            endpoint,
            candidates.length > 1 ? "ambiguous" : "unmatched",
            "Requires one exact-name, compatible source in explicit scope",
          ),
        );
        continue;
      }
      const source = { path: candidates[0].path, property: "Value" };
      const rolePath = scope.scenario === "tcp_to_iv" ? source.path : endpoint.path;
      const roleType = scope.scenario === "iv_to_local" ? "modbus.network.SlaveDevice" : "modbus.network.TCPDevice";
      if (!this.hasAncestor(rolePath, roleType)) {
        decisions.push(decision(endpoint, "unsupported_role", "Transport/device role is not supported by the verified profile"));
        continue;
      }
      const upstream = [
        ...(this.incoming.get(endpointKey(source)) || []),
        ...proposals.filter((e) => endpointKey(e.destination) === endpointKey(source)),
      ];
      if (scope.scenario === "iv_to_local" && upstream.length !== 1) {
        decisions.push(decision(endpoint, "upstream_not_established", "Publishing profile requires one existing incoming IV binding"));
        continue;
      }
      const edge = this.makeEdge(source, endpoint, scope);
      if (this.reaches(endpoint, source, proposals)) {
        decisions.push(decision(endpoint, "cycle", "Proposed edge would create feedback"));
        continue;
      }
      proposals.push(edge);
      const method = explicit
        ? "Explicit name map"
        : match && match.method !== "exact" && match.method !== "normalized"
          ? `${methodLabel(match.method)} (score ${match.score})`
          : (keyMode === "exact" ? "Exact" : "Normalized") + " name" + (affix ? " with prefix/suffix rule" : "");
      decisions.push({ ...decision(endpoint, "proposed", `${method} in explicit scope; review before export`, edge), match });
    }
  }

  /**
   * Application workflows (scenarios.js): every destination endpoint the rule covers gets a
   * decision; candidates are ranked by name (exact → normalized → equipment words removed →
   * last name part → similar) and folder proximity. Explicit map entries name the source by
   * name or by full path ("/Server/...").
   */
  planGeneric(scope, proposals, decisions, destinations, claimed) {
    const spec = GENERIC[scope.scenario];
    const aliases = new Map(scope.name_map);
    if (aliases.size !== scope.name_map.length || scope.name_map.some(([a, b]) => !a || !b))
      throw new Error("Duplicate/empty destination name mapping");
    const pool = spec.sources(this, scope);
    const indexes = new Map(); // one index per candidate-name variant (alarm names are stripped for alarm slots)
    const indexFor = (dest) => {
      const k = dest.wantsAlarm ? "alarm" : "value";
      if (!indexes.has(k)) indexes.set(k, new CandidateIndex(pool, (o) => spec.candidateName(o, scope, dest)));
      return indexes.get(k);
    };
    const dests = spec.destinations(this, scope).sort((a, b) => compareEndpoints(a.endpoint, b.endpoint));
    // Equipment folders: names with a number that are not the server's own infrastructure (IO modules, networks).
    const serverKey = matchKey(scope.destination[0], "normalized");
    const equipmentOf = (dest) =>
      dest.context.map((n) => matchKey(n, "normalized")).filter((k) => /\d/.test(k) && !k.includes(serverKey) && k.length >= 4);
    for (const dest of dests) {
      const endpoint = dest.endpoint;
      const key = endpointKey(endpoint);
      if (claimed.has(key)) continue;
      // Rules may overlap (an internal variable fed by IO or by a program; a graphic covered by a copy
      // rule and by the Graphics rule). In plan order, a later rule only decides what earlier rules left
      // unmatched or ambiguous; it never changes a destination that is already decided.
      let retake = -1;
      if (destinations.has(key)) {
        retake = decisions.findIndex((d) => endpointKey(d.destination) === key && OPEN.has(d.status));
        if (retake === -1) continue;
      }
      destinations.add(key);
      const record = (d) => {
        if (retake === -1) decisions.push(d);
        else if (!OPEN.has(d.status)) decisions[retake] = { ...d, retakenBy: scope };
      };
      const explicit = aliases.get(dest.label);
      let ranked;
      if (explicit) {
        // "/full/path" or "/full/path#Property" (program outputs, copied bindings: several per object).
        const [where, property] = explicit.split("#");
        const inPool = explicit.startsWith("/")
          ? pool.filter((o) => pathText(o.path) === where && (!property || o.property === property))
          : [];
        const chosen = inPool.length ? inPool : explicit.startsWith("/") ? [this.object(where.slice(1).split("/"))].filter(Boolean) : [];
        ranked = chosen.length
          ? chosen.map((obj) => ({ obj, name: obj.path.at(-1), method: "explicit", score: 1, near: 1 }))
          : indexFor(dest).rank(explicit, { mode: "exact", context: [], destination: endpoint.path, accepts: dest.accepts });
        ranked = ranked.filter((r) => dest.accepts(r.obj)).map((r) => ({ ...r, method: "explicit" }));
      } else {
        ranked = dest.key
          ? indexFor(dest).rank(dest.key, {
              mode: scope.matching,
              context: dest.context,
              destination: endpoint.path,
              accepts: dest.accepts,
              equipment: equipmentOf(dest),
            })
          : [];
        if (spec.adjust) ranked = spec.adjust(ranked, scope);
      }
      const candidates = ranked
        .slice(0, 5)
        .map((r) => ({ path: r.obj.path, property: r.obj.property, type: r.obj.type, method: r.method, score: r.score }));
      const verdict = explicit
        ? ranked.length === 1
          ? { status: "proposed", pick: ranked[0] }
          : { status: ranked.length ? "ambiguous" : "unmatched" }
        : choose(ranked);
      const sourceProperty = verdict.pick ? spec.sourceProperty(verdict.pick.obj, dest, scope) : "";
      const existing = this.incoming.get(key) || [];
      if (existing.length) {
        const identical =
          existing.length === 1 &&
          verdict.pick &&
          endpointKey(existing[0].source) === endpointKey({ path: verdict.pick.obj.path, property: sourceProperty });
        record({
          ...decision(
            endpoint,
            identical ? "already_bound" : "occupied",
            "Existing reference preserved; destination cannot be overwritten",
            identical ? existing[0] : null,
          ),
          candidates,
        });
        continue;
      }
      if (!dest.key && !explicit) {
        record({ ...decision(endpoint, "unmatched", "Destination name does not carry the scope prefix/suffix rule"), candidates });
        continue;
      }
      if (verdict.status !== "proposed") {
        const reason =
          verdict.status === "ambiguous"
            ? "Several sources match equally well; choose one"
            : candidates.length
              ? "No source matches closely enough; choose one or add a name map"
              : "No compatible source with a matching name in the rule's source folder";
        record({ ...decision(endpoint, verdict.status, reason), candidates });
        continue;
      }
      const source = { path: verdict.pick.obj.path, property: sourceProperty };
      const edge = this.makeEdge(source, endpoint, scope, sourceProperty);
      if (this.reaches(endpoint, source, proposals)) {
        record({ ...decision(endpoint, "cycle", "Proposed edge would create feedback"), candidates });
        continue;
      }
      proposals.push(edge);
      const match = { method: verdict.pick.method, score: verdict.pick.score };
      const how =
        match.method === "explicit"
          ? "Explicit choice"
          : `${methodLabel(match.method)}${match.method === "similar" ? ` (score ${match.score})` : ""}`;
      // The property read is a default, not evidence (an enumeration alarm with no bound example):
      // proposed for review, never selected automatically (unit 13).
      const unsure = match.method !== "explicit" && dest.propertyUnknown?.(verdict.pick.obj);
      if (unsure) match.score = Math.min(match.score, 0.9);
      const note = unsure ? `; reads ${sourceProperty} by default: no bound alarm of this type shows what it reads, check it` : "";
      record({ ...decision(endpoint, "proposed", `${how} in explicit scope${note}; review before export`, edge), match, candidates });
    }
  }

  /**
   * Replicate equipment (unit 12) and bind like a reference system (unit 13): every binding whose
   * destination lies in the template folder is carried to the same object of the destination folder,
   * with the equipment tag swapped in the destination and in the source. The template is in this
   * project (replicate_equipment) or in the reference project (from_reference: another server, or
   * the same design elsewhere; the tag may be the same, then only the server changes). Add-only.
   */
  planReplicate(scope, proposals, decisions, destinations) {
    const fromReference = scope.scenario === "from_reference";
    const tp = fromReference ? this.reference : this; // where the template and its bindings live
    const template = scope.source;
    const unit = scope.destination;
    const same = template.at(-1) === unit.at(-1) && !scope.tag_map.length;
    const identity = { swap: (t) => t, has: () => false };
    // A folder holding several units (a reference's Application folder) swaps each name by the unit it
    // belongs to (unit_map, learned from the unit rules); otherwise one tag, or none.
    const several = fromReference && same && scope.unit_map.length > 0;
    const swapper = several
      ? unitsSwapper(scope.unit_map)
      : same && fromReference
        ? identity
        : unitSwapper(template.at(-1), unit.at(-1), scope.tag_map);
    if (!swapper) throw new Error("Replicate: the two folder names do not differ by one equipment tag; add a tag map to the rule");
    // The same swap backwards (unit -> template), for a template's link to this unit.
    const back = several
      ? unitsSwapper(scope.unit_map.map(([a, b]) => [b, a]))
      : same && fromReference
        ? identity
        : unitSwapper(
            unit.at(-1),
            template.at(-1),
            scope.tag_map.map(([a, b]) => [b, a]),
          );
    const tServer = tp.servers.get(tp.object(template).document);
    const server = this.servers.get(this.object(unit).document);
    const onTarget = (path) => (isUnder(path, tServer) ? [...server, ...path.slice(tServer.length)] : path);
    const parent = template.slice(0, -1);
    const swapTokens = (tokens, sw = swapper) => tokens.map((t) => sw.swap(t));
    const relText = (path) => pathText(path.slice(template.length));
    const typeIn = (path) => tp.object(path)?.type;
    // Units are not always laid out alike (an IO module per unit, "Trend Log" vs "Trend Logs", an
    // extra sub-folder, "FCU 1-B-03" vs "FCU-1-B-03"): see counterpart().
    const counterpart = (original, swapped, within) => this.counterpart(original, swapped, within, typeIn(original));
    // The sibling unit folder a path lies in (same parent as the template, a name with a derivable tag).
    const siblingOf = (path) =>
      isUnder(path, parent) && path.length > parent.length && !isUnder(path, template) && deriveTag(template.at(-1), path[parent.length])
        ? path.slice(0, parent.length + 1)
        : null;
    const templateBindings = tp.bindings
      .filter((b) => isUnder(b.destination.path, template))
      .sort((a, b) => compareEndpoints(a.destination, b.destination));
    const verb = fromReference ? "Like the reference" : "Replicated from";
    for (const b of templateBindings) {
      const src = b.source.path;
      const sibling = siblingOf(src);
      // A link from the template to THIS unit ("Zone 2.Link" in Zone 1) becomes the unit's link back
      // to the template ("Zone 1.Link" in Zone 2); a slot naming another unit keeps pointing at it.
      const toThisUnit = Boolean(sibling && samePath(onTarget(sibling), unit)) && !same;
      const swappedProperty = toThisUnit && back ? back.swap(b.destination.property) : swapper.swap(b.destination.property);
      const wanted = [...unit, ...swapTokens(b.destination.path.slice(template.length))];
      const destPath = counterpart(b.destination.path, wanted, unit)?.path || wanted;
      // A slot keeps its own name when the object does not declare the swapped one (a site-wide graphic
      // whose slots were not renamed, unit 13).
      const slotsOf = this.types.get(this.object(destPath)?.type)?.slots;
      const property =
        slotsOf && !slotsOf.some((s) => s.name === swappedProperty) && slotsOf.some((s) => s.name === b.destination.property)
          ? b.destination.property
          : swappedProperty;
      const endpoint = { path: destPath, property };
      const key = endpointKey(endpoint);
      let retake = -1;
      if (destinations.has(key)) {
        retake = decisions.findIndex((d) => endpointKey(d.destination) === key && OPEN.has(d.status));
        if (retake === -1) continue;
      }
      destinations.add(key);
      const record = (d) => {
        if (retake === -1) decisions.push(d);
        else if (!OPEN.has(d.status)) decisions[retake] = { ...d, retakenBy: scope };
      };
      const from = `${relText(b.destination.path)}#${b.destination.property}`;
      const target = this.object(endpoint.path);
      if (!target) {
        record(decision(endpoint, "unmatched", `The unit has no counterpart of ${from}`));
        continue;
      }
      const decl = this.types.get(target.type);
      if (decl && endpoint.property !== "Task" && !decl.slots.some((s) => s.name === endpoint.property)) {
        record(decision(endpoint, "unmatched", `The unit's object has no slot ${endpoint.property} (template: ${from})`));
        continue;
      }
      // Where does the unit's binding read from?
      let sourcePath;
      let how;
      let moved = false;
      if (isUnder(src, template)) {
        const found = counterpart(src, [...unit, ...swapTokens(src.slice(template.length))], unit);
        if (!found) {
          record(decision(endpoint, "unmatched", `Counterpart of ${pathText(src)} not found in the unit`));
          continue;
        }
        ({ path: sourcePath, moved } = found);
        how = "same object of the unit";
      } else if (toThisUnit) {
        sourcePath = back ? onTarget([...template, ...swapTokens(src.slice(sibling.length), back)]) : null;
        if (!sourcePath || !this.object(sourcePath)) {
          record(decision(endpoint, "unmatched", `Counterpart of ${pathText(src)} not found in the template`));
          continue;
        }
        how = "link back to the template unit";
      } else if (sibling && !same) {
        // Another unit's object: kept only when the slot itself names that unit ("Zone 3.Link").
        if (!unitSwapper(sibling.at(-1), template.at(-1))?.has(b.destination.property) || !this.object(onTarget(src))) {
          record(decision(endpoint, "unmatched", `Points at another unit (${pathText(src)}); bind by hand`));
          continue;
        }
        sourcePath = onTarget(src);
        how = "the unit this slot names";
      } else {
        const swapped = isUnder(src, tServer) ? [...server, ...swapTokens(src.slice(tServer.length))] : src;
        if (samePath(swapped, onTarget(src)) && (!fromReference || this.object(swapped) || !tp.object(src))) {
          sourcePath = swapped;
          how = "shared object";
        } else {
          const found = counterpart(src, swapped, server);
          if (!found) {
            record(decision(endpoint, "unmatched", `Counterpart of ${pathText(src)} not found: ${pathText(swapped)}`));
            continue;
          }
          ({ path: sourcePath, moved } = found);
          how = samePath(swapped, onTarget(src)) ? "same object on this server" : "the unit's object (tag swapped)";
        }
      }
      if (moved) how += ", found by name in another folder: review";
      const source = { path: sourcePath, property: swapper.swap(b.source.property) };
      const existing = this.incoming.get(key) || [];
      if (existing.length) {
        const identical = existing.length === 1 && endpointKey(existing[0].source) === endpointKey(source);
        const templateSource = { path: onTarget(src), property: b.source.property };
        const copied =
          !identical &&
          !samePath(sourcePath, templateSource.path) &&
          existing.some((e) => endpointKey(e.source) === endpointKey(templateSource));
        record(
          decision(
            endpoint,
            identical ? "already_bound" : "occupied",
            copied
              ? "Still bound to the template's object (copied folder); remove that reference in WorkStation, then replicate"
              : "Existing reference preserved; destination cannot be overwritten",
            identical ? existing[0] : null,
          ),
        );
        continue;
      }
      const reference = samePath(sourcePath.slice(0, 1), endpoint.path.slice(0, 1))
        ? relative(endpoint.path, sourcePath)
        : pathText(sourcePath);
      if (!samePath(resolve(endpoint.path, reference, server), sourcePath)) throw new Error("Generated path failed independent resolution");
      // Same reference settings as the template's reference; Object and Property follow the new source.
      const attributes = b.attributes.filter(([k]) => k !== "Object" && k !== "Property");
      if (source.property) attributes.push(["Property", source.property]);
      attributes.push(["Object", reference]);
      const edge = { source, destination: endpoint, reference, attributes: sortAttributes(attributes) };
      if (this.reaches(endpoint, source, proposals)) {
        record(decision(endpoint, "cycle", "Proposed edge would create feedback"));
        continue;
      }
      proposals.push(edge);
      record({
        ...decision(endpoint, "proposed", `${verb} ${from}: ${how}; review before export`, edge),
        match: { method: fromReference ? "reference" : "replicate", score: moved ? 0.9 : 1 },
      });
    }
  }

  /** Program task (unit 13): every Function Block / Script program under the destination runs on the
   * rule's task (source = the task object). Object reference: no Property. */
  planProgramTask(scope, proposals, decisions, destinations) {
    const task = this.object(scope.source);
    if (!/Task/.test(task.type) || this.types.has(task.type))
      throw new Error("Program task: the source must be a task object (e.g. /Server/System/Tasks/Task 1)");
    const source = { path: task.path, property: "" };
    const programs = [...this.objects.values()]
      .filter((o) => isUnder(o.path, scope.destination) && TASK_PROGRAMS.has(this.types.get(o.type)?.base))
      .sort((a, b) => comparePaths(a.path, b.path));
    for (const program of programs) {
      const endpoint = { path: program.path, property: "Task" };
      const key = endpointKey(endpoint);
      if (destinations.has(key)) continue;
      destinations.add(key);
      const existing = this.incoming.get(key) || [];
      if (existing.length) {
        const identical = existing.length === 1 && endpointKey(existing[0].source) === endpointKey(source);
        decisions.push(
          decision(
            endpoint,
            identical ? "already_bound" : "occupied",
            "Existing task preserved; it cannot be overwritten",
            identical ? existing[0] : null,
          ),
        );
        continue;
      }
      const edge = this.makeEdge(source, endpoint, scope, "");
      proposals.push(edge);
      decisions.push({
        ...decision(endpoint, "proposed", `Runs on ${task.path.at(-1)}; review before export`, edge),
        match: { method: "explicit", score: 1 },
      });
    }
  }

  /**
   * Graphic links (unit 13): a graphic's link slot "… X.Link" opens the graphic, trend log or schedule
   * under the source folder whose name is X, or ends with X starting at a word ("Zone 2" ->
   * "Floor-zone 2"), ignoring case and separators; only when exactly one object fits. No Property.
   */
  planGraphicLinks(scope, proposals, decisions, destinations) {
    const targets = [...this.objects.values()].filter((o) => isUnder(o.path, scope.source) && isLinkTarget(this, o));
    const graphics = [...this.objects.values()]
      .filter((o) => isUnder(o.path, scope.destination) && this.types.get(o.type)?.base === "tgml.TGML")
      .sort((a, b) => comparePaths(a.path, b.path));
    // Words of a name: separators, lower->upper case and letter<->digit changes split it.
    const words = (name) => name.split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])/).filter(Boolean);
    const fits = (name, key) => {
      if (!key) return false;
      const w = words(name);
      for (let i = w.length - 1; i >= 0; i--) if (containerKey(w.slice(i).join(" ")) === key) return true;
      return false;
    };
    for (const g of graphics) {
      for (const slot of this.types.get(g.type).slots.filter((s) => s.kind === "ObjectReference" && s.name.endsWith(".Link"))) {
        const endpoint = { path: g.path, property: slot.name };
        const key = endpointKey(endpoint);
        if (destinations.has(key)) continue;
        destinations.add(key);
        const want = containerKey(slot.name.slice(0, -5).split(".").at(-1));
        const found = targets.filter((t) => !samePath(t.path, g.path) && fits(t.path.at(-1), want));
        const candidates = found.slice(0, 5).map((t) => ({ path: t.path, property: "", type: t.type, method: "segment", score: 0.88 }));
        const existing = this.incoming.get(key) || [];
        if (existing.length) {
          const identical = existing.length === 1 && found.length === 1 && samePath(existing[0].source.path, found[0].path);
          decisions.push({
            ...decision(
              endpoint,
              identical ? "already_bound" : "occupied",
              "Existing reference preserved; destination cannot be overwritten",
              identical ? existing[0] : null,
            ),
            candidates,
          });
          continue;
        }
        if (found.length !== 1) {
          decisions.push({
            ...decision(
              endpoint,
              found.length ? "ambiguous" : "unmatched",
              found.length ? "Several objects fit this link; choose one" : "No graphic, trend log or schedule with this name",
            ),
            candidates,
          });
          continue;
        }
        const edge = this.makeEdge({ path: found[0].path, property: "" }, endpoint, scope, "");
        proposals.push(edge);
        decisions.push({
          ...decision(endpoint, "proposed", `Link to ${found[0].path.at(-1)}; review before export`, edge),
          match: { method: "segment", score: 0.88 },
          candidates,
        });
      }
    }
  }

  planDeviceStatus(scope, proposals, decisions, destinations) {
    const device = this.object(scope.source);
    if (device.type !== "modbus.network.TCPDevice") throw new Error("Device status scope source must be a Modbus device");
    const source = { path: device.path, property: "Status" };
    for (const target of this.statusTargets(scope).sort((a, b) => comparePaths(a.path, b.path))) {
      const endpoint = { path: target.path, property: "Value" };
      const key = endpointKey(endpoint);
      if (destinations.has(key)) throw new Error("Destination occurs in overlapping scopes");
      destinations.add(key);
      const existing = this.incoming.get(key) || [];
      if (existing.length) {
        const identical = existing.length === 1 && endpointKey(existing[0].source) === endpointKey(source);
        decisions.push(
          decision(
            endpoint,
            identical ? "already_bound" : "occupied",
            "Existing reference preserved; destination cannot be overwritten",
            identical ? existing[0] : null,
          ),
        );
        continue;
      }
      const edge = this.makeEdge(source, endpoint, scope, "Status");
      if (this.reaches(endpoint, source, proposals)) {
        decisions.push(decision(endpoint, "cycle", "Proposed edge would create feedback"));
        continue;
      }
      proposals.push(edge);
      decisions.push(decision(endpoint, "proposed", "Device communication status in explicit device scope; review before export", edge));
    }
  }
}
