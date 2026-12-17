# BMS Tools — system design, hosting and gaps

How the platform works end to end today, how to host it for an organisation, and what is missing. Written 2026-12-15 for platform v2.5.0 (Binding Studio engine 4.5, Upgrade Validator 2.x). Boundaries, invariants and the scaling plan are in `architecture.md`; this document explains them as one system.

---

## 1. What the platform is

A set of engineering tools for Building Operation (EBO / SmartStruxure) projects that run **entirely in the engineer's web browser**. The site is static files; there is no server program, no database and no account. An engineer opens the page, drops project files (server backups `.xbk`, XML exports), the browser does all the work in memory, and the results come back as downloads (Excel report, ZIP package of bound XML). Closing the tab forgets everything.

Two tools today:

| Tool | Input | Output |
|---|---|---|
| **Upgrade Validator** | two server backups (before / after an SBO → EBO upgrade) | 18-item database check list, per-point comparison, Excel report |
| **Binding Studio** | XML exports (Special), optionally one server backup and a reference system | bound copies of the exports in a ZIP (with manifest, diff, import notes), validation of every binding, generated unit exports |

## 2. End to end, today

```mermaid
sequenceDiagram
    actor E as Engineer
    participant B as Browser tab
    participant H as Static host (local server today)
    E->>B: open https://…/#/tools/binding-studio
    B->>H: GET index.html, CSS, JS modules, vendor libs (sql.js, JSZip, ExcelJS)
    H-->>B: static files only
    Note over B,H: from here on, no request carries project data (CSP connect-src 'self')
    E->>B: drop exports / backup / reference system
    B->>B: read + parse in memory (XML scanner, SQLite in WebAssembly)
    B->>B: build project graph, suggest rules, plan, review
    E->>B: select proposals, Validate selection
    B->>B: patch copies, audit, diff, fingerprint
    E->>B: Export package
    B-->>E: ZIP download (bound XML, manifest, diff, notes)
    E->>E: import into a test WorkStation, then live
```

The host only ever serves the same public files to everyone. It never sees a backup, an export or a report. That is the main reason the platform needs no server today, and also the reason it has no accounts, history or sharing (section 6).

## 3. Architecture

```mermaid
flowchart TB
    subgraph Host["Static host"]
      IDX[index.html<br/>CSP, shell markup]
      CSS[assets/css<br/>tokens → base → components → shell → tools]
      SRC[src/]
      VEN[vendor/<br/>sql.js · JSZip · ExcelJS]
    end
    subgraph Browser["Browser tab (all processing)"]
      SHELL[src/shell<br/>router #/tools/id · nav · registry]
      REG[registry.js<br/>tool list, lazy load]
      CORE[src/core<br/>xml · xbk · model · hash · dom · excel · env]
      UV[tools/upgrade-validator<br/>engine + view]
      BS[tools/binding-studio<br/>engine + view]
    end
    IDX --> SHELL --> REG
    REG -- "import() on first visit" --> UV & BS
    UV --> CORE
    BS --> CORE
    CORE --> VEN
    subgraph Dev["Development (Node ≥ 20)"]
      TESTS[test/ — node --test<br/>same engine modules]
      CLI[scripts/cli.mjs — validator CLI]
      CI[GitHub Actions: lint · format · tests]
    end
    TESTS -.-> BS & UV
    CLI -.-> UV
```

**Layers and rules**

- **Shell** (`src/shell/`): reads the tool list from `registry.js`, builds the navigation and the routes, mounts a tool with `mount(container, shell)` and unmounts it when you leave. It knows nothing else about tools.
- **Tool contract**: a tool is a folder `src/tools/<id>/` with `index.js` exporting `mount`. Inside, **engine modules** are pure functions (bytes and objects in, objects out; no DOM, no network) and `view.js` draws the screen. A tool imports only `src/core/` and its own folder. Adding a tool = a folder + one registry entry (`adding-a-tool.md`).
- **Core** (`src/core/`): shared, tool-agnostic pieces — strict XML scanner with byte offsets (refuses DTDs/entities), backup archive and SQLite reading, SHA-256, escaped HTML templates, Excel writer, library loader.
- **Vendor**: third-party libraries are copied into the repo and served from the same origin, so the page works without a CDN and the CSP can forbid other origins.
- **No build step**: the files in the repo are the files served. ES modules load directly.
- **Same code in browser and tests**: because engines are pure, Node runs them unchanged in `test/` (107 tests) and in the CLI.

## 4. Binding Studio pipeline

```mermaid
flowchart LR
    X[XML exports<br/>Special] --> R[reader<br/>Document per file<br/>location inferred]
    K[.xbk backup<br/>read-only] --> RB[backup reader<br/>whole server]
    F[reference system<br/>backup or exports] --> RR[reference project<br/>read-only]
    R & RB --> P[Project graph<br/>objects · references · slot types<br/>shadowing: deepest export owns]
    RR -.-> P
    P --> S[suggest<br/>test-planned rules per workflow]
    S --> PL[plan<br/>one decision per destination]
    PL --> G{guards<br/>never assume}
    G --> RV[review<br/>certain ones ticked]
    RV --> PA[patcher<br/>add-only edits to copies]
    PA --> AU[audit<br/>remove added refs → original?]
    AU --> FP[fingerprint gate<br/>files + rules + selection]
    FP --> Z[ZIP package]
    P --> VA[validate all bindings<br/>29 rules]
```

