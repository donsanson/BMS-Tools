// Evidence-ranked rule suggestions. Never applied automatically.
// Ported from 4.0 engine/suggest.py: every candidate rule is planned for real and only
// offered when it would propose or confirm bindings.

import { makeScope, pathKey, isUnder } from "./domain.js";
import { containerKey, matchKey } from "./matching.js";
import { sourceTypes, destinationTypes } from "./planner.js";
import { GENERIC, parseGraphicSlot } from "./scenarios.js";
import { unitGroups } from "./audit.js";
import { unitSwapper } from "./equipment.js";

// export_needed: the binding is right but its object is only in a server backup (unit 12).
const USEFUL = ["proposed", "already_bound", "export_needed"];
const READ_POINTS = sourceTypes("tcp_to_iv");
const IV_POINTS = new Set(["server.point.AV", "server.point.BV"]);
const LOCAL_POINTS = destinationTypes("iv_to_local");
const MAX_AFFIX_WORK = 250_000; // name comparisons per container pair before affix detection is skipped

const useful = (counts) => USEFUL.reduce((n, s) => n + (counts.get(s) || 0), 0);

function simulate(project, scope) {
  try {
    const counts = new Map();
    for (const d of project.plan([scope])) counts.set(d.status, (counts.get(d.status) || 0) + 1);
    return counts;
  } catch {
    return null;
  }
}

/** Most frequent prefix/suffix explaining destination names as source name + affix. */
function affixes(destNames, sourceNames) {
  if (destNames.size * sourceNames.size > MAX_AFFIX_WORK) return [];
  const suffixes = new Map();
  const prefixes = new Map();
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const d of destNames) {
    if (sourceNames.has(d)) continue;
    for (const s of sourceNames) {
      if (d.length <= s.length) continue;
      if (d.startsWith(s)) bump(suffixes, d.slice(s.length));
      if (d.endsWith(s)) bump(prefixes, d.slice(0, d.length - s.length));
    }
  }
  const top = (m) => [...m].reduce((best, e) => (e[1] > best[1] ? e : best))[0];
  const out = [];
  if (suffixes.size) out.push({ dest_suffix: top(suffixes) });
  if (prefixes.size) out.push({ dest_prefix: top(prefixes) });
  return out;
}

const serverOf = (project, path) => project.servers.get(project.object(path).document);
const sameServer = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);

function rank(project, scenario, sources, destinations) {
  const best = [];
  for (const [dest, dnames] of destinations) {
    const options = [];
    for (const [src, snames] of sources) {
      if (pathKey(src) === pathKey(dest) || !sameServer(serverOf(project, src), serverOf(project, dest))) continue;
      const sameName = containerKey(src[src.length - 1]) === containerKey(dest[dest.length - 1]);
      let exact = 0;
      for (const n of dnames) if (snames.has(n)) exact++;
      // Names that differ only in case or separators ("FCU 1-A-02_Sts" / "FCU-1-A-02_Sts", unit 12).
      const normal = new Set([...snames].map((n) => matchKey(n, "normalized")));
      let normalized = 0;
      for (const n of dnames) if (normal.has(matchKey(n, "normalized"))) normalized++;
      if (!sameName && Math.max(exact, normalized) < 2) continue;
      const rules = [...(exact ? [{}] : []), ...(normalized > exact ? [{ matching: "normalized" }] : []), ...affixes(dnames, snames)];
      for (const rule of rules) {
        const scope = makeScope(src, dest, scenario, rule);
        const counts = simulate(project, scope);
        if (!counts) continue;
        const u = useful(counts);
        // Last: a narrower source folder beats the device that contains it (a gateway's unit folder).
        if (u) options.push({ rank: [u, sameName ? 1 : 0, Object.keys(rule).length ? 0 : 1, src.length], sameName, scope, counts, rule });
      }
    }
    if (!options.length) continue;
    const cmp = (a, b) => b.rank[0] - a.rank[0] || b.rank[1] - a.rank[1] || b.rank[2] - a.rank[2] || b.rank[3] - a.rank[3];
    options.sort(cmp); // stable: equal ranks keep discovery order, like Python's sort(reverse=True)
    const [top, second] = options;
    if (second && cmp(top, second) === 0 && pathKey(second.scope.source) !== pathKey(top.scope.source)) continue; // engineer must choose
    const total = [...top.counts.values()].reduce((a, b) => a + b, 0);
    let evidence = `${useful(top.counts)} of ${total} points match`;
    if (Object.keys(top.rule).length)
      evidence +=
        " using name rule " +
        Object.entries(top.rule)
          .map(([k, v]) => `${k.replace(/_/g, " ")} "${v}"`)
          .join(", ");
    evidence += "; container names " + (top.sameName ? "match" : "differ (matched on point names)");
    best.push({
      scope: top.scope,
      confidence: top.sameName ? "high" : "medium",
      evidence,
      counts: Object.fromEntries([...top.counts].sort()),
    });
  }
  // The planner forbids overlapping destinations: keep the stronger of nested folders.
  const strength = (s) => USEFUL.reduce((n, k) => n + (s.counts[k] || 0), 0);
  const accepted = [];
  for (const s of best.sort((a, b) => strength(b) - strength(a) || a.scope.destination.length - b.scope.destination.length)) {
    const d = s.scope.destination;
    if (accepted.some((a) => isUnder(a.scope.destination, d) || isUnder(d, a.scope.destination))) continue;
    accepted.push(s);
  }
  return accepted;
}

