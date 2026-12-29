# Build Plan

Units in build order. Each has a spec in this folder; implement only against its spec. Status is tracked in `../progress-tracker.md`.

| # | Unit | Builds | Depends on | Status |
|---|---|---|---|---|
| 01 | Upgrade Validator 1.0 | `.xbk` comparison engine, browser UI, Excel report, CLI | — | Done (v1.0.0) |
| 02 | Platform shell + Upgrade Validator 2.0 | Multi-tool shell and registry, design system, 18-item check list, per-point roll-up, CI | 01 | Done (v2.0.0) |
| 03 | Context system | `CLAUDE.md`, six context files, build plan, specs | 02 | Done |
| 04 | Safe XML core | `src/core/xml.js`: strict scanner, tree, byte-exact offsets, limits; `src/core/hash.js` | 03 | Done |
| 05 | Binding Studio engine | Port of the 4.0 engine to JS (domain, reader, matching, planner, suggest, audit, patcher, service) + bug fixes + tests incl. site acceptance | 04 | Done |
| 06 | Binding Studio screen | Tool registration, four steps (Project, Rules, Review & export, Validate all), CSV/ZIP/mapping downloads | 05 | Done |
| 07 | Binding Studio: all bindings | Export location + shadowing, scenario table (IO, alarms, trends, programs, graphics), similar-name matching, candidate picker | 06 | Done |
| 08 | Binding Studio: hub and copy | Internal variables as the hub (program outputs, any point), copy bindings from a reference object, ordered overlapping rules, workflow sections | 07 | Done |
| 09 | Backend foundation | API service, database, migrations, secrets management, audit log; static tools keep working without it | needs hosting decision | Later (not started) |
| 10 | Authentication and roles | Sign-in (enterprise SSO), `admin` / `engineer` roles, role-gated registry, sessions | 09 | Later (not started) |
| 11 | AI integration layer | Provider-agnostic model gateway (cloud APIs + local models), tool calling against tool engines, guardrails, agent harness, evals, key management server-side | 09, 10 | Later (not started) |
| 12 | Binding Studio: backups and equipment | Server backup (`.xbk`) as read-only project, Modbus analog command, equipment tag, replicate a unit's bindings to its siblings, generate units from a template export, sibling/deleted-object validation | 08 (not 09–11) | Done |
| 13 | Binding Studio: reference system and full coverage | Bind a new system like a bound reference system (other server, renamed units), Bind automatically, program task, graphic links, trend suffixes, Reliability slots, IO outputs read back | 12 | Done |
| 14 | Upgrade Validator: detection fixes | Re-pointed and disabled bindings reach the check list, safety-net item A5, pairing checks in the engine (same backup refused, swapped/different servers warned in screen, CLI, Excel), planted-fault and broken-file tests, real-site tests | 02 | Done |
| 15 | Upgrade Validator: Windows app (separate private repo `BMS-Upgrade-Validator-Desktop`) | Installable offline `.exe` (.NET 8 WPF + WebView2 hosting the same web files), `?tools=` filter, Save dialog, `.xbk` association, locked down, signed MSI + portable zip, Windows CI job; optional CLI exe | 14 | Done as one self-contained `.exe`, no installer (see "As built" in the spec); not yet tried on a second computer |
| 17 | Upgrade Validator: server settings option | "Compare server settings" off by default; gaps found on six more real upgrades fixed (Modbus device type, script functions, forced IO) | 14 | Done |
| 18 | Upgrade Validator: clear result | Plain result message, one-page Summary, traceability, remaining audit gaps (switched off, overridden, BACnet values, update settings, accounts, time zone) | 17 | Done |
| 19 | Program Tester | Function Block and Script programs of a backup run offline: force, time, live diagram, explanation (`19-program-tester.md`) | 02 | Built 2026-12-17; memory, timer and PID blocks match the Menta editor; script timing still to be compared with a live server |
| 20 | Program Tester: Test all | Every program tested automatically: goals, cases, faulty copies, findings, before / after, test sheet PASS / FAIL, Excel report, command line (`20-program-tester-auto.md`) | 19 | Built 2026-12-22, branch `program-tester-auto`, not committed |
| 21 | Script to Function Block | The S2FB converter as a BMS Tools tool: same files as the desktop converter 1.3.0, self-tested in the Program Tester's simulators, zip download (`21-script-to-fbd.md`) | 19, 20 | Built 2026-12-23, not committed |
| 22 | Function blocks from a picture and other sources | What can be read from `.aut`, XML, backups, editor screenshots, PDFs and photos, measured; approaches (`22-diagram-from-picture.md`) | 21 | Steps A and B (screenshots of the Menta editor) built 2026-12-23. Photos, PDFs and drawings: as a list (unit 23) |
| 23 | Every block of the Menta editor, and programs from a drawing | Only blocks the editor of EBO has: list, real use, steps (`23-menta-blocks.md`) | 19, 21, 22 | Steps 1 to 3 built 2026-12-23, not committed; only OPT is left out |
| 24 | Upgrade Validator: audit | Ten faults that passed unseen are now named in the check list (`24-upgrade-validator-audit.md`) | 14, 18 | Published 2026-12-29 in 2.10.0 |
| 16 | Binding Studio: validation modes and export clarity | Check an existing system / bind / verify after binding against the package manifest; export guidance on screen; export test matrix (see `../working-with-claude.md` → Waiting) | 13 | Requested, spec not written |

Scaling requirements for units 09–11 are recorded in `../architecture.md` ("Scaling plan") and must be designed in before those units start.

Ordering rules applied: dependencies first (the engine needs the XML core; the screen needs the engine); engine before screen; each unit ends with a verifiable result (tests or a working screen).
