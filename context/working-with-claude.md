# Working on BMS Tools with Claude — handoff for a new chat

Everything a new chat needs besides `CLAUDE.md` and the other context files: how to start, which skills to use, the working rules and gotchas learned so far, which chats did what, and what is waiting. Machine paths and real site data are in `context/local.md` (git-ignored).

## Start a new chat

1. Open the chat on the **repo folder** (the one holding `CLAUDE.md`), so `CLAUDE.md` loads automatically. If you open it on another folder, point it at `CLAUDE.md` first.
2. First message (copy, then add your request):

   > Read `CLAUDE.md`, `context/local.md`, `context/progress-tracker.md`, `context/working-with-claude.md` and, for Binding Studio, `context/tools/binding-studio.md` and `context/tools/binding-studio-workflow.md`. Use the karpathy-guidelines skill for code and the impeccable skill for UI. Follow the spec-per-unit method. Then: …

   For the **Upgrade Validator** (detection fixes, then the Windows `.exe`):

   > Read `CLAUDE.md`, `context/local.md`, `context/progress-tracker.md`, `context/working-with-claude.md`, `context/tools/upgrade-validator.md`, `context/architecture.md`, `context/specs/14-upgrade-validator-detection.md` and `context/specs/15-upgrade-validator-desktop.md`. Use the karpathy-guidelines skill for code and the impeccable skill for UI. Follow the spec-per-unit method. Start with unit 14: ask me decisions D1–D2 from its spec, then build it, test it on the real backups in `local.md`, and update the docs. Then unit 15 the same way (decisions D1–D5 first). Unit 15 is built in the separate desktop folder `C:\dev\BMS-Upgrade-Validator-Desktop` (own private repo, outside OneDrive, its own `CLAUDE.md`): open that chat on the desktop folder and add this repo as a second folder.