function directNames(project, types, containerOf) {
  const groups = new Map(); // pathKey -> [path, Set(names)]
  for (const obj of project.objects.values()) {
    if (!types.has(obj.type)) continue;
    const container = containerOf(obj);
    if (!container) continue;
    const k = pathKey(container);
    if (!groups.has(k)) groups.set(k, [container, new Set()]);
    groups.get(k)[1].add(obj.path[obj.path.length - 1]);
  }
  return [...groups.values()];
}

// IO points, outputs included: a variable may mirror an output's commanded value (unit 13).
const IO_INPUTS = { has: (t) => t.startsWith("io.point.") };

/**
 * One rule per application workflow and top-level folder of each server's Application folder
 * (Alarms, Trend Log, Programs, Graphics…), with similar-name matching, when it would bind something.
 */
function applicationSuggestions(project) {
  const out = [];
  for (const app of [...project.objects.values()].filter((o) => o.path.length === 2 && o.path[1] === "Application")) {
    for (const scenario of ["program_output_to_iv", "point_to_alarm", "point_to_trend", "point_to_program", "point_to_graphic"]) {
      const all = GENERIC[scenario].destinations(project, makeScope(app.path, app.path, scenario));
      const folders = new Map();
      for (const d of all)
        if (d.endpoint.path.length > app.path.length + 1)
          folders.set(d.endpoint.path[app.path.length], (folders.get(d.endpoint.path[app.path.length]) || 0) + 1);
      for (const [folder, n] of folders) {
        const scope = makeScope(app.path, [...app.path, folder], scenario, { matching: "similar" });
        const counts = simulate(project, scope);
        if (!counts || !useful(counts)) continue;
        out.push({
          scope,
          confidence: "medium",
          evidence: `${useful(counts)} of ${n} destinations would be bound or are already bound; similar names are marked for review`,
          counts: Object.fromEntries([...counts].sort()),
        });
      }
    }
  }
  return out;
}

const COPY_MIN_SHARED = 3; // slot names a reference must share with the new object
const slotName = (name) => matchKey(parseGraphicSlot(name).key, "normalized").replace(/\d+/g, (d) => d.replace(/^0+(?=\d)/, ""));

/**
 * Copy rules: a graphic or program with unbound slots, and the bound object of the same kind
 * (graphic or program) whose bound slot names it shares most. Offered only when the copy would
 * bind something.
 */
