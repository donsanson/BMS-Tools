// Binding Studio step views: pure renderers from (state, ui) to markup.
// Interaction is wired in view.js through data-action / data-field attributes.

import { html, fmtInt, fmtMB } from "../../core/dom.js";
import { icon } from "../../core/icons.js";
import { pathText } from "./domain.js";
import { SEVERITY_ORDER, CATEGORIES } from "./audit.js";
import { issueSummary } from "./service.js";
import { SCENARIO_LABELS, WORKFLOW_SECTIONS, MATCH_LABELS, STATUS_LABELS, SEVERITY_LABELS, CATEGORY_LABELS, shortPath } from "./labels.js";
import { canExport, stepsOpen } from "./state.js";

export const PAGE = 400;
export const STEPS = [
  { n: 1, label: "Project & inventory" },
  { n: 2, label: "Binding rules" },
  { n: 3, label: "Review & export" },
  { n: 4, label: "Validate all bindings" },
];
const tone = (t, label) => html`<span class="badge bs-tone-${t}">${label}</span>`;
const statusBadge = (s) => tone(STATUS_LABELS[s].tone, STATUS_LABELS[s].label);
const severityBadge = (s) => tone(SEVERITY_LABELS[s]?.tone || "neutral", SEVERITY_LABELS[s]?.label || s);
const path = (p, keep = 4) => html`<span class="bs-path" title="${pathText(p)}">${shortPath(p, keep)}</span>`;
const disabled = (cond) => (cond ? html`disabled` : "");

export function stepBar(state) {
  const open = stepsOpen(state);
  return html`<nav class="bs-steps" aria-label="Binding Studio steps">
    <ol>
      ${STEPS.map(
        (s) =>
          html`<li>
            <button
              class="bs-step"
              data-action="step"
              data-step="${s.n}"
              ${state.step === s.n ? html`aria-current="step"` : ""}
              ${disabled(!open[s.n])}
            >
              <span class="bs-step-n">${s.n}</span><span>${s.label}</span>
            </button>
          </li>`,
      )}
    </ol>
  </nav>`;
}

// ---------------------------------------------------------------- 1. project
/** Step 1, second part (unit 13): a bound similar system the rules can copy. Read only. */
function referencePanel(state, ui) {
  const ref = state.workspace?.reference;
  return html`<section class="panel">
    <div class="panel-head">
      <h2>Reference system</h2>
      <span class="muted">optional</span>
      <span class="spacer"></span>
      ${ui.reference.length ? html`<button class="btn btn-ghost" data-action="clear-reference">${icon("x")}Remove reference</button>` : ""}
    </div>
    <div class="panel-body bs-stack">
      ${
        ref?.error
          ? html`<div class="alert error" role="alert">
              ${icon("alert")}
              <div>${ref.error}</div>
            </div>`
          : ""
      }
      ${
        ref?.rejected.length
          ? html`<div class="alert error" role="alert">
              ${icon("alert")}
              <ul>
                ${ref.rejected.map((r) => html`<li><strong>${r.name}</strong>: ${r.message}</li>`)}
              </ul>
            </div>`
          : ""
      }
      ${
        ref?.files.length
          ? html`<ul class="bs-reflist">
              ${ref.files.map(
                (f) =>
                  html`<li>
                    <span class="bs-file">${icon("file")}${f.name}</span>
                    <span class="muted"
                      >${pathText(f.doc.location)} · ${fmtInt(f.doc.objects.length)} objects · ${fmtInt(f.doc.bindings.length)}
                      bindings</span
                    >
                  </li>`,
              )}
            </ul>`
          : ""
      }
      <label class="bs-drop bs-drop-compact" data-drop="reference">
        <input type="file" accept=".xml,.xbk,.zip" multiple class="visually-hidden" data-change="reference-files" />
        ${icon("upload")}<strong>${ref?.files.length ? "Replace the reference system" : "Drop a bound similar system here"}</strong>
        <small
          >A backup or exports of a system that is already bound and built the same way: same folders, same object names, unit names may
          differ (Fan A-1 there, Fan B-1 here). "Bind automatically" then proposes this system's bindings like it. The reference is only
          read, never changed.</small
        >
      </label>
    </div>
  </section>`;
}

