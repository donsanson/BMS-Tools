// Script to Function Block screen: scripts, exports and backups in, results and downloads out. Everything runs in this tab.
import { html, raw, render, qs, download, fmtInt } from "../../core/dom.js";
import { icon } from "../../core/icons.js";
import { getBackupEnv, getJSZip } from "../../core/env.js";
import { backupRows, diagramRows, isBackup } from "./diagrams.js";
import { LIST_GUIDE } from "./block-list.js";
import { createPictureWindow, template as pictureWindow } from "./picture-window.js";
import { convertAll, downloadFiles, drawingOf, namesOf } from "./results.js";

const STATUS_CLASS = {
  Converted: "stamp-OK",
  Made: "stamp-OK",
  Copied: "stamp-OK",
  Check: "stamp-SITE",
  Failed: "stamp-NOK",
  Refused: "stamp-NOK",
  Function: "stamp-NA",
};
const STATUS_ICON = { Converted: "check", Made: "flow", Copied: "file", Check: "alert", Failed: "x", Refused: "x", Function: "link" };
const READABLE = /\.(xml|txt|aut|xbk|zip)$/i;
const PICTURE = /\.(png|jpe?g|bmp|webp)$/i;

const stamp = (s) => html`<span class="stamp ${STATUS_CLASS[s]}">${icon(STATUS_ICON[s])}${s}</span>`;
const plural = (n, word) => `${fmtInt(n)} ${word}${n === 1 ? "" : "s"}`;
const typeOf = (name) => (name.endsWith(".xml") ? "application/xml" : "text/plain");

const EXAMPLE = `Room_Temp = RI
Enable    = BI
Cold      = XPB {A<20} <- Room_Temp
Wanted    = AND <- Enable, Cold
Wait      = DELAY (120,0) <- Wanted
Fan       = BO <- Wait`;

