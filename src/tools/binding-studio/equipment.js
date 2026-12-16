import { comparePaths, isUnder, pathKey } from "./domain.js";

const lastOf = (path) => path[path.length - 1];
// Equipment tags (unit 12): the part of a unit's names that differs between sibling units,
// e.g. "Fan A-1" / "Fan A-2" -> tag "A-1" -> "A-2". Pure functions, no project knowledge.
//
// One unit writes its tag in several forms ("Floor_Zone 1", "floor-zone 1", "Z1"), so a tag is matched
// with any separator (" ", "_", "-" or none) and any letter case, never inside a longer run
// ("A-1" never matches "A-10"), plus a short form (first letter + number) for word tags.

const RUN = /[A-Za-z]+|\d+/g;
const SEPARATORS = "[ _-]?";
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isDigits = (s) => /^\d+$/.test(s);

/** Letter and digit runs of a name: "FCU 1-A-01" -> ["FCU", "1", "A", "01"]. */
export const runs = (name) => name.match(RUN) || [];

/**
 * The tag that differs between two sibling unit names, or null when the names do not differ in
 * one clear window of runs (same run count, same run kinds, one contiguous difference).
 * @returns {{from: string[], to: string[]} | null} runs of the tag in each name
 */
export function deriveTag(templateName, unitName) {
  const a = runs(templateName);
  const b = runs(unitName);
  if (a.length !== b.length || !a.length) return null;
  const differ = [];
  for (let i = 0; i < a.length; i++) {
    if (isDigits(a[i]) !== isDigits(b[i])) return null;
    if (a[i].toLowerCase() !== b[i].toLowerCase()) differ.push(i);
  }
  if (!differ.length) return null;
  let lo = differ[0];
  let hi = differ[differ.length - 1];
  // The window must hold one letter run and one digit run ("A-1", "Zone 1"): extend to the
  // right first (a tag is usually letters then a number), then to the left.
  const has = (digits) => a.slice(lo, hi + 1).some((r) => isDigits(r) === digits);
  for (const digits of [true, false]) {
    if (has(digits)) continue;
    if (hi + 1 < a.length && isDigits(a[hi + 1]) === digits) hi++;
    else if (lo > 0 && isDigits(a[lo - 1]) === digits) lo--;
    else return null;
  }
  return { from: a.slice(lo, hi + 1), to: b.slice(lo, hi + 1) };
}

/** Keep the letter case of the text being replaced: "zone" -> "zone", "ZONE" -> "ZONE". */
function caseLike(sample, replacement) {
  if (isDigits(sample)) return replacement;
  if (sample === sample.toLowerCase()) return replacement.toLowerCase();
  if (sample === sample.toUpperCase() && sample.length > 1) return replacement.toUpperCase();
  return replacement;
}

/**
 * A tag swapper: swap(text) replaces every form of the tag; has(text) tells whether text carries it.
 * @param {{from: string[], to: string[]} | null} tag from deriveTag
 * @param {[string, string][]} [explicit] [[from, to], ...] literal pairs that replace the derived forms
 */
