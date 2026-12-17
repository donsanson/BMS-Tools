// App shell: header navigation, hash routing and tool mounting.
//   #/                 -> default tool
//   #/tools            -> tool directory
//   #/tools/<id>       -> that tool
import { html, render, qs } from "../core/dom.js";
import { icon } from "../core/icons.js";
import { APP_VERSION } from "../core/version.js";
import { visibleTools } from "./registry.js";

const tools = visibleTools(location.search);
const nav = document.getElementById("app-nav");
const band = document.getElementById("tool-band");
const main = document.getElementById("app-main");
let current = null; // { id, unmount }

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (!parts.length) return { view: "tool", id: tools[0].id };
  if (parts[0] === "tools" && parts[1]) return { view: "tool", id: parts[1] };
  if (parts[0] === "tools") return { view: "directory" };
  return { view: "missing" };
}

function renderNav(route) {
  if (tools.length === 1) return; // nothing to navigate to
  render(
    nav,
    html`${tools.map((t) => html`<a href="#/tools/${t.id}" ${route.view === "tool" && route.id === t.id ? html`aria-current="page"` : ""}>${t.name}</a>`)}
      <a href="#/tools" ${route.view === "directory" ? html`aria-current="page"` : ""}>All tools</a>`,
  );
}

function setBand(title, chips = []) {
  render(
    band,
    html`<div class="tool-band-inner">
      <h1>${title}</h1>
      <span class="grow"></span>${chips.map((c) => html`<span class="chip">${c}</span>`)}
    </div>`,
  );
}

async function route() {
  const r = parseRoute();
  renderNav(r);
  if (current?.unmount) current.unmount();
  current = null;
  window.scrollTo(0, 0);

  if (r.view === "directory") {
    document.title = "All tools · BMS Tools";
    setBand("All tools");
    render(
      main,
      html`<p class="lede">
          Engineering tools for Building Operation projects. Each tool runs in this browser tab: files are never uploaded.
        </p>
        <ul class="tool-list">
          ${tools.map(
            (t) =>
              html`<li>
                <a href="#/tools/${t.id}"
                  >${icon(t.icon)}
                  <div><strong>${t.name}</strong><span>${t.summary}</span></div>
                  <span class="go">Open</span></a
                >
              </li>`,
          )}
        </ul>`,
    );
    return;
  }
  const tool = r.view === "tool" ? tools.find((t) => t.id === r.id) : null;
  if (!tool) {
    document.title = "Page not found · BMS Tools";
    setBand("Page not found");
    render(
      main,
      html`<div class="not-found">
        <p class="lede">There is no tool at this address.</p>
        <a class="btn" href="#/tools">See all tools</a>
      </div>`,
    );
    return;
  }
  document.title = `${tool.name} · BMS Tools`;
  setBand(tool.name, [html`${icon("shield")} Runs locally`]);
  render(main, html`<div class="panel panel-body" aria-busy="true"><div class="skeleton skeleton-block"></div></div>`);
  try {
    const mod = await tool.load();
    main.replaceChildren();
    const unmount = await mod.mount(main, { setBand: (title, chips) => setBand(title ?? tool.name, chips), version: APP_VERSION });
    current = { id: tool.id, unmount };
  } catch (e) {
    console.error(e);
    render(
      main,
      html`<div class="alert error" role="alert">
        ${icon("alert")}
        <div><strong>This tool could not be loaded.</strong> ${e.message}</div>
      </div>`,
    );
  }
}

qs(document, "#app-version").textContent = `v${APP_VERSION}`;
window.addEventListener("hashchange", route);
route();