const template = () =>
  html`<section class="panel" aria-labelledby="sf-in-h">
      <div class="panel-head">
        <h2 id="sf-in-h">Programs</h2>
        <span class="muted">Scripts are converted, lists of blocks are drawn, Function Block programs are copied out as they are.</span>
      </div>
      <div class="panel-body sf-inputs">
        <label class="sf-drop" id="sf-drop">
          <input type="file" accept=".xml,.txt,.aut,.xbk,.zip,.png,.jpg,.jpeg,.bmp,.webp" multiple class="visually-hidden" id="sf-files" />
          ${icon("upload")}<strong>Drop files or a folder here</strong>
          <small
            >or click to choose. Scripts: <code>.xml</code> exports or <code>.txt</code>, with the functions they call (for example Range).
            Diagrams: <code>.xml</code> exports, <code>.aut</code>, or a server backup (<code>.xbk</code>). Pictures: a screenshot of the
            Menta editor (<code>.png</code>), or press Ctrl+V. From a drawing: a list of its blocks (<code>.txt</code>), see below</small
          >
        </label>
        <div class="sf-list" id="sf-list" hidden></div>
        <div class="alert" id="sf-skipped" role="status" hidden></div>
        <div class="sf-run">
          <div class="sf-options">
            <label class="check"
              ><input type="checkbox" id="sf-pida" checked /><span
                ><strong>Use the PIDA block for PID functions</strong
                ><small>Close to the script's PID, with gains to tune in WorkStation. Off: an exact copy in expression blocks.</small></span
              ></label
            >
            <label class="check"
              ><input type="checkbox" id="sf-pictures" checked /><span
                ><strong>Add pictures of the diagrams</strong><small>One <code>.svg</code> per program in the download.</small></span
              ></label
            >
          </div>
          <div class="sf-actions">
            <button class="btn btn-primary btn-lg" id="sf-run" disabled>${icon("play")}Convert</button>
            <button class="btn" id="sf-cancel" hidden>Cancel</button>
            <p class="sf-status" id="sf-status" role="status" aria-live="polite">Add programs to start.</p>
          </div>
        </div>
        <div class="progress" id="sf-progress" hidden><div></div></div>
      </div>
    </section>

    <section class="panel" id="sf-results" aria-labelledby="sf-res-h" hidden>
      <div class="panel-head">
        <h2 id="sf-res-h" tabindex="-1">Results</h2>
        <span class="muted" id="sf-tally"></span>
        <span class="spacer"></span>
        <button class="btn" id="sf-zip">${icon("download")}<span>Download all (.zip)</span></button>
      </div>
      <div class="alert sf-left" id="sf-left" hidden></div>
      <div class="table-wrap"><table class="data sf-table" id="sf-table"></table></div>
    </section>

    <section class="panel" aria-labelledby="sf-list-h">
      <div class="panel-head">
        <h2 id="sf-list-h">Make a program from a drawing or a screenshot</h2>
        <span class="spacer"></span>
        <button class="btn" id="sf-guide">${icon("download")}Save the guide with all blocks</button>
      </div>
      <div class="panel-body sf-how">
        <p>
          Write down the blocks of the drawing, one per line: its name, the block, its settings, and after the arrow what goes into it. Save
          that as a <code>.txt</code> file and add it above.
        </p>
        <pre class="sf-example" tabindex="0" aria-label="Example of a list">${EXAMPLE}</pre>
        <p>
          A screenshot of the Menta editor is read for you: open the program at normal zoom with the simulation stopped, make the window
          large enough for the whole diagram, take the picture with the Snipping Tool and add it above or press Ctrl+V. What the picture
          does not show, like the end of a long name, is asked.
        </p>
        <ul>
          <li>Only blocks that the Menta editor has are accepted. Every mistake is named with its line.</li>
          <li>The guide explains every block and can be used as a start for your own list.</li>
          <li>The tool checks the list, not the drawing: compare the picture it makes with your drawing.</li>
        </ul>
      </div>
    </section>

    <section class="panel" aria-labelledby="sf-how-h">
      <div class="panel-head"><h2 id="sf-how-h">How to load a program in EBO</h2></div>
      <div class="panel-body sf-how">
        <ol>
          <li>In WorkStation, create a new Function Block Program with the program's name.</li>
          <li>Right-click it and choose <strong>Edit</strong>. The Function Block Editor opens.</li>
          <li>Choose <strong>File &gt; Open</strong> and open the program's <code>.aut</code> file.</li>
          <li>Choose <strong>File &gt; Save</strong> and close the editor. EBO compiles the program.</li>
          <li>Bind the inputs and outputs listed in the program's report.</li>
        </ol>
        <div class="alert">
          ${icon("info")}
          <div>
            <strong>Test it before it controls anything.</strong> Force inputs only: a forced output keeps its value and hides the result.
            Importing the <code>FBP_</code> XML alone gives a program without compiled code, which the server does not run.
          </div>
        </div>
      </div>
    </section>

    <dialog class="drawer sf-drawer" id="sf-detail" aria-labelledby="sf-detail-h">
      <div class="drawer-head">
        <h3 id="sf-detail-h"></h3>
        <button class="btn btn-ghost btn-icon" id="sf-detail-close" aria-label="Close details">${icon("x")}</button>
      </div>
      <div class="drawer-body" id="sf-detail-body"></div>
    </dialog>
    ${pictureWindow()}`;

