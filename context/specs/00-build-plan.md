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

Scaling requirements for units 09–11 are recorded in `../architecture.md` ("Scaling plan") and must be designed in before those units start.

Ordering rules applied: dependencies first (the engine needs the XML core; the screen needs the engine); engine before screen; each unit ends with a verifiable result (tests or a working screen).