3. Check `git status` first: another chat may have left uncommitted work. Never overwrite or revert it; build on it.
4. Browser preview: `npm start` (port 8080), or the preview launcher `bms-tools` (its `launch.json` lives in the chat's folder under `.claude/`; location in `context/local.md`).

## Skills

| Skill | Where | Use |
|---|---|---|
| `karpathy-guidelines` | user skill (every chat) | All code: think before coding, simplicity first, surgical changes, verifiable goals |
| `impeccable` | user skill (every chat) | All UI: design, critique, polish. **Do not run its launcher binary** (it downloads and runs a binary); read the skill and apply it by hand |
| Six-file context method | templates folder next to the repo (`README.md` + `templates/`, path in `local.md`) | `CLAUDE.md` + `context/` files, one spec per unit (`context/specs/NN-*.md`), build plan, progress tracker |
| Built-in `run` / browser pane | Claude Code | Start the server and check screens in the browser (mobile 375 px, console errors) |
| Built-in `code-review`, `simplify` | Claude Code | Optional review of a unit's diff before committing |

Other skills exist on the machine (e.g. EBO 3D graphics conversion) but belong to other projects.

## The method, step by step

1. Read the tracker and the tool's context file; find or write the unit's spec (`context/specs/NN-name.md`: goal, evidence from real files, design, "verify when done" checklist). Add the unit to `00-build-plan.md`.
2. Measure on real files first (scripts in the chat's scratchpad, never in the repo): what bindings exist, what the engineer did, what the tool would propose.
3. Implement surgically; keep every scenario as data (`scenarios.js`) where possible.
4. Tests: unit tests with synthetic exports (`test/binding-fixture.mjs`), site tests on real files that **skip when absent** (labels SITE_A…; names and expected numbers only in `local.md`).
5. `npm run check` green; browser check of every changed screen (desktop + 375 px, no console errors).
6. Docs in the same change: tool context, spec checkboxes, build plan status, tracker (completed + decisions), README, CHANGELOG, version (`package.json` and `APP_VERSION` in `src/shell/main.js`).
7. Commit (message ends with the `Co-Authored-By` line the chat is given) and push only when the user wants it.

## Rules that are easy to miss

- **Public repo.** Never commit backups, exports, reports, site names, point tags, server names or machine paths. Use site labels and made-up examples (`AHU-01`, `TT-101`, `P-02`); real data goes in `context/local.md`. Scan the diff for real tags before committing.
- **The user's email and personal details** never go into commits, docs or outside requests.
- **Binding safety invariants** (Binding Studio): inputs are never modified; an existing reference is never overwritten, moved or removed; only selected and validated references are written; unknown types are never written; export only after validation of the exact selection. `patcher.js` changes only with its tests.
- **Never break a tool**: each tool's tests gate CI; `test/registry.test.mjs` is the platform contract. Every new workflow needs a label and a place in `WORKFLOW_SECTIONS` (contract test).
- **No build step, no CDN**: ES modules, vendored libraries (`vendor/`, refresh with `npm run vendor`), CSP `default-src 'self'`.
- **Windows + shell gotcha**: heredocs and `sed` in the Bash tool can drop backslashes (`/\d/` becomes `/d/`) and choke on apostrophes. For code with regexes or quotes, write a script file with the Write tool and run it with `node`, or use the Edit tool. Re-grep regexes after scripted edits.
- **Prettier may reformat** files between edits: re-read a file before an exact-text replacement.
- **Browser tests with real files**: copy them into `.local-test/<site>/` (git-ignored, served by the dev server), then in the page fetch them and dispatch a `drop` event with a `DataTransfer` on `[data-drop]` (snippet in `local.md`).
- Site test fixtures: `BS_FIXTURES` (default `~/Downloads`), SITE_D uses `.local-test/site-d` (`BS_FIXTURES_D`).

## Chats so far (the repo is the shared memory)

| Chat | Units | State |
|---|---|---|
| "Upgrade Validator / platform" chat (the first one) | 01–08: Upgrade Validator 1.0/2.0, platform shell, context system, safe XML core, Binding Studio engine + screen, all application bindings (2.2.0), hub + copy (2.3.0) | committed and pushed up to 2.3.0 |
| "Upgrade Validator / platform" chat, later (2026-12-16/17) | handoff docs, explainer page, broken-input and planted-fault tests of both tools on real files, specs 14 and 15 | committed; probe scripts stay in `.local-test/` (see `local.md`) |
| "BMS Modbus binding studio integration" | 12–13: server backups, equipment replicate/generate, reference system, Bind automatically (2.4.0, 2.5.0), `system-design.md`, `tools/binding-studio-workflow.md` | committed with the handoff docs on 2026-12-16 (2.5.0); real SITE_E tags moved out of the tests into `.local-test/site-codes.json` |

Units 09–11 (backend, auth, AI) are planned, not started. Units 14–15 (Upgrade Validator detection fixes and Windows app) have specs and are next; unit 16 (Binding Studio validation modes) is requested.

## Testing with broken and wrong inputs (how it was done, 2026-12-16)

- Engines are pure, so faults can be planted in Node without the screen: copy a real backup, edit its `Configuration/configuration.db` with sql.js (`env.SQL` from `scripts/node-env.mjs`), re-zip with JSZip, run `compareSnapshots` + `buildChecklist`, compare with the unmodified baseline.
- Pick targets from the snapshot tree (`loadSnapshot(...).objects`, `byId`), **not** straight from `ObjectInstance`: most rows there are type-library templates outside the server tree (one site: 21,135 rows, 1,086 real objects), and changing them shows nothing.
- Values written by a binding or read from IO are live and graded Info/Low by design: plant setpoint changes on **unbound** value points.
- Binding Studio: the 29 rules are `audit(project)` (step 4); `project.validate()` is only the narrow pre-export graph check.

## Waiting: Binding Studio unit 16 (requested 2026-12-16, spec not written)

The user's request, summarised: internal variables to graphics as a first-class case; explain the workflow options; on the output side, a clear way to select the bindings wanted and to validate them; **validation as separate options by use case** — (a) check a pre-existing system, (b) final validation after binding; resolve the confusion at the **export of the bound XML** and verify the export is correct in every scenario, documenting where it works and where it does not.

What already exists (so the next unit builds on it, not beside it):
- Internal variables → graphics: `point_to_graphic` (variables are value points), `copy_bindings`, `from_reference`, `replicate_equipment`.
- Pre-existing system check: step 4 "Validate all bindings" (29 rules, CSV); a backup alone validates a whole server.
- Before-export validation: step 3 "Validate selection" (patch copies, audit, diff, fingerprint) → acknowledge → "Export package".
- Export: ZIP with `NN_<file>_bound.xml`, `manifest.json`, `changes.diff`, `IMPORT_NOTES.txt`; import steps in `binding-studio-workflow.md` §6.

Gaps to spec as unit 16 (`context/specs/16-binding-studio-validation-modes.md`):
- A visible choice of mode at the start (or in step 4): **Check an existing system** (audit only, no rules) vs **Bind** vs **Verify after binding**.
- **Verify after binding**: load the re-exported XML (or a new backup) plus the package `manifest.json`, confirm each written reference exists, resolves and reads the same source, and that nothing else changed; report what is missing.
- Export clarity on screen: which files changed and which to import, into which folder, in which order, and that unchanged files are not in the package; what each warning means.
- An export test matrix (Special vs Standard, qualified versions, objects only in a backup → "export needed", graphics exported alone, several exports with the same object, Modbus local) with a site test per row where data exists; WorkStation import of a package is still not verified live.
