# BMS Tools

Browser-based engineering tools for Building Operation (EcoStruxure / SmartStruxure) projects:

- **Upgrade Validator**: prove an SBO → EBO upgrade lost nothing and fill in the Database Validation Check List.
- **Binding Studio**: propose the bindings an application needs from WorkStation XML exports in one reviewed step — internal variables as the hub (fed by Modbus, IO, program outputs or any point; feeding field outputs), alarms, trend logs, program inputs, graphics, copying an old graphic's or program's bindings onto its replacement, replicating one bound unit (FCU, fan, zone) to its siblings or generating new units from it, and binding a whole new system like an already bound one in one click (**Bind automatically** with a reference system) — including names that are similar but not equal, and validate every binding in the project or in a whole server backup.
- **Program Tester**: run the Function Block and Script programs of a server backup at your desk: force inputs, let time pass, watch the outputs and see why they have their value. **Test all programs** tests every program automatically, compares it with the backup from before the upgrade and gives an Excel report with a test sheet that returns PASS / FAIL.
- **Script to Function Block**: convert Script programs into Function Block programs. Each one comes as a diagram ready to open in the Function Block Editor, with a report of what to bind. The diagram runs next to the script in the Program Tester's simulators first; one that differs is not given, and one that needs a person's eye says why. It also makes a program from a list of blocks written down from a drawing, or read from a screenshot of the Menta editor.

> **Your backups never leave your computer.** Files are opened with JavaScript inside the browser tab. There is no upload, no server-side processing, no analytics and no third-party script (libraries are bundled in `vendor/`). The page's Content-Security-Policy blocks outgoing connections.

## Upgrade Validator

Validate a server upgrade (for example **SmartStruxure 1.9 → EcoStruxure Building Operation 7.x**) by comparing the `.xbk` backup taken **before** the upgrade with the one taken **after** it.

It does three things:

1. **Fills in the Database Validation Check List automatically.** Each of the 18 sign-off criteria gets a status (OK / NOK / Site test / N/A), a remark and the evidence behind it.
2. **Checks every point.** For every IO point, value object and BACnet/Modbus point, it compares every property, the stored value, forcing, the bindings into it and the bindings that read from it.
3. **Exports an Excel report.** The first sheet is the filled check list in the same layout as the sign-off form, followed by the evidence and full side-by-side sheets.

### The check list

| # | Group | Check | How it is evaluated |
|---|---|---|---|
| 1 | AS-P | AS-P configuration and basic settings | Version, platform, time zone and NTP, IP/subnet/gateway/DNS, Enterprise Server membership |
| 2 | AS-P | Folder structure | Every application folder present at the same path |
| 3 | IO Bus | Module model names | Module type before = after |
| 4 | IO Bus | IO module slot assignment | `ModuleID` / slot of every module |
| 5 | IO Bus | Point configuration | Every configured setting of every IO point (channel, ranges, units, description…); forced points listed |
| 6 | IO Bus | IO bus bindings | Every binding to or from an IO point kept and pointing at the same source |
| 7 | Alarms | Count and configuration | Every alarm present; every setting compared; disabled alarms listed |
| 8 | Program | Programs and bindings | Function block files byte for byte, script code line by line (including b3 controller scripts), every program binding |
| 9 | Program | Simulate programs | Reported as **Site test**: it cannot be proven from a backup |
| 10 | Internal Variables | Type and folder structure | Every variable present at the same path with the same type |
| 11 | Internal Variables | Properly bound | Bindings kept, none unresolved, newly forced values, variables without any binding |
| 12 | Trend Log | Count and configuration | Trend logs and charts present, settings compared, disabled logs listed |
| 13–17 | Modbus | Interface, IP/port, registers/bitmask/gain/unit, device IDs, bindings | Property and binding comparison of Modbus objects; **N/A** when the server has no Modbus |
| 18 | Others | Binding diagnostics | Lost bindings, bindings to objects that do not exist, references to other servers when the server left its Enterprise Server |

