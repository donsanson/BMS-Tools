# Architecture Context

End-to-end explanation, hosting options for an organisation and current gaps: `system-design.md`.

## Stack

| Layer | Technology | Role |
| --- | --- | --- |
| App | Static HTML + ES modules (no framework, no build step) | Shell, router, tool screens |
| Styling | Plain CSS with custom-property tokens (`assets/css/`) | Design system shared by all tools |
| Backup reading | sql.js 1.10.3 (WebAssembly SQLite), JSZip 3.10.1 | Open `.xbk` archives and their configuration database |
| XML reading/writing | `src/core/xml.js` (own strict scanner) | Hardened parse of EBO ObjectSet exports with byte-exact offsets for patching |
| Reports | ExcelJS 4.4.0, JSZip | Excel reports, ZIP packages |
| Libraries delivery | Vendored copies in `vendor/` (same origin) | No CDN at runtime |
| Tests / CLI | Node ≥ 20, `node --test`, same engine modules | Engine tests on synthetic data; CLI |
| Quality | ESLint 9, Prettier 3, GitHub Actions, Dependabot | `npm run check` = CI |
| Hosting | Local only since 2026-12-17 (`npm start`); any static host works | No server code |
| Auth | None yet (planned: admin / engineer roles) | See Auth and Access Model |

## System Boundaries

- `index.html` — the page shell markup and the Content-Security-Policy.
- `src/shell/` — routing (`#/tools/<id>`), header navigation, tool directory, mounting/unmounting tools. Knows tools only through `registry.js`.
- `src/core/` — tool-agnostic code: `xbk.js` (backup archives), `model.js` (backup object model), `xml.js` (safe XML scanner), `util.js` (values, diff), `excel.js` (branded Excel), `dom.js` (escaping templates), `icons.js`, `env.js` (vendored library loading), `hash.js` (SHA-256).
- `src/tools/<id>/` — one folder per tool: `index.js` (mount), engine modules (pure, no DOM), `view.js` (screen), report/export modules. A tool imports from `src/core/` only, never from another tool.
- `assets/css/` — `tokens.css` → `base.css` → `components.css` → `shell.css` → `tools/<id>.css`.
- `scripts/` — Node-only: CLI, local static server, library vendoring, Node library wiring.
- `test/` — Node tests; fixtures generated in code.
- `context/` — the context files and specs that drive development.
- Windows app (separate private repository `BMS-Upgrade-Validator-Desktop`) — embeds `index.html`, `assets/`, `src/core`, `src/shell`, `src/tools/upgrade-validator` and `vendor/` in one `.exe`. It relies on `?tools=` (`visibleTools` in `registry.js`), the `window.chrome.webview` message in the Upgrade Validator's `view.js`, and the `binding-studio.css` line in `index.html`, which its build removes.

### Upgrade Validator data flow

```
.xbk ─openBackup()─► SQLite + UDT ─loadSnapshot()─► snapshot ×2 ─compareSnapshots()─► result
result ─► checklist.js (18 items) / points.js (per point) / report.js (Excel) / view.js (screen)
```

### Binding Studio data flow

```
XML exports ─readExport()─► Document ×n ┐
.xbk backup ─readBackup()─► Document (read-only, whole server) ┴─new Project()─► graph (objects, references, types)
Project ─rankSuggestions()─► suggested rules ─plan(rules)─► decisions ─renderSelection()─► bound XML (patched copies)
Project ─audit()─► findings + coverage + per-category counts ─► report / CSV
bound XML + manifest + diff + notes ─buildPackage()─► ZIP download
template unit export ─generateUnits()─► new unit exports (tag swapped, audited) ─generatePackage()─► ZIP download
```

Engine modules (`domain`, `reader`, `backup`, `matching`, `equipment`, `planner`, `suggest`, `audit`, `patcher`, `generate`, `service`) are pure functions over bytes and objects, so they run unchanged in the browser and in Node tests.

## Storage Model

- **Browser memory (per tab):** the files the engineer added and everything derived from them. Closing or reloading the tab discards them. Nothing is written to localStorage/IndexedDB.
- **Downloads:** reports and packages are generated in memory and saved by the browser download.
- **Repository:** code, vendored libraries, synthetic fixtures. Never real backups, exports or reports.

## Auth and Access Model

- Today: no sign-in; the tools are static and process data locally.
- Planned (later unit): a sign-in step in the shell with roles `admin` and `engineer`. The shell will gate routes by role through the registry (`roles` per tool) and pass `user` to `mount(container, shell)`. Tools must therefore receive identity only through the `shell` argument and never read it globally, so adding auth does not change tool code. Server-side enforcement will need a backend; until then any gating is advisory.

## Scaling plan (later units 09–11, recorded 2026-12-03)

Requirements from the product owner for when the platform scales to many users. Not built yet; each needs its own spec before work starts.

- **Never break existing tools.** A new tool, backend feature or AI feature ships behind the tool contract (`mount(container, shell)`, engine modules with tests). Every tool keeps its own test suite in CI; a change that fails any tool's tests does not merge. Shared `src/core/` changes are backward compatible or migrate every caller in the same change.
- **Backend and database.** A separate API service (its own folder/repo boundary) with a relational database, versioned migrations, server-side validation, rate limiting, structured logging and an audit log of who exported what. Static tools must keep working when the backend is unavailable.
- **Authentication.** Enterprise sign-in (OIDC/SAML SSO), roles `admin` and `engineer`, server-enforced authorization on every API call, short-lived sessions; identity reaches tools only through `shell`.
- **AI integration.** One model gateway behind the API, never called from the browser with a key:
  - multiple providers (e.g. Anthropic, OpenAI-compatible, Azure) and local models (e.g. Ollama/vLLM) behind one interface, selectable per deployment;
  - tool calling maps to the existing pure tool engines (e.g. Binding Studio plan/audit) with JSON-schema-validated inputs and outputs; AI proposes, engines validate, the engineer approves (AI never writes files directly);
  - guardrails: input/output filtering, prompt-injection defences for content read from project files, allow-listed tools, least-privilege per role, rate and cost limits, PII/site-data policy, human approval for any change;
  - an agent harness with traces, evaluations/regression sets, and reproducible configurations;
  - API keys and chatbot credentials stored only server-side in a secrets manager, rotated, scoped per environment, never in the repo or browser.

## Invariants

1. Project files never leave the browser: no network request carries file content; CSP `connect-src 'self'`.
2. A tool imports from `src/core/` and its own folder only; the shell knows tools only through `registry.js`.
3. Engine modules have no DOM or network access and are covered by Node tests.
4. All dynamic markup goes through `html``…`` from `src/core/dom.js` (escaped by default); no inline scripts or styles.
5. Inputs are never modified. Binding Studio writes only into copies, adds only selected references, never overwrites or removes an existing reference, and refuses output whose audit (remove added references → original document) fails. A server backup is read-only. Generated units are new files (a template export with the equipment tag swapped), audited against the template; no existing object is changed.
6. Unknown semantics are never permission to write: anything outside the capability table is reported, not proposed.
7. Export requires a validation of exactly the current files, rules and selection; any change invalidates it.
8. Every colour, size and duration comes from `assets/css/tokens.css`.
