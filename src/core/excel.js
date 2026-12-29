// Shared Excel styling for every tool's report (ExcelJS, browser and Node).
// Colours follow the brand: green #169E49 on white.

export const BRAND = Object.freeze({
  green: "FF169E49",
  greenDark: "FF0E7A37",
  greenTint: "FFE7F5EC",
  ink: "FF1B2420",
  muted: "FF5B6660",
  white: "FFFFFFFF",
  before: "FF4F5B66", // header of "before" columns (slate)
  beforeTint: "FFF1F3F5",
  after: "FF0E7A37", // header of "after" columns (dark brand green)
  afterTint: "FFE7F5EC",
});

export const SEV_FILL = {
  Critical: "FFC62828",
  High: "FFF6C3C3",
  Medium: "FFFFE3A8",
  Low: "FFFFF4CC",
  Info: "FFE3EEF9",
  OK: "FFE7F5EC",
};
export const SEV_FONT = { Critical: "FFFFFFFF" };

export const STATUS_STYLE = {
  OK: { fill: "FFC9EBD5", font: "FF0B5F2B" },
  NOK: { fill: "FFF8CFCF", font: "FF9B1C1C" },
  "N/A": { fill: "FFE9ECEA", font: "FF4A524D" },
  "Not checked": { fill: "FFE9ECEA", font: "FF4A524D" },
  "Site test": { fill: "FFFFE9B8", font: "FF7A4A00" },
};

export const solid = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
export const thin = { style: "thin", color: { argb: "FFB9C2BC" } };
export const box = { top: thin, left: thin, bottom: thin, right: thin };

export const clip = (v) => {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return v;
  const s = String(v);
  return s.length > 32000 ? s.slice(0, 32000) + " ...(truncated)" : s;
};

/**
 * A filterable table sheet with a frozen header. Columns listed in oldKeys /
 * newKeys get the before/after colours; on problem rows a value that differs
 * from its pair is shown in bold red.
 */
export function addTable(wb, name, columns, rows, { sevKey = "severity", oldKeys = [], newKeys = [], tab } = {}) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }], properties: { tabColor: tab ? { argb: tab } : undefined } });
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 18 }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: BRAND.white } };
  head.alignment = { vertical: "middle", wrapText: true };
  head.height = 30;
  columns.forEach((c, i) => {
    let fill = BRAND.green;
    if (oldKeys.includes(c.key)) fill = BRAND.before;
    if (newKeys.includes(c.key)) fill = BRAND.after;
    head.getCell(i + 1).fill = solid(fill);
  });
  const sevCol = columns.findIndex((c) => c.key === sevKey) + 1;
  for (const r of rows) {
    const row = ws.addRow(Object.fromEntries(columns.map((c) => [c.key, clip(r[c.key])])));
    row.alignment = { vertical: "top", wrapText: true };
    columns.forEach((c, i) => {
      if (oldKeys.includes(c.key)) row.getCell(i + 1).fill = solid(BRAND.beforeTint);
      if (newKeys.includes(c.key)) row.getCell(i + 1).fill = solid(BRAND.afterTint);
    });
    if (sevCol > 0) {
      const sev = r[sevKey];
      const cell = row.getCell(sevCol);
      if (SEV_FILL[sev]) cell.fill = solid(SEV_FILL[sev]);
      cell.font = { bold: sev !== "OK", color: SEV_FONT[sev] ? { argb: SEV_FONT[sev] } : undefined };
      if (sev && !["OK", "Info"].includes(sev)) {
        columns.forEach((c, i) => {
          if (oldKeys.includes(c.key) || newKeys.includes(c.key)) {
            const pair = oldKeys.includes(c.key) ? newKeys[oldKeys.indexOf(c.key)] : oldKeys[newKeys.indexOf(c.key)];
            if (pair && String(r[c.key] ?? "") !== String(r[pair] ?? ""))
              row.getCell(i + 1).font = { bold: true, color: { argb: "FFB71C1C" } };
          }
        });
      }
    }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, rows.length + 1), column: columns.length } };
  return ws;
}
