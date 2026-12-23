// Fixed parts of the Program Tester screen, and how values and times are written.
import { html, raw } from "../../core/dom.js";
import { icon } from "../../core/icons.js";

export function formatValue(v, digital) {
  if (v === null || v === undefined) return "no value";
  if (digital && (v === 0 || v === 1)) return v ? "On" : "Off";
  return String(Number(v.toPrecision(7)));
}

/** Seconds → hh:mm:ss, with tenths when there are any. */
export function formatTime(seconds) {
  const tenths = Math.round(seconds * 10);
  const whole = Math.floor(tenths / 10);
  const two = (n) => String(n).padStart(2, "0");
  return `${two(Math.floor(whole / 3600))}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}${tenths % 10 ? `.${tenths % 10}` : ""}`;
}

export const template = () =>
  html`<section class="panel" aria-labelledby="pt-in-h">
      <div class="panel-head"><h2 id="pt-in-h">Backup or program</h2></div>
      <div class="panel-body">
        <label class="pt-drop" id="pt-drop">
          <input type="file" accept=".xbk,.zip,.aut" class="visually-hidden" id="pt-file" />
          <span class="pt-drop-text" id="pt-drop-text" role="status"
            >${icon("upload")}<strong>Drop a server backup here</strong
            ><small>or click to choose a .xbk or .xbk.zip file, SBO or EBO, or one Function Block program (.aut)</small></span
          >
        </label>
      </div>
    </section>

    <section class="panel pt-auto" id="pt-auto" aria-labelledby="pt-auto-h" hidden></section>

    <div class="pt-work" id="pt-work" hidden>
      <section class="panel pt-programs" aria-labelledby="pt-list-h">
        <div class="panel-head">
          <h2 id="pt-list-h">Programs</h2>
          <span class="pt-quiet" id="pt-count"></span>
        </div>
        <div class="pt-find">
          <div class="search">
            ${icon("search")}<input type="search" class="input" id="pt-q" placeholder="Find a program" aria-label="Find a program" />
          </div>
        </div>
        <ul class="pt-list" id="pt-list"></ul>
      </section>
      <div class="pt-bench" id="pt-bench"></div>
    </div>`;

/** The work area of one program; `#pt-run-area` is filled with `controls`. */
export const bench = (p) =>
  html`<section class="panel" aria-labelledby="pt-name">
      <div class="panel-head">
        <div class="pt-title">
          <h2 id="pt-name" tabindex="-1">${p.name}</h2>
          <p class="pt-path">${p.path}</p>
        </div>
        <span class="spacer"></span>
        <span class="badge sev-Info">${p.isFunction ? "Script function" : p.kind}</span>
      </div>
      <div id="pt-run-area"></div>
    </section>
    <section class="panel" aria-labelledby="pt-logic-h">
      <div class="panel-head">
        <h2 id="pt-logic-h">Logic</h2>
        <p class="pt-quiet">
          ${
            p.diagram
              ? "As drawn in the program. Green is On. Click a block to see why it has its value."
              : "Marked lines ran in the last cycle. Click an output to see why it has its value."
          }
        </p>
        <span class="spacer"></span>
        ${
          p.diagram
            ? html`<div class="pt-zoom" role="group" aria-label="Size of the diagram">
                <button class="btn btn-icon" data-zoom="out" aria-label="Smaller">${icon("minus")}</button>
                <button class="btn" data-zoom="fit">Fit</button>
                <button class="btn btn-icon" data-zoom="in" aria-label="Larger">${icon("plus")}</button>
              </div>`
            : ""
        }
      </div>
      <div class="pt-logic" id="pt-logic">
        <div class="pt-canvas" id="pt-canvas" tabindex="0" role="region" aria-label="Logic of ${p.name}"></div>
        <aside class="pt-why" id="pt-why" aria-labelledby="pt-why-h" hidden></aside>
      </div>
    </section>`;