1. **Read.** Each export becomes a Document (objects, references, types). Its real folder on the server is inferred (or typed). A backup becomes one read-only Document for the whole server; a reference system becomes a second, separate project.
2. **Project graph.** All documents are merged by path. When two exports contain the same object, the deepest export owns it and receives the writes.
3. **Rules.** A rule = workflow + source folder + destination folder (+ options). Suggestions are rules the tool has already test-planned on your files; you can add, edit or write rules, and save them as a mapping file.
4. **Plan.** Every destination gets exactly one decision: proposed, already bound, occupied (existing reference kept), unmatched, ambiguous, export needed, another unit's object, cycle, upstream missing, unsupported role.
5. **Guards** (never assume): no existing reference is changed; a unit never reads a sibling unit's own object; a copy never points at another equipment's points; ambiguous names are never picked; properties come from evidence or are flagged.
6. **Review.** "Bind automatically" ticks only certain proposals; the rest wait for the engineer.
7. **Patch, audit, gate.** Selected references are inserted into copies of the exports byte by byte. The audit removes them again and requires the original document back exactly. Export is allowed only for the exact files, rules and selection that were validated.
8. **Package.** `NN_<file>_bound.xml`, `manifest.json` (versions, digests, counts), `changes.diff`, `IMPORT_NOTES.txt`.

### Upgrade Validator pipeline

Purpose: prove an SBO → EBO server upgrade lost nothing, by comparing the backup taken before with the backup taken after, and fill the 18-item Database Validation Check List.

```mermaid
flowchart LR
    O[before.xbk] --> XO[open backup<br/>ZIP → configuration.db<br/>+ program / graphic files]
    N[after.xbk] --> XN[open backup]
    XO --> SO[snapshot<br/>objects · effective values<br/>bindings · content]
    XN --> SN[snapshot]
    SO & SN --> M[match objects<br/>path → case → unique move]
    M --> C[compare<br/>objects · properties · bindings<br/>programs & graphics · references]
    C --> SV[severity per row<br/>Critical … Info]
    SV --> V{verdict<br/>PASS / REVIEW / FAIL}
    SV --> CL[check list 18 + A1–A4<br/>OK / NOK / Site test / N/A<br/>with evidence]
    SV --> PT[per-point roll-up]
    V & CL & PT --> UI[screen: verdict, check list,<br/>explorer tabs]
    V & CL & PT --> XL[Excel report<br/>Database Validation sheet first]
```

1. **Open.** A backup is a ZIP; the tool reads its SQLite configuration database with sql.js (WebAssembly) and the program/graphic files next to it. Marker files give the server name and version.
2. **Snapshot.** The database tables become one model per backup: the object tree, each property's effective value (configured value or the type default), forced values, bindings (consumer ← source) and program/graphic content.
3. **Match.** Each old object is paired with a new one by exact path, then by path ignoring case, then — if the name is unique in its category among the leftovers — as "moved". The rest are "missing in new" or "only in new".
4. **Compare and grade.** Differences get a severity. Known upgrade noise is graded Info, not hidden: SBO 1/0 vs EBO True/False, enum numbers vs names, values written by bindings (live), empty-before/filled-by-EBO properties, hardware identity, `private.C…` program types renamed to `udt.x.y` (content compared instead). System folder rows are lowered one level.
5. **Verdict.** FAIL if any Critical row; REVIEW if any High row outside System; otherwise PASS.
6. **Check list.** Each item is data (`no, group, text, evaluate`) that reads the comparison and returns a status, a remark and the evidence rows; item 9 (simulate programs) is always "Site test"; Modbus items are N/A when the server has no Modbus objects. Four additional checks: graphics, BACnet, entered setpoints, engineering added after the upgrade.
7. **Output.** Screen with filters and drill-down from each check-list item to its rows; Excel workbook with 12 sheets. The same engine runs in the CLI: `node scripts/cli.mjs before.xbk after.xbk report.xlsx`.

## 5. Hosting for an organisation

Because all processing is in the browser, **hosting = serving static files over HTTPS**. Any of these works without changing code.

| Option | Access control | Effort | Fits |
|---|---|---|---|
| **A. GitHub Pages (turned off 2026-12-17)** — `https://<owner>.github.io/…` | none: public URL | none | demos, individuals. Data still never leaves the browser, but anyone can open the tool and you cannot restrict or brand it. |
| **B. Cloud static hosting behind company sign-in** — Azure Static Web Apps with Microsoft Entra ID, AWS S3 + CloudFront with Cognito/IdP, Cloudflare Pages + Access | company SSO in front of the files | low (hours) | **recommended first step** for an organisation on Microsoft 365 / a cloud |
| **C. Intranet web server** — IIS (Windows Authentication), nginx/Apache behind the company reverse proxy | Windows / AD sign-in or VPN only | low | organisations that keep tools on-premises |
| **D. Offline package** — ZIP of the site + `npm start` (local Node server), or a small packaged desktop app | the laptop | low / medium | commissioning laptops on site without internet |
| **E. Full platform** (later) — static frontend + API + database + SSO, in containers | server-enforced roles, audit log | high | when accounts, saved projects, sharing, audit or AI are needed (section 7) |

