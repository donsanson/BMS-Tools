// Excel report for the Upgrade Validator (ExcelJS - same code in browser and Node).

import { BRAND, SEV_FILL, SEV_FONT, STATUS_STYLE, solid, box, clip, addTable } from "../../core/excel.js";
import { APP_VERSION } from "../../core/version.js";

const VERDICT_FILL = { PASS: BRAND.green, REVIEW: "FFA86400", FAIL: "FFC62828" };

/** Pairing warnings as merged rows from `row`; returns the next free row. */
function addPairWarnings(ws, result, row, lastColumn) {
  for (const w of result.pair.warnings) {
    ws.mergeCells(`A${row}:${lastColumn}${row}`);
    const c = ws.getCell(`A${row}`);
    c.value = `Warning: ${w}`;
    c.font = { bold: true, color: { argb: BRAND.ink } };
    c.fill = solid(SEV_FILL.High);
    c.alignment = { vertical: "middle", wrapText: true };
    ws.getRow(row).height = 30;
    row++;
  }
  return row;
}

/**
 * "Database Validation" sheet in the same layout as the sign-off check list
 * (Sl No / group / check / Status / Remarks), plus an evidence sheet.
 */
function addChecklistSheets(wb, result) {
  const cl = result.checklist;
  if (!cl) return;
  const ws = wb.addWorksheet("Database Validation", {
    properties: { tabColor: { argb: BRAND.green } },
    views: [{ showGridLines: false, state: "frozen", ySplit: 3 + result.pair.warnings.length }],
  });
  ws.columns = [{ width: 7 }, { width: 14 }, { width: 62 }, { width: 16 }, { width: 80 }];
  const cell = (ref, value, style = {}) => {
    const c = ws.getCell(ref);
    c.value = value;
    c.border = box;
    c.alignment = { vertical: "middle", wrapText: true, ...(style.alignment || {}) };
    if (style.fill) c.fill = solid(style.fill);
    c.font = { name: "Calibri", size: style.size || 11, bold: !!style.bold, color: { argb: style.color || BRAND.ink } };
    return c;
  };
  ws.mergeCells("A1:C2");
  cell("A1", "Database Validation Check List", {
    bold: true,
    size: 14,
    fill: BRAND.green,
    color: BRAND.white,
    alignment: { horizontal: "center" },
  });
  ws.mergeCells("D1:E2");
  cell("D1", `Database Name: ${cl.server}\n${result.old.revision} → ${result.new.revision}`, {
    bold: true,
    fill: BRAND.green,
    color: BRAND.white,
  });
  const head = addPairWarnings(ws, result, 3, "E");
  for (const [col, v] of [
    ["A", "Sl No."],
    ["B", "Check list"],
    ["D", "Status (OK/NOK)"],
    ["E", "Remarks"],
  ]) {
    cell(`${col}${head}`, v, { bold: true, fill: BRAND.greenTint, alignment: { horizontal: "center" } });
  }
  ws.mergeCells(`B${head}:C${head}`);
  ws.getRow(1).height = 22;
  ws.getRow(2).height = 22;
  ws.getRow(head).height = 20;
  let r = head + 1;
  const groups = new Map();
  const writeItem = (it) => {
    cell(`A${r}`, it.no, { alignment: { horizontal: "center" } });
    cell(`C${r}`, it.text);
    const st = STATUS_STYLE[it.status] || STATUS_STYLE["N/A"];
    cell(`D${r}`, it.status, { bold: true, fill: st.fill, color: st.font, alignment: { horizontal: "center" } });
    cell(`E${r}`, it.remark, { size: 10, alignment: { vertical: "top" } });
    ws.getRow(r).height = Math.max(30, 13.5 * Math.ceil(String(it.remark).length / 95));
    if (!groups.has(it.group)) groups.set(it.group, []);
    groups.get(it.group).push(r);
    r++;
  };
  const mergeGroups = () => {
    for (const [g, rows] of groups) {
      if (rows.length > 1) ws.mergeCells(`B${rows[0]}:B${rows[rows.length - 1]}`);
      cell(`B${rows[0]}`, g, { alignment: { horizontal: "center" } });
    }
    groups.clear();
  };
  cl.items.forEach(writeItem);
  mergeGroups();
  for (const label of ["Checked By", "Reviewed By"]) {
    ws.mergeCells(`A${r}:C${r}`);
    cell(`A${r}`, label, { bold: true, alignment: { horizontal: "center" } });
    cell(`D${r}`, "Name:", { bold: true });
    cell(`E${r}`, "");
    r++;
  }
  r++;
  ws.mergeCells(`A${r}:E${r}`);
  cell(`A${r}`, "Additional checks (not on the check list)", { bold: true, fill: BRAND.greenTint });
  r++;
  cl.additional.forEach(writeItem);
  mergeGroups();
  r++;
  const notes = [
    `Evaluated automatically from the backups: before = ${result.old.fileName} (${result.old.backupTime}), after = ${result.new.fileName} (${result.new.backupTime}).`,
    'OK = identical / complete. NOK = open action, see remark. Site test = cannot be proven from a backup. N/A = not used on this server. Not checked = an option was off, see remark. Evidence for every item is on the "Checklist Evidence" sheet.',
  ];
  for (const n of notes) {
    ws.mergeCells(`A${r}:E${r}`);
    const c = ws.getCell(`A${r}`);
    c.value = n;
    c.font = { italic: true, size: 10, color: { argb: BRAND.muted } };
    c.alignment = { wrapText: true, vertical: "top" };
    ws.getRow(r).height = 28;
    r++;
  }
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  const ev = [];
  for (const it of [...cl.items, ...cl.additional]) {
    ev.push({ no: it.no, group: it.group, check: it.text, status: it.status, detail: it.remark });
    for (const e of it.evidence || []) ev.push({ no: it.no, group: "", check: "", status: "", detail: e });
  }
  const es = addTable(
    wb,
    "Checklist Evidence",
    [
      { header: "Sl No.", key: "no", width: 7 },
      { header: "Group", key: "group", width: 16 },
      { header: "Check", key: "check", width: 48 },
      { header: "Status", key: "status", width: 12 },
      { header: "Result / evidence", key: "detail", width: 120 },
    ],
    ev,
    { sevKey: "_none", tab: BRAND.green },
  );
  es.eachRow((row, i) => {
    if (i === 1) return;
    const st = STATUS_STYLE[row.getCell(4).value];
    if (st) {
      row.font = { bold: true };
      row.getCell(4).fill = solid(st.fill);
      row.getCell(4).font = { bold: true, color: { argb: st.font } };
    }
  });
}