export const controls = (p, sim) =>
  html`<div class="pt-controls">
      <button class="btn btn-primary" id="pt-live">${icon("play")}<span>Run live</span></button>
      <button class="btn" id="pt-step">${icon("step")}One cycle</button>
      <form class="pt-jump">
        <label for="pt-amount">Let pass</label>
        <input class="input" id="pt-amount" type="number" min="0" step="any" value="1" required />
        <select class="select" id="pt-unit" aria-label="Unit of time">
          <option value="s">seconds</option>
          <option value="min" selected>minutes</option>
          <option value="h">hours</option>
        </select>
        <button class="btn">Go</button>
      </form>
      <button class="btn btn-ghost" id="pt-restart">${icon("refresh")}Restart</button>
      <p class="pt-clock">
        <span class="pt-quiet">Program time</span> <strong id="pt-time"></strong>
        <span class="pt-quiet">one cycle = ${sim.cycle} s${p.cycle ? "" : " (assumed)"}</span>
      </p>
      <p class="pt-message" id="pt-message" role="alert"></p>
    </div>
    <div class="pt-io">
      <div>
        <div class="pt-io-head">
          <h3>Inputs</h3>
          <button class="btn btn-ghost" id="pt-fill" hidden>Force missing to 0</button>
          <button class="btn btn-ghost" id="pt-release" hidden>Release all</button>
        </div>
        <table class="pt-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Value now</th>
              <th scope="col">Force</th>
            </tr>
          </thead>
          <tbody>
            ${p.inputs.map(inputRow)}${p.inputs.length ? "" : emptyRow("This program has no inputs.")}
          </tbody>
          ${
            p.settings.length
              ? html`<tbody>
                  <tr>
                    <th class="pt-group" colspan="3" scope="rowgroup">Settings</th>
                  </tr>
                  ${p.settings.map(inputRow)}
                </tbody>`
              : ""
          }
        </table>
      </div>
      <div>
        <div class="pt-io-head"><h3>Outputs</h3></div>
        <table class="pt-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Value now</th>
              <th scope="col">In the backup</th>
            </tr>
          </thead>
          <tbody>
            ${p.outputs.map(outputRow)}${p.outputs.length ? "" : emptyRow("This program has no outputs.")}
          </tbody>
        </table>
        <details class="pt-changes">
          <summary>${icon("chevron")}Changes of the outputs <span class="count" id="pt-changes-n">0</span></summary>
          <ol id="pt-changes"></ol>
        </details>
      </div>
    </div>
    <details class="pt-limits">
      <summary>${icon("chevron")}What this test can and cannot show</summary>
      <ul>
        <li>The program starts as after a restart: a backup does not hold the state of timers, memories and controllers.</li>
        <li>
          ${
            p.from === "points"
              ? "The inputs start with the values of the points they are bound to: the backup holds no values for the program itself."
              : "The inputs start with the values the server had saved for this program."
          }
        </li>
        <li>Only this program runs. A point that another program would change keeps its value until you force it.</li>
        <li>
          Function Block logic, timers, memories and PID controllers were compared with the simulation of the Menta editor. The timing of
          scripts follows the manual and is not yet compared with a live server; such outputs say so.
        </li>
      </ul>
    </details>`;

const emptyRow = (text) =>
  html`<tr>
    <td colspan="3" class="pt-quiet">${text}</td>
  </tr>`;

const now = html`<td>
  <span class="pt-value" data-role="now"></span>
  <span class="pt-note-text" data-role="note"></span>
</td>`;

const inputRow = (i) =>
  html`<tr data-input="${i.name}">
    <td><strong>${i.name}</strong><span class="pt-path">${i.point || "not bound"}</span></td>
    ${now}
    <td>${forceControl(i)}</td>
  </tr>`;

const outputRow = (o) =>
  html`<tr data-output="${o.name}">
    <td>
      <button class="pt-link" data-why="${o.name}" title="Why this value?">${o.name}</button
      ><span class="pt-path">${o.point || "not bound"}</span>
    </td>
    ${now}
    <td>${formatValue(o.forced ?? o.saved, o.digital)}${o.forced === null ? "" : " (forced)"}</td>
  </tr>`;

/** @param {number} [v] value it is forced to now */
export const forceControl = (i, v) =>
  html`<div class="pt-force" data-for="${i.name}">
    ${
      i.digital
        ? html`<span class="pt-switch" role="group" aria-label="Force ${i.name}"
            ><button class="btn" data-force="0" aria-pressed="${v === 0}">Off</button
            ><button class="btn" data-force="1" aria-pressed="${v === 1}">On</button></span
          >`
        : html`<input
            class="input"
            type="number"
            step="any"
            data-role="number"
            value="${v ?? ""}"
            placeholder="value"
            aria-label="Force ${i.name}"
          />`
    }
    <button
      class="btn btn-ghost btn-icon"
      data-role="release"
      aria-label="Release ${i.name}"
      title="Release"
      ${raw(v === undefined ? "hidden" : "")}
    >
      ${icon("x")}
    </button>
  </div>`;