export function projectStep(state, ui) {
  const ws = state.workspace;
  const drop = html`<label class="bs-drop" data-drop="main">
    <input type="file" accept=".xml,.xbk,.zip" multiple class="visually-hidden" data-change="files" />
    ${icon("upload")}<strong>Drop EBO XML exports or a server backup here</strong>
    <small
      >or click to choose. Add the exports of one server: the Application export, Modbus exports (TCP client, RTU master, local), and any
      folder or object exported on its own (a graphic, a program folder). A server backup (.xbk) adds the whole server, read-only:
      validation of every binding, and the context for the exports you bind.</small
    >
  </label>`;
  if (!ws)
    return html`<section class="panel">
      <div class="panel-head"><h2>Exports</h2></div>
      <div class="panel-body bs-stack">
        ${drop}
        <p class="muted bs-note">
          Use <strong>Special</strong> exports from WorkStation: they keep existing references, so nothing already bound is overwritten.
          Standard exports can be inspected but never published. Files stay in this browser tab.
        </p>
      </div>
    </section>`;
  const issues = ws.project ? issueSummary(ws.project.validate()) : { blockers: 0, warnings: 0 };
  const totals = ws.documents.reduce((t, d) => ({ objects: t.objects + d.objects.length, references: t.references + d.bindings.length }), {
    objects: 0,
    references: 0,
  });
  return html`<section class="panel">
      <div class="panel-head">
        <h2>Exports</h2>
        <span class="muted"
          >${ws.documents.length} file${ws.documents.length === 1 ? "" : "s"} · ${fmtInt(totals.objects)} objects ·
          ${fmtInt(totals.references)} references</span
        >
        <span class="spacer"></span>
        <button class="btn btn-ghost" data-action="clear-files">${icon("x")}Remove all</button>
      </div>
      <div class="panel-body bs-stack">
        ${
          ws.error
            ? html`<div class="alert error" role="alert">
                ${icon("alert")}
                <div><strong>These exports cannot be combined.</strong> ${ws.error}</div>
              </div>`
            : ""
        }
        ${
          ws.rejected.length
            ? html`<div class="alert error" role="alert">
                ${icon("alert")}
                <ul>
                  ${ws.rejected.map((r) => html`<li><strong>${r.name}</strong>: ${r.message}</li>`)}
                </ul>
              </div>`
            : ""
        }
        ${
          ws.ignored.length
            ? html`<div class="alert">
                ${icon("info")}
                <div>Identical file supplied twice, ignored: ${ws.ignored.join(", ")}</div>
              </div>`
            : ""
        }
        ${
          ws.project?.shadowed.length
            ? html`<div class="alert">
                ${icon("info")}
                <div>
                  ${ws.project.shadowed.map((x) => {
                    const doc = (id) => ws.files.find((f) => f.doc.id === id)?.name;
                    return html`<p>
                      <strong>${doc(x.by)}</strong> replaces ${x.objects} object${x.objects === 1 ? "" : "s"} of
                      <strong>${doc(x.document)}</strong>; bindings are written into ${doc(x.by)}.
                    </p>`;
                  })}
                </div>
              </div>`
            : ""
        }
        <div class="table-wrap">
          <table class="data bs-static">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Location (folder the export lives in)</th>
                <th scope="col">Version</th>
                <th scope="col">Mode</th>
                <th scope="col" class="num">Objects</th>
                <th scope="col" class="num">References</th>
                <th scope="col" class="num">Types</th>
                <th scope="col"><span class="visually-hidden">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              ${ws.files.map(
                (f) =>
                  html`<tr>
                    <td><span class="bs-file">${icon("file")}${f.name}</span><small class="muted">${fmtMB(f.bytes.length)}</small></td>
                    <td>
                      ${
                        f.doc.readOnly
                          ? html`<span class="bs-file">${pathText(f.doc.location)}</span>`
                          : html`<input
                              class="input bs-location"
                              data-change="location"
                              data-name="${f.name}"
                              value="${pathText(f.doc.location)}"
                              aria-label="Location of ${f.name}"
                              spellcheck="false"
                            />`
                      }
                      <small class="muted"
                        >${f.located}${f.doc.unresolved.length ? ` · ${f.doc.unresolved.length} references cannot be resolved from here` : ""}</small
                      >
                    </td>
                    <td>${f.doc.version}</td>
                    <td>
                      ${f.doc.readOnly ? tone("info", "Backup") : f.doc.exportMode === "Special" ? tone("ok", "Special") : tone("warn", "Standard")}
                    </td>
                    <td class="num">${fmtInt(f.doc.objects.length)}</td>
                    <td class="num">${fmtInt(f.doc.bindings.length)}</td>
                    <td class="num">${fmtInt(f.doc.types.length)}</td>
                    <td>
                      <button class="btn btn-ghost btn-icon" data-action="remove-file" data-name="${f.name}" aria-label="Remove ${f.name}">
                        ${icon("x")}
                      </button>
                    </td>
                  </tr>`,
              )}
            </tbody>
          </table>
        </div>
        ${drop}
      </div>
    </section>
    ${referencePanel(state, ui)}
    ${
      ws.project
        ? html`<section class="panel">
            <div class="panel-body bs-next">
              <p>
                Existing graph: <strong>${issues.blockers}</strong> blocking and <strong>${issues.warnings}</strong> warning findings.
                ${issues.blockers ? "XML publication is refused until blockers are fixed in WorkStation." : ""}
              </p>
              <span class="spacer"></span>
              <button class="btn" data-action="step" data-step="4">${icon("shield")}Validate all bindings</button>
              <button class="btn" data-action="step" data-step="2">Write rules yourself${icon("arrowRight")}</button>
              <button class="btn btn-primary" data-action="bind-auto">${icon("check")}Bind automatically</button>
            </div>
          </section>`
        : ""
    }`;
}