export function tagSwapper(tag, explicit = []) {
  const patterns = [];
  if (explicit.length) {
    for (const [from, to] of explicit) {
      if (!from) continue;
      const head = isDigits(from[0]) ? "\\d" : /[A-Za-z]/.test(from[0]) ? "[A-Za-z]" : null;
      const tail = isDigits(from.at(-1)) ? "\\d" : /[A-Za-z]/.test(from.at(-1)) ? "[A-Za-z]" : null;
      const re = new RegExp(`${head ? `(?<!${head})` : ""}${escape(from)}${tail ? `(?!${tail})` : ""}`, "g");
      patterns.push({ re, replace: () => to });
    }
  } else if (tag) {
    const { from, to } = tag;
    const first = isDigits(from[0]) ? "\\d" : "[A-Za-z]";
    const last = isDigits(from.at(-1)) ? "\\d" : "[A-Za-z]";
    const body = from.map((r) => `(${escape(r)})`).join(`(${SEPARATORS})`);
    patterns.push({
      re: new RegExp(`(?<!${first})${body}(?!${last})`, "gi"),
      // Groups alternate run, separator, run...: keep separators and case, swap the runs.
      replace: (...m) => {
        let out = "";
        for (let i = 0; i < from.length; i++) {
          out += caseLike(m[1 + 2 * i], to[i]);
          if (i < from.length - 1) out += m[2 + 2 * i];
        }
        return out;
      },
    });
    // Short form "Z1" for a word tag "Zone 1": first letter + the number, only for words of 3+ letters.
    const word = from.findIndex((r) => !isDigits(r));
    if (from.length === 2 && word === 0 && from[0].length >= 3 && isDigits(from[1]) && !isDigits(to[0])) {
      const short = new RegExp(`(?<![A-Za-z])(${escape(from[0][0])})(${escape(from[1])})(?!\\d)`, "gi");
      patterns.push({ re: short, replace: (m, l) => caseLike(l, to[0][0]) + to[1] });
    }
  }
  const swap = (text) => {
    let out = text;
    for (const p of patterns) out = out.replace(p.re, p.replace);
    return out;
  };
  const has = (text) => patterns.some((p) => new RegExp(p.re.source, p.re.flags.replace("g", "")).test(text));
  return { swap, has, active: patterns.length > 0 };
}

/**
 * Several units at once (unit 13): [[template unit name, unit name], ...]. Each text is swapped by the
 * first pair whose tag it carries, on the original text (never one swap after another, so "A-1" ->
 * "A-2" and "A-2" -> "A-3" cannot chain).
 */
export function unitsSwapper(pairs) {
  const swappers = pairs.map(([a, b]) => unitSwapper(a, b)).filter(Boolean);
  if (!swappers.length) return null;
  return {
    swap: (text) => {
      const s = swappers.find((x) => x.has(text));
      return s ? s.swap(text) : text;
    },
    has: (text) => swappers.some((x) => x.has(text)),
    active: true,
  };
}

/** Swapper between two unit folder names, or null when no tag can be derived and none is given. */
export function unitSwapper(templateName, unitName, explicit = []) {
  const tag = explicit.length ? null : deriveTag(templateName, unitName);
  const s = tagSwapper(tag, explicit);
  return s.active ? { ...s, tag } : null;
}

/**
 * Equipment units: sibling folders (same parent) whose names differ by one tag and whose contents
 * match once the tag is swapped (at least half of the object names), e.g. Fan A-1 … A-6.
 * IO modules (IO1 … IO10) hold different points, so they are not units.
 * @returns {string[][][]} groups of unit folder paths, each with at least two units
 */
export function unitGroups(project) {
  const children = new Map();
  for (const o of project.objects.values()) {
    if (o.system || o.type !== "system.base.Folder" || o.path.length < 2) continue;
    const k = pathKey(o.path.slice(0, -1));
    if (!children.has(k)) children.set(k, []);
    children.get(k).push(o.path);
  }
  const namesUnder = (folder) => {
    const out = new Set();
    for (const o of project.objects.values()) if (isUnder(o.path, folder) && o.path.length > folder.length) out.add(lastOf(o.path));
    return out;
  };
  const groups = [];
  for (const folders of children.values()) {
    const pending = folders.sort(comparePaths);
    while (pending.length > 1) {
      const ref = pending.shift();
      const group = [ref];
      for (let i = pending.length - 1; i >= 0; i--) if (deriveTag(lastOf(ref), lastOf(pending[i]))) group.push(pending.splice(i, 1)[0]);
      if (group.length < 2) continue;
      const refNames = namesUnder(ref);
      if (!refNames.size) continue;
      const alike = group.filter((u) => {
        if (u === ref) return true;
        const toRef = unitSwapper(lastOf(u), lastOf(ref));
        const names = [...namesUnder(u)].map((n) => toRef.swap(n));
        const shared = names.filter((n) => refNames.has(n)).length;
        return shared * 2 >= Math.max(names.length, refNames.size);
      });
      if (alike.length >= 2) groups.push(alike.sort(comparePaths));
    }
  }
  return groups;
}