Additional checks (graphics, BACnet interface, entered setpoints, engineering added after the upgrade) are listed under the check list.

### Severities

| Severity | Meaning |
|---|---|
| **Critical** | Lost in the upgrade: object, program, binding or user account missing |
| **High** | Configuration value, program code or binding source differs, or a value is newly forced, overridden or switched off |
| **Medium** | Entered value, description, type or binding update setting differs |
| **Low** | Minor, pre-existing, or a value a program calculates at runtime |
| **Info** | Expected: new property in the new version, live value written by a binding, hardware identity, timestamps |

The result says whether everything is still there: **ALL AVAILABLE, NO OPEN ITEMS** (PASS), **ALL AVAILABLE, n ITEMS TO CHECK** (REVIEW) or **ITEMS MISSING** (FAIL).

## Binding Studio

Works on EBO WorkStation XML exports (ObjectSet) of one server: the **Application** export, every **Modbus** export (TCP client, RTU master, local/slave), and objects exported alone (one graphic, one program folder). Use **Special** exports: they keep existing references. A **server backup** (`.xbk`, or the `.zip` holding it) can be added as the whole server, read-only: it validates every binding of the server and gives the context for the exports you bind.

Step-by-step instructions for every workflow and folder layout: [`context/tools/binding-studio-workflow.md`](context/tools/binding-studio-workflow.md).