// ---------------------------------------------------------------- 2. rules
function ruleSummary(s) {
  return [
    s.matching,
    s.dest_prefix && `prefix "${s.dest_prefix}"`,
    s.dest_suffix && `suffix "${s.dest_suffix}"`,
    s.source_prefix && `source prefix "${s.source_prefix}"`,
    s.source_suffix && `source suffix "${s.source_suffix}"`,
    s.name_map.length && `${s.name_map.length} mapped`,
    s.tag_map?.length && `tag ${s.tag_map.map(([a, b]) => `${a} → ${b}`).join(", ")}`,
    (s.delta_filter !== "0" || s.retransmit !== "0" || s.transfer_rate !== "10") &&
      `DF ${s.delta_filter} / RT ${s.retransmit} / TR ${s.transfer_rate}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

const field = (label, name, value, { placeholder = "", list = "", hint = "" } = {}) =>
  html`<label class="bs-field"
    ><span>${label}</span
    ><input
      class="input"
      data-field="${name}"
      value="${value}"
      placeholder="${placeholder}"
      ${list ? html`list="${list}"` : ""}
      autocomplete="off"
      spellcheck="false"
    />${hint ? html`<small class="muted">${hint}</small>` : ""}</label
  >`;

export function rulesStep(state, ui) {
  const d = ui.draft;
  const sc = SCENARIO_LABELS[d.scenario];
  const copy = d.scenario === "copy_bindings";
  const sourceList =
    d.scenario === "tcp_to_iv" || d.scenario === "device_status_to_iv" ? "bs-devices" : copy ? "bs-bindables" : "bs-containers";
  const destList = d.scenario === "iv_to_output" ? "bs-devices" : copy ? "bs-bindables" : "bs-containers";
  const added = (s) =>
    state.scopes.some(
      (x) => x.scenario === s.scenario && pathText(x.source) === pathText(s.source) && pathText(x.destination) === pathText(s.destination),
    );
  return html`<section class="panel">
      <div class="panel-head">
        <h2>Suggested rules</h2>
        <span class="muted">Each suggestion was test-planned on your exports. Commands to field outputs are never suggested.</span>
        <span class="spacer"></span>
        <button class="btn" data-action="suggest">${icon("search")}Find suggestions</button>
        ${state.suggestions?.length ? html`<button class="btn" data-action="accept-all">Add all ${state.suggestions.length}</button>` : ""}
        <button class="btn btn-primary" data-action="bind-auto">${icon("check")}Bind automatically</button>
      </div>
      ${
        state.suggestions === null
          ? html`<div class="empty">
              ${icon("search")}<strong>No suggestions yet</strong
              ><span
                >Find rules for every workflow automatically: Modbus and IO points, program outputs, alarms, trend logs, program inputs,
                tasks, graphics and their links, copies from an already bound unit, and the reference system when you added one. "Bind
                automatically" also adds them all, builds the preview and selects only the certain proposals; similar names, moved objects
                and tasks wait for your review. Nothing reads another unit's own object unless you choose it.</span
              >
            </div>`
          : !state.suggestions.length
            ? html`<div class="empty">
                ${icon("info")}<strong>No rule could be matched automatically</strong><span>Add rules by hand below.</span>
              </div>`
            : html`<div class="table-wrap">
                <table class="data bs-static">
                  <thead>
                    <tr>
                      <th scope="col">Workflow</th>
                      <th scope="col">Source</th>
                      <th scope="col">Destination</th>
                      <th scope="col">Evidence</th>
                      <th scope="col"><span class="visually-hidden">Add</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    ${state.suggestions.map(
                      (s, i) =>
                        html`<tr>
                          <td>
                            ${SCENARIO_LABELS[s.scope.scenario].label}<br />${tone(s.confidence === "high" ? "ok" : "warn", `${s.confidence} confidence`)}
                          </td>
                          <td>${path(s.scope.source, 3)}</td>
                          <td>${path(s.scope.destination, 3)}</td>
                          <td>${s.evidence}</td>
                          <td>
                            <button class="btn" data-action="accept" data-index="${i}" ${disabled(added(s.scope))}>
                              ${added(s.scope) ? "Added" : "Add"}
                            </button>
                          </td>
                        </tr>`,
                    )}
                  </tbody>
                </table>
              </div>`
      }
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>${ui.editing !== null ? "Edit rule" : "Add a rule"}</h2>
        <span class="muted">${sc.help}</span>
      </div>
      <div class="panel-body bs-stack">
        <div class="bs-grid">
          <label class="bs-field"
            ><span>Workflow</span
            ><select class="select" data-field="scenario">
              ${WORKFLOW_SECTIONS.map(
                (g) =>
                  html`<optgroup label="${g.label}">
                    ${g.scenarios.map(
                      (k) => html`<option value="${k}" ${k === d.scenario ? html`selected` : ""}>${SCENARIO_LABELS[k].label}</option>`,
                    )}
                  </optgroup>`,
              )}
            </select></label
          >
          <label class="bs-field"
            ><span>Match names</span
            ><select class="select" data-field="matching">
              <option value="exact" ${d.matching === "exact" ? html`selected` : ""}>Exact</option>
              <option value="normalized" ${d.matching === "normalized" ? html`selected` : ""}>
                Normalized (case and separators ignored)
              </option>
              <option value="similar" ${d.matching === "similar" ? html`selected` : ""}>
                Similar names in the same equipment folder (review each match)
              </option>
            </select></label
          >
        </div>
        ${
          d.scenario === "point_to_alarm"
            ? html`<label class="bs-field"
                ><span>Alarm reads</span
                ><select class="select" data-field="source_property">
                  ${[
                    ["auto", "Automatic: Value, or Reliability for EnumerationAlarm _Flt"],
                    ["Value", "Value"],
                    ["Reliability", "Reliability (IO points only)"],
                  ].map(([v, l]) => html`<option value="${v}" ${d.source_property === v ? html`selected` : ""}>${l}</option>`)}
                </select></label
              >`
            : ""
        }
        ${field(`Source: ${sc.source}`, "source", d.source, { placeholder: "Type to search a full path", list: sourceList })}
        ${field(`Destination: ${sc.destination}`, "destination", d.destination, { placeholder: "Type to search a full path", list: destList })}
        <details class="bs-details" ${ui.detailsOpen ? html`open` : ""}>
          <summary>Name rule, explicit mapping and reference settings</summary>
          <div class="bs-grid bs-grid-3">
            ${field("Destination prefix (required)", "dest_prefix", d.dest_prefix)}
            ${field("Destination suffix (required)", "dest_suffix", d.dest_suffix, { placeholder: "e.g. _INT" })}
            ${field("Source prefix", "source_prefix", d.source_prefix)} ${field("Source suffix", "source_suffix", d.source_suffix)}
            ${field("Map destination name", "alias_dest", ui.alias[0])} ${field("…to source name", "alias_source", ui.alias[1])}
            ${field("DeltaFilter", "delta_filter", d.delta_filter)}
            <label class="bs-field"
              ><span>Retransmit</span
              ><select class="select" data-field="retransmit">
                <option value="0" ${d.retransmit === "0" ? html`selected` : ""}>0</option>
                <option value="1" ${d.retransmit === "1" ? html`selected` : ""}>1</option>
              </select></label
            >
            ${field("TransferRate", "transfer_rate", d.transfer_rate)}
            ${d.scenario === "device_status_to_iv" ? field("Status point name", "status_point", d.status_point) : ""}
            ${
              d.scenario === "replicate_equipment"
                ? html`${field("Template tag (optional)", "tag_from", ui.tag[0], {
                    placeholder: "e.g. A-01",
                    hint: "Only when the tag cannot be read from the two folder names",
                  })}
                  ${field("…replaced by", "tag_to", ui.tag[1], { placeholder: "e.g. A-02" })}`
                : ""
            }
          </div>
          ${d.name_map.length ? html`<p class="muted">Mapped names: ${d.name_map.map(([a, b]) => `${a} ← ${b}`).join(", ")}</p>` : ""}
        </details>
        <div class="bs-actions">
          ${ui.editing !== null ? html`<button class="btn btn-ghost" data-action="cancel-edit">Cancel</button>` : ""}
          <button class="btn btn-primary" data-action="save-rule">${ui.editing !== null ? "Update rule" : "Add rule"}</button>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>Rules</h2>
        <span class="count">${state.scopes.length}</span>
        <span class="spacer"></span>
        <label class="btn"
          >${icon("upload")}Load mapping<input type="file" accept=".json" class="visually-hidden" data-change="mapping"
        /></label>
        <button class="btn" data-action="save-mapping" ${disabled(!state.scopes.length)}>${icon("download")}Save mapping</button>
      </div>
      ${
        state.scopes.length
          ? html`<div class="table-wrap">
              <table class="data bs-static">
                <thead>
                  <tr>
                    <th scope="col">Workflow</th>
                    <th scope="col">Source</th>
                    <th scope="col">Destination</th>
                    <th scope="col">Rule</th>
                    <th scope="col"><span class="visually-hidden">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  ${state.scopes.map(
                    (s, i) =>
                      html`<tr>
                        <td>${SCENARIO_LABELS[s.scenario].label}</td>
                        <td>${path(s.source, 3)}</td>
                        <td>${path(s.destination, 3)}</td>
                        <td class="muted bs-rule-summary">${ruleSummary(s)}</td>
                        <td class="bs-row-actions">
                          <button class="btn btn-ghost" data-action="edit-rule" data-index="${i}">Edit</button
                          ><button class="btn btn-ghost" data-action="remove-rule" data-index="${i}">Remove</button>
                        </td>
                      </tr>`,
                  )}
                </tbody>
              </table>
            </div>`
          : html`<div class="empty">${icon("list")}<strong>No rules yet</strong><span>Add suggestions or write a rule above.</span></div>`
      }
      <div class="panel-body bs-next">
        <p class="muted">Occupied destinations are never overwritten. Ambiguous or unsupported rows are never proposed.</p>
        <span class="spacer"></span>
        <button class="btn btn-primary" data-action="build-preview" ${disabled(!state.scopes.length)}>
          Build binding preview${icon("arrowRight")}
        </button>
      </div>
    </section>
    ${generatePanel(state, ui)}`;
}

/** Template exports: one folder or object exported on its own (Special, so it carries its references). */
export const templateFiles = (ws) =>
  (ws?.files || []).filter((f) => !f.doc.readOnly && f.doc.exportMode === "Special" && f.doc.roots.length === 1);

function generatePanel(state, ui) {
  const files = templateFiles(state.workspace);
  const g = ui.gen;
  const names = [...g.picked, ...g.extra.split(",").map((x) => x.trim())].filter(Boolean);
  return html`<section class="panel">
    <div class="panel-head">
      <h2>Generate units from a template</h2>
      <span class="muted"
        >New equipment (FCU, fan, zone) from one bound unit: its graphic, programs, alarms, trend logs and variables, with the equipment tag
        swapped in names and references.</span
      >
    </div>
    <div class="panel-body bs-stack">
      ${
        !files.length
          ? html`<p class="muted bs-note">
              Export one bound unit folder from WorkStation (Special), for example <strong>FCU 1-A-01</strong>, and add it on the project
              step. Its siblings are then generated here, ready to import.
            </p>`
          : html`<label class="bs-field"
                ><span>Template export (one unit folder)</span
                ><select class="select" data-change="gen-file">
                  <option value="">Choose…</option>
                  ${files.map(
                    (f) =>
                      html`<option value="${f.name}" ${f.name === g.file ? html`selected` : ""}>
                        ${f.name} — ${pathText(f.doc.roots[0])}
                      </option>`,
                  )}
                </select></label
              >
              ${
                g.file
                  ? html`${
                        g.candidates.length
                          ? html`<fieldset class="bs-candidates">
                              <legend>Units found on the server (their field points exist)</legend>
                              ${g.candidates.map(
                                (c) =>
                                  html`<label class="bs-check"
                                    ><input
                                      type="checkbox"
                                      data-change="gen-pick"
                                      data-name="${c.name}"
                                      ${g.picked.has(c.name) ? html`checked` : ""}
                                    />
                                    <strong>${c.name}</strong>
                                    <small class="muted">${c.found} of ${c.tagged} outside references found</small></label
                                  >`,
                              )}
                            </fieldset>`
                          : html`<p class="muted">No sibling unit found automatically; type the new unit names.</p>`
                      }
                      ${field("More unit names (comma separated)", "gen-extra", g.extra, { placeholder: "e.g. FCU 1-A-02, FCU 1-B-01" })}
                      <div class="bs-actions">
                        <button class="btn btn-primary" data-action="generate" ${disabled(!names.length)}>
                          ${icon("download")}Generate ${names.length || ""} unit${names.length === 1 ? "" : "s"} (ZIP)
                        </button>
                      </div>`
                  : ""
              }`
      }
    </div>
  </section>`;
}

// ---------------------------------------------------------------- 3. review
export function reviewRows(state, ui) {
  const q = ui.review.q.trim().toLowerCase();
  return state.preview.rows.filter(
    (r) =>
      (ui.review.status === "all" || r.status === ui.review.status) &&
      (!q || [pathText(r.destination.path), r.source ? pathText(r.source.path) : "", r.reason].some((x) => x.toLowerCase().includes(q))),
  );
}

export function reviewStep(state, ui) {
  const p = state.preview;
  const counts = p.rows.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {});
  const rows = reviewRows(state, ui);
  const proposedInView = rows.filter((r) => r.status === "proposed").length;
  const v = state.validation;
  const stale = v && !canExport(state) && v.selectionKey !== [...state.selected].sort().join("\n");
  return html`<section class="panel">
      <div class="panel-body bs-stack">
        <div class="bs-counters" role="group" aria-label="Filter by status">
          ${Object.keys(STATUS_LABELS)
            .filter((s) => counts[s])
            .map(
              (s) =>
                html`<button
                  class="bs-counter bs-tone-${STATUS_LABELS[s].tone}"
                  data-action="filter-status"
                  data-status="${s}"
                  aria-pressed="${ui.review.status === s}"
                >
                  <b>${fmtInt(counts[s])}</b><span>${STATUS_LABELS[s].label}</span>
                </button>`,
            )}
        </div>
        <p class="muted bs-note">
          Existing graph: ${p.summary.blockers} blocking and ${p.summary.warnings} warning findings. Open “Validate all bindings” for
          details.
        </p>
      </div>
    </section>

    <section class="panel">
      <div class="toolbar">
        <div class="search">
          ${icon("search")}<input
            type="search"
            class="input"
            data-input="review-q"
            value="${ui.review.q}"
            placeholder="Filter by point, equipment or path"
            aria-label="Filter rows"
          />
        </div>
        <select class="select" data-field="review-status" aria-label="Status">
          <option value="all">All statuses</option>
          ${Object.keys(STATUS_LABELS).map((s) => html`<option value="${s}" ${ui.review.status === s ? html`selected` : ""}>${STATUS_LABELS[s].label}</option>`)}
        </select>
        <button class="btn" data-action="select-view" ${disabled(!proposedInView)}>Select proposals in view</button>
        <button class="btn btn-ghost" data-action="clear-selection" ${disabled(!state.selected.size)}>Clear selection</button>
        <span class="meta">${fmtInt(Math.min(ui.review.limit, rows.length))} of ${fmtInt(rows.length)} rows</span>
      </div>
      <div class="table-wrap">
        <table class="data bs-ledger">
          <thead>
            <tr>
              <th scope="col">Include</th>
              <th scope="col">Status</th>
              <th scope="col">Source</th>
              <th scope="col" aria-label="writes to"></th>
              <th scope="col">Destination</th>
              <th scope="col">Match</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            ${
              rows.length
                ? rows.slice(0, ui.review.limit).map(
                    (r) =>
                      html`<tr data-row="${r.key}" tabindex="0" ${state.selected.has(r.key) ? html`aria-selected="true"` : ""}>
                        <td class="bs-include">
                          ${
                            r.status === "proposed"
                              ? html`<label class="check"
                                  ><input
                                    type="checkbox"
                                    data-change="select"
                                    data-key="${r.key}"
                                    ${state.selected.has(r.key) ? html`checked` : ""}
                                  /><span class="visually-hidden">Include ${pathText(r.destination.path)}</span></label
                                >`
                              : ""
                          }
                        </td>
                        <td>${statusBadge(r.status)}</td>
                        <td>
                          ${r.source ? html`${path(r.source.path)}${r.source.property !== "Value" ? html` <small class="muted">${r.source.property}</small>` : ""}` : html`<span class="muted">none</span>`}
                        </td>
                        <td class="bs-arrow" aria-hidden="true">${r.source ? icon("arrowRight") : ""}</td>
                        <td>
                          ${path(r.destination.path)}${r.destination.property !== "Value" ? html`<br /><small class="mono">${r.destination.property}</small>` : ""}
                        </td>
                        <td>${matchBadge(r)}</td>
                        <td class="note">${r.reason}</td>
                      </tr>`,
                  )
                : html`<tr>
                    <td colspan="7">
                      <div class="empty">${icon("search")}<strong>No rows match these filters</strong></div>
                    </td>
                  </tr>`
            }
          </tbody>
        </table>
      </div>
      ${rows.length > ui.review.limit ? html`<div class="table-foot"><button class="btn" data-action="more-review">Show more rows</button></div>` : ""}
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>Validate and export</h2>
        <span class="muted"
          >${fmtInt(state.selected.size)} of ${fmtInt(counts.proposed || 0)} proposals selected (rows hidden by filters stay selected)</span
        >
      </div>
      <div class="panel-body bs-stack">
        ${
          stale
            ? html`<div class="alert">
                ${icon("alert")}
                <div>The selection changed after validation. Validate again.</div>
              </div>`
            : ""
        }
        ${
          v
            ? html`<div class="alert bs-ok">
                  ${icon("check")}
                  <div>
                    ${fmtInt(v.count)} additions passed path, dependency and XML preservation checks. Review the diff before exporting.
                  </div>
                </div>
                <pre class="bs-diff" tabindex="0" aria-label="Changes to the XML">
${v.diff.split("\n").map((l) => html`<span class="${l.startsWith("@@") ? "hunk" : l.startsWith("+") && !l.startsWith("+++") ? "add" : l.startsWith("-") && !l.startsWith("---") ? "del" : ""}">${l} </span>`)}</pre>
                ${
                  v.requiresAcknowledgement
                    ? html`<label class="check"
                        ><input type="checkbox" data-change="acknowledge" ${state.acknowledged ? html`checked` : ""} /><span
                          ><strong>I reviewed the version and external-source warnings</strong
                          ><small
                            >Some sources are outside the supplied exports or the EBO version is not yet qualified. Live operation still
                            needs verification in WorkStation.</small
                          ></span
                        ></label
                      >`
                    : ""
                }`
            : ""
        }
        <div class="bs-next">
          <p class="muted">Inputs are never changed. The package adds only the selected references.</p>
          <span class="spacer"></span>
          <button class="btn" data-action="validate" ${disabled(!state.selected.size)}>${icon("shield")}Validate selection</button>
          <button class="btn btn-primary" data-action="export" ${disabled(!canExport(state))}>${icon("download")}Export package</button>
        </div>
      </div>
    </section>`;
}

const matchBadge = (r) =>
  r.match
    ? tone(
        r.match.method === "similar" ? "warn" : r.match.method === "explicit" ? "info" : "ok",
        `${MATCH_LABELS[r.match.method] || r.match.method}${r.match.method === "similar" ? ` ${r.match.score}` : ""}`,
      )
    : r.candidates.length && r.status !== "already_bound" && r.status !== "occupied"
      ? html`<small class="muted">${r.candidates.length} candidate${r.candidates.length === 1 ? "" : "s"}</small>`
      : "";

export function decisionDetail(r) {
  const choosable = r.rule !== undefined && r.status !== "already_bound" && r.status !== "occupied";
  const settings = Object.entries(r.attributes)
    .filter(([k]) => k !== "Object")
    .map(([k, v]) => `${k}=${v}`)
    .join("  ");
  return html`<dl class="bs-detail">
    ${
      r.candidates.length && choosable
        ? html`<dt>Candidates</dt>
            <dd>
              <ol class="bs-candidates">
                ${r.candidates.map(
                  (c) =>
                    html`<li>
                      <span class="mono">${c.path}</span>
                      <small class="muted">${MATCH_LABELS[c.method] || c.method} · score ${c.score}</small>
                      <button class="btn" data-action="choose" data-rule="${r.rule}" data-label="${r.label}" data-path="${c.path}">
                        Use this source
                      </button>
                    </li>`,
                )}
              </ol>
              <small class="muted">Your choice is saved in the rule (explicit map) and kept in the mapping file.</small>
            </dd>`
        : ""
    }
    <dt>Status</dt>
    <dd>${statusBadge(r.status)} ${r.reason}</dd>
    <dt>Destination</dt>
    <dd class="mono">
      ${pathText(r.destination.path)} : ${r.destination.property}<br /><small class="muted">${r.destination.type}</small>
    </dd>
    ${
      r.destination.description
        ? html`<dt>Description</dt>
            <dd>${r.destination.description}</dd>`
        : ""
    }
    ${
      r.source
        ? html`<dt>Source</dt>
            <dd class="mono">${pathText(r.source.path)} : ${r.source.property}<br /><small class="muted">${r.source.type}</small></dd>
            <dt>Reference written</dt>
            <dd>
              <code class="bs-ref"
                >&lt;Reference
                ${Object.entries(r.attributes)
                  .map(([k, v]) => `${k}="${v}"`)
                  .join(" ")}/&gt;</code
              >
            </dd>
            <dt>Settings</dt>
            <dd class="mono">${settings}</dd>
            <dt>Other consumers of the source</dt>
            <dd>${r.consumers}</dd>`
        : ""
    }
    ${
      r.existing.length
        ? html`<dt>Existing input (preserved)</dt>
            <dd class="mono">${r.existing.map((e) => html`<div>${pathText(e.path)} : ${e.property || "(object)"}</div>`)}</dd>`
        : ""
    }
  </dl>`;
}

// ---------------------------------------------------------------- 4. validate all
export function auditRows(state, ui) {
  const q = ui.audit.q.trim().toLowerCase();
  return state.audit.findings.filter(
    (f) =>
      (ui.audit.severity === "all" || f.severity === ui.audit.severity) &&
      (ui.audit.category === "all" || f.category === ui.audit.category) &&
      (!q || [pathText(f.path), f.code, f.message, f.property, f.expected].some((x) => String(x).toLowerCase().includes(q))),
  );
}

export function validateStep(state, ui) {
  const a = state.audit;
  const rows = auditRows(state, ui);
  const categories = [...new Set(a.findings.map((f) => f.category))];
  return html`<section class="panel">
      <div class="panel-head">
        <h2>Validation of all bindings</h2>
        <span class="muted">${fmtInt(a.referencesChecked)} references and ${fmtInt(a.objectsChecked)} objects checked</span>
        <span class="spacer"></span>
        <button class="btn" data-action="audit-csv">${icon("download")}Download CSV</button>
      </div>
      <div class="panel-body bs-stack">
        ${
          a.publishBlocked
            ? html`<div class="alert error" role="alert">
                ${icon("alert")}
                <div><strong>Publication blocked.</strong> Fix the blockers in WorkStation and export again.</div>
              </div>`
            : ""
        }
        <div class="bs-counters" role="group" aria-label="Filter by severity">
          ${Object.keys(SEVERITY_ORDER).map(
            (s) =>
              html`<button
                class="bs-counter bs-tone-${SEVERITY_LABELS[s].tone}"
                data-action="filter-severity"
                data-severity="${s}"
                aria-pressed="${ui.audit.severity === s}"
              >
                <b>${fmtInt(a.bySeverity[s] || 0)}</b><span>${SEVERITY_LABELS[s].label}</span>
              </button>`,
          )}
        </div>
        <div class="table-wrap">
          <table class="data bs-static bs-checked">
            <thead>
              <tr>
                <th scope="col">References by kind</th>
                ${CATEGORIES.filter((c) => a.checked.some(([k]) => k === c)).map((c) => html`<th scope="col" class="num">${CATEGORY_LABELS[c]}</th>`)}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Checked</th>
                ${a.checked.map(([, n]) => html`<td class="num">${fmtInt(n)}</td>`)}
              </tr>
              <tr>
                <th scope="row">With findings</th>
                ${a.checked.map(([, , f]) => html`<td class="num ${f ? "diff" : ""}">${fmtInt(f)}</td>`)}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="toolbar">
        <div class="search">
          ${icon("search")}<input
            type="search"
            class="input"
            data-input="audit-q"
            value="${ui.audit.q}"
            placeholder="Filter by path, rule or message"
            aria-label="Filter findings"
          />
        </div>
        <select class="select" data-field="audit-severity" aria-label="Severity">
          <option value="all">All severities</option>
          ${Object.keys(SEVERITY_ORDER).map((s) => html`<option value="${s}" ${ui.audit.severity === s ? html`selected` : ""}>${SEVERITY_LABELS[s].label}</option>`)}
        </select>
        <select class="select" data-field="audit-category" aria-label="Category">
          <option value="all">All categories</option>
          ${categories.map((c) => html`<option value="${c}" ${ui.audit.category === c ? html`selected` : ""}>${CATEGORY_LABELS[c] || c}</option>`)}
        </select>
        <span class="meta">${fmtInt(Math.min(ui.audit.limit, rows.length))} of ${fmtInt(rows.length)} findings</span>
      </div>
      <div class="table-wrap">
        <table class="data bs-static">
          <thead>
            <tr>
              <th scope="col">Severity</th>
              <th scope="col">Category</th>
              <th scope="col">Object</th>
              <th scope="col">Property</th>
              <th scope="col">Finding</th>
              <th scope="col">Expected / related</th>
            </tr>
          </thead>
          <tbody>
            ${
              rows.length
                ? rows.slice(0, ui.audit.limit).map(
                    (f) =>
                      html`<tr>
                        <td>${severityBadge(f.severity)}</td>
                        <td>${CATEGORY_LABELS[f.category] || f.category}</td>
                        <td>${path(f.path)}</td>
                        <td class="bs-nowrap">${f.property}</td>
                        <td class="note">
                          ${f.message}<br /><small class="muted mono">${f.code}${f.reference ? ` · ${f.reference}` : ""}</small>
                        </td>
                        <td class="note">${f.expected}${f.related.length ? html`<br />${path(f.related)}` : ""}</td>
                      </tr>`,
                  )
                : html`<tr>
                    <td colspan="6">
                      <div class="empty">${icon("check")}<strong>No findings match these filters</strong></div>
                    </td>
                  </tr>`
            }
          </tbody>
        </table>
      </div>
      ${rows.length > ui.audit.limit ? html`<div class="table-foot"><button class="btn" data-action="more-audit">Show more findings</button></div>` : ""}
    </section>

    ${
      a.coverage.length
        ? html`<section class="panel">
            <div class="panel-head">
              <h2>Graphics and programs</h2>
              <span class="muted">Declared bindable members vs references present</span>
            </div>
            <div class="table-wrap">
              <table class="data bs-static">
                <thead>
                  <tr>
                    <th scope="col">Object</th>
                    <th scope="col">Type</th>
                    <th scope="col" class="num">Bound</th>
                    <th scope="col">Unbound members</th>
                  </tr>
                </thead>
                <tbody>
                  ${a.coverage.map(
                    (c) =>
                      html`<tr>
                        <td>${path(c.path)}</td>
                        <td>${c.typeName}<br /><small class="muted">${c.base}</small></td>
                        <td class="num ${c.bound < c.declared ? "diff" : ""}">${c.bound} / ${c.declared}</td>
                        <td class="note mono">${c.unbound.join(", ")}</td>
                      </tr>`,
                  )}
                </tbody>
              </table>
            </div>
          </section>`
        : ""
    }`;
}
