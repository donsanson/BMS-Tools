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

## In Progress

- None.

## Next Up

- **Program Tester (unit 19), built 2026-12-17:** first version with screen. Memory, timer and PID blocks compared with the Menta editor's simulation and corrected (spec 19). Next: compare scripts with a live server; then test sheets with PASS / FAIL, Excel report and before / after comparison. Open: who writes the expected results; is a spare server or controller available.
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