**What any host must do** (checklist):

- Serve over **HTTPS**; serve `.wasm` as `application/wasm`.
- Send the security policy as **HTTP headers**, not only the page `<meta>`: `Content-Security-Policy` (same as `index.html`, plus `frame-ancestors 'none'`, which a meta tag cannot set), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security`.
- **Caching**: there is no build step and file names do not change between versions, so use `Cache-Control: no-cache` (revalidate with ETag) for `index.html`, `src/` and `assets/`, and long caching only for `vendor/`. Otherwise users can run a mix of old and new modules after an update.
- Deploy **only** `index.html`, `assets/`, `src/`, `vendor/` (never `test/`, `context/`, `scripts/`, `.local-test/`, `reports/`).
- Put sign-in in front if the tool should be for staff only (B or C). The tool itself needs no change; sign-in at the host is the access control.

**Release pipeline** (recommended):

```mermaid
flowchart LR
    PR[pull request] --> CI[CI: lint · format · 107 tests]
    CI --> M[merge to main]
    M --> T[tag vX.Y.Z]
    T --> ST[deploy to staging<br/>same host, test site]
    ST --> CHK[smoke test with<br/>synthetic files]
    CHK --> PR2[promote to production]
```

## 6. Gaps as of now

**Release and hosting**
- The published site lags the code: the last commit is 2.3.0; (fixed 2026-12-16: units 12 and 13 committed as 2.5.0.)
- No staging site, no release tags, no automated deploy; production = whatever is on `main`.
- Security headers exist only as a page `<meta>` CSP: no `frame-ancestors`, HSTS or `nosniff` from GitHub Pages.
- No cache strategy for updates (same file names every version).

**Access, traceability, persistence**
- No sign-in: on a public host anyone can use the tools; role gating would be advisory without a backend.
- No record of who bound or exported what (only the manifest inside each package).
- No saved work: reloading the tab loses files, rules and reviews; the mapping file is the only way to save rules. No sharing between engineers.

**Verification of results**
- No package has been imported into a live WorkStation/PCT yet (offline checks only), including a generated unit.
- Verified on EBO 7.1.1 and 7.1.2 only; one equipment-first site for the reference workflow (simulated twin, not a real second site); LonWorks, BACnet and Infinity objects not bound.
- Real-site regression tests run only on the developer's machine (files are not in the repo, so CI skips them).
- No automated browser tests in CI; browser checks are manual.

**Upgrade Validator specifically**

- Compares stored configuration only: live values, alarms that are active, trend history and the history databases are not compared; that still needs the site test (item 9 and on-site checks).
- Checked on two real upgrades, SBO 1.9 → EBO 7.1, AS-P / AS-P-3 servers. Not yet checked: Enterprise Server backups, other source versions (SBO 1.x older, EBO 3.x–6.x → 7.x), AS-B, very large servers.
- One server per run: no multi-server project view, no batch of several AS backups at once.
- Moved objects are found only when the name is unique in its category; renamed objects show as missing + added.
- Check-list text and grading are fixed in code (`checklist.js`); an organisation cannot adjust its own template or thresholds without a code change.
- Some Modbus/BACnet checks recognise properties by name patterns; an unusual driver can be graded N/A or miss a field.
- No sign-off record: the Excel report is the record; nothing stores who approved an upgrade.

**Performance and robustness**
- All work runs on the page's main thread (no Web Worker): a large backup or "Find suggestions" takes seconds and freezes the page meanwhile.
- Limits: 20 files and 128 MB per workspace; memory use on low-end laptops not measured.
- No supported-browser matrix defined or tested.

**Operations and product**
- No error reporting or usage feedback (by design, nothing leaves the browser), so failures are only known when engineers report them.
- The step-by-step guide lives in `context/` (developer docs); no in-app help.
- Vendored libraries are updated by hand; Dependabot covers only development packages.
- Backend, enterprise sign-in, audit log and AI gateway (units 09–11) are designed in `architecture.md` but not built.

## 7. Suggested path

1. **Release what exists**: commit units 12–13, tag 2.5.0, add an automated deploy with staging and the header/caching checklist above.
2. **Host for staff**: option B or C, with company sign-in at the host. No code change; data stays in the browser.
3. **Robustness**: move parsing, planning and suggestions into a Web Worker; add a browser smoke test in CI with synthetic files; define the supported browsers.
4. **Prove on site**: import a package and a generated unit into a test WorkStation; bind a real second similar system with the reference workflow.
5. **Platform (only when needed)**: API + database + SSO for saved projects, sharing, audit log of exports, admin/engineer roles; then the AI gateway. Tools keep working without the backend (architecture invariant).
