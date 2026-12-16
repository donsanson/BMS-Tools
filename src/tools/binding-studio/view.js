// Binding Studio screen controller: state, events and rendering. Everything runs in this tab.

import { html, render, qs, qsa, download } from "../../core/dom.js";
import { icon } from "../../core/icons.js";
import { getBackupEnv, getJSZip } from "../../core/env.js";
import { absolute, makeScope, pathText, scopeIdentity, SCOPE_DEFAULTS } from "./domain.js";
import { rankSuggestions } from "./suggest.js";
import { audit, auditCsv } from "./audit.js";
import {
  createWorkspace,
  preview,
  issueSummary,
  needsAcknowledgement,
  diffSelection,
  fingerprint,
  buildPackage,
  mappingToJson,
  mappingFromJson,
  decisionRows,
  containers,
  bindableObjects,
  generatePackage,
  isCertain,
} from "./service.js";
import { isBackupFile } from "./backup.js";
import { candidateUnits } from "./generate.js";
import { createState, setWorkspace, setScopes, setPreview, select, setValidation, canExport, stepsOpen } from "./state.js";
import { stepBar, projectStep, rulesStep, reviewStep, reviewRows, decisionDetail, validateStep, PAGE } from "./steps.js";

const emptyDraft = () => ({ scenario: "tcp_to_iv", source: "", destination: "", ...SCOPE_DEFAULTS, name_map: [], tag_map: [] });
const emptyGen = () => ({ file: "", candidates: [], picked: new Set(), extra: "" });