const SEVERITIES = {
  Critical: "Lost in the upgrade (object, program, binding or user account missing)",
  High: "Setting, program code or binding differs; value forced or switched off",
  Medium: "Entered value, description, type or update setting differs",
  Low: "Minor, or the same before and after",
  Info: "Expected change, or new in the new version",
  OK: "Identical",
};

/**
 * First sheet, readable on its own: the result, what is still there, what to
 * check, what was not checked, and what the report is based on.
 */
function addSummarySheet(wb, result, includeMatches) {
  const { outcome, old, new: after, checklist } = result;
  const ws = wb.addWorksheet("Summary", { properties: { tabColor: { argb: BRAND.green } }, views: [{ showGridLines: false }] });
  ws.columns = [{ width: 24 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 70 }];
  let r = 1;
  /** One row; `spans` = [[first column, last column, value, style]]. Height follows the longest text. */
  const put = (spans, height = 0) => {
    for (const [from, to, value, style = {}] of spans) {
      if (to !== from) ws.mergeCells(`${from}${r}:${to}${r}`);
      const c = ws.getCell(`${from}${r}`);
      c.value = value;
      c.font = { size: style.size || 11, bold: !!style.bold, color: { argb: style.color || BRAND.ink } };
      c.alignment = { vertical: style.top ? "top" : "middle", horizontal: style.center ? "center" : "left", wrapText: true };
      if (style.fill) c.fill = solid(style.fill);
      if (style.box) for (let i = ws.getColumn(from).number; i <= ws.getColumn(to).number; i++) ws.getRow(r).getCell(i).border = box;
      const width = spanWidth(ws, from, to);
      height = Math.max(height, 15.5 * Math.ceil((String(value).length * (style.size || 11)) / 11 / width));
    }
    ws.getRow(r++).height = height;
  };
  const heading = (text) => {
    r++;
    put([["A", "F", text, { bold: true, size: 13, color: BRAND.greenDark }]], 20);
  };
  const head = { bold: true, color: BRAND.white, fill: BRAND.green, box: true };

  put([["A", "F", "Upgrade Validation Report", { bold: true, size: 18, color: BRAND.green }]], 28);
  put([
    [
      "A",
      "F",
      `${checklist.server || "Server"}: ${old.product} ${old.revision} → ${after.product} ${after.revision}`,
      { color: BRAND.muted },
    ],
  ]);
  r = addPairWarnings(ws, result, r, "F");
  put([["A", "F", outcome.title, { bold: true, size: 16, color: BRAND.white, fill: VERDICT_FILL[outcome.verdict] }]], 32);
  put([["A", "F", outcome.text, { bold: true }]], 20);

  heading("Is everything still there?");
  put([
    ["A", "A", "Kind", head],
    ["B", "B", "Before", { ...head, center: true, fill: BRAND.before }],
    ["C", "C", "After", { ...head, center: true, fill: BRAND.after }],
    ["D", "D", "Missing", { ...head, center: true }],
    ["E", "E", "Added", { ...head, center: true }],
    ["F", "F", "Result", head],
  ]);
  for (const a of outcome.availability) {
    const st = a.missing ? STATUS_STYLE.NOK : STATUS_STYLE.OK;
    const number = { center: true, box: true };
    put([
      ["A", "A", a.label, { box: true }],
      ["B", "B", a.before, number],
      ["C", "C", a.after, number],
      ["D", "D", a.missing, { ...number, bold: !!a.missing, color: a.missing ? STATUS_STYLE.NOK.font : undefined }],
      ["E", "E", a.added, number],
      ["F", "F", a.missing ? `${a.missing} missing` : "All there", { bold: true, box: true, fill: st.fill, color: st.font }],
    ]);
  }

  heading("What to check");
  const open = [...checklist.items, ...checklist.additional].filter((i) => i.status === "NOK");
  if (!open.length) put([["A", "F", "Nothing: no check list item is open."]]);
  else {
    put([
      ["A", "A", "Check list item", head],
      ["B", "E", "What to do", head],
      ["F", "F", "What was found", head],
    ]);
    for (const i of open)
      put([
        ["A", "A", `${i.no}  ${i.group === "Additional" ? i.text : i.group}`, { bold: true, top: true, box: true }],
        ["B", "E", i.action, { top: true, box: true }],
        ["F", "F", i.remark, { top: true, box: true }],
      ]);
    put([
      [
        "A",
        "F",
        'Every object behind these items is listed on the "Checklist Evidence" sheet, under the same number.',
        { color: BRAND.muted },
      ],
    ]);
  }

  heading("Not checked");
  for (const n of outcome.notCompared) put([["A", "F", `- ${n} (option off)`]]);
  for (const n of ["Working of the programs, field devices and communication: test on site (item 9)", "Trend and event history"])
    put([["A", "F", `- ${n}`]]);

  heading("Backups compared");
  const pair = (label, before, now, style = {}) =>
    put([
      ["A", "A", label, { bold: true, box: true }],
      ["B", "E", before, { box: true, fill: BRAND.beforeTint, ...style }],
      ["F", "F", now, { box: true, fill: BRAND.afterTint, ...style }],
    ]);
  put([
    ["A", "A", "", { box: true }],
    ["B", "E", "Before the upgrade", { ...head, fill: BRAND.before }],
    ["F", "F", "After the upgrade", { ...head, fill: BRAND.after }],
  ]);
  pair("File", old.fileName, after.fileName);
  pair("Version", `${old.product} ${old.revision}`, `${after.product} ${after.revision}`);
  pair("Server", old.serverPath || old.serverName, after.serverPath || after.serverName);
  pair("Server type", old.serverType, after.serverType);
  pair("Backup time", old.backupTime, after.backupTime);
  pair("SHA-256 of the file", old.fileHash || "not available", after.fileHash || "not available", { size: 9 });

  heading("About this report");
  const on = (x) => (x ? "on" : "off");
  const { includeServer, includeVariables, includeSystem } = result.options;
  for (const [label, text] of [
    ["Made by", `EBO Upgrade Validator ${APP_VERSION}, ${result.generated.replace("T", " ").slice(0, 19)} UTC`],
    ["Options", `Server settings ${on(includeServer)}, stored values ${on(includeVariables)}, System folder ${on(includeSystem)}`],
    ["Detail sheets", includeMatches ? "All rows, also the identical ones" : "Only differences; identical rows were left out"],
    ["Colours", "Grey columns = before the upgrade, green columns = after. A value that differs is bold red."],
    [
      "Live values",
      "Values written by a binding or a running program change all the time; they are shown but not counted as a difference.",
    ],
  ])
    put([
      ["A", "A", label, { bold: true, top: true }],
      ["B", "F", text, { top: true }],
    ]);

  heading("Findings by severity (all sheets)");
  put([
    ["A", "A", "Severity", head],
    ["B", "B", "Site", { ...head, center: true }],
    ["C", "C", "System folder", { ...head, center: true }],
    ["D", "F", "Meaning", head],
  ]);
  for (const [s, text] of Object.entries(SEVERITIES))
    put([
      ["A", "A", s, { bold: true, box: true, fill: SEV_FILL[s], color: SEV_FONT[s] }],
      ["B", "B", outcome.findings.site[s], { center: true, box: true }],
      ["C", "C", outcome.findings.system[s], { center: true, box: true, color: BRAND.muted }],
      ["D", "F", text, { box: true }],
    ]);
  put([
    [
      "A",
      "F",
      "Low and Info open no item: they are on the detail sheets. System folder: objects of the platform itself (licences, LonWorks profiles, ...). They change with the version and do not count in the result; a lost user account does.",
      { color: BRAND.muted },
    ],
  ]);

  ws.pageSetup = { orientation: "portrait", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  ws.headerFooter = { oddFooter: `&L${(checklist.server || "").replace(/&/g, "&&")}&CEBO Upgrade Validator ${APP_VERSION}&RPage &P of &N` };
}

const spanWidth = (ws, from, to) => {
  let width = 0;
  for (let i = ws.getColumn(from).number; i <= ws.getColumn(to).number; i++) width += ws.getColumn(i).width;
  return width * 0.95;
};

function addPointsSheet(wb, result, keep) {
  addTable(
    wb,
    "Points",
    [
      { header: "Category", key: "category", width: 14 },
      { header: "Point", key: "path", width: 52 },
      { header: "Type", key: "type", width: 20 },
      { header: "Description", key: "descr", width: 30 },
      { header: "Settings compared", key: "settingsCompared", width: 10 },
      { header: "Settings different", key: "settingsDifferent", width: 10 },
      { header: "Value (before)", key: "oldValue", width: 16 },
      { header: "Value (after)", key: "newValue", width: 16 },
      { header: "Value", key: "valueStatus", width: 16 },
      { header: "Forced (before)", key: "oldForced", width: 12 },
      { header: "Forced (after)", key: "newForced", width: 12 },
      { header: "Bound from (before)", key: "oldSources", width: 44 },
      { header: "Bound from (after)", key: "newSources", width: 44 },
      { header: "Read by (before)", key: "readByBefore", width: 9 },
      { header: "Read by (after)", key: "readByAfter", width: 9 },
      { header: "Status", key: "status", width: 14 },
      { header: "Severity", key: "severity", width: 11 },
      { header: "Notes", key: "notes", width: 50 },
    ],
    keep(result.points || []),
    {
      oldKeys: ["oldValue", "oldForced", "oldSources", "readByBefore"],
      newKeys: ["newValue", "newForced", "newSources", "readByAfter"],
      tab: BRAND.greenDark,
    },
  );
}

/**
 * @param result output of compareSnapshots()
 * @param ExcelJS the ExcelJS module
 * @param opts { includeMatches: true }
 * @returns {Promise<Uint8Array>} xlsx bytes
 */
export async function buildWorkbook(result, ExcelJS, opts = {}) {
  const includeMatches = opts.includeMatches !== false;
  const keep = (rows) => (includeMatches ? rows : rows.filter((r) => r.severity !== "OK"));
  const wb = new ExcelJS.Workbook();
  wb.creator = "EBO Upgrade Validator";
  wb.created = new Date();

  addSummarySheet(wb, result, includeMatches);
  addChecklistSheets(wb, result);

  // ---------------- Issues ----------------
  const issues = issueRows(result);
  addTable(
    wb,
    "Issues",
    [
      { header: "Severity", key: "severity", width: 11 },
      { header: "Check list item", key: "checkItem", width: 10 },
      { header: "Area", key: "section", width: 11 },
      { header: "Category", key: "category", width: 20 },
      { header: "Path", key: "path", width: 55 },
      { header: "Property / Item", key: "item", width: 26 },
      { header: "Before upgrade", key: "before", width: 36 },
      { header: "After upgrade", key: "after", width: 36 },
      { header: "Status", key: "status", width: 20 },
      { header: "Notes", key: "notes", width: 60 },
    ],
    issues,
    { oldKeys: ["before"], newKeys: ["after"], tab: "FFC62828" },
  );

  addPointsSheet(wb, result, keep);

  // ---------------- IO Points ----------------
  addTable(
    wb,
    "IO Points",
    [
      { header: "Point", key: "point", width: 22 },
      { header: "Module (before)", key: "oldModule", width: 22 },
      { header: "Module (after)", key: "newModule", width: 22 },
      { header: "Type (before)", key: "oldType", width: 16 },
      { header: "Type (after)", key: "newType", width: 16 },
      { header: "Description (before)", key: "oldDescr", width: 30 },
      { header: "Description (after)", key: "newDescr", width: 30 },
      { header: "Channel (before)", key: "oldChannel", width: 14 },
      { header: "Channel (after)", key: "newChannel", width: 14 },
      { header: "Electrical range (before)", key: "oldElec", width: 16 },
      { header: "Electrical range (after)", key: "newElec", width: 16 },
      { header: "Engineering range (before)", key: "oldEng", width: 16 },
      { header: "Engineering range (after)", key: "newEng", width: 16 },
      { header: "Unit (before)", key: "oldUnit", width: 10 },
      { header: "Unit (after)", key: "newUnit", width: 10 },
      { header: "Status", key: "status", width: 16 },
      { header: "Severity", key: "severity", width: 11 },
      { header: "Path (after)", key: "newPath", width: 50 },
    ],
    keep(result.ioPoints),
    {
      oldKeys: ["oldModule", "oldType", "oldDescr", "oldChannel", "oldElec", "oldEng", "oldUnit"],
      newKeys: ["newModule", "newType", "newDescr", "newChannel", "newElec", "newEng", "newUnit"],
      tab: BRAND.after,
    },
  );

  // ---------------- Objects ----------------
  addTable(
    wb,
    "Objects",
    [
      { header: "Category", key: "category", width: 20 },
      { header: "Path (before)", key: "path", width: 55 },
      { header: "Path (after)", key: "newPath", width: 55 },
      { header: "Type (before)", key: "oldType", width: 32 },
      { header: "Type (after)", key: "newType", width: 32 },
      { header: "Description (before)", key: "oldDescr", width: 30 },
      { header: "Description (after)", key: "newDescr", width: 30 },
      { header: "Status", key: "status", width: 18 },
      { header: "Severity", key: "severity", width: 11 },
      { header: "Notes", key: "notes", width: 50 },
    ],
    keep(result.objects),
    { oldKeys: ["path", "oldType", "oldDescr"], newKeys: ["newPath", "newType", "newDescr"] },
  );

  // ---------------- Properties ----------------
  addTable(
    wb,
    "Properties",
    [
      { header: "Category", key: "category", width: 20 },
      { header: "Object path", key: "path", width: 55 },
      { header: "Property", key: "property", width: 24 },
      { header: "Display name", key: "label", width: 24 },
      { header: "Kind", key: "cls", width: 14 },
      { header: "Value (before)", key: "oldValue", width: 30 },
      { header: "Value (after)", key: "newValue", width: 30 },
      { header: "Unit (before)", key: "oldUnit", width: 10 },
      { header: "Unit (after)", key: "newUnit", width: 10 },
      { header: "Source (before)", key: "oldSource", width: 12 },
      { header: "Source (after)", key: "newSource", width: 12 },
      { header: "Status", key: "status", width: 16 },
      { header: "Severity", key: "severity", width: 11 },
      { header: "Notes", key: "notes", width: 50 },
    ],
    keep(result.properties),
    { oldKeys: ["oldValue", "oldUnit", "oldSource"], newKeys: ["newValue", "newUnit", "newSource"] },
  );

  // ---------------- Bindings ----------------
  addTable(
    wb,
    "Bindings",
    [
      { header: "Category", key: "category", width: 20 },
      { header: "Bound object", key: "subject", width: 55 },
      { header: "Bound property", key: "property", width: 26 },
      { header: "Source (before)", key: "oldSource", width: 55 },
      { header: "Source (after)", key: "newSource", width: 55 },
      { header: "Status", key: "status", width: 20 },
      { header: "Severity", key: "severity", width: 11 },
      { header: "Notes", key: "notes", width: 50 },
    ],
    keep(result.bindings),
    { oldKeys: ["oldSource"], newKeys: ["newSource"] },
  );

  // ---------------- Programs ----------------
  addTable(
    wb,
    "Programs & Graphics",
    [
      { header: "Kind", key: "kind", width: 16 },
      { header: "Path", key: "path", width: 50 },
      { header: "Status", key: "status", width: 18 },
      { header: "Severity", key: "severity", width: 11 },
      { header: "Checks performed", key: "details", width: 70 },
      { header: "Type (before)", key: "oldType", width: 40 },
      { header: "Type (after)", key: "newType", width: 40 },
    ],
    result.programs,
    { tab: BRAND.before },
  );

  // ---------------- Code diffs ----------------
  if (result.codeDiffs.length) {
    const cd = wb.addWorksheet("Code Differences", { views: [{ state: "frozen", ySplit: 1 }] });
    cd.columns = [
      { header: "Program", width: 40 },
      { header: "Line (before)", width: 8 },
      { header: "Before upgrade", width: 70 },
      { header: "Line (after)", width: 8 },
      { header: "After upgrade", width: 70 },
      { header: "Change", width: 10 },
    ];
    cd.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    for (let i = 1; i <= 6; i++) cd.getRow(1).getCell(i).fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND.green } };
    const opName = { "=": "", "-": "Removed", "+": "Added", "~": "Changed" };
    const opFill = { "-": "FFF4B6B6", "+": "FFCDEBC9", "~": "FFFFE0A3" };
    for (const d of result.codeDiffs) {
      const h = cd.addRow([`${d.path} - ${d.file}`]);
      h.font = { bold: true };
      // Only changed lines with 2 lines of context.
      const rows = d.diff.rows;
      const show = new Set();
      rows.forEach((r, i) => {
        if (r.op !== "=") for (let k = i - 2; k <= i + 2; k++) show.add(k);
      });
      let last = -2;
      rows.forEach((r, i) => {
        if (!show.has(i)) return;
        if (i !== last + 1) cd.addRow(["", "", "...", "", "..."]);
        last = i;
        const row = cd.addRow(["", r.ai ?? "", clip(r.a ?? ""), r.bi ?? "", clip(r.b ?? ""), opName[r.op]]);
        if (opFill[r.op])
          [3, 5, 6].forEach((c) => (row.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: opFill[r.op] } }));
        row.getCell(3).font = row.getCell(5).font = { name: "Consolas" };
      });
      cd.addRow([]);
    }
  }

  // ---------------- References ----------------
  addTable(
    wb,
    "Unresolved References",
    [
      { header: "Category", key: "category", width: 20 },
      { header: "Referenced path", key: "path", width: 70 },
      { header: "Status", key: "status", width: 28 },
      { header: "Severity", key: "severity", width: 11 },
      { header: "Notes", key: "notes", width: 60 },
    ],
    result.references,
  );

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

