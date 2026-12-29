// Shared helpers: severity ordering, value canonicalisation, line diff.

export const SEVERITIES = ["Critical", "High", "Medium", "Low", "Info", "OK"];
const SEV_RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));

export function worst(...sevs) {
  let best = "OK";
  for (const s of sevs) if (s && SEV_RANK[s] < SEV_RANK[best]) best = s;
  return best;
}

export function sevRank(s) {
  return SEV_RANK[s] ?? 99;
}

/** Lower a severity by one step (used for the System folder). */
export function downgrade(s) {
  if (s === "Critical") return "High";
  if (s === "High") return "Medium";
  if (s === "Medium") return "Low";
  return s;
}

/** Whitespace/formatting-insensitive form of an XML-ish string value. */
export function canonXml(s) {
  return s
    .replace(/\r/g, "")
    .replace(/>\s+</g, "><")
    .replace(/\s*=\s*/g, "=")
    .replace(/\s+\/>/g, "/>")
    .replace(/\s+>/g, ">")
    .replace(/[ \t\n]+/g, " ")
    .trim();
}

/**
 * Canonical comparison key for a value already decoded to a JS value.
 * `whole`: stored as a whole number, so every digit counts (device instances, registers).
 */
export function valueKey(v, whole = false) {
  if (v === null || v === undefined) return "null";
  // SBO stores some booleans as integers (1/0); EBO stores True/False.
  if (typeof v === "boolean") return v ? "n:1" : "n:0";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "n:" + String(v);
    if (Number.isInteger(v) && (whole || Math.abs(v) <= 2 ** 24)) return "n:" + v; // a float32 holds these exactly
    // Float32 vs double storage of the same configured value must match.
    return "n:" + String(Number(v.toPrecision(6)));
  }
  const s = String(v);
  if (s.trimStart().startsWith("<")) return "x:" + canonXml(s);
  return "s:" + s.replace(/\r\n/g, "\n").trim();
}

/** Building Operation timestamps: microseconds since 1970 shifted left 8 bits. */
export function formatTimestamp(raw) {
  const us = Number(raw) / 256;
  const d = new Date(us / 1000);
  if (!Number.isFinite(d.getTime()) || d.getUTCFullYear() < 1971 || d.getUTCFullYear() > 2200) {
    return String(raw);
  }
  return d
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d+Z$/, " UTC");
}

export function prettyNumber(n, typeName) {
  if (typeof n !== "number") return String(n);
  if (Number.isInteger(n)) return String(n);
  // Float properties are stored as float32: show the value as it was typed.
  const p = /Float|Real/i.test(typeName || "") ? 7 : 15;
  return String(Number(n.toPrecision(p)));
}

/**
 * Line diff (LCS). Returns rows of {op:'=', '-', '+', '~', a, b, ai, bi}.
 * Adjacent delete/insert runs are paired into '~' (changed) rows so the
 * output can be shown side by side.
 */
export function diffLines(aText, bText, maxCells = 6_000_000) {
  const a = aText.replace(/\r\n?/g, "\n").split("\n");
  const b = bText.replace(/\r\n?/g, "\n").split("\n");
  // Trim common prefix/suffix to keep the DP table small.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const rows = [];
  for (let i = 0; i < pre; i++) rows.push({ op: "=", a: a[i], b: b[i], ai: i + 1, bi: i + 1 });

  const mid = [];
  if (A.length * B.length > maxCells) {
    A.forEach((x, i) => mid.push({ op: "-", a: x, ai: pre + i + 1 }));
    B.forEach((x, i) => mid.push({ op: "+", b: x, bi: pre + i + 1 }));
  } else {
    const n = A.length,
      m = B.length;
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        dp[i * w + j] = A[i] === B[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    let i = 0,
      j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[i] === B[j]) {
        mid.push({ op: "=", a: A[i], b: B[j], ai: pre + i + 1, bi: pre + j + 1 });
        i++;
        j++;
      } else if (j < m && (i >= n || dp[i * w + j + 1] >= dp[(i + 1) * w + j])) {
        mid.push({ op: "+", b: B[j], bi: pre + j + 1 });
        j++;
      } else {
        mid.push({ op: "-", a: A[i], ai: pre + i + 1 });
        i++;
      }
    }
  }
  // Pair runs of '-' followed by '+' into '~'.
  for (let k = 0; k < mid.length;) {
    if (mid[k].op === "=") {
      rows.push(mid[k]);
      k++;
      continue;
    }
    const dels = [],
      adds = [];
    while (k < mid.length && mid[k].op !== "=") {
      (mid[k].op === "-" ? dels : adds).push(mid[k]);
      k++;
    }
    const n = Math.max(dels.length, adds.length);
    for (let t = 0; t < n; t++) {
      const d = dels[t],
        ad = adds[t];
      if (d && ad) rows.push({ op: "~", a: d.a, ai: d.ai, b: ad.b, bi: ad.bi });
      else rows.push(d || ad);
    }
  }
  for (let i = a.length - suf; i < a.length; i++) {
    const j = i - a.length + b.length;
    rows.push({ op: "=", a: a[i], b: b[j], ai: i + 1, bi: j + 1 });
  }
  const changed = rows.filter((r) => r.op !== "=").length;
  return { rows, changed, oldLines: a.length, newLines: b.length };
}

export function bytesEqual(x, y) {
  if (!x || !y || x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

export function decodeText(bytes) {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

export function looksLikeText(bytes) {
  const n = Math.min(bytes.length, 4096);
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const c = bytes[i];
    if (c === 0) return false;
    if (c < 9 || (c > 13 && c < 32)) bad++;
  }
  return bad < n * 0.02;
}

export function xmlUnescape(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * The text of a script `<Code>` element: base64 in most backups, plain (XML-escaped) text in some.
 * Base64 has no spaces and a length that is a multiple of 4 (line breaks aside); code has spaces.
 */
export function codeText(raw) {
  const packed = raw.replace(/[\r\n]/g, "");
  return /^[A-Za-z0-9+/]*={0,2}$/.test(packed) && packed.length % 4 === 0 ? base64ToText(raw) : xmlUnescape(raw);
}

export function base64ToText(b64) {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const bin = typeof atob === "function" ? atob(clean) : Buffer.from(clean, "base64").toString("binary");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return decodeText(bytes);
}