function copySuggestions(project) {
  const kindOf = (o) => {
    const t = project.types.get(o.type);
    if (!t?.slots.length) return null;
    return t.base === "tgml.TGML" ? "graphic" : t.slots.some((x) => x.variableReference === "Application") ? "program" : null;
  };
  const objects = [...project.objects.values()].filter(kindOf);
  const boundSlots = new Map(); // object path key -> normalized names of its bound slots
  for (const b of project.bindings) {
    const k = pathKey(b.destination.path);
    if (!boundSlots.has(k)) boundSlots.set(k, new Set());
    if (b.source?.property) boundSlots.get(k).add(slotName(b.destination.property));
  }
  const out = [];
  for (const target of objects) {
    const mine = project.types.get(target.type).slots.map((x) => slotName(x.name));
    const free = mine.length - (boundSlots.get(pathKey(target.path))?.size || 0);
    if (free <= 0) continue;
    let best = null;
    for (const ref of objects) {
      if (ref === target || kindOf(ref) !== kindOf(target)) continue;
      if (isUnder(ref.path, target.path) || isUnder(target.path, ref.path)) continue;
      // Copies keep the reference's sources as they are: never between two equipment folders
      // (unit 13). Replicate swaps the unit names instead.
      const equipment = project.equipmentOf(ref.path);
      if (equipment && !isUnder(target.path, equipment)) continue;
      const theirs = boundSlots.get(pathKey(ref.path));
      if (!theirs) continue;
      const shared = mine.filter((n) => theirs.has(n)).length;
      if (shared >= COPY_MIN_SHARED && (!best || shared > best.shared)) best = { ref, shared };
    }
    if (!best) continue;
    const scope = makeScope(best.ref.path, target.path, "copy_bindings", { matching: "similar" });
    const counts = simulate(project, scope);
    if (!counts?.get("proposed")) continue;
    out.push({
      scope,
      confidence: "medium",
      evidence: `${best.shared} slot names shared with the bound "${best.ref.path.at(-1)}"; ${counts.get("proposed")} bindings would be copied`,
      counts: Object.fromEntries([...counts].sort()),
    });
  }
  return out;
}

/**
 * Replicate rules (unit 12): for each unit of a group of sibling units, the sibling that would add
 * the most bindings is its template (ties: the one that agrees with more of its existing bindings).
 */
const MAX_UNITS = 40; // every unit is tried as every other unit's template
function replicateSuggestions(project) {
  const out = [];
  for (const group of unitGroups(project)) {
    if (group.length > MAX_UNITS) continue;
    const bound = new Set(group.filter((u) => project.bindings.some((b) => isUnder(b.destination.path, u))).map(pathKey));
    for (const unit of group) {
      let best = null;
      for (const template of group) {
        if (template === unit || !bound.has(pathKey(template))) continue;
        const counts = simulate(project, makeScope(template, unit, "replicate_equipment"));
        if (!counts) continue;
        const adds = (counts.get("proposed") || 0) + (counts.get("export_needed") || 0);
        const agree = counts.get("already_bound") || 0;
        if (adds && (!best || adds > best.adds || (adds === best.adds && agree > best.agree))) best = { template, counts, adds, agree };
      }
      if (!best) continue;
      out.push({
        scope: makeScope(best.template, unit, "replicate_equipment"),
        confidence: "high",
        evidence: `${best.adds} bindings of sibling unit "${best.template.at(-1)}" would be added (tag swapped); ${best.agree} already match`,
        counts: Object.fromEntries([...best.counts].sort()),
      });
    }
  }
  return out;
}

/**
 * Bind like a reference system (unit 13). (a) Units: a folder of this system whose name differs from
 * a bound folder of the reference by one tag, under the same parent folder, with at least half of the
 * object names alike, gets the reference folder that would add most. (b) The rest: each top folder
 * present in both systems (Application, …) gets one rule with the same names. Unit rules are planned
 * first; the folder-wide rule only decides what they left open.
 */
