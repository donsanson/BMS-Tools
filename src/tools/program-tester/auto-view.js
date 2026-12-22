// "Test all programs" panel of the Program Tester (unit 20). Runs in this tab like
// the rest of the tool: nothing is sent to a server.
import { download, fmtInt, html, qs, render } from "../../core/dom.js";
import { icon } from "../../core/icons.js";
import { getBackupEnv, getExcelJS } from "../../core/env.js";
import { openBackup } from "../../core/xbk.js";
import { loadSnapshot } from "../../core/model.js";
import { readPrograms } from "./programs.js";
import { relinkResult, testBackup } from "./test-all.js";
import { overallOf } from "./verdict.js";
import { buildTestWorkbook, caseText, coverageRows, readTestSheet, testReportName } from "./test-report.js";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const EMPTY = {
  before: ["compare", "Before upgrade", "Optional. The backup from before the upgrade: every program is compared with it."],
  sheet: ["list", "Test sheet", "Optional. A Test sheet from an earlier report, with Expected checked: each row gets PASS or FAIL."],
};
const dropText = ([name, title, text]) => html`${icon(name)}<strong>${title}</strong><small>${text}</small>`;

export const autoTemplate = () =>
  html`<div class="panel-head">
      <h2 id="pt-auto-h">Test all programs</h2>
      <p class="pt-quiet">Every condition both ways, every branch and timer, then a list of what to check.</p>
    </div>
    <div class="panel-body pt-auto-body">
      <div class="pt-auto-inputs">
        <label class="pt-drop pt-drop-small" id="pt-before-drop">
          <input type="file" accept=".xbk,.zip" class="visually-hidden" id="pt-before-file" />
          <span class="pt-drop-text" id="pt-before-text">${dropText(EMPTY.before)}</span>
        </label>
        <label class="pt-drop pt-drop-small" id="pt-sheet-drop">
          <input type="file" accept=".xlsx" class="visually-hidden" id="pt-sheet-file" />
          <span class="pt-drop-text" id="pt-sheet-text">${dropText(EMPTY.sheet)}</span>
        </label>
      </div>
      <div class="pt-auto-run">
        <button class="btn btn-primary" id="pt-auto-go">${icon("play")}<span>Test all programs</span></button>
        <button class="btn" id="pt-auto-stop" hidden>${icon("pause")}<span>Stop</span></button>
        <button class="btn btn-ghost" id="pt-auto-clear" hidden>${icon("x")}<span>Leave out before and sheet</span></button>
        <span class="spacer"></span>
        <button class="btn" id="pt-auto-xlsx" disabled>${icon("download")}<span>Download Excel report</span></button>
      </div>
      <progress class="pt-progress" id="pt-auto-progress" max="1" value="0" hidden aria-label="Programs tested"></progress>
      <p class="pt-quiet pt-auto-status" id="pt-auto-status" role="status"></p>
    </div>
    <div id="pt-auto-results" hidden>
      <div class="toolbar">
        <select class="select" id="pt-auto-filter" aria-label="Show">
          <option value="all">All programs</option>
          <option value="failed">Failed</option>
          <option value="check">To check or not tested</option>
          <option value="different">Not the same as before, or not compared</option>
          <option value="fail">With a test sheet FAIL</option>
        </select>
        <span class="meta" id="pt-auto-count"></span>
      </div>
      <div class="table-wrap"><table class="data pt-auto-table" id="pt-auto-table"></table></div>
    </div>`;

const checks = (x) => x.findings.filter((f) => f.level === "Check");
const fails = (x) => (x.sheet || []).filter((r) => r.result === "FAIL");
const verdict = (x) => x.verdict?.verdict ?? "";
const FILTERS = {
  all: () => true,
  failed: (x) => verdict(x) === "Fail",
  check: (x) => verdict(x) === "Check" || verdict(x) === "Not tested",
  different: (x) => x.versions && x.versions.result !== "Same",
  fail: (x) => fails(x).length > 0,
};
const VERDICT_CLASS = { Fail: "sev-High", Check: "sev-Medium", "Not tested": "sev-Medium", Pass: "sev-OK", "In callers": "sev-Info" };
const VERSION_CLASS = { Same: "sev-OK", Different: "sev-High", "Not testable": "sev-Medium" };

