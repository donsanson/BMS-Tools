# Progress Tracker

Update this file after every meaningful implementation change.

## Current Phase

- Binding Studio covers every binding workflow, server backups, equipment units (replicate, generate) and binding a new system like a bound reference system, with one-click **Bind automatically** (units 04–08, 12 and 13 done). Platform v2.7.0 (units 14 and 17: Upgrade Validator detection fixes, server settings as an option).

## Current Goal

- Binding Studio for whole servers built from repeated equipment: backup as the project, bind one unit, replicate or generate the others.

## Completed

- Unit 01 — Upgrade Validator 1.0 (2026-12-02): `.xbk` comparison, Excel report, CLI, hosted on GitHub Pages.
- Unit 02 — Platform shell + Upgrade Validator 2.0 (2026-12-03): registry/router, design system (green #169E49 / white, wizard logo), 18-item check list, per-point roll-up, ESLint/Prettier/CI/Dependabot. Verified on two real upgrade projects (matches manual review).
- Unit 03 — Context system (2026-12-03): `CLAUDE.md`, six context files, build plan, specs 04–06; `docs/` merged into `context/`.

- Unit 04 — Safe XML core (2026-12-03): `src/core/xml.js` (strict scanner with offsets, DTD/entity refusal, limits, signature), `src/core/hash.js`. 5 tests. Parses a 15 MB real export in ~0.2 s.
- Unit 05 — Binding Studio engine (2026-12-03): `src/tools/binding-studio/{domain,matching,reader,planner,suggest,audit,patcher,service}.js`. 25 engine tests (4.0 + 3.0 regression + 3 bug fixes) and 10 site tests on two real projects' exports all pass with the 4.0 numbers.

- Unit 06 — Binding Studio screen (2026-12-03): registered at `#/tools/binding-studio`; four steps (project, rules, review & export, validate all) in the platform design; state contract tests; verified in the browser on site B exports (724 objects / 496 refs, 4 suggestions, 190 already bound + 2 proposed, diff with exactly 2 changed lines, export gated by validation + acknowledgement, audit with the sibling-register finding, no horizontal scroll at 375 px, no console errors). Upgrade Validator re-checked unchanged.
- Context efficiency (2026-12-03): `CLAUDE.md` start-here page, `context/tools/<id>.md` per tool, `context/local.md` (git-ignored) for site data and machine paths, registry contract test (`test/registry.test.mjs`).

- Unit 07 — Binding Studio: all application bindings (2026-12-03): export location (inferred, editable) and shadowing, so a graphic exported alone loads next to the Application export; scenario table `scenarios.js` (IO → IV, IV → IO output, alarms, trend logs, program inputs, graphics); similar-name matching with tiers, tag and equipment guards; candidate picker that writes an explicit full-path choice into the rule; Match column. 68 tests (8 new unit tests, 2 new site tests). Measured on SITE_C: graphic 61/61 correct, 0 wrong; Application rebuild graphics 105/105, trends 25/26, alarms 37/43, programs 41/43. Browser-checked on the real files (location inference, shadowing notice, 61 proposed, choosing a candidate → "Your choice", wrong location refused with the file kept, no overflow at 375 px, no console errors).

- Unit 08 — Binding Studio: hub and copy (2026-12-03): workflows grouped in four sections (into internal variables, out to field devices, used by the application, copy); new program output → variable, any point → variable, copy bindings from a reference, alarm state → program input; leading-zero tier; element tier for copies; ordered overlap for application rules; `/path#Property` choices; copy and program-output suggestions; location inference in passes; fix: relative references could climb above the server. Screen texts no longer say Modbus only. 77 tests (8 new unit, 1 new site). Real case: old → new heat exchanger graphic, 5 bindings written and validated (`new heat_bound.xml` next to the inputs), browser-checked (suggestion, Add all with overlapping rules, export gate "5 additions validated", no overflow at 375 px, no console errors).

- Unit 12 — Binding Studio: backups and equipment (2026-12-09): `backup.js` (`.xbk` or the `.zip` holding it → read-only whole-server Document; `/System` bindings left out; deleted/invalid bindings kept as findings), `equipment.js` (tag derivation and forms), `replicate_equipment` workflow (counterpart by name for moved objects, links between units, shared objects, copied-folder detection), `generate.js` (new unit exports from a template, audited; candidate units by evidence), Modbus AnalogOutput commands, 4 validation rules (deleted target, invalid, differs from siblings, reads another unit), suggestions for gateway unit folders, normalized names and replicate; "export needed" status; workflow guide `context/tools/binding-studio-workflow.md`. 91 tests (11 unit-12 tests, 3 site tests). Real backup SITE_E: replicate rebuilds 64/64 bindings per fan unit, finds a fan's 5 missing trend logs, zones reading the first zone's program, a zone graphic reading another zone (details in `context/local.md`). Browser-checked on the real backup (validation, suggestions, export needed, Generate panel, 375 px).
- Unit 13 — Binding Studio: reference system and full coverage (2026-12-09): reference files (read-only second project) and the `from_reference` workflow (unit tag swapped, several units at once with `unit_map`, slot names kept when not renamed), reference suggestions (units by nearest name, then the rest), new workflows `program_task` and `graphic_links`, trend-log suffixes, `X.OutOfService`/`X.Reliability` slots, sensor-fault alarms, analog IO outputs as sources; **Bind automatically** (suggest, add all, preview, select every proposal); guide section A. 101 tests (9 unit-13 tests, 1 site test). SITE_E simulated similar system: 99.3 % reproduced with a full reference, 98.7 % with one unit per group; without a reference 497 (was 382).
- Unit 14 — Upgrade Validator: detection fixes (2026-12-17): re-pointed and disabled bindings reach item 18, safety-net item A5, `pair.js` (same backup refused; wrong pairs warn in screen, CLI, Excel), CLI exit code 2. Tests first: 25 new unit tests, 2 site tests with 14 planted faults each. Real sites unchanged. Not committed yet.
- Unit 15 — Upgrade Validator as a Windows app (2026-12-17): one self-contained `.exe` (.NET 10 WPF + WebView2) in the separate desktop repo, Upgrade Validator only. Here: `visibleTools` (`?tools=`), file hand-off in `view.js`, `openBackup` opens a zip holding one `.xbk`. Same check list as the engine on both real sites. Not committed yet.
- Unit 18 — Upgrade Validator: clear result (2026-12-17, v2.8.0): plain result message and availability table (`outcome.js`), one-page Summary with traceability, what to do per open item, PASS only without NOK items, remaining audit gaps closed. Expected check lists of the eight real sites unchanged.

- Unit 20 — Program Tester: Test all (2026-12-22, branch `program-tester-auto`, not committed): goals, candidates, cases, search with faulty copies, findings, plain-words behaviour, before / after, test sheet, Excel report, `scripts/test-programs.mjs`, Test all panel with Replay. 128 unit tests; on the 8 real pairs every program is Same before / after and the Test sheet gives PASS on every row; 303 of 306 faulty copies caught; planted errors: 302 of the 304 unit-19 kinds found, 50 of 59 of an independent kind (a number in a comparison +1). Final review by a fresh reviewer: 8 important items fixed or ruled, minors listed in the chat. Then scripts gained arrays, For … Next, clock words (Second … Year) and Wait, and diagrams the Op!! block: on a further real backup 89 of 89 programs are testable (was 20 of 89), 87 reach every goal, all faulty copies caught; script functions name their callers; 141 unit tests. Then (same day): a verdict per program (Fail / Check / Not tested / Pass / In callers) and an overall PASS / CHECK / FAIL (screen, Summary sheet, CLI exit code); program errors (division by zero, index outside a list …) are Fail; faulty copies for scripts with cases made to catch them; every input swept over all its values and also below zero and far above (a problem only there is Check); values tried listed per input; findings show their case with Replay; What it does in plain words with an In short line; Logic and Coverage sheets. Review by a fresh reviewer: 5 verdict bugs fixed test-first. Proof on 5 further real backups: comparing a backup with itself gives no Fail; of one planted error per program, every one that changes an output fails (the rest are one averaging line whose change alters nothing, or a line the tester cannot run, which shows Check); `npm run check` 425 of 425 tests. Then: Function Block programs in plain words (what sets each output, goals, timing; checked on every diagram program of the real backups) and Test all in a background worker (the page answers during a long program: longest freeze 63 ms, was about a minute; same result); `npm run check` 430 of 430 tests. Then (branch `program-tester-confidence`): the simulator checked against independent sources — script logic against the S2FB converter's diagrams (22 of 26 real convertible scripts equal for 3,000 cycles, the 4 others explained by the converter; 5 made-up scripts kept as a test), Function Block outputs against saved controller values (179 + 18, 0 wrong); a fresh review. Fixed: Public variables reset every cycle, Boolean holds 0 / 1, no write-back into Inputs, Else If after Else refused, MOD of negative / non-whole numbers a Check. Script outputs cannot be proven against a backup (point values saved at other moments): counted, not asserted. "How sure" section in the tool notes.

- Unit 21 — Script to Function Block (2026-12-23, branch `script-to-fbd`, not committed): the desktop S2FB converter ported to JavaScript, same blocks, formulas and connections as the desktop converter on 18 made-up conversions; independent check in the Program Tester's simulators (17 made-up and 31 real programs equal for 3,000 cycles); screen, zip, worker. The Program Tester reads `Select Case` and `Turn <name> On` since then. A fresh review found four ways a wrong diagram could pass and nine smaller faults; all fixed test-first, and wires no longer lie on each other. The differences from the desktop converter are in `context/tools/script-to-fbd.md`.
- Unit 23, step 1 — Blocks of the Menta editor and readable diagrams (2026-12-23, branch `script-to-fbd`, not committed): macros, named constants, XOR, PULSE, HYST, PIDP and all operators, equal to the editor's simulation; 177 of 180 real programs run (85 before). The converter draws like the engineers' own diagrams: sections, inputs beside their block, median 0.11 crossings per wire (0.6 before), no wire over a block.
- Unit 23, step 3 — The other blocks of the Menta editor (2026-12-23, same branch, not committed): all except OPT, simulated as the editor does (values in `test/fixtures/menta-editor`), explained, drawn, tested and allowed in lists. Measured rules and what is not proven: `specs/23-menta-blocks.md`, "Step 3: result".
- Unit 23, step 2 — Programs from a drawing (2026-12-23, same branch, not committed): a text list of blocks and wires becomes a checked `.aut` with picture and report; the Program Tester opens `.aut` files; both fan sheets rebuilt from lists behave the same as the programs made by hand; every block type opened in the editor, and all but the clocks calculated the same there. Step 3 (the other blocks) waits for the user.

- Unit 22, step B — Screenshots of the Menta editor (2026-12-23): plain scripts, no AI. Every block type, letter and wire read from pixels; what is not certain is asked in a window next to the picture, and the result is a list as in unit 23. Compared with their `.aut`: 22 made-up diagrams, no silent difference. Left: try it on a second computer.
- Unit 24 — Upgrade Validator: audit (2026-12-29): ten kinds of fault passed unseen (added binding, long numbers, dates, entered program inputs, new switches, changed forces, access rights, empty content, other defaults, server names with an underscore); each has a test with its harmless twin. The open items of nine real upgrades did not change.

## In Progress

- None.

## Next Up

- **Function blocks from a picture (unit 22), asked 2026-12-23:** approach 1 chosen. Step A (exact files: `.aut`, exports, backups) and step B (screenshots of the Menta editor) are built. Photos, PDFs and drawings stay out: write a list (unit 23).
- **Program Tester (unit 19), built 2026-12-17:** first version with screen. Memory, timer and PID blocks compared with the Menta editor's simulation and corrected (spec 19). Unit 20 (Test all) built 2026-12-22. Next: commit unit 20 when the user asks; compare scripts with a live server. Open: who checks the Expected column of the test sheets; is a spare server or controller available.
- **Upgrade Validator, requested 2026-12-17:** units 14, 15, 17 and 18 are built. Possible next: batch mode for several pairs, trend history, comments per item. Left: commit both repos, try the `.exe` on a second computer, GitHub repo and CI for the app, a signing certificate.
- **Requested 2026-12-16 (Binding Studio unit 16, not started):** validation as separate options by use case (check an existing system / final validation after binding: verify a re-export or backup against the package manifest), clear selection of the bindings wanted, export of the bound XML made unambiguous on screen and verified per scenario. What exists and the gaps: `context/working-with-claude.md` → "Waiting".
- Site test: import a Binding Studio package produced by the web version into a WorkStation/PCT copy (offline checks pass; live import not yet verified), including one with graphic and alarm bindings, and one **generated unit** (unit 12).
- SITE_E follow-up for the engineer: write the FCU reads/commands from exports, and fix the defects the validation found (list in `context/local.md`).
- Binding Studio, possible next: external sources on other servers (graphic slots that point at other controllers), Link objects.
- Decide the next tool (candidates in `context/local.md`), or start the backend foundation (unit 09) when ready.

## Later (scaling, recorded 2026-12-03)

- Units 09–11 in the build plan: backend + database, enterprise auth (admin/engineer), AI integration layer (multi-provider + local models, tool calling, guardrails, agent harness, server-side API keys). Requirements are in `architecture.md` → "Scaling plan". Rule for every change until then: adding or upgrading anything must not break existing tools (each tool's tests gate CI).

## Open Questions

- Backend/auth (units 09–10): hosting choice and identity provider for the admin and engineer roles? GitHub Pages cannot enforce access; a server or an identity-aware host is needed.
- AI (unit 11): which providers and local runtime to support first, and which tasks the AI may perform?
- `script2fbd` / `S2FB_TOOL_CONTEXT.md` exists in the BMS Tools folder: is it a future platform tool? Its script rules are used by the Program Tester since 2026-12-17.
- Binding Studio has been verified offline only; WorkStation import of a package from the web version still needs a site test.

## Architecture Decisions

- 2026-12-02 — Client-side only, static hosting: project files never leave the browser (privacy, no server to run).
- 2026-12-03 — Multi-tool shell with a registry; tools are isolated folders that import only `src/core/`.
- 2026-12-03 — Binding Studio engine ported from Python to browser JavaScript instead of hosting the 4.0 FastAPI backend: keeps the "files never leave the browser" invariant and static hosting. The HMAC token becomes an in-memory fingerprint of (files, rules, selection).
- 2026-12-03 — Own strict XML scanner (`src/core/xml.js`) instead of `DOMParser`: needs byte-exact offsets for patching, must refuse DTD/entities, and must run in Node tests.
- 2026-12-03 — Identity reaches tools only through the `shell` argument so auth can be added later without changing tools.
- 2026-12-09 — A server backup is a read-only project input for Binding Studio; writes go only into XML exports (shadowing decides the owner).
- 2026-12-09 — New equipment units are generated as new files from a template export instead of re-pointing copy-pasted folders: existing references are still never changed.
- 2026-12-17 — Upgrade Validator grading (user): a re-pointed binding stays High (REVIEW, not FAIL); a changed description stays Medium (item NOK).

## Session Notes

- Real test data (not in git) and machine paths: `context/local.md` (git-ignored). Browser copies go in `.local-test/`.
- Repo stays public, website on GitHub Pages (user decision 2026-12-17, after it was off for a short time): https://donsanson.github.io/BMS-Tools/. Every push to `main` updates it.
