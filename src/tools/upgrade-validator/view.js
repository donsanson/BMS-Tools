// Upgrade Validator screen. Everything runs locally: files are read with the
// File API and processed in this tab; nothing is uploaded.

import { html, raw, render, qs, qsa, fmtInt, fmtMB, download, esc } from "../../core/dom.js";
import { icon } from "../../core/icons.js";
import { getBackupEnv, getExcelJS } from "../../core/env.js";
import { sevRank } from "../../core/util.js";
import { openBackup } from "../../core/xbk.js";
import { loadSnapshot } from "../../core/model.js";
import { compareSnapshots } from "./compare.js";
import { checkPair, placeFiles } from "./pair.js";
import { buildWorkbook, reportFileName, issueRows } from "./report.js";
import { CHECKLIST, ADDITIONAL, STATUS } from "./checklist.js";
import { TABS } from "./tables.js";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PAGE = 300;
const STAMP_CLASS = { [STATUS.OK]: "OK", [STATUS.NOK]: "NOK", [STATUS.NA]: "NA", [STATUS.SITE]: "SITE", [STATUS.OFF]: "NA" };
const EVIDENCE_SHOWN = 60; // lines per item on the screen; the report holds all
const STAMP_ICON = { [STATUS.OK]: "check", [STATUS.NOK]: "x", [STATUS.NA]: "minus", [STATUS.SITE]: "site", [STATUS.OFF]: "minus" };

const sevBadge = (s) => html`<span class="badge sev-${s}">${s}</span>`;
const stamp = (s) =>
  s
    ? html`<span class="stamp stamp-${STAMP_CLASS[s]}">${icon(STAMP_ICON[s])}${s}</span>`
    : html`<span class="stamp stamp-NA">Pending</span>`;

function template() {
  const slot = (side, title, hint) =>
    html` <label class="uv-slot" data-side="${side}">
      <input type="file" accept=".xbk,.zip" class="visually-hidden" />
      <span class="uv-slot-tag uv-slot-tag-${side}">${title}</span>
      <span class="uv-slot-empty"
        >${icon("upload")}<strong>Drop the ${hint} backup here</strong
        ><small>or click to choose a <code>.xbk</code> or <code>.xbk.zip</code> file</small></span
      >
      <div class="uv-slot-info" hidden></div>
    </label>`;
  return html` <section class="panel uv-inputs" aria-labelledby="uv-in-h">
      <div class="panel-head">
        <h2 id="uv-in-h">Backups</h2>
        <span class="muted">Use the <code>.xbk</code> backups of the same server, taken before and after the upgrade.</span>
      </div>
      <div class="panel-body uv-inputs-body">
        <div class="uv-slots">
          ${slot("old", "Before upgrade", "SBO")}
          <span class="uv-slot-arrow" aria-hidden="true">${icon("arrowRight")}</span>
          ${slot("new", "After upgrade", "EBO")}
        </div>
        <div class="alert" id="uv-warnings" role="alert" hidden></div>
        <div class="uv-run">
          <div class="uv-options">
            <label class="check"
              ><input type="checkbox" id="uv-opt-system" checked /><span
                ><strong>Include the System folder</strong
                ><small>It changes by design between versions; its severities are lowered one level.</small></span
              ></label
            >
            <label class="check"
              ><input type="checkbox" id="uv-opt-vars" checked /><span
                ><strong>Compare stored values</strong
                ><small>Setpoints, AV/BV values and program variables. Forced values are always compared.</small></span
              ></label
            >
            <label class="check"
              ><input type="checkbox" id="uv-opt-server" /><span
                ><strong>Compare server settings</strong
                ><small>Network, time zone and Enterprise Server path. Leave off while the upgraded server is not connected.</small></span
              ></label
            >
            <label class="check"
              ><input type="checkbox" id="uv-opt-matches" checked /><span
                ><strong>Full evidence in the Excel report</strong><small>Include matching rows, not only differences.</small></span
              ></label
            >
          </div>
          <div class="uv-actions">
            <button class="btn btn-primary btn-lg" id="uv-run" disabled>${icon("play")}Validate upgrade</button>
            <p class="uv-status" id="uv-status" role="status" aria-live="polite">Choose both backups to start.</p>
          </div>
        </div>
        <div class="progress" id="uv-progress" hidden><div></div></div>
      </div>
    </section>

    <section class="panel uv-verdict" id="uv-verdict" aria-labelledby="uv-verdict-h" hidden></section>

    <section class="panel uv-checklist" aria-labelledby="uv-cl-h">
      <div class="panel-head">
        <h2 id="uv-cl-h">Database validation check list</h2>
        <div class="uv-tally" id="uv-tally"></div>
        <span class="spacer"></span>
        <button class="btn" id="uv-xlsx" disabled>${icon("download")}Download Excel report</button>
      </div>
      <div class="table-wrap uv-cl-wrap"><table class="uv-cl" id="uv-cl"></table></div>
    </section>

    <section class="panel uv-explorer" id="uv-explorer" hidden aria-label="Detailed comparison">
      <div class="tabs" role="tablist" id="uv-tabs"></div>
      <div class="toolbar">
        <div class="search">
          ${icon("search")}<input
            type="search"
            class="input"
            id="uv-q"
            placeholder="Filter by path, property or value"
            aria-label="Filter rows"
          />
        </div>
        <select class="select" id="uv-sev" aria-label="Severity">
          <option value="issues">Issues only</option>
          <option value="all">All rows</option>
          <option>Critical</option>
          <option>High</option>
          <option>Medium</option>
          <option>Low</option>
          <option>Info</option>
          <option>OK</option>
        </select>
        <select class="select" id="uv-cat" aria-label="Category">
          <option value="">All categories</option>
        </select>
        <span class="meta" id="uv-count"></span>
      </div>
      <div class="table-wrap"><table class="data" id="uv-table"></table></div>
      <div class="table-foot" id="uv-more-wrap" hidden><button class="btn" id="uv-more">Show more rows</button></div>
    </section>

    <dialog class="drawer" id="uv-detail" aria-labelledby="uv-detail-h">
      <div class="drawer-head">
        <h3 id="uv-detail-h"></h3>
        <button class="btn btn-ghost btn-icon" id="uv-detail-close" aria-label="Close details">${icon("x")}</button>
      </div>
      <div class="drawer-body" id="uv-detail-body"></div>
    </dialog>`;
}

