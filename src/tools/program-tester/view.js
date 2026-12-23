// Program Tester screen. Everything runs locally: the backup is read with the
// File API in this tab and nothing is sent to a server or controller.
import { html, raw, render, qs, qsa, fmtInt } from "../../core/dom.js";
import { icon } from "../../core/icons.js";
import { getBackupEnv } from "../../core/env.js";
import { openBackup } from "../../core/xbk.js";
import { loadSnapshot } from "../../core/model.js";
import { readAut, readPrograms } from "./programs.js";
import { createSimulator } from "./simulator.js";
import { draw } from "./drawing.js";
import { explain } from "./explain.js";
import { bench, controls, forceControl, formatTime, formatValue, template } from "./markup.js";
import { createAutoPanel } from "./auto-view.js";
import { OUTPUTS } from "./points.js";

const UNITS = { s: 1, min: 60, h: 3600 };
const MOST_CYCLES = 100_000; // in one run, so that the page keeps answering
const MOST_CHANGES = 200; // kept in the list of changes
const OPEN_LEVELS = 2; // of "Why?" at the start

const lower = (name) => name.toLowerCase();

async function readBackup(file) {
  const backup = await openBackup(await file.arrayBuffer(), file.name, await getBackupEnv());
  try {
    return { found: readPrograms(await loadSnapshot(backup)), info: backup.info };
  } finally {
    backup.close();
  }
}

/** An `.aut` file: one program, without a server around it. */
async function readOne(file) {
  const program = readAut(file.name, new Uint8Array(await file.arrayBuffer()));
  if (program.problem) throw new Error(program.problem);
  return { found: [program] };
}