const MAX_REFERENCE_CANDIDATES = 40;
function referenceSuggestions(project) {
  const ref = project.reference;
  if (!ref || !project.documents.length || !ref.documents.length) return [];
  const server = project.documents[0].server;
  const refServer = ref.documents[0].server;
  const rel = (path, root) => path.slice(root.length);
  const boundIn = (folder) => ref.bindings.some((b) => isUnder(b.destination.path, folder));
  const names = (p, path) => {
    const out = new Set();
    for (const o of p.objects.values()) if (isUnder(o.path, path) && o.path.length > path.length) out.add(o.path.at(-1));
    return out;
  };
  const counts = (scope) => {
    const c = simulate(project, scope);
    return c ? { c, adds: (c.get("proposed") || 0) + (c.get("export_needed") || 0), agree: c.get("already_bound") || 0 } : null;
  };
  const out = [];
  const unitMap = []; // [reference unit name, unit name]: the natural counterparts of renamed units
  // (a) units: folders with a number in their name under a parent folder the reference also has
  const refFolders = new Map(); // relative parent key -> reference folders under it
  for (const o of ref.objects.values()) {
    if (o.type !== "system.base.Folder" || o.path.length <= refServer.length + 1 || !/\d/.test(o.path.at(-1))) continue;
    const k = pathKey(rel(o.path.slice(0, -1), refServer));
    if (!refFolders.has(k)) refFolders.set(k, []);
    refFolders.get(k).push(o.path);
  }
  const taken = [];
  const targets = [...project.objects.values()]
    .filter((o) => o.type === "system.base.Folder" && /\d/.test(o.path.at(-1)) && refFolders.has(pathKey(rel(o.path.slice(0, -1), server))))
    .sort((a, b) => a.path.length - b.path.length);
  for (const t of targets) {
    if (taken.some((u) => isUnder(t.path, u))) continue; // inside a unit already matched
    const name = t.path.at(-1);
    const siblings = refFolders.get(pathKey(rel(t.path.slice(0, -1), server)));
    const sameName = siblings.find((r) => r.at(-1) === name);
    if (sameName && boundIn(sameName)) continue; // the same-name rule (b) binds it like its namesake
    const related = siblings.filter((r) => r.at(-1) === name || unitSwapper(r.at(-1), name));
    if (!related.length) continue;
    // The natural counterpart (nearest name, bound or not) translates this unit's names elsewhere,
    // e.g. in a floor plan that shows every unit: only for a real rename.
    const natural = related.reduce((a, b) => (distance(b.at(-1), name) < distance(a.at(-1), name) ? b : a));
    const mine = names(project, t.path);
    let best = null;
    for (const r of related.filter((x) => x.at(-1) !== name && boundIn(x)).slice(0, MAX_REFERENCE_CANDIDATES)) {
      const sw = unitSwapper(r.at(-1), name);
      const theirs = [...names(ref, r)].map((n) => sw.swap(n));
      const shared = theirs.filter((n) => mine.has(n)).length;
      if (!theirs.length || shared * 2 < Math.max(theirs.length, mine.size)) continue;
      const scope = makeScope(r, t.path, "from_reference");
      const n = counts(scope);
      if (!n?.adds) continue;
      // Ties: the reference unit whose name is nearest ("A-4" for "B-4", not "C-4" or "A-1").
      const d = distance(r.at(-1), name);
      if (!best || n.adds > best.adds || (n.adds === best.adds && (d < best.d || (d === best.d && n.agree > best.agree))))
        best = { scope, ...n, d };
    }
    if (!best) continue;
    taken.push(t.path);
    if (natural.at(-1) !== name && !project.object([...t.path.slice(0, -1), natural.at(-1)])) unitMap.push([natural.at(-1), name]);
    out.push({
      scope: best.scope,
      confidence: "high",
      evidence: `${best.adds} bindings like "${best.scope.source.at(-1)}" in the reference system (tag swapped); ${best.agree} already match`,
      counts: Object.fromEntries([...best.c].sort()),
    });
  }
  // (b) the rest, same names: each top folder present in both systems. Objects named after a renamed
  // unit (a floor plan showing every fan) follow the unit's natural counterpart (unitMap).
  for (const o of ref.objects.values()) {
    if (o.path.length !== refServer.length + 1 || !boundIn(o.path)) continue;
    const mine = [...server, o.path.at(-1)];
    if (!project.object(mine)) continue;
    const scope = makeScope(o.path, mine, "from_reference", { unit_map: unitMap });
    const n = counts(scope);
    if (!n?.adds) continue;
    out.push({
      scope,
      confidence: "high",
      evidence: `${n.adds} bindings like the reference system's ${o.path.at(-1)} folder; ${n.agree} already match`,
      counts: Object.fromEntries([...n.c].sort()),
    });
  }
  return out;
}

/** Edit distance between two names, ignoring case. */
function distance(a, b) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Graphic links (unit 13): one rule per Application top folder with graphics whose links would be bound. */
function linkSuggestions(project) {
  const out = [];
  for (const app of [...project.objects.values()].filter((o) => o.path.length === 2 && o.path[1] === "Application")) {
    const folders = new Set(
      [...project.objects.values()]
        .filter((o) => o.path.length > 3 && isUnder(o.path, app.path) && project.types.get(o.type)?.base === "tgml.TGML")
        .map((o) => pathKey(o.path.slice(0, 3))),
    );
    for (const f of folders) {
      const scope = makeScope(app.path, project.objects.get(f).path, "graphic_links");
      const counts = simulate(project, scope);
      const adds = (counts?.get("proposed") || 0) + (counts?.get("export_needed") || 0);
      if (!adds) continue;
      out.push({
        scope,
        confidence: "medium",
        evidence: `${adds} graphic links open the graphic, trend log or schedule named in the link; review`,
        counts: Object.fromEntries([...counts].sort()),
      });
    }
  }
  return out;
}