export function createView(root) {
  render(root, template());
  const $ = (s) => qs(root, s);
  let files = []; // {name, bytes}
  let rows = [];
  let chosen = new Set(); // the rows to download
  let worker = null;
  let alive = true;
  let running = false;
  let cancel = null; // while a worker runs

  const say = (text, isError = false) => {
    $("#sf-status").textContent = text;
    $("#sf-status").classList.toggle("is-error", isError);
  };

  // ---------------- files ----------------
  function showFiles() {
    const list = $("#sf-list");
    list.hidden = !files.length;
    render(
      list,
      html`<div class="sf-list-head">
          <strong>${plural(files.length, "file")}</strong><button class="btn btn-ghost" data-clear>Remove all</button>
        </div>
        <ul>
          ${files.map(
            (f, i) =>
              html`<li>
                ${icon("file")}<span>${f.name}</span
                ><button class="btn btn-ghost btn-icon" data-remove="${i}" aria-label="Remove ${f.name}">${icon("x")}</button>
              </li>`,
          )}
        </ul>`,
    );
    rows = [];
    $("#sf-results").hidden = true;
    $("#sf-run").disabled = !files.length;
    say(files.length ? "Ready to convert." : "Add programs to start.");
  }

  async function add(added) {
    if (running) return;
    const skipped = [];
    const pictures = added.filter((f) => PICTURE.test(f.name));
    for (const f of added) {
      if (pictures.includes(f)) continue;
      if (!READABLE.test(f.name)) skipped.push(f.name);
      else {
        const bytes = new Uint8Array(await f.arrayBuffer());
        if (!alive || running) return;
        const same = files.findIndex(
          (x) => x.name === f.name && x.bytes.length === bytes.length && x.bytes.every((b, i) => b === bytes[i]),
        );
        if (same < 0) files.push({ name: f.name, bytes });
      }
    }
    if (!alive || running) return;
    const note = $("#sf-skipped");
    note.hidden = !skipped.length;
    render(
      note,
      html`${icon("info")}
        <div>
          <strong>${plural(skipped.length, "file")} left out.</strong> Only <code>.xml</code>, <code>.txt</code>, <code>.aut</code> and
          <code>.xbk</code> files and pictures can hold programs:
          ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? " and others" : ""}.
        </div>`,
    );
    if (added.length > pictures.length) showFiles();
    for (const f of pictures) if (alive) await showPicture(f);
  }
  const showPicture = createPictureWindow(root, (name, text) => {
    files.push({ name, bytes: new TextEncoder().encode(text) });
    showFiles();
  });
  /** Ctrl+V with a screenshot. */
  const paste = (e) => {
    const pictures = [...e.clipboardData.files].filter((f) => PICTURE.test(f.name));
    if (!pictures.length) return;
    e.preventDefault();
    add(pictures);
  };
  document.addEventListener("paste", paste);

  const drop = $("#sf-drop");
  $("#sf-files").addEventListener("change", async (e) => {
    await add([...e.target.files]);
    e.target.value = ""; // the same file can be chosen again
  });
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("is-over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
  drop.addEventListener("drop", async (e) => {
    e.preventDefault();
    drop.classList.remove("is-over");
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    const plain = [...e.dataTransfer.files];
    try {
      await add(entries.length ? (await Promise.all(entries.map(filesOf))).flat() : plain);
    } catch (error) {
      say(`The files could not be read: ${error.message}`, true);
    }
  });
  $("#sf-list").addEventListener("click", (e) => {
    const button = e.target.closest("button");
    if (!button || running) return;
    if ("clear" in button.dataset) files = [];
    else files.splice(Number(button.dataset.remove), 1);
    showFiles();
    (qs(root, "[data-remove]") || $("#sf-files")).focus();
  });
  $("#sf-pida").addEventListener("change", () => rows.length && showFiles());

  // ---------------- convert ----------------
  /** In a worker, or on the page itself when none can start. */
  function convert(some, onProgress) {
    const options = { pida: $("#sf-pida").checked };
    const here = () => convertAll(some, { ...options, onProgress });
    try {
      worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    } catch {
      return here();
    }
    const w = worker;
    return new Promise((resolve, reject) => {
      cancel = () => {
        w.terminate();
        reject(new Error("cancelled"));
      };
      $("#sf-cancel").hidden = false;
      w.onmessage = ({ data }) => {
        if (data.progress) return onProgress(data.progress.done, data.progress.total, data.progress.name);
        w.terminate();
        if (data.error) reject(new Error(data.error));
        else resolve(data.rows);
      };
      w.onerror = (e) => {
        e.preventDefault();
        w.terminate();
        $("#sf-cancel").hidden = true;
        here().then(resolve, reject);
      };
      w.postMessage({ files: some, ...options });
    });
  }

  function setRunning(on) {
    running = on;
    $("#sf-progress").hidden = !on;
    $("#sf-cancel").hidden = true; // shown once a worker runs
    $("#sf-run").disabled = on || !files.length;
    $("#sf-run").setAttribute("aria-busy", String(on));
    for (const el of [$("#sf-files"), $("#sf-pida"), ...root.querySelectorAll("#sf-list button")]) el.disabled = on;
    drop.classList.toggle("is-busy", on);
  }

  $("#sf-run").addEventListener("click", async () => {
    setRunning(true);
    $("#sf-results").hidden = true;
    say("Reading the files…");
    try {
      const others = files.filter((f) => !isBackup(f.name));
      const found = others.length
        ? await convert(others, (done, total, name) => name && say(`Converting and checking ${done + 1} of ${total}: ${name}`))
        : [];
      if (!alive) return;
      const left = []; // backups with scripts
      const taken = namesOf(found);
      for (const f of files.filter((x) => isBackup(x.name))) {
        say(`Reading ${f.name}…`);
        try {
          const { programs, scripts } = await backupRows(f.name, f.bytes, await getBackupEnv());
          found.push(...diagramRows(programs, taken));
          if (scripts) left.push(`${plural(scripts, "script")} in ${f.name}`);
          if (!programs.length)
            found.push({
              name: f.name,
              file: f.name,
              status: "Failed",
              form: "",
              details: "No Function Block program in this backup.",
              files: [],
            });
        } catch (e) {
          found.push({ name: f.name, file: f.name, status: "Failed", form: "", details: e.message, files: [] });
        }
        if (!alive) return;
      }
      rows = found;
      showResults(left);
    } catch (e) {
      if (alive)
        say(
          e.message === "cancelled" ? "Cancelled. Nothing was converted." : `The conversion stopped: ${e.message}`,
          e.message !== "cancelled",
        );
    } finally {
      if (alive) setRunning(false);
    }
  });

  $("#sf-cancel").addEventListener("click", () => {
    cancel?.();
    $("#sf-run").focus();
  });

  function showChosen() {
    const n = chosen.size;
    const all = rows.filter((r) => r.files.length).length;
    $("#sf-zip").disabled = !n;
    $("#sf-zip span").textContent = n === all ? "Download all (.zip)" : `Download ${fmtInt(n)} of ${fmtInt(all)} (.zip)`;
    const box = $("#sf-all");
    box.checked = n > 0 && n === all;
    box.indeterminate = n > 0 && n < all;
    box.disabled = !all;
  }

  function showResults(left) {
    const tally = Object.keys(STATUS_CLASS)
      .map((s) => [s, rows.filter((r) => r.status === s).length])
      .filter(([, n]) => n);
    const text = tally.map(([s, n]) => `${fmtInt(n)} ${s.toLowerCase()}`).join(", ");
    $("#sf-tally").textContent = text;
    $("#sf-results").hidden = false;
    chosen = new Set(rows.filter((r) => r.files.length));
    $("#sf-left").hidden = !left.length;
    render(
      $("#sf-left"),
      html`${icon("info")}
        <div>
          <strong>Not converted: ${left.join(", ")}.</strong> Only the Function Block programs of a backup are read here. To convert its
          scripts, export them as <code>.xml</code> from WorkStation.
        </div>`,
    );
    render(
      $("#sf-table"),
      html`<thead>
          <tr>
            <th scope="col" class="sf-pick"><input type="checkbox" id="sf-all" aria-label="Choose all programs" /></th>
            <th scope="col">Program</th>
            <th scope="col">Result</th>
            <th scope="col">Form</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (r, i) =>
              html`<tr data-row="${i}">
                <td class="sf-pick">
                  ${r.files.length ? html`<input type="checkbox" data-pick="${i}" checked aria-label="Choose ${r.name}" />` : ""}
                </td>
                <td>
                  <button class="sf-open" aria-haspopup="dialog">${r.name}</button
                  >${r.path || r.file !== r.name ? html`<small>${r.path || r.file}</small>` : ""}
                </td>
                <td>${stamp(r.status)}</td>
                <td>${r.form}</td>
                <td class="sf-details">${r.details}</td>
              </tr>`,
          )}
        </tbody>`,
    );
    showChosen();
    say(`Done: ${text}.`);
    $("#sf-res-h").focus({ preventScroll: true });
    $("#sf-results").scrollIntoView({ block: "start" });
  }

  // ---------------- downloads ----------------
  const save = (file) =>
    download(file.bytes ?? file.text, file.name, file.bytes ? "application/octet-stream" : `${typeOf(file.name)};charset=utf-8`);
  $("#sf-guide").addEventListener("click", () => save({ name: "How to write a block list.txt", text: LIST_GUIDE }));
  $("#sf-zip").addEventListener("click", async () => {
    try {
      const zip = new (await getJSZip())();
      const some = rows.filter((r) => chosen.has(r) || !r.files.length); // the summary also names what gave no files
      for (const f of downloadFiles(some, { pictures: $("#sf-pictures").checked })) zip.file(f.name, f.bytes ?? f.text);
      download(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }), "Function Block programs.zip", "application/zip");
    } catch (e) {
      say(`The download could not be made: ${e.message}`, true);
    }
  });

  // ---------------- one program ----------------
  const dialog = $("#sf-detail");
  function open(row) {
    $("#sf-detail-h").textContent = row.name;
    const report = row.files.find((f) => f.name.endsWith("_report.txt"));
    render(
      $("#sf-detail-body"),
      html`<div class="sf-summary">
          ${stamp(row.status)}<strong>${row.form}</strong><span class="muted">from ${row.file}${row.path ? `, ${row.path}` : ""}</span>
        </div>
        <p>${row.details}</p>
        ${
          row.files.length
            ? html`<div class="sf-files">
                  ${row.files.map((f, i) => html`<button class="btn" data-save="${i}">${icon("download")}${f.name}</button>`)}
                </div>
                <section>
                  <h4>Diagram</h4>
                  <div class="sf-canvas" tabindex="0" role="group" aria-label="Diagram, scroll to see all of it">
                    ${row.drawable === false ? "No picture: this tool cannot read all of it." : raw(drawingOf(row))}
                  </div>
                </section>
                <section>
                  <h4>Report</h4>
                  <pre class="sf-report" tabindex="0">${report.text}</pre>
                </section>`
            : ""
        }`,
    );
    for (const b of dialog.querySelectorAll("[data-save]")) b.addEventListener("click", () => save(row.files[Number(b.dataset.save)]));
    dialog.showModal();
    qs(dialog, ".drawer-body").scrollTop = 0;
  }
  $("#sf-table").addEventListener("click", (e) => {
    if (e.target.closest(".sf-pick")) return;
    const tr = e.target.closest("[data-row]");
    const marked = !e.target.closest("button") && String(getSelection()); // a click that ends marking text
    if (tr && !marked) open(rows[Number(tr.dataset.row)]);
  });
  $("#sf-table").addEventListener("change", (e) => {
    const boxes = [...root.querySelectorAll("[data-pick]")];
    if (e.target.id === "sf-all") for (const b of boxes) b.checked = e.target.checked;
    chosen = new Set(boxes.filter((b) => b.checked).map((b) => rows[Number(b.dataset.pick)]));
    showChosen();
  });
  $("#sf-detail-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => e.target === dialog && dialog.close());

  return {
    destroy() {
      alive = false;
      worker?.terminate();
      document.removeEventListener("paste", paste);
    },
  };
}

/** The files of a dropped file or folder. */
async function filesOf(entry) {
  if (entry.isFile) return [await new Promise((resolve, reject) => entry.file(resolve, reject))];
  const reader = entry.createReader();
  const found = [];
  for (;;) {
    const some = await new Promise((resolve, reject) => reader.readEntries(resolve, reject)); // at most 100 at a time
    if (!some.length) return found;
    for (const e of some) found.push(...(await filesOf(e)));
  }
}