export function createView(root) {
  render(root, template());
  const $ = (s) => qs(root, s);
  let programs = [];
  let program = null;
  let sim = null;
  let forced = new Map(); // name in lower case → number; kept over a restart
  let changes = [];
  let changedAt = new Map();
  let selected = null; // block id, or name of the script variable, that is explained
  let timer = null;
  let zoom = 1;
  let isFitted = false;
  let opening = 0;
  let auto = null; // the "Test all programs" panel

  const valueOf = (i) => forced.get(lower(i.name)) ?? i.forced ?? i.saved;
  const row = (kind, name) => qsa(root, `[data-${kind}]`).find((r) => lower(r.dataset[kind]) === lower(name));

  // ---------------- backup ----------------
  async function open(file) {
    const turn = ++opening;
    stop();
    program = sim = null;
    auto?.destroy();
    auto = null;
    $("#pt-work").hidden = true;
    $("#pt-auto").hidden = true;
    const drop = $("#pt-drop");
    const say = (name, title, text) => render($("#pt-drop-text"), html`${icon(name)}<strong>${title}</strong><small>${text}</small>`);
    drop.classList.remove("is-loaded", "is-error");
    say("file", file.name, "Opening…");
    try {
      const { found, info } = /\.aut$/i.test(file.name) ? await readOne(file) : await readBackup(file);
      if (turn !== opening) return;
      programs = found;
      const server = !info
        ? "One Function Block program."
        : `${info.serverPath || info.serverName || "Unknown server"}, version ${info.revision || "unknown"}.`;
      drop.classList.add("is-loaded");
      say(
        "file",
        file.name,
        `${server} ${programs.length ? "" : "It holds no Script or Function Block programs. "}Click or drop to replace.`,
      );
      $("#pt-work").hidden = !programs.length;
      $("#pt-auto").hidden = !programs.length;
      if (programs.length)
        auto = createAutoPanel($("#pt-auto"), {
          programs,
          backup: { name: file.name, server: info?.serverName || "" },
          openProgram: (p) => (choose(p), $("#pt-bench")),
          replay,
        });
      $("#pt-q").value = "";
      renderList();
      render(
        $("#pt-bench"),
        html`<section class="panel empty">
          ${icon("flow")}
          <h3>Choose a program</h3>
          <p>Then force its inputs and watch the outputs. Nothing is sent to a server.</p>
        </section>`,
      );
    } catch (e) {
      if (turn !== opening) return;
      drop.classList.add("is-error");
      say("alert", file.name, `${e.message} Choose another file.`);
    }
  }

  function renderList() {
    const q = lower($("#pt-q").value.trim());
    const shown = programs.filter((p) => lower(p.path).includes(q));
    $("#pt-count").textContent = shown.length === programs.length ? fmtInt(programs.length) : `${shown.length} of ${programs.length}`;
    const about = (p) => {
      if (p.problem) return "cannot be read";
      return p.isFunction ? "Script function" : `${p.kind}, ${p.inputs.length} in, ${p.outputs.length} out`;
    };
    render(
      $("#pt-list"),
      html`${shown.map(
        (p) =>
          html`<li>
            <button class="pt-item" data-program="${programs.indexOf(p)}" aria-current="${p === program}">
              <strong>${p.name}</strong>
              <span class="pt-path">${p.path.slice(0, -p.name.length - 1) || "/"}</span>
              <span class="pt-about-item">${about(p)}</span>
            </button>
          </li>`,
      )}${shown.length ? "" : html`<li class="pt-none">No program with this name.</li>`}`,
    );
  }

  // ---------------- one program ----------------
  function choose(p) {
    stop();
    program = p;
    forced = new Map();
    selected = null;
    for (const b of qsa(root, "[data-program]")) b.setAttribute("aria-current", String(programs[b.dataset.program] === p));
    render($("#pt-bench"), bench(p));
    drawLogic();
    restart();
    $("#pt-name").focus({ preventScroll: true });
    if ($("#pt-bench").getBoundingClientRect().top > window.innerHeight * 0.6) $("#pt-bench").scrollIntoView({ block: "start" });
  }

  function restart() {
    stop();
    changes = [];
    changedAt = new Map();
    try {
      sim = createSimulator(program);
    } catch (e) {
      sim = null;
      const text = program.isFunction
        ? "This is a function: it runs inside the programs that call it. Test it there."
        : `This program cannot be tested: ${e.message}`;
      render($("#pt-run-area"), html`<p class="alert pt-alert">${text}</p>`);
      return;
    }
    if (forced.size) sim.force(Object.fromEntries(forced));
    render($("#pt-run-area"), controls(program, sim));
    for (const [name, v] of forced) setField(name, v);
    advance(() => sim.step());
  }

  /**
   * Plays a test case of "Test all" on the bench: a fresh start at the case's clock, each
   * step's values forced and held, so the engineer can follow it in the diagram or the code.
   */
  function replay(p, testCase) {
    if (p !== program) choose(p);
    stop();
    changes = [];
    changedAt = new Map();
    forced = new Map();
    try {
      sim = createSimulator(program, { start: testCase.clock, fresh: true });
    } catch (e) {
      sim = null;
      render($("#pt-run-area"), html`<p class="alert pt-alert">This program cannot be tested: ${e.message}</p>`);
      return;
    }
    render($("#pt-run-area"), controls(program, sim));
    const found = [];
    for (const s of testCase.steps) {
      for (const [name, v] of Object.entries(s.set)) forced.set(lower(name), v);
      sim.force(s.set);
      for (let k = 0; k < Math.max(1, Math.round(s.hold / sim.cycle)); k++) found.push(...sim.step());
    }
    for (const [name, v] of forced) setField(name, v);
    advance(() => found);
    $("#pt-name").scrollIntoView({ block: "start" });
  }

  /** Runs some cycles and shows the result. */
  function advance(run) {
    const found = run();
    for (const c of found) changedAt.set(lower(c.name), c.time);
    if (found.length) {
      changes = [...found.reverse(), ...changes].slice(0, MOST_CHANGES);
      const digital = new Map(program.outputs.map((o) => [lower(o.name), o.digital]));
      render(
        $("#pt-changes"),
        html`${changes.map(
          (c) =>
            html`<li>
              <span class="pt-when">${formatTime(c.time)}</span><span class="pt-what">${c.name}</span
              ><strong>${formatValue(c.value, digital.get(lower(c.name)))}</strong>
            </li>`,
        )}`,
      );
      $("#pt-changes-n").textContent = changes.length === MOST_CHANGES ? `${MOST_CHANGES}+` : changes.length;
    }
    update();
  }

  function update() {
    $("#pt-time").textContent = formatTime(sim.time);
    for (const i of [...program.inputs, ...program.settings]) updateInput(i);
    for (const o of program.outputs) updateOutput(o);
    $("#pt-fill").hidden = !program.inputs.some((i) => valueOf(i) === null);
    $("#pt-release").hidden = !forced.size;
    updateLogic();
    renderWhy();
  }

  function updateInput(i) {
    const r = row("input", i.name);
    const own = forced.get(lower(i.name));
    const v = valueOf(i);
    const isMissing = v === null && program.inputs.includes(i);
    r.classList.toggle("is-forced", own !== undefined);
    r.classList.toggle("is-missing", isMissing);
    qs(r, "[data-role=now]").textContent = v === null && !isMissing ? "as programmed" : formatValue(v, i.digital);
    let note = "";
    if (own !== undefined) note = `forced, was ${formatValue(i.forced ?? i.saved, i.digital)}`;
    else if (i.forced !== null) note = "forced in the backup";
    qs(r, "[data-role=note]").textContent = note;
    qs(r, "[data-role=release]").hidden = own === undefined;
    for (const b of qsa(r, "[data-force]")) b.setAttribute("aria-pressed", String(own === Number(b.dataset.force)));
  }

  function updateOutput(o) {
    const r = row("output", o.name);
    const result = sim.read(o.name);
    const at = changedAt.get(lower(o.name));
    r.classList.toggle("is-missing", Boolean(result.reason));
    const now = qs(r, "[data-role=now]");
    now.textContent = result.reason ? "no value" : formatValue(result.value, o.digital);
    now.classList.toggle("is-on", o.digital && result.value === 1);
    const notes = [];
    if (result.reason) notes.push(result.reason);
    else {
      if (at) notes.push(`changed at ${formatTime(at)}`);
      if (result.unproven.length) notes.push(`not yet compared with a live server: ${result.unproven.join(", ")}`);
    }
    qs(r, "[data-role=note]").textContent = notes.join("; ");
  }

  // ---------------- force ----------------
  const setField = (name, v) => {
    const field = qs(row("input", name), "[data-role=number]");
    if (field) field.value = v;
  };
  function force(names, v) {
    for (const name of names) {
      forced.set(lower(name), v);
      sim.force({ [name]: v });
      setField(name, v);
    }
    react();
  }
  function release(names) {
    for (const name of names) {
      forced.delete(lower(name));
      sim.release(name);
      setField(name, "");
    }
    react();
  }
  /** The effect shows at once; while the program runs live, its next cycle does that. */
  const react = () => (timer ? update() : advance(() => sim.step()));

  // ---------------- time ----------------
  function stop() {
    clearInterval(timer);
    timer = null;
    showLive();
  }
  function showLive() {
    const b = $("#pt-live");
    if (b) render(b, html`${icon(timer ? "pause" : "play")}<span>${timer ? "Pause" : "Run live"}</span>`);
  }
  function live() {
    if (timer) return stop();
    let last = performance.now();
    let owed = 0; // cycles
    const tick = () => {
      // The browser slows the timer of a hidden tab down: follow the clock.
      const now = performance.now();
      owed = Math.min(owed + (now - last) / 1000 / sim.cycle, MOST_CYCLES);
      last = now;
      const cycles = Math.floor(owed + 1e-6);
      owed -= cycles;
      if (cycles > 0) advance(() => Array.from({ length: cycles }, () => sim.step()).flat());
    };
    timer = setInterval(tick, Math.max(100, Math.min(sim.cycle * 1000, 1000)));
    showLive();
  }
  function jump() {
    const seconds = Number($("#pt-amount").value) * UNITS[$("#pt-unit").value];
    const message = $("#pt-message");
    message.textContent = "";
    if (!(seconds >= sim.cycle)) message.textContent = `Enter at least one cycle (${sim.cycle} s).`;
    else if (seconds / sim.cycle > MOST_CYCLES)
      message.textContent = `That is too long for one step. Enter at most ${formatTime(MOST_CYCLES * sim.cycle)} (hours:minutes:seconds).`;
    else advance(() => sim.run(seconds));
  }

  // ---------------- logic ----------------
  function drawLogic() {
    const canvas = $("#pt-canvas");
    if (program.diagram) {
      render(canvas, raw(draw(program).svg));
      setZoom("start");
    } else if (program.code === null) render(canvas, html`<p class="pt-none">${program.problem}</p>`);
    else
      render(
        canvas,
        html`<ol class="pt-code">
          ${program.code.split(/\r\n?|\n/).map((line, i) => {
            const at = line.indexOf("'");
            const [code, note] = at < 0 ? [line, ""] : [line.slice(0, at), line.slice(at)];
            return html`<li data-line="${i + 1}">
              <code>${code}<i>${note}</i></code
              ><span data-role="result"></span>
            </li>`;
          })}
        </ol>`,
      );
  }

  function setZoom(how) {
    const svg = $("#pt-canvas svg");
    const { width, height } = svg.viewBox.baseVal;
    isFitted = how === "fit";
    if (isFitted || how === "start") zoom = Math.max(how === "start" ? 0.75 : 0, ($("#pt-canvas").clientWidth - 24) / width);
    else zoom *= how === "in" ? 1.25 : 0.8;
    zoom = Math.min(isFitted || how === "start" ? 1.25 : 2, Math.max(0.35, zoom));
    svg.setAttribute("width", width * zoom);
    svg.setAttribute("height", height * zoom);
  }

  function updateLogic() {
    if (program.diagram) updateDiagram();
    else updateCode();
  }

  function updateDiagram() {
    const path = selected === null ? null : pathOf(selected);
    const digital = new Set();
    for (const g of qsa(root, ".pt-block")) {
      const id = Number(g.dataset.block);
      const v = sim.block(id);
      const isDigital = g.classList.contains("is-digital");
      if (isDigital) digital.add(id);
      g.classList.toggle("is-on", isDigital && typeof v === "number" && v !== 0);
      g.classList.toggle("is-unknown", typeof v === "string");
      g.classList.toggle("is-selected", id === selected);
      g.classList.toggle("is-dim", Boolean(path) && !path.has(id));
      let text = "";
      if (typeof v === "number") text = formatValue(v, isDigital);
      else if (v) text = "?";
      qs(g, ".pt-now").textContent = text;
    }
    for (const w of qsa(root, ".pt-wire")) {
      const from = Number(w.dataset.from);
      const v = sim.block(from);
      w.classList.toggle("is-on", digital.has(from) && typeof v === "number" && v !== 0);
      w.classList.toggle("is-unknown", typeof v === "string");
      w.classList.toggle("is-dim", Boolean(path) && !(path.has(from) && path.has(Number(w.dataset.to))));
    }
  }

  function updateCode() {
    for (const li of qsa(root, "[data-line]")) {
      const t = sim.trace.get(Number(li.dataset.line));
      li.classList.toggle("is-run", Boolean(t));
      li.classList.toggle("is-false", t?.condition === false);
      const parts = [];
      if (t?.condition !== undefined) parts.push(t.condition ? "true" : "false");
      if (t?.value !== undefined) parts.push(`= ${formatValue(t.value)}`);
      if (t?.goto) parts.push(`next: ${t.goto}`);
      qs(li, "[data-role=result]").textContent = parts.join(", ");
    }
  }

  /** Blocks that make the value of this block; for an input, the blocks it has an effect on. */
  function pathOf(id) {
    const blocks = [...program.diagram.values()];
    const next = program.diagram.get(id).inputs.length
      ? (at) => program.diagram.get(at).inputs
      : (at) => blocks.filter((b) => b.inputs.includes(at)).map((b) => b.id);
    const found = new Set([id]);
    for (const at of found) for (const x of next(at)) if (x !== undefined) found.add(x);
    return found;
  }

  // ---------------- why ----------------
  function select(item) {
    selected = item;
    updateLogic();
    renderWhy(true);
    const canvas = $("#pt-canvas");
    const block = qs(canvas, ".is-selected");
    if (!block) return;
    const [at, view] = [block.getBoundingClientRect(), canvas.getBoundingClientRect()];
    if (at.left < view.left || at.right > view.right) canvas.scrollLeft += at.left - view.left - view.width / 2;
    if (at.top < view.top || at.bottom > view.bottom) canvas.scrollTop += at.top - view.top - view.height / 2;
  }

  /** @param {boolean} [isNew] another output: do not keep what was open */
  function renderWhy(isNew = false) {
    const box = $("#pt-why");
    box.hidden = selected === null;
    if (isNew && isFitted && program.diagram) setZoom("fit");
    if (selected === null) return;
    if (!isNew && box.contains(document.activeElement) && document.activeElement.matches("input")) return; // a value is being typed
    const open = new Map(isNew ? [] : qsa(box, "details").map((d) => [d.dataset.key, d.open]));
    const { scrollTop } = box;
    const focused = box.contains(document.activeElement) && document.activeElement.closest("details")?.dataset.key;
    render(
      box,
      html`<div class="pt-why-head">
          <h3 id="pt-why-h">Why this value?</h3>
          <button class="btn btn-ghost btn-icon" id="pt-why-close" aria-label="Close">${icon("x")}</button>
        </div>
        <ul class="pt-tree">
          ${reason({ item: selected, pin: "" }, [], open)}
        </ul>`,
    );
    box.scrollTop = isNew ? 0 : scrollTop;
    if (focused)
      qsa(box, "details")
        .find((d) => d.dataset.key === focused)
        ?.querySelector("summary")
        .focus({ preventScroll: true });
  }

  /** One step of the explanation, with the values it was made of below it. */
  function reason({ item, pin }, path, open) {
    const e = explain(program, sim, item);
    const isRepeated = path.includes(item);
    const why = typeof e.value === "string" ? e.value : "";
    const value = why ? "no value" : e.value === undefined ? "" : formatValue(e.value, e.digital);
    const own =
      ["Input", "Setting"].includes(e.kind) && [...program.inputs, ...program.settings].find((i) => lower(i.name) === lower(e.label));
    const isCode = e.line || e.kind === "Formula";
    const head = html`${pin ? html`<span class="pt-pin">${pin}</span>` : ""}<strong>${e.label}</strong
      ><span class="pt-value${e.digital && e.value && !why ? " is-on" : ""}">${value}</span
      ><span class="pt-kind">${isRepeated ? "see above" : e.kind}</span>`;
    const body = html`<p class="pt-text">
        ${e.line ? html`<button class="pt-link" data-goto="${e.line}">Line ${e.line}</button>` : ""}
        ${isCode ? html`<code>${e.text}</code>` : e.text}
      </p>
      ${why ? html`<p class="pt-reason">${why}</p>` : ""} ${own ? forceControl(own, forced.get(lower(own.name))) : ""}
      ${e.hint ? html`<p class="pt-hint">${icon("alert")}<span>${e.hint}</span></p>` : ""}`;
    if (isRepeated || !e.sources.length)
      return html`<li>
        <div class="pt-node">${head}</div>
        ${isRepeated ? "" : body}
      </li>`;
    const inner = [...path, item];
    const key = inner.join(">");
    const isOpen = open.get(key) ?? path.length < OPEN_LEVELS;
    return html`<li>
      <details data-key="${key}" ${raw(isOpen ? "open" : "")}>
        <summary class="pt-node">${icon("chevron")}${head}</summary>
        ${body}
        ${
          isOpen
            ? html`<ul>
                ${e.sources.map((s) => reason(s, inner, open))}
              </ul>`
            : ""
        }
      </details>
    </li>`;
  }

  // ---------------- events ----------------
  const abort = new AbortController();
  const on = (el, type, fn, capture = false) => el.addEventListener(type, fn, { signal: abort.signal, capture });
  const drop = $("#pt-drop");
  on($("#pt-file"), "change", (e) => {
    if (e.target.files[0]) open(e.target.files[0]);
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
    if (e.dataTransfer.files[0]) open(e.dataTransfer.files[0]);
  });
  on($("#pt-q"), "input", renderList);

  const BUTTONS = {
    "pt-live": live,
    "pt-step": () => advance(() => sim.step()),
    "pt-restart": restart,
    "pt-release": () => release([...forced.keys()]),
    "pt-fill": () =>
      force(
        program.inputs.filter((i) => valueOf(i) === null).map((i) => i.name),
        0,
      ),
    "pt-why-close": () => {
      selected = null;
      updateLogic();
      renderWhy();
    },
  };
  on(root, "click", (e) => {
    const t = e.target.closest("button, [data-block]");
    if (!t) return;
    const { program: index, zoom: how, goto: line, block, why, force: v, role } = t.dataset;
    if (index) return choose(programs[index]);
    if (how) return setZoom(how);
    if (!sim) return;
    if (BUTTONS[t.id]) return BUTTONS[t.id]();
    if (line) return qs(root, `[data-line="${line}"]`).scrollIntoView({ block: "center" });
    if (block) return select(Number(block));
    if (why) {
      const isIt = (b) => OUTPUTS.has(b.type) && lower(b.name) === lower(why);
      select(program.diagram ? [...program.diagram.values()].find(isIt).id : why);
      return $("#pt-logic").scrollIntoView({ block: "nearest" });
    }
    const name = t.closest("[data-for]")?.dataset.for;
    if (v) force([name], Number(v));
    else if (role === "release") release([name]);
  });
  on(root, "change", ({ target }) => {
    if (target.dataset.role !== "number" || !target.checkValidity()) return;
    const name = target.closest("[data-for]").dataset.for;
    const { value } = target;
    if ($("#pt-why").contains(target)) target.blur();
    if (value === "") release([name]);
    else force([name], Number(value));
  });
  on(root, "submit", (e) => {
    e.preventDefault();
    jump();
  });
  // A part of "Why this value?" is filled when it is opened.
  on(root, "toggle", ({ target }) => target.dataset.key && target.open && !qs(target, "ul") && renderWhy(), true);

  return {
    destroy() {
      opening++;
      stop();
      auto?.destroy();
      abort.abort();
    },
  };
}