export function createView(root, shell) {
  const state = createState();
  const ui = {
    draft: emptyDraft(),
    alias: ["", ""],
    tag: ["", ""], // replicate: explicit template tag -> unit tag
    gen: emptyGen(), // generate units from a template export
    locations: {}, // file name -> "/Server/Folder" set by the engineer
    reference: [], // files of the reference system (unit 13), kept when the exports change
    editing: null,
    detailsOpen: false,
    review: { status: "all", q: "", limit: PAGE },
    audit: { severity: "all", category: "all", q: "", limit: PAGE },
    status: "",
    error: "",
  };
  render(
    root,
    html`<div class="bs-root">
      <div id="bs-bar"></div>
      <div class="bs-statusline">
        <div class="progress" id="bs-progress" hidden role="progressbar" aria-label="Working"><div></div></div>
        <p class="bs-status" id="bs-status" role="status" aria-live="polite"></p>
      </div>
      <div class="alert error" id="bs-error" role="alert" hidden></div>
      <div id="bs-body" class="bs-body"></div>
      <datalist id="bs-containers"></datalist>
      <datalist id="bs-devices"></datalist>
      <datalist id="bs-bindables"></datalist>
      <dialog class="drawer" id="bs-detail" aria-labelledby="bs-detail-h">
        <div class="drawer-head">
          <h3 id="bs-detail-h"></h3>
          <button class="btn btn-ghost btn-icon" data-action="close-detail" aria-label="Close details">${icon("x")}</button>
        </div>
        <div class="drawer-body" id="bs-detail-body"></div>
      </dialog>
    </div>`,
  );
  const $ = (s) => qs(root, s);
  const listeners = [];
  const on = (el, ev, fn) => {
    el.addEventListener(ev, fn);
    listeners.push(() => el.removeEventListener(ev, fn));
  };

  // ---------------------------------------------------------------- rendering
  function draw() {
    render($("#bs-bar"), stepBar(state));
    const body = $("#bs-body");
    const focusKey = document.activeElement?.dataset?.input; // keep the caret in a filter box
    if (state.step === 1) render(body, projectStep(state, ui));
    if (state.step === 2) render(body, rulesStep(state, ui));
    if (state.step === 3) render(body, reviewStep(state, ui));
    if (state.step === 4) render(body, validateStep(state, ui));
    if (focusKey) {
      const el = qs(body, `[data-input="${focusKey}"]`);
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }
    const err = $("#bs-error");
    err.hidden = !ui.error;
    render(
      err,
      ui.error
        ? html`${icon("alert")}
            <div>${ui.error}</div>`
        : "",
    );
    $("#bs-status").textContent = ui.status;
    const ws = state.workspace;
    shell.setBand(null, [
      html`${icon("shield")} Runs locally`,
      ...(ws?.documents.length ? [html`${pathText(ws.documents[0].server)}`] : []),
    ]);
  }

  /** Run a step of work with progress, status and readable errors. */
  async function run(label, work) {
    ui.error = "";
    ui.status = label;
    $("#bs-progress").hidden = false;
    $("#bs-status").textContent = label;
    qsa(root, "button").forEach((b) => b.setAttribute("aria-busy", "true"));
    await new Promise((r) => setTimeout(r, 30)); // let the status paint before heavy work
    try {
      ui.status = (await work()) || "";
    } catch (e) {
      console.error(e);
      ui.error = e.message;
      ui.status = "";
    }
    $("#bs-progress").hidden = true;
    draw();
  }

  // ---------------------------------------------------------------- files
  async function loadFiles(fileList, { replace = false } = {}) {
    const added = await Promise.all([...fileList].map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
    const files = replace ? added : [...state.files.filter((f) => !added.some((a) => a.name === f.name)), ...added];
    await rebuild(files);
  }
  async function loadReference(fileList) {
    ui.reference = await Promise.all([...fileList].map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
    await rebuild(state.files);
  }
  async function rebuild(files) {
    const backup = [...files, ...ui.reference].some((f) => isBackupFile(f.name, f.bytes));
    await run(files.length ? (backup ? "Reading the server backup and exports…" : "Reading exports…") : "", async () => {
      for (const name of Object.keys(ui.locations)) if (!files.some((f) => f.name === name)) delete ui.locations[name];
      const backupEnv = backup ? await getBackupEnv() : null;
      const ws = files.length ? await createWorkspace(files, { locations: ui.locations, backupEnv, referenceFiles: ui.reference }) : null;
      ui.gen = emptyGen();
      setWorkspace(state, files, ws);
      ui.draft = emptyDraft();
      ui.editing = null;
      const list = ws?.project ? containers(ws.project) : [];
      render($("#bs-containers"), html`${list.map((c) => html`<option value="${c.path}"></option>`)}`);
      render($("#bs-devices"), html`${list.filter((c) => c.isDevice).map((c) => html`<option value="${c.path}"></option>`)}`);
      const bindables = ws?.project ? bindableObjects(ws.project) : [];
      render($("#bs-bindables"), html`${bindables.map((p) => html`<option value="${p}"></option>`)}`);
      return ws ? `${ws.documents.length} file${ws.documents.length === 1 ? "" : "s"} read.` : "";
    });
  }

  // ---------------------------------------------------------------- actions
  const toScope = (d) => {
    try {
      const { source, destination, scenario, ...options } = d;
      return makeScope(absolute(source.trim()), absolute(destination.trim()), scenario, options);
    } catch {
      throw new Error("Source and destination must be full paths that start with /, e.g. /Server/Application/Folder");
    }
  };
  const fromScope = (s) => ({
    ...s,
    source: pathText(s.source),
    destination: pathText(s.destination),
    name_map: s.name_map.map((p) => [...p]),
    tag_map: (s.tag_map || []).map((p) => [...p]),
  });
  const goPreview = () => {
    const { decisions, issues } = preview(state.workspace, state.scopes);
    setPreview(state, {
      rows: decisionRows(state.workspace.project, decisions),
      summary: issueSummary(issues),
      requiresAcknowledgement: needsAcknowledgement(issues),
    });
    ui.review = { status: "all", q: "", limit: PAGE };
    state.step = 3;
    const n = decisions.filter((d) => d.status === "proposed").length;
    const x = decisions.filter((d) => d.status === "export_needed").length;
    const exportNote = x ? `; ${x} need an XML export of their folder (only in the backup)` : "";
    return `${decisions.length} destinations decided, ${n} proposed${exportNote}.`;
  };

  const actions = {
    step: (el) => {
      const n = Number(el.dataset.step);
      if (!stepsOpen(state)[n]) return;
      if (n === 4 && !state.audit) {
        return run("Validating every binding…", () => {
          state.audit = audit(state.workspace.project);
          state.step = 4;
          return `${state.audit.findings.length} findings.`;
        });
      }
      state.step = n;
      draw();
      $("#bs-body").scrollIntoView({ block: "start" });
    },
    "clear-files": () => rebuild([]),
    "clear-reference": () => {
      ui.reference = [];
      return rebuild(state.files);
    },
    // The easy flow (unit 13): every suggestion added, the preview built, every proposal selected.
    // Nothing is written: the engineer reviews, validates and downloads as usual.
    "bind-auto": () =>
      run("Finding rules and planning every destination…", () => {
        state.suggestions = rankSuggestions(state.workspace.project);
        if (!state.suggestions.length) {
          state.step = 2;
          return "No rule could be matched automatically; add rules by hand.";
        }
        const have = new Set(state.scopes.map(scopeIdentity));
        setScopes(state, [...state.scopes, ...state.suggestions.map((s) => s.scope).filter((s) => !have.has(scopeIdentity(s)))]);
        const planned = goPreview();
        // Only certain matches are selected; the rest wait for the engineer (never bound blindly).
        const proposed = state.preview.rows.filter((r) => r.status === "proposed");
        const keys = proposed.filter((r) => isCertain(r, state.scopes)).map((r) => r.key);
        select(state, keys, true);
        const open = proposed.length - keys.length;
        const review = open ? ` ${open} need your review and are not selected (similar names, moved objects, tasks).` : "";
        return `${state.scopes.length} rules; ${planned} ${keys.length} certain proposals selected.${review} Review, then validate and download.`;
      }),
    "remove-file": (el) => rebuild(state.files.filter((f) => f.name !== el.dataset.name)),
    suggest: () =>
      run("Testing candidate rules on your exports…", () => {
        state.suggestions = rankSuggestions(state.workspace.project);
        return `${state.suggestions.length} suggestion${state.suggestions.length === 1 ? "" : "s"} found.`;
      }),
    accept: (el) => {
      const s = state.suggestions[Number(el.dataset.index)].scope;
      setScopes(state, [...state.scopes, s]);
      draw();
    },
    "accept-all": () => {
      const have = new Set(state.scopes.map(scopeIdentity));
      setScopes(state, [...state.scopes, ...state.suggestions.map((s) => s.scope).filter((s) => !have.has(scopeIdentity(s)))]);
      draw();
    },
    "save-rule": () => {
      ui.error = "";
      try {
        const [d, s] = ui.alias.map((x) => x.trim());
        if (Boolean(d) !== Boolean(s)) throw new Error("Give both the destination name and the source name to map, or neither");
        if (d) ui.draft.name_map = [...ui.draft.name_map.filter(([x]) => x !== d), [d, s]];
        const [from, to] = ui.tag.map((x) => x.trim());
        if (Boolean(from) !== Boolean(to)) throw new Error("Give both the template tag and the unit tag, or neither");
        if (from) ui.draft.tag_map = [[from, to]];
        const scope = toScope(ui.draft);
        state.workspace.project.checkScope(scope); // readable error now, not at preview
        const scopes = [...state.scopes];
        const same = scopes.findIndex((x) => scopeIdentity(x) === scopeIdentity(scope));
        if (ui.editing !== null) scopes[ui.editing] = scope;
        else if (same >= 0) scopes[same] = scope;
        else scopes.push(scope);
        setScopes(state, scopes);
        ui.draft = emptyDraft();
        ui.alias = ["", ""];
        ui.tag = ["", ""];
        ui.editing = null;
        ui.status = "Rule saved. Build the preview when the rules are complete.";
      } catch (e) {
        ui.error = e.message;
      }
      draw();
    },
    "edit-rule": (el) => {
      ui.editing = Number(el.dataset.index);
      ui.draft = fromScope(state.scopes[ui.editing]);
      ui.detailsOpen = true;
      draw();
      qs(root, '[data-field="source"]')?.focus();
    },
    "cancel-edit": () => {
      ui.editing = null;
      ui.draft = emptyDraft();
      draw();
    },
    "remove-rule": (el) => {
      setScopes(
        state,
        state.scopes.filter((_, i) => i !== Number(el.dataset.index)),
      );
      draw();
    },
    "save-mapping": () => download(new TextEncoder().encode(mappingToJson(state.scopes)), "binding-mapping.json", "application/json"),
    "build-preview": () => run("Planning every destination…", goPreview),
    "filter-status": (el) => {
      ui.review.status = ui.review.status === el.dataset.status ? "all" : el.dataset.status;
      ui.review.limit = PAGE;
      draw();
    },
    "select-view": () => {
      select(
        state,
        reviewRows(state, ui)
          .filter((r) => r.status === "proposed")
          .map((r) => r.key),
        true,
      );
      draw();
    },
    "clear-selection": () => {
      select(state, [...state.selected], false);
      draw();
    },
    "more-review": () => {
      ui.review.limit += PAGE;
      draw();
    },
    validate: () =>
      run("Writing the selected references and auditing the XML…", async () => {
        const selected = [...state.selected];
        const { diff, count } = diffSelection(state.workspace, state.scopes, selected);
        setValidation(state, {
          token: await fingerprint(state.workspace, state.scopes, selected),
          diff,
          count,
          requiresAcknowledgement: state.preview.requiresAcknowledgement,
        });
        return `${count} additions validated.`;
      }),
    export: () =>
      run("Building the package…", async () => {
        if (!canExport(state)) throw new Error("Validate the current selection first");
        const { bytes, fileName } = await buildPackage(state.workspace, state.scopes, [...state.selected], {
          token: state.validation.token,
          acknowledge: state.acknowledged,
          user: shell.user?.name || "",
          JSZip: await getJSZip(),
        });
        download(bytes, fileName, "application/zip");
        return `Saved ${fileName}. Test it in a WorkStation/PCT copy before deployment.`;
      }),
    "filter-severity": (el) => {
      ui.audit.severity = ui.audit.severity === el.dataset.severity ? "all" : el.dataset.severity;
      ui.audit.limit = PAGE;
      draw();
    },
    "more-audit": () => {
      ui.audit.limit += PAGE;
      draw();
    },
    "audit-csv": () => {
      const server = state.workspace.documents[0]?.server.at(-1) || "server";
      download(
        new TextEncoder().encode(auditCsv(state.audit)),
        `binding-validation-${server.replace(/[^\w.-]+/g, "_")}.csv`,
        "text/csv;charset=utf-8",
      );
    },
    generate: () =>
      run("Generating units from the template…", async () => {
        const names = [...ui.gen.picked, ...ui.gen.extra.split(",").map((x) => x.trim())].filter(Boolean);
        const { bytes, fileName, units } = await generatePackage(state.workspace, ui.gen.file, names, {
          JSZip: await getJSZip(),
          user: shell.user?.name || "",
        });
        download(bytes, fileName, "application/zip");
        const left = units.reduce((n, u) => n + u.left_out.length, 0);
        return `Saved ${fileName}: ${units.length} unit${units.length === 1 ? "" : "s"}${left ? `, ${left} reference${left === 1 ? "" : "s"} left out (listed in manifest.json)` : ""}. Import into a test server first.`;
      }),
    "close-detail": () => $("#bs-detail").close(),
    choose: (el) => {
      const index = Number(el.dataset.rule);
      const { label, path } = el.dataset;
      const scopes = state.scopes.map((s, i) =>
        i === index ? { ...s, name_map: [...s.name_map.filter(([d]) => d !== label), [label, path]] } : s,
      );
      $("#bs-detail").close();
      setScopes(state, scopes);
      return run("Rebuilding the preview with your choice…", goPreview);
    },
  };

  // ---------------------------------------------------------------- events
  on(root, "click", (e) => {
    const el = e.target.closest("[data-action]");
    if (el && !el.disabled) {
      actions[el.dataset.action]?.(el);
      return;
    }
    const row = e.target.closest("tr[data-row]");
    if (row && !e.target.closest(".bs-include")) openRow(row.dataset.row);
    if (e.target === $("#bs-detail")) $("#bs-detail").close();
  });
  on(root, "keydown", (e) => {
    const row = e.target.closest?.("tr[data-row]");
    if (row && e.target === row && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openRow(row.dataset.row);
    }
  });
  on(root, "change", async (e) => {
    const el = e.target;
    const kind = el.dataset.change;
    if (kind === "files" && el.files.length) await loadFiles(el.files);
    else if (kind === "reference-files" && el.files.length) await loadReference(el.files);
    else if (kind === "mapping" && el.files[0]) {
      const file = el.files[0];
      await run("Loading mapping…", async () => {
        const scopes = mappingFromJson(await file.text());
        for (const s of scopes) state.workspace.project.checkScope(s);
        setScopes(state, scopes);
        return `${scopes.length} rule${scopes.length === 1 ? "" : "s"} loaded.`;
      });
    } else if (kind === "location") {
      const value = el.value.trim();
      const before = ui.locations[el.dataset.name];
      if (value) ui.locations[el.dataset.name] = value;
      else delete ui.locations[el.dataset.name];
      await rebuild(state.files);
      const refused = state.workspace?.rejected.find((r) => r.name === el.dataset.name);
      if (refused) {
        // A wrong location must not drop the file: go back to the last one that worked.
        if (before) ui.locations[el.dataset.name] = before;
        else delete ui.locations[el.dataset.name];
        await rebuild(state.files);
        ui.error = `Location not changed. ${refused.message}`;
        draw();
      }
    } else if (kind === "gen-file") {
      ui.gen = { ...emptyGen(), file: el.value };
      const file = state.workspace.files.find((f) => f.name === el.value);
      if (file && state.workspace.project) ui.gen.candidates = candidateUnits(file.doc, state.workspace.project);
      draw();
    } else if (kind === "gen-pick") {
      if (el.checked) ui.gen.picked.add(el.dataset.name);
      else ui.gen.picked.delete(el.dataset.name);
      draw();
    } else if (kind === "select") {
      select(state, [el.dataset.key], el.checked);
      draw();
    } else if (kind === "acknowledge") {
      state.acknowledged = el.checked;
      draw();
    } else if (el.dataset.field) setField(el.dataset.field, el.value, true);
    if (el.type === "file") el.value = "";
  });
  on(root, "input", (e) => {
    const el = e.target;
    if (el.dataset.input === "review-q") {
      ui.review.q = el.value;
      ui.review.limit = PAGE;
      draw();
    } else if (el.dataset.input === "audit-q") {
      ui.audit.q = el.value;
      ui.audit.limit = PAGE;
      draw();
    } else if (el.dataset.field && el.tagName === "INPUT") setField(el.dataset.field, el.value, false);
  });
  on(
    root,
    "toggle",
    (e) => {
      if (e.target.classList?.contains("bs-details")) ui.detailsOpen = e.target.open;
    },
    true,
  );

  function setField(name, value, redraw) {
    if (name === "alias_dest") ui.alias[0] = value;
    else if (name === "alias_source") ui.alias[1] = value;
    else if (name === "tag_from") ui.tag[0] = value;
    else if (name === "tag_to") ui.tag[1] = value;
    else if (name === "gen-extra") {
      ui.gen.extra = value;
      if (redraw) draw();
      return;
    } else if (name === "review-status") ui.review.status = value;
    else if (name === "audit-severity") ui.audit.severity = value;
    else if (name === "audit-category") ui.audit.category = value;
    else ui.draft[name] = value;
    if (
      redraw &&
      (name === "scenario" || name.startsWith("review") || name.startsWith("audit") || name === "matching" || name === "retransmit")
    )
      draw();
  }

  // Drag and drop of exports anywhere on the drop zone.
  on(root, "dragover", (e) => {
    const zone = e.target.closest?.("[data-drop]");
    if (!zone) return;
    e.preventDefault();
    zone.classList.add("is-over");
  });
  on(root, "dragleave", (e) => e.target.closest?.("[data-drop]")?.classList.remove("is-over"));
  on(root, "drop", (e) => {
    const zone = e.target.closest?.("[data-drop]");
    if (!zone) return;
    e.preventDefault();
    zone.classList.remove("is-over");
    if (e.dataTransfer.files.length) (zone.dataset.drop === "reference" ? loadReference : loadFiles)(e.dataTransfer.files);
  });

  function openRow(key) {
    const r = state.preview?.rows.find((x) => x.key === key);
    if (!r) return;
    $("#bs-detail-h").textContent = pathText(r.destination.path);
    render($("#bs-detail-body"), decisionDetail(r));
    $("#bs-detail").showModal();
  }

  draw();
  return {
    destroy() {
      listeners.forEach((off) => off());
    },
  };
}
