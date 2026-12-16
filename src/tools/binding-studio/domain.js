// Binding Studio domain: paths, endpoints, references and rules (scopes).
// Pure functions, no XML/DOM. Ported from Binding Studio 4.0 engine/domain.py.
//
// A path is an array of name tokens, e.g. ["Site", "Application", "AV1"].
// An endpoint is { path, property }. A binding is
// { source: Endpoint, destination: Endpoint, reference, attributes: [[name, value], ...] (sorted) }.

export const TOOL_VERSION = "4.5.0";

/** "/Site/Application" -> ["Site", "Application"] */
export function absolute(value) {
  if (typeof value !== "string" || !value.startsWith("/")) throw new Error("An absolute server/object path is required");
  const tokens = value.slice(1).split("/");
  if (tokens.some((t) => !t || t === "." || t === "..")) throw new Error("Non-canonical absolute path");
  return tokens;
}

export const pathText = (path) => "/" + path.join("/");
export const pathKey = pathText; // names never contain "/", so the text is a unique key
export const endpointKey = (e) => `${pathKey(e.path)}\n${e.property}`;
export const endpointLabel = (e) => `${pathText(e.path)}#${e.property}`;
export const isUnder = (path, container) => container.length <= path.length && container.every((t, i) => path[i] === t);
export const samePath = (a, b) => a.length === b.length && isUnder(a, b);

/** Python tuple ordering for paths: token by token, shorter first on a common prefix. */
export function comparePaths(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length - b.length;
}
export const compareEndpoints = (a, b) => comparePaths(a.path, b.path) || (a.property < b.property ? -1 : a.property > b.property ? 1 : 0);

/** Identity of a binding for set comparisons. */
export const bindingKey = (b) => JSON.stringify([endpointKey(b.source), endpointKey(b.destination), b.reference, b.attributes]);
export const sortAttributes = (pairs) => [...pairs].sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0));

/**
 * Resolve an EBO reference. References in exports are relative to the owning OBJECT,
 * absolute ("/Server/..."), or server-relative ("~/System/...").
 */
export function resolve(owner, reference, server = null) {
  if (!reference) throw new Error("Empty reference");
  if (reference.startsWith("~/")) {
    if (!server) throw new Error("Server-relative reference requires server context");
    return resolve(server, reference.slice(2));
  }
  const absolutePath = reference.startsWith("/");
  const result = absolutePath ? [] : [...owner];
  for (const token of reference.split("/")) {
    if (token === "" || token === ".") continue;
    if (token === "..") {
      // A relative reference stays on its server: it may not climb above the server name.
      if (result.length <= (absolutePath ? 0 : 1)) throw new Error("Reference escapes root");
      result.pop();
    } else result.push(token);
  }
  if (!result.length) throw new Error("Reference resolves to empty root");
  return result;
}

/** Reference text from owner to source on the same server, e.g. "../../Net/Dev/AI1". */
export function relative(owner, source) {
  if (!owner.length || !source.length || owner[0] !== source[0])
    throw new Error("Cross-server binding requires an explicit supported profile");
  let shared = 0;
  while (shared < Math.min(owner.length, source.length) && owner[shared] === source[shared]) shared++;
  return [...Array(owner.length - shared).fill(".."), ...source.slice(shared)].join("/") || ".";
}

// ---------------------------------------------------------------- rules (scopes)
// Field names are snake_case because a scope is also a mapping-file entry (3.0/4.0 format).

export const SCOPE_DEFAULTS = Object.freeze({
  matching: "exact",
  name_map: [], // [[destination name, source name or "/full/path"], ...]
  tag_map: [], // replicate_equipment: [[template tag, unit tag], ...] replaces the derived tag
  unit_map: [], // from_reference: [[reference unit name, unit name], ...] for a folder holding several units
  dest_prefix: "",
  dest_suffix: "",
  source_prefix: "",
  source_suffix: "",
  delta_filter: "0",
  retransmit: "0",
  transfer_rate: "10",
  status_point: "Device Status",
  source_property: "auto", // point_to_alarm: auto | Value | Reliability
});
const TEXT_FIELDS = [
  "matching",
  "dest_prefix",
  "dest_suffix",
  "source_prefix",
  "source_suffix",
  "delta_filter",
  "retransmit",
  "transfer_rate",
  "status_point",
  "source_property",
];

/** Full scope with defaults. source/destination are token arrays. */
export function makeScope(source, destination, scenario, options = {}) {
  return {
    source: [...source],
    destination: [...destination],
    scenario,
    ...SCOPE_DEFAULTS,
    ...options,
    name_map: (options.name_map || []).map((p) => [...p]),
    tag_map: (options.tag_map || []).map((p) => [...p]),
    unit_map: (options.unit_map || []).map((p) => [...p]),
  };
}

/** Mapping-file entry -> scope. Accepts 3.0 entries (token lists) and 4.0 entries ("/A/B" strings). */
export function scopeFromDict(s) {
  if (!s || typeof s !== "object") throw new Error("Mapping entries must be objects");
  const tokens = (v) =>
    typeof v === "string" ? absolute(v) : Array.isArray(v) && v.every((t) => typeof t === "string") ? [...v] : absolute(String(v));
  const options = {};
  for (const k of TEXT_FIELDS) if (s[k] !== undefined && s[k] !== null) options[k] = String(s[k]);
  if (s.name_map !== undefined) {
    if (!Array.isArray(s.name_map) || !s.name_map.every((p) => Array.isArray(p) && p.length === 2))
      throw new Error("name_map must be a list of [destination, source] pairs");
    options.name_map = s.name_map.map(([d, x]) => [String(d), String(x)]);
  }
  if (s.tag_map !== undefined) {
    if (!Array.isArray(s.tag_map) || !s.tag_map.every((p) => Array.isArray(p) && p.length === 2))
      throw new Error("tag_map must be a list of [template tag, unit tag] pairs");
    options.tag_map = s.tag_map.map(([a, b]) => [String(a), String(b)]);
  }
  if (s.unit_map !== undefined) {
    if (!Array.isArray(s.unit_map) || !s.unit_map.every((p) => Array.isArray(p) && p.length === 2))
      throw new Error("unit_map must be a list of [reference unit, unit] pairs");
    options.unit_map = s.unit_map.map(([a, b]) => [String(a), String(b)]);
  }
  if (typeof s.scenario !== "string") throw new Error("Mapping entry has no scenario");
  return makeScope(tokens(s.source), tokens(s.destination), s.scenario, options);
}

/** Scope -> mapping-file entry (4.0 form). */
export function scopeToDict(s) {
  const out = { source: pathText(s.source), destination: pathText(s.destination), scenario: s.scenario };
  for (const k of TEXT_FIELDS) out[k] = s[k];
  out.name_map = s.name_map.map((p) => [...p]);
  if (s.tag_map?.length) out.tag_map = s.tag_map.map((p) => [...p]);
  if (s.unit_map?.length) out.unit_map = s.unit_map.map((p) => [...p]);
  return out;
}

export const scopeIdentity = (s) => `${s.scenario}\n${pathKey(s.source)}\n${pathKey(s.destination)}`;