1. **Project & inventory**: add the exports; see objects, references and types per file and the existing graph findings. Each export's **location** (the folder it was exported from) is inferred and can be corrected; an object exported alone replaces its copy in the larger export, so its bindings are written into its own file.
2. **Binding rules**: find evidence-ranked suggestions (each one test-planned on your exports) or write rules: workflow, in four sections: **into internal variables** (Modbus read, device status, IO input, program output, any point), **out to field devices** (Modbus local, Modbus command, IO output), **used by the application** (alarm, trend log, program input, graphic) and **copy** (bindings from a reference graphic or program onto its replacement, slot by slot; or **replicate a unit**: another FCU, fan or zone takes the template unit's bindings with its equipment tag swapped); source and destination container, exact / normalized / similar matching, required prefix/suffix, explicit name map, DeltaFilter / Retransmit / TransferRate. Load and save mapping files (3.0 and 4.0 formats). **Generate units from a template**: from one bound unit exported alone, new units as XML files ready to import, with the tag swapped in names and references.
3. **Review & export**: every destination gets a decision with how it matched (exact, normalized, without equipment words, last part of the name, similar, your choice) (proposed, already bound, occupied, unmatched, ambiguous, upstream missing, unsupported role, cycle). For ambiguous rows, open the row and **Use this source** on one of the candidates; the choice is kept in the rule and the mapping file. Select proposals, **Validate selection** (writes the references into copies, audits the XML and shows the diff), acknowledge warnings, **Export package** (ZIP with the bound XML, manifest, diff and import notes).
4. **Validate all bindings**: 29 rules over every reference (including deleted targets and units that differ from their siblings or read another unit's object) (graph, references, Modbus wiring and register configuration, internal variables, programs, graphics, alarms, trend logs), coverage of graphic and program members, CSV download.

Guarantees: inputs are never changed; existing references are never overwritten, removed or moved; only the selected references are added, and removing them must give back the original document exactly; unknown types are never written. Test the package in a WorkStation/PCT copy before deployment.

## Use it

### Hosted

Open the hosted page, choose the *before* and *after* backups, click **Validate upgrade**, review the check list, then **Download Excel report**.

### On your own PC (offline)

ES modules and WebAssembly don't run from `file://`, so serve the folder with the included server (Node 20 or later):

```powershell
npm start
```

Then open <http://localhost:8080>.

### Command line

```powershell
npm install
node scripts/cli.mjs before.xbk after.xbk report.xlsx
```

Options: `--no-system`, `--no-variables`, `--server-settings` (also compare network settings and the Enterprise Server path), `--issues-only`. Warnings about the pair (different servers, wrong way round, no upgrade between them) go to stderr.

| Exit code | Meaning |
|---|---|
| `0` | Validated: PASS or REVIEW |
| `1` | Validated: FAIL |
| `2` | Not validated: wrong arguments, unreadable backup, or the same backup given twice |

## Development

```powershell
npm install        # dev tools and the libraries used by the CLI and tests
npm run check      # lint + format check + tests (the same as CI)
npm start          # local server on http://localhost:8080
npm run vendor     # refresh vendor/ after upgrading sql.js, JSZip or ExcelJS
```

| Path | Purpose |
|---|---|
| `index.html` | App shell (header, tool band, footer) |
| `src/shell/` | Router and the tool registry (`registry.js`) |
| `src/core/` | Shared by every tool: `.xbk` reading, the object model, Excel styling, DOM helpers, icons |
| `src/tools/upgrade-validator/` | Upgrade Validator: comparison, check list, points roll-up, report, screen |
| `src/tools/binding-studio/` | Binding Studio: export reader, planner, suggestions, audit, patcher, package, screen |
| `src/tools/program-tester/` | Program Tester: program reader, block and script simulators, drawing, explanation, screen |
| `src/tools/script-to-fbd/` | Script to Function Block: script reader, conversion, layout, checks, files, screen |
| `assets/css/` | Design tokens, base styles, shared components, shell, one stylesheet per tool |
| `assets/brand/` | Logo and icons |
| `scripts/` | CLI, local server, Node wiring, vendoring |
| `test/` | Tests on synthetic backups generated in code (**no real backups are committed**) |
| `context/` | Project context for engineers and AI assistants: overview, architecture, UI, standards, workflow, progress, per-tool files, specs |
| `CLAUDE.md` | Entry point to the context files |

See [context/architecture.md](context/architecture.md), [context/adding-a-tool.md](context/adding-a-tool.md) and [context/ui-context.md](context/ui-context.md).

**Never commit real backups or reports.** They contain site names, user accounts and encrypted credentials. `.gitignore` excludes `*.xbk`, `*.db`, `*.xlsx`, `reports/` and `.local-test/`.

## Hosting

The site is static files: `index.html`, `assets/`, `src/`, `vendor/`. There is no build step. Any static host works (GitHub Pages, IIS, nginx, an intranet web server). Serve `.wasm` as `application/wasm`.

## Limitations

- Compares what is stored in the backups. Live values are not read from the controller, so runtime values differ between backups taken at different times; values written by a binding are reported as live values.
- Program behaviour (check list item 9) must be tested on site.
- Objects on other servers cannot be checked from a single-server backup; they are listed as external references.
- Checked against SmartStruxure 1.9 and EBO 7.1 backups of AS-P / AS-P-3 servers.
- Trend and event history databases are not compared.
- Program Tester: plain logic gives the same values as eight real servers had saved. All Function Block blocks except `OPT` are supported and give the same values as the simulation of the Menta editor; `II`, `PI`, `TSCHI` and `ERROR` are inputs that you set. Script timing follows the manual and is not yet compared with a live server; such outputs say so. On the bench it tests one program at a time, starting as after a restart. Test all covers what the program's own logic can reach from its inputs and settings; it cannot know the intended sequence of operation: the Expected column of the test sheet must be checked by the engineer
- Script to Function Block: the files are not loaded in the Function Block Editor (a browser cannot start it), so File > Save in the editor is the last check. A PIDA block follows the script's PID closely, not exactly. A few rules of the controller are not proven and are listed in every report. Test each converted program before it controls anything.
- Binding Studio is verified offline on 7.1.1.132 and 7.1.2.171 exports and backups; a package, and a generated unit, must still be imported into a test WorkStation/PCT before deployment.

## Disclaimer

Independent engineering tools. Not affiliated with or endorsed by Schneider Electric. SmartStruxure, EcoStruxure and Building Operation are trademarks of their respective owner. Always confirm results on the live system before signing off an upgrade.

## License

MIT. See [LICENSE](LICENSE). Bundled libraries in `vendor/` keep their own licenses (sql.js, JSZip and ExcelJS, all MIT).