export function createView(root, shell) {
  render(root, template());
  const $ = (s) => qs(root, s);
  const state = { old: null, new: null, pair: null, result: null, tab: "issues", limit: PAGE, view: [], open: new Set() };
  const listeners = [];
  const on = (el, ev, fn) => {
    el.addEventListener(ev, fn);
    listeners.push(() => el.removeEventListener(ev, fn));
  };

  // ---------------- status / busy ----------------
  const setStatus = (msg, isErr = false) => {
    const el = $("#uv-status");
    el.textContent = msg;
    el.classList.toggle("is-error", isErr);
  };
  const busy = (on_) => {
    $("#uv-progress").hidden = !on_;
    $("#uv-run").disabled = on_ || !(state.old && state.new) || !!state.pair?.refuse;
    $("#uv-run").setAttribute("aria-busy", String(on_));
    $("#uv-xlsx").disabled = on_ || !state.result;
  };

  // ---------------- file slots ----------------
  for (const side of ["old", "new"]) {
    const slot = qs(root, `.uv-slot[data-side="${side}"]`);
    const input = qs(slot, "input");
    on(input, "change", () => input.files[0] && pick(side, input.files[0]));
    on(slot, "dragover", (e) => {
      e.preventDefault();
      slot.classList.add("is-over");
    });
    on(slot, "dragleave", () => slot.classList.remove("is-over"));
    on(slot, "drop", (e) => {
      e.preventDefault();
      slot.classList.remove("is-over");
      const f = e.dataTransfer.files[0];
      if (f) pick(side, f);
    });
  }

  async function pick(side, file) {
    const slot = qs(root, `.uv-slot[data-side="${side}"]`);
    const info = qs(slot, ".uv-slot-info");
    slot.classList.remove("is-loaded", "is-error");
    qs(slot, ".uv-slot-empty").hidden = true;
    info.hidden = false;
    render(
      info,
      html`<div class="uv-file">${icon("file")}<span>${file.name}</span></div>
        <p class="muted">Opening…</p>`,
    );
    state[side]?.backup.close();
    state[side] = null;
    clearResult();
    busy(true);
    try {
      const env = await getBackupEnv();
      const backup = await openBackup(await file.arrayBuffer(), file.name, env, (m) => setStatus(m));
      state[side] = { backup, file };
      const i = backup.info;
      render(
        info,
        html`<div class="uv-file">${icon("file")}<span>${i.fileName}</span></div>
          <dl class="uv-meta">
            <dt>Server</dt>
            <dd>${i.serverPath || i.serverName || "unknown"}</dd>
            <dt>Product</dt>
            <dd>${i.product}</dd>
            <dt>Version</dt>
            <dd>${i.revision || "unknown"}</dd>
            <dt>Platform</dt>
            <dd>${(i.serverType || "unknown").replace(/^server\./, "")}</dd>
            <dt>Backup time</dt>
            <dd>${i.backupTime || "unknown"}</dd>
            <dt>Database</dt>
            <dd>${fmtMB(i.dbSize)}</dd>
          </dl>
          <span class="uv-replace">Click or drop to replace</span>`,
      );
      slot.classList.add("is-loaded");
      setStatus("Choose the other backup.");
    } catch (e) {
      slot.classList.add("is-error");
      render(
        info,
        html`<div class="uv-file">${icon("alert")}<span>${file.name}</span></div>
          <p class="uv-err">${e.message}</p>
          <span class="uv-replace">Choose another file</span>`,
      );
      setStatus("");
    }
    renderPair();
    busy(false);
  }

  // The desktop app (WebView2) hands over backups opened with it: { open: [{ name, url }] }.
  const host = window.chrome?.webview;
  if (host) {
    on(host, "message", async ({ data }) => {
      try {
        const files = await Promise.all(
          (data.open || []).map(async ({ name, url }) => {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`${name} is missing or in use`);
            return new File([await res.blob()], name);
          }),
        );
        for (const [side, file] of Object.entries(placeFiles(files, state))) await pick(side, file);
      } catch (e) {
        setStatus(`The backup could not be opened: ${e.message}`, true);
      }
    });
    host.postMessage("upgrade-validator-ready");
  }

  function renderPair() {
    const p = (state.pair = state.old && state.new ? checkPair(state.old.backup.info, state.new.backup.info) : null);
    const messages = p?.refuse ? [p.refuse] : (p?.warnings ?? []);
    for (const side of ["old", "new"]) if (state[side]) qs(root, `.uv-slot[data-side="${side}"]`).classList.toggle("is-error", !!p?.refuse);
    if (p) setStatus(p.refuse ? "Choose another backup." : "Ready to validate.");
    const el = $("#uv-warnings");
    el.hidden = !messages.length;
    el.classList.toggle("error", !!p?.refuse);
    render(
      el,
      messages.length
        ? html`${icon("alert")}
            <ul>
              ${messages.map((x) => html`<li>${x}</li>`)}
            </ul>`
        : "",
    );
  }

  // ---------------- run ----------------
  const options = () => ({
    includeSystem: $("#uv-opt-system").checked,
    includeVariables: $("#uv-opt-vars").checked,
    includeServer: $("#uv-opt-server").checked,
  });
  on($("#uv-run"), "click", async () => {
    busy(true);
    clearResult();
    try {
      const t0 = performance.now();
      const so = await loadSnapshot(state.old.backup, setStatus);
      const sn = await loadSnapshot(state.new.backup, setStatus);
      state.result = await compareSnapshots(so, sn, options(), setStatus);
      state.result.issues = issueRows(state.result);
      setStatus(`Validated in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
      renderResult();
    } catch (e) {
      console.error(e);
      setStatus(`Validation failed: ${e.message}`, true);
    }
    busy(false);
  });

  // The result on screen belongs to the options it was made with.
  for (const id of ["system", "vars", "server"])
    on($(`#uv-opt-${id}`), "change", () => {
      if (!state.result) return;
      const same = Object.entries(options()).every(([k, v]) => state.result.options[k] === v);
      setStatus(same ? "" : "Options changed: validate again to update the result.");
    });

  on($("#uv-xlsx"), "click", async () => {
    if (!state.result) return;
    busy(true);
    try {
      setStatus("Building the Excel report…");
      const bytes = await buildWorkbook(state.result, await getExcelJS(), { includeMatches: $("#uv-opt-matches").checked });
      const name = reportFileName(state.result);
      download(bytes, name, XLSX);
      setStatus(`Report created: ${name}.`);
    } catch (e) {
      console.error(e);
      setStatus(`The Excel report could not be built: ${e.message}`, true);
    }
    busy(false);
  });

  // ---------------- results ----------------
  function clearResult() {
    state.result = null;
    state.open.clear();
    $("#uv-verdict").hidden = true;
    $("#uv-explorer").hidden = true;
    renderChecklist();
    shell.setBand(null, [html`${icon("shield")} Runs locally`]);
  }

  function renderResult() {
    const r = state.result;
    const { outcome } = r;
    const el = $("#uv-verdict");
    el.hidden = false;
    el.className = `panel uv-verdict uv-verdict-${r.verdict}`;
    render(
      el,
      html` <div class="uv-verdict-main">
          <h2 class="uv-verdict-word" id="uv-verdict-h">${outcome.title}</h2>
          <p class="uv-verdict-text">${outcome.text}</p>
          <p class="muted">
            ${r.new.serverName || r.old.serverName} · ${r.old.product.replace(/ \(.*\)/, "")} ${r.old.revision} →
            ${r.new.product.replace(/ \(.*\)/, "")} ${r.new.revision}
          </p>
          ${
            outcome.notCompared.length
              ? html`<div class="uv-not-compared">
                  <p>Not compared (option off):</p>
                  <ul>
                    ${outcome.notCompared.map((n) => html`<li>${n}</li>`)}
                  </ul>
                </div>`
              : ""
          }
        </div>
        <table class="uv-there">
          <caption>
            Is everything still there?
          </caption>
          <thead>
            <tr>
              <th scope="col">Kind</th>
              <th scope="col">Before</th>
              <th scope="col">After</th>
              <th scope="col">Missing</th>
              <th scope="col">Added</th>
            </tr>
          </thead>
          <tbody>
            ${outcome.availability.map(
              (a) =>
                html`<tr class="${a.missing ? "is-missing" : ""}">
                  <th scope="row">${a.label}</th>
                  <td>${fmtInt(a.before)}</td>
                  <td>${fmtInt(a.after)}</td>
                  <td>${fmtInt(a.missing)}</td>
                  <td>${fmtInt(a.added)}</td>
                </tr>`,
            )}
          </tbody>
        </table>`,
    );
    shell.setBand(null, [html`${icon("shield")} Runs locally`, html`${r.new.serverName || r.old.serverName}`]);
    renderChecklist();

    const cats = [...new Set(r.categories.map((c) => c.category))];
    render(
      $("#uv-cat"),
      html`<option value="">All categories</option>
        ${cats.map((c) => html`<option>${c}</option>`)}`,
    );
    render(
      $("#uv-tabs"),
      html`${Object.entries(TABS).map(([k, tb]) => {
        const rows = tb.rows(r) || [];
        const n = rows.filter((x) => sevRank(x.severity) <= sevRank("Low")).length;
        return html`<button class="tab" role="tab" data-tab="${k}" aria-selected="${k === state.tab}">
          ${tb.label}<span class="count ${n ? "hot" : ""}">${fmtInt(n || rows.length)}</span>
        </button>`;
      })}`,
    );
    $("#uv-explorer").hidden = false;
    selectTab(state.tab);
  }

  // ---------------- check list (pending before a run, results after) ----------------
  function renderChecklist() {
    const cl = state.result?.checklist;
    const items = cl ? cl.items : CHECKLIST.map((d) => ({ no: d.no, group: d.group, text: d.text }));
    const extra = cl ? cl.additional : ADDITIONAL.map((d) => ({ no: d.no, group: d.group, text: d.text }));
    const tally = $("#uv-tally");
    if (cl) {
      const s = cl.summary;
      render(
        tally,
        html`${[STATUS.OK, STATUS.NOK, STATUS.SITE, STATUS.NA, STATUS.OFF].map((k) => html`<span class="uv-tally-item uv-tally-${STAMP_CLASS[k]}">${icon(STAMP_ICON[k])}<b>${s[k]}</b> ${k}</span>`)}`,
      );
    } else render(tally, html`<span class="muted">18 criteria, evaluated when you validate.</span>`);

    const rows = (list) => {
      const spans = new Map();
      list.forEach((it) => spans.set(it.group, (spans.get(it.group) || 0) + 1));
      const seen = new Set();
      return list.map((it) => {
        const first = !seen.has(it.group);
        seen.add(it.group);
        const open = state.open.has(String(it.no));
        const hasDetail = cl && ((it.evidence && it.evidence.length) || it.filter);
        return html`<tr class="uv-cl-row ${open ? "is-open" : ""}" data-no="${it.no}">
          ${first ? html`<th scope="rowgroup" rowspan="${spans.get(it.group) * 1}" class="uv-cl-group">${it.group}</th>` : ""}
          <td class="uv-cl-no">${it.no}</td>
          <td class="uv-cl-text">${it.text}</td>
          <td class="uv-cl-status">${stamp(it.status)}</td>
          <td class="uv-cl-remark">
            ${it.remark || html`<span class="muted">Not evaluated yet</span>`}
            ${it.status === STATUS.NOK && it.action ? html`<p class="uv-cl-action"><b>What to do:</b> ${it.action}</p>` : ""}
            ${hasDetail ? html`<button class="uv-cl-more" data-toggle="${it.no}" aria-expanded="${open}">${icon("chevron")}${open ? "Hide evidence" : "Show evidence"}</button>` : ""}
            ${
              hasDetail && open
                ? html`<div class="uv-cl-evidence">
                    ${
                      it.evidence?.length
                        ? html`<ul>
                            ${it.evidence.slice(0, EVIDENCE_SHOWN).map((e) => html`<li>${e}</li>`)}
                            ${it.evidence.length > EVIDENCE_SHOWN ? html`<li>… and ${it.evidence.length - EVIDENCE_SHOWN} more, all in the Excel report</li>` : ""}
                          </ul>`
                        : html`<p class="muted">No exceptions found.</p>`
                    }
                    ${it.filter ? html`<button class="btn" data-goto="${it.no}">${icon("list")}Open in the detailed comparison</button>` : ""}
                  </div>`
                : ""
            }
          </td>
        </tr>`;
      });
    };
    render(
      $("#uv-cl"),
      html` <thead>
          <tr>
            <th scope="col">Group</th>
            <th scope="col">Sl No.</th>
            <th scope="col">Check list</th>
            <th scope="col">Status</th>
            <th scope="col">Remarks</th>
          </tr>
        </thead>
        <tbody>
          ${rows(items)}
        </tbody>
        <tbody class="uv-cl-additional">
          <tr>
            <th colspan="5" scope="colgroup">Additional checks (not on the check list)</th>
          </tr>
          ${rows(extra)}
        </tbody>`,
    );
  }

  on($("#uv-cl"), "click", (e) => {
    const t = e.target.closest("[data-toggle]");
    if (t) {
      const k = t.dataset.toggle;
      state.open.has(k) ? state.open.delete(k) : state.open.add(k);
      renderChecklist();
      qs(root, `[data-toggle="${CSS.escape(k)}"]`)?.focus();
      return;
    }
    const g = e.target.closest("[data-goto]");
    if (g) {
      const all = [...state.result.checklist.items, ...state.result.checklist.additional];
      const it = all.find((x) => String(x.no) === g.dataset.goto);
      if (!it?.filter) return;
      state.tab = it.filter.tab;
      selectTab(state.tab, { query: it.filter.query || "", category: it.filter.category || "", sev: "all" });
      $("#uv-explorer").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  // ---------------- explorer ----------------
  on($("#uv-tabs"), "click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) selectTab(b.dataset.tab);
  });
  on($("#uv-tabs"), "keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const keys = Object.keys(TABS);
    const i = (keys.indexOf(state.tab) + (e.key === "ArrowRight" ? 1 : -1) + keys.length) % keys.length;
    selectTab(keys[i]);
    qs(root, `[data-tab="${keys[i]}"]`).focus();
  });

  function selectTab(k, preset = null) {
    state.tab = k;
    qsa(root, "#uv-tabs .tab").forEach((b) => {
      b.setAttribute("aria-selected", String(b.dataset.tab === k));
      b.tabIndex = b.dataset.tab === k ? 0 : -1;
    });
    $("#uv-sev").value = preset?.sev || (k === "issues" ? "all" : TABS[k].defaultFilter || "issues");
    $("#uv-q").value = preset?.query ?? $("#uv-q").value;
    if (preset) $("#uv-cat").value = preset.category;
    state.limit = PAGE;
    renderTable();
  }
  for (const id of ["#uv-q", "#uv-sev", "#uv-cat"])
    on($(id), "input", () => {
      state.limit = PAGE;
      renderTable();
    });
  on($("#uv-more"), "click", () => {
    state.limit += 500;
    renderTable();
  });

  function filteredRows() {
    const tb = TABS[state.tab];
    const q = $("#uv-q").value.trim().toLowerCase();
    const sev = $("#uv-sev").value,
      cat = $("#uv-cat").value;
    return (tb.rows(state.result) || []).filter((row) => {
      if (sev === "issues" && sevRank(row.severity) > sevRank("Low")) return false;
      if (!["issues", "all"].includes(sev) && row.severity !== sev) return false;
      if (cat && row.category && row.category !== cat) return false;
      if (
        q &&
        !tb.cols.some((c) =>
          String(row[c.k] ?? "")
            .toLowerCase()
            .includes(q),
        )
      )
        return false;
      return true;
    });
  }

  function renderTable() {
    if (!state.result) return;
    const tb = TABS[state.tab];
    const rows = filteredRows();
    state.view = rows;
    const shown = rows.slice(0, state.limit);
    const sideLabel = { old: "before", new: "after" };
    const head = html`<thead>
      <tr>
        ${tb.cols.map((c) => html`<th scope="col" class="${c.side ? `side-${c.side}` : ""}">${c.l}${c.side ? html` <small>${sideLabel[c.side]}</small>` : ""}</th>`)}
      </tr>
    </thead>`;
    const body = shown.map((row, i) => {
      const flag = sevRank(row.severity) <= sevRank("Low");
      return html`<tr data-i="${i}" tabindex="0">
        ${tb.cols.map((c) => {
          if (c.sev) return html`<td>${sevBadge(row[c.k])}</td>`;
          const v = row[c.k] ?? "";
          const diff = flag && c.pair && String(v) !== String(row[c.pair] ?? "");
          return html`<td class="${[c.side ? `side-${c.side}` : "", c.cls || "", diff ? "diff" : ""].join(" ").trim()}">
            ${typeof v === "number" ? fmtInt(v) : v}
          </td>`;
        })}
      </tr>`;
    });
    const empty = html`<tr>
      <td colspan="${tb.cols.length}">
        <div class="empty">
          ${icon("check")}<strong>No rows match these filters</strong
          ><span>Choose "All rows" or clear the search to see everything that was compared.</span>
        </div>
      </td>
    </tr>`;
    render(
      $("#uv-table"),
      html`${head}
        <tbody>
          ${body.length ? body : empty}
        </tbody>`,
    );
    $("#uv-count").textContent = `${fmtInt(shown.length)} of ${fmtInt(rows.length)} rows`;
    $("#uv-more-wrap").hidden = rows.length <= state.limit;
  }

  // ---------------- row details ----------------
  const openRow = (tr) => {
    const row = state.view[Number(tr.dataset.i)];
    const tb = TABS[state.tab];
    $("#uv-detail-h").textContent = row.path || row.newPath || row.subject || row.point || "";
    let kv = "";
    const done = new Set();
    for (const c of tb.cols) {
      if (done.has(c.k)) continue;
      done.add(c.k);
      if (c.side) {
        const other = tb.cols.find((x) => x.k === c.pair);
        if (other) done.add(other.k);
        const [o, n] = c.side === "old" ? [row[c.k], row[c.pair]] : [row[c.pair], row[c.k]];
        kv += html`<div class="h">${c.l}</div>
          <div class="o">${o}</div>
          <div class="n">${n}</div>`;
      } else
        kv += html`<div class="h">${c.l}</div>
          <div class="span2">${c.sev ? sevBadge(row[c.k]) : row[c.k]}</div>`;
    }
    let body = html`<div class="kv">
      <div class="h">Field</div>
      <div class="h">Before upgrade</div>
      <div class="h">After upgrade</div>
      ${raw(kv)}
    </div>`.toString();
    const path = row.path || row.newPath;
    for (const d of state.result.codeDiffs.filter((x) => x.path === path)) {
      body += html`<h4>${d.kind} · ${d.file}: ${d.diff.changed} line(s) differ</h4>`.toString() + codeDiffTable(d.diff);
    }
    // Everything compared for this object: every property and every binding.
    const objPath = row.subject || path;
    const props = state.result.properties.filter((p) => p.path === objPath);
    const binds = state.result.bindings.filter((b) => b.subject === objPath);
    if (props.length && state.tab !== "properties") {
      body += html`<section class="uv-obj">
        <h4>All ${props.length} properties of this object</h4>
        <table class="data uv-obj-table">
          <thead>
            <tr>
              <th>Property</th>
              <th class="side-old">Before</th>
              <th class="side-new">After</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            ${props.map(
              (p) =>
                html`<tr>
                  <td>${p.label || p.property}<br /><small class="muted">${p.property}</small></td>
                  <td class="side-old pre">${`${p.oldValue} ${p.oldUnit}`.trim()}</td>
                  <td class="side-new pre ${sevRank(p.severity) <= sevRank("Low") ? "diff" : ""}">
                    ${`${p.newValue} ${p.newUnit}`.trim()}
                  </td>
                  <td>${sevBadge(p.severity)} <small class="muted">${p.status}</small></td>
                </tr>`,
            )}
          </tbody>
        </table>
      </section>`.toString();
    }
    if (binds.length && state.tab !== "bindings") {
      body += html`<section class="uv-obj">
        <h4>Bindings into this object</h4>
        <table class="data uv-obj-table">
          <thead>
            <tr>
              <th>Property</th>
              <th class="side-old">Bound from (before)</th>
              <th class="side-new">Bound from (after)</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            ${binds.map(
              (b) =>
                html`<tr>
                  <td>${b.property}</td>
                  <td class="side-old path pre">${b.oldSource}</td>
                  <td class="side-new path pre">${b.newSource}</td>
                  <td>${sevBadge(b.severity)} <small class="muted">${b.status}</small></td>
                </tr>`,
            )}
          </tbody>
        </table>
      </section>`.toString();
    }
    render($("#uv-detail-body"), body);
    $("#uv-detail").showModal();
  };
  on($("#uv-table"), "click", (e) => {
    const tr = e.target.closest("tbody tr[data-i]");
    if (tr) openRow(tr);
  });
  on($("#uv-table"), "keydown", (e) => {
    const tr = e.target.closest("tbody tr[data-i]");
    if (tr && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openRow(tr);
    }
  });
  on($("#uv-detail-close"), "click", () => $("#uv-detail").close());
  on($("#uv-detail"), "click", (e) => {
    if (e.target === $("#uv-detail")) $("#uv-detail").close();
  });

  function codeDiffTable(diff) {
    const cls = { "=": "", "-": "op-del", "+": "op-add", "~": "op-chg" };
    const show = new Set();
    diff.rows.forEach((r, i) => {
      if (r.op !== "=") for (let k = i - 3; k <= i + 3; k++) show.add(k);
    });
    let last = -2,
      out = "";
    diff.rows.forEach((r, i) => {
      if (!show.has(i)) return;
      if (i !== last + 1) out += `<tr class="gap"><td colspan="4">…</td></tr>`;
      last = i;
      out += `<tr class="${cls[r.op]}"><td class="ln">${r.ai ?? ""}</td><td class="a">${esc(r.a ?? "")}</td><td class="ln">${r.bi ?? ""}</td><td class="b">${esc(r.b ?? "")}</td></tr>`;
    });
    return `<table class="code-diff"><tbody>${out}</tbody></table>`;
  }

  renderChecklist();
  return {
    destroy() {
      listeners.forEach((off) => off());
      state.old?.backup.close();
      state.new?.backup.close();
    },
  };
}