/** Every finding that needs attention (Critical..Low): those of the site first, then the System folder; worst first. */
export function issueRows(result) {
  const issues = [];
  const add = (section, rows, map) => {
    for (const r of rows)
      if (!["OK", "Info"].includes(r.severity))
        issues.push({ section, ...map(r), checkItem: (r.items || []).join(", "), severity: r.severity });
  };
  add("Object", result.objects, (r) => ({
    category: r.category,
    path: r.path || r.newPath,
    item: r.name,
    before: r.oldType + (r.oldDescr ? ` | ${r.oldDescr}` : ""),
    after: r.newType + (r.newDescr ? ` | ${r.newDescr}` : ""),
    status: r.status,
    notes: r.notes,
  }));
  add("Property", result.properties, (r) => ({
    category: r.category,
    path: r.path,
    item: r.property,
    before: `${r.oldValue} ${r.oldUnit}`.trim(),
    after: `${r.newValue} ${r.newUnit}`.trim(),
    status: r.status,
    notes: r.notes,
  }));
  add("Binding", result.bindings, (r) => ({
    category: r.category,
    path: r.subject,
    item: r.property,
    before: r.oldSource,
    after: r.newSource,
    status: r.status,
    notes: r.notes,
  }));
  add("Program", result.programs, (r) => ({
    category: r.category,
    path: r.path,
    item: r.kind,
    before: r.oldType,
    after: r.newType,
    status: r.status,
    notes: r.details,
  }));
  add("Reference", result.references, (r) => ({
    category: r.category,
    path: r.path,
    item: "",
    before: "",
    after: "",
    status: r.status,
    notes: r.notes,
  }));
  const rank = { Critical: 0, High: 1, Medium: 2, Low: 3 };
  issues.sort(
    (a, b) => (a.category === "System") - (b.category === "System") || rank[a.severity] - rank[b.severity] || a.path.localeCompare(b.path),
  );
  return issues;
}

export function reportFileName(result) {
  const s = (result.new.serverName || result.old.serverName || "server").replace(/[^\w.-]+/g, "_");
  const d = result.generated.slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  return `UpgradeValidation_${s}_${d}.xlsx`;
}