/**
 * @param {HTMLElement} root the panel's section
 * @param {{programs: object[], backup: {name: string, server: string}, openProgram: (p: object) => HTMLElement,
 *   replay: (p: object, testCase: object) => void}} options `openProgram` opens a program on the bench and returns it
 */
export function createAutoPanel(root, { programs, backup, openProgram, replay }) {
  render(root, autoTemplate());
  const $ = (s) => qs(root, s);
  let before = null; // {name, programs}
  let sheet = null; // {name, cells}
  let result = null;
  let running = false;
  let stopping = false;
  let alive = true;
  let worker = null;

  /** Test all in a background worker, so the page stays usable; on the page itself when no worker can start. */
  function runTests(options) {
    try {
      worker = new Worker(new URL("./test-worker.js", import.meta.url), { type: "module" });
      worker.postMessage({ programs, before: options.before, sheet: options.sheet });
    } catch {
      worker?.terminate();
      worker = null;
      return testBackup(programs, options);
    }
    const w = worker;
    return new Promise((resolve, reject) => {
      const done = () => {
        w.terminate();
        if (worker === w) worker = null;
      };
      w.onmessage = ({ data }) => {
        if (data.progress) return options.onProgress(data.progress);
        done();
        if (data.error) reject(new Error(data.error));
        else resolve(relinkResult(data.result, programs, options.before));
      };
      // The worker could not start (an old browser): the same test on the page.
      w.onerror = (e) => {
        e.preventDefault();
        done();
        resolve(testBackup(programs, options));
      };
    });
  }

  const say = (text) => ($("#pt-auto-status").textContent = text);
  const setDrop = (which, iconName, title, text, state = "") => {
    const drop = $(`#pt-${which}-drop`);
    drop.classList.toggle("is-loaded", state === "loaded");
    drop.classList.toggle("is-error", state === "error");
    render($(`#pt-${which}-text`), dropText([iconName, title, text]));
  };
  const showClear = () => ($("#pt-auto-clear").hidden = !before && !sheet);

  async function readBefore(file) {
    setDrop("before", "file", file.name, "Opening…");
    try {
      const b = await openBackup(await file.arrayBuffer(), file.name, await getBackupEnv());
      let found;
      try {
        found = readPrograms(await loadSnapshot(b));
      } finally {
        b.close();
      }
      before = { name: file.name, programs: found };
      setDrop("before", "compare", file.name, `${fmtInt(found.length)} programs to compare with. Click or drop to replace.`, "loaded");
    } catch (e) {
      before = null;
      setDrop("before", "alert", file.name, `${e.message} Choose another file.`, "error");
    }
    showClear();
  }

  async function readSheet(file) {
    setDrop("sheet", "file", file.name, "Opening…");
    try {
      const cells = await readTestSheet(new Uint8Array(await file.arrayBuffer()), await getExcelJS());
      sheet = { name: file.name, cells };
      setDrop("sheet", "list", file.name, `${fmtInt(cells.length)} rows. Click or drop to replace.`, "loaded");
    } catch (e) {
      sheet = null;
      setDrop("sheet", "alert", file.name, `This is not a readable Excel file (${e.message}). Choose another file.`, "error");
    }
    showClear();
  }

  async function run() {
    if (running) return;
    running = true;
    stopping = false;
    const started = performance.now();
    for (const id of ["#pt-auto-go", "#pt-auto-xlsx", "#pt-auto-clear"]) $(id).disabled = true;
    $("#pt-auto-stop").hidden = false;
    $("#pt-auto-stop").disabled = false;
    const bar = $("#pt-auto-progress");
    bar.hidden = false;
    bar.value = 0;
    say("Starting…");
    try {
      const r = await runTests({
        before: before?.programs,
        sheet: sheet?.cells,
        shouldStop: () => stopping || !alive,
        onProgress: ({ done, total, path }) => {
          bar.max = total;
          bar.value = done;
          say(`Program ${fmtInt(done)} of ${fmtInt(total)} tested: ${path}`);
        },
      });
      if (!alive) return;
      result = r;
      const seconds = Math.round((performance.now() - started) / 1000);
      const n = (v) => r.programs.filter((x) => verdict(x) === v).length;
      say(
        `${r.stopped ? "Stopped. " : ""}Result ${overallOf(r)}: ${fmtInt(n("Fail"))} failed, ${fmtInt(n("Check"))} to check, ` +
          `${fmtInt(n("Not tested"))} not tested, ${fmtInt(n("Pass"))} passed` +
          (n("In callers") ? `, ${fmtInt(n("In callers"))} script functions tested in the programs that call them` : "") +
          ` (${fmtInt(r.programs.length)} programs, ${seconds} s).` +
          (r.sheetProblems.length ? ` ${fmtInt(r.sheetProblems.length)} rows of the test sheet could not be read: see the report.` : ""),
      );
      renderTable();
    } catch (e) {
      say(`The test stopped: ${e.message}`);
    } finally {
      running = false;
      if (alive) {
        bar.hidden = true;
        $("#pt-auto-stop").hidden = true;
        $("#pt-auto-go").disabled = false;
        $("#pt-auto-clear").disabled = false;
        $("#pt-auto-xlsx").disabled = !result;
      }
    }
  }

  function renderTable() {
    $("#pt-auto-results").hidden = false;
    const filter = FILTERS[$("#pt-auto-filter").value];
    const shown = result.programs.filter(filter);
    $("#pt-auto-count").textContent =
      shown.length === result.programs.length
        ? `${fmtInt(shown.length)} programs`
        : `${fmtInt(shown.length)} of ${fmtInt(result.programs.length)}`;
    const coverage = (x) =>
      x.exploration?.testable ? `${Math.floor((100 * x.exploration.reached.size) / (x.exploration.goals.length || 1))} %` : "";
    const faults = (x) => (x.exploration?.faults?.total ? `${x.exploration.faults.caught} of ${x.exploration.faults.total}` : "");
    const sheetText = (x) => (x.sheet?.length ? `${x.sheet.length - fails(x).length} PASS, ${fails(x).length} FAIL` : "");
    render(
      $("#pt-auto-table"),
      html`<thead>
          <tr>
            <th scope="col">Program</th>
            <th scope="col">Result</th>
            <th scope="col">Kind</th>
            <th scope="col" class="num">Goals reached</th>
            <th scope="col" class="num">Faults caught</th>
            <th scope="col" class="num">To check</th>
            ${result.before ? html`<th scope="col">Before / after</th>` : ""}
            ${result.sheetCells ? html`<th scope="col">Test sheet</th>` : ""}
          </tr>
        </thead>
        <tbody>
          ${shown.map(
            (x) =>
              html`<tr tabindex="0" data-auto="${result.programs.indexOf(x)}" aria-label="Open ${x.program.path}">
                <td class="path">${x.program.path}</td>
                <td><span class="badge ${VERDICT_CLASS[verdict(x)] || "sev-Info"}">${verdict(x)}</span></td>
                <td>
                  ${!x.exploration ? "Only before" : x.exploration.testable ? x.program.kind : x.program.isFunction ? "Script function" : "Not testable"}
                </td>
                <td class="num">${coverage(x)}</td>
                <td class="num">${faults(x)}</td>
                <td class="num">${checks(x).length || ""}</td>
                ${
                  result.before
                    ? html`<td><span class="badge ${VERSION_CLASS[x.versions.result] || "sev-Info"}">${x.versions.result}</span></td>`
                    : ""
                }
                ${result.sheetCells ? html`<td class="${fails(x).length ? "pt-fail" : ""}">${sheetText(x)}</td>` : ""}
              </tr>`,
          )}
          ${
            shown.length
              ? ""
              : html`<tr>
                  <td colspan="7" class="pt-none">No program matches this filter.</td>
                </tr>`
          }
        </tbody>`,
    );
  }

  /** What the program does: purpose, reads, writes, steps, timing, functions. */
  function whatItDoes(o) {
    if (!o) return "";
    return html`<div class="pt-part">
      <h3>What it does</h3>
      ${o.purpose ? html`<p class="pt-purpose">${o.purpose}</p>` : ""} ${o.summary ? html`<p>${o.summary}</p>` : ""}
      <dl class="pt-behaviour pt-outline">
        <dt>Reads</dt>
        <dd>${o.reads.join(", ") || "nothing"}</dd>
        <dt>Writes</dt>
        <dd>${o.writes.join(", ") || "nothing"}</dd>
        ${o.steps.map(
          (s) =>
            html`<dt>${s.name}</dt>
              <dd>${s.text}</dd>`,
        )}
        ${
          o.timing.length
            ? html`<dt>Timing</dt>
                <dd>${o.timing.join("; ")}</dd>`
            : ""
        }
        ${
          o.functions.length
            ? html`<dt>Functions</dt>
                <dd>${o.functions.join("; ")}</dd>`
            : ""
        }
      </dl>
    </div>`;
  }

  /** Every goal, reached or not, with the first case that reached it and a Replay button. */
  function whatWasTested(x) {
    const rows = coverageRows(x.program, x.exploration);
    if (!rows.length) return "";
    const reached = rows.filter((r) => r.result === "Reached").length;
    const faults = x.exploration.faults;
    const table = html`<div class="table-wrap pt-coverage">
      <table class="data">
        <thead>
          <tr>
            <th scope="col">Goal</th>
            <th scope="col">Result</th>
            <th scope="col">Proved by</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (r) =>
              html`<tr>
                <td>${r.goal}</td>
                <td><span class="badge ${r.result === "Reached" ? "sev-OK" : "sev-Medium"}">${r.result}</span></td>
                <td>
                  ${
                    r.case
                      ? html`<button class="btn btn-ghost" data-replay="${r.case - 1}" aria-label="Replay case ${r.case}: ${r.caseText}">
                          ${icon("play")}<span>Case ${r.case}</span>
                        </button>`
                      : "No case"
                  }
                </td>
              </tr>`,
          )}
        </tbody>
      </table>
    </div>`;
    return html`<div class="pt-part">
      <h3>What was tested</h3>
      <p class="pt-quiet">
        ${reached} of ${rows.length} goals reached${faults?.total ? `, ${faults.caught} of ${faults.total} faulty copies caught` : ""}. A
        goal is reached when a case made it happen; Replay shows that case.
      </p>
      ${
        rows.length > 30
          ? html`<details>
              <summary>Show all ${rows.length} goals</summary>
              ${table}
            </details>`
          : table
      }
      ${
        x.exploration.tried?.size
          ? html`<dl class="pt-behaviour pt-outline">
              ${[...x.exploration.tried].map(
                ([name, values]) =>
                  html`<dt>Values tried: ${name}</dt>
                    <dd>${values.map((v) => +v.toFixed(3)).join(", ")}</dd>`,
              )}
            </dl>`
          : ""
      }
    </div>`;
  }

  /** The program on the bench, with its findings and cases. */
  function show(x) {
    if (!x.exploration) return;
    const bench = openProgram(x.program);
    const host = document.createElement("section");
    host.className = "panel pt-cases";
    host.setAttribute("aria-labelledby", "pt-cases-h");
    bench.firstElementChild.after(host);
    const testable = x.exploration.testable;
    render(
      host,
      html`<div class="panel-head">
          <h2 id="pt-cases-h">Program test</h2>
          <p class="pt-quiet">${testable ? "Replay a case to watch it in the diagram or the code." : ""}</p>
        </div>
        <div class="panel-body pt-cases-body">
          ${whatItDoes(x.outline)} ${whatWasTested(x)}
          <h3>Findings</h3>
          ${
            x.findings.length
              ? html`<ul class="pt-findings">
                  ${x.findings.map(
                    (f) =>
                      html`<li>
                        <span class="badge ${{ Fail: "sev-High", Check: "sev-Medium" }[f.level] || "sev-Info"}">${f.level}</span>${f.text}
                        ${
                          Number.isInteger(f.case) && x.exploration?.cases[f.case]
                            ? html`<span class="pt-quiet">
                                In case ${f.case + 1}${Number.isFinite(f.time) ? ` at ${f.time} s` : ""}:
                                ${caseText(x.program, x.exploration.cases[f.case])}.
                                <button class="btn btn-ghost" data-replay="${f.case}" aria-label="Replay case ${f.case + 1}">
                                  ${icon("play")}<span>Replay</span>
                                </button>
                              </span>`
                            : ""
                        }
                      </li>`,
                  )}
                </ul>`
              : html`<p class="pt-quiet">No findings: every goal was reached and every faulty copy caught.</p>`
          }
          ${
            x.versions?.first
              ? html`<p class="alert">
                  ${icon("compare")}Different from before: ${x.versions.first.output} at ${x.versions.first.time} s in
                  ${caseText(x.program, x.versions.first.testCase)}.
                </p>`
              : x.versions?.reason
                ? html`<p class="alert">${icon("compare")}${x.versions.reason}</p>`
                : ""
          }
          ${
            x.behaviour.size
              ? html`<h3>What sets each output</h3>
                  <dl class="pt-behaviour${x.program.kind === "Script" ? " is-code" : ""}">
                    ${[...x.behaviour].map(
                      ([name, text]) =>
                        html`<dt>${name}</dt>
                          <dd>${text}</dd>`,
                    )}
                  </dl>`
              : ""
          }
          ${
            testable
              ? html`<h3>Test cases</h3>
                  <ol class="pt-case-list">
                    ${x.exploration.cases.map(
                      (c, i) =>
                        html`<li>
                          <span class="pt-case-text">${caseText(x.program, c)}</span>
                          <button class="btn btn-ghost" data-replay="${i}" aria-label="Replay case ${i + 1}">
                            ${icon("play")}<span>Replay</span>
                          </button>
                        </li>`,
                    )}
                  </ol>`
              : ""
          }
        </div>`,
    );
    host.addEventListener("click", (e) => {
      const b = e.target.closest("[data-replay]");
      if (b) replay(x.program, x.exploration.cases[Number(b.dataset.replay)]);
    });
  }

  async function save() {
    $("#pt-auto-xlsx").disabled = true;
    try {
      const date = new Date();
      const bytes = await buildTestWorkbook(result, await getExcelJS(), {
        backup: backup.name,
        before: result.before ? before?.name : undefined,
        sheet: result.sheetCells ? sheet?.name : undefined,
        server: backup.server,
        date,
      });
      download(bytes, testReportName({ server: backup.server, date }), XLSX);
    } catch (e) {
      say(`The report could not be made: ${e.message}`);
    } finally {
      $("#pt-auto-xlsx").disabled = false;
    }
  }

  // ---------------- events ----------------
  const abort = new AbortController();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: abort.signal });
  for (const [which, read] of [
    ["before", readBefore],
    ["sheet", readSheet],
  ]) {
    const drop = $(`#pt-${which}-drop`);
    on($(`#pt-${which}-file`), "change", (e) => {
      if (e.target.files[0]) read(e.target.files[0]);
      e.target.value = "";
    });
    on(drop, "dragover", (e) => {
      e.preventDefault();
      drop.classList.add("is-over");
    });
    on(drop, "dragleave", () => drop.classList.remove("is-over"));
    on(drop, "drop", (e) => {
      e.preventDefault();
      drop.classList.remove("is-over");
      if (e.dataTransfer.files[0]) read(e.dataTransfer.files[0]);
    });
  }
  on($("#pt-auto-go"), "click", run);
  on($("#pt-auto-stop"), "click", () => {
    stopping = true;
    worker?.postMessage({ stop: true });
    $("#pt-auto-stop").disabled = true;
    say("Stopping after this program…");
  });
  on($("#pt-auto-clear"), "click", () => {
    before = sheet = null;
    setDrop("before", ...EMPTY.before);
    setDrop("sheet", ...EMPTY.sheet);
    showClear();
  });
  on($("#pt-auto-xlsx"), "click", save);
  on($("#pt-auto-filter"), "change", renderTable);
  const open = (e) => {
    const row = e.target.closest("[data-auto]");
    if (row) show(result.programs[Number(row.dataset.auto)]);
  };
  on($("#pt-auto-table"), "click", open);
  on($("#pt-auto-table"), "keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open(e);
    }
  });

  return {
    destroy() {
      alive = false;
      worker?.terminate();
      abort.abort();
    },
  };
}