/**
 * Program task (unit 13): the task most programs already run on, for every top folder of the
 * Application that has programs without a task.
 */
function taskSuggestions(project) {
  const uses = new Map();
  for (const b of project.bindings)
    if (b.destination.property === "Task" && project.object(b.source.path))
      uses.set(pathKey(b.source.path), (uses.get(pathKey(b.source.path)) || 0) + 1);
  if (!uses.size) return [];
  const [taskKey, count] = [...uses].reduce((best, e) => (e[1] > best[1] ? e : best));
  const task = project.objects.get(taskKey).path;
  const out = [];
  for (const app of [...project.objects.values()].filter((o) => o.path.length === 2 && o.path[1] === "Application")) {
    const folders = new Set(
      [...project.objects.values()]
        .filter(
          (o) =>
            o.path.length > 3 && isUnder(o.path, app.path) && ["menta.Program", "script.Program"].includes(project.types.get(o.type)?.base),
        )
        .map((o) => pathKey(o.path.slice(0, 3))),
    );
    for (const f of folders) {
      const scope = makeScope(task, project.objects.get(f).path, "program_task");
      const counts = simulate(project, scope);
      if (!counts?.get("proposed") && !counts?.get("export_needed")) continue;
      out.push({
        scope,
        confidence: "high",
        evidence: `${(counts.get("proposed") || 0) + (counts.get("export_needed") || 0)} programs without a task; ${count} programs already run on ${task.at(-1)}`,
        counts: Object.fromEntries([...counts].sort()),
      });
    }
  }
  return out;
}

/**
 * Suggested rules, sorted by workflow then destination.
 * @returns {{scope: object, confidence: "high"|"medium", evidence: string, counts: Record<string, number>}[]}
 */
export function rankSuggestions(project) {
  const deviceOf = (obj) => {
    for (let i = obj.path.length - 1; i > 0; i--)
      if (project.object(obj.path.slice(0, i))?.type === "modbus.network.TCPDevice") return obj.path.slice(0, i);
    return null;
  };
  const parent = (obj) => obj.path.slice(0, -1);
  // A gateway keeps one folder per unit under one device ("Gateway/FCU-1-A-02/..."): those
  // folders are sources too (unit 12).
  const unitFolderOf = (obj) => {
    const device = deviceOf(obj);
    return device && obj.path.length - 1 > device.length ? parent(obj) : null;
  };
  const devices = [...directNames(project, READ_POINTS, deviceOf), ...directNames(project, READ_POINTS, unitFolderOf)];
  const ivFolders = directNames(project, IV_POINTS, parent);
  const localFolders = directNames(project, LOCAL_POINTS, parent);
  const out = rank(project, "tcp_to_iv", devices, ivFolders);
  // Device communication status: only beside an accepted read scope with a matching BV.
  for (const s of [...out]) {
    const status = {
      ...s.scope,
      scenario: "device_status_to_iv",
      matching: "exact",
      dest_prefix: "",
      dest_suffix: "",
      source_prefix: "",
      source_suffix: "",
    };
    const counts = simulate(project, status);
    if (counts && useful(counts)) {
      out.push({
        scope: status,
        confidence: s.confidence,
        evidence: `"${status.status_point}" BV beside matched device points`,
        counts: Object.fromEntries([...counts].sort()),
      });
    }
  }
  out.push(...rank(project, "iv_to_local", ivFolders, localFolders));
  // Internal variables fed by IO points, in folders no Modbus rule already covers.
  const taken = out.filter((x) => x.scope.scenario === "tcp_to_iv").map((x) => x.scope.destination);
  const free = ivFolders.filter(([p]) => !taken.some((t) => isUnder(p, t) || isUnder(t, p)));
  out.push(...rank(project, "io_to_iv", directNames(project, IO_INPUTS, parent), free));
  out.push(...applicationSuggestions(project));
  out.push(...copySuggestions(project));
  out.push(...replicateSuggestions(project));
  out.push(...taskSuggestions(project));
  out.push(...linkSuggestions(project));
  out.push(...referenceSuggestions(project));
  const comparePath = (a, b) => (pathKey(a) < pathKey(b) ? -1 : pathKey(a) > pathKey(b) ? 1 : 0);
  return out.sort((a, b) =>
    a.scope.scenario < b.scope.scenario
      ? -1
      : a.scope.scenario > b.scope.scenario
        ? 1
        : comparePath(a.scope.destination, b.scope.destination),
  );
}
