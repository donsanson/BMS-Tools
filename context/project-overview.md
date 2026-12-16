# BMS Tools

## Overview

BMS Tools is a web platform of engineering tools for EcoStruxure Building Operation (EBO) and SmartStruxure (SBO) projects. Engineers open a tool in the browser, give it the files they already produce in WorkStation (server backups `.xbk`, XML exports), and get a verified, reviewable result (a validation report, a bound XML package). Every tool runs inside the browser tab: project files are never uploaded. Each tool is a separate module of the platform with its own route, screen and engine, sharing one shell, one design system and one core library.

## Goals

1. Each tool replaces a manual WorkStation task with a reviewed, repeatable result an engineer can sign off.
2. A new tool can be added without changing existing tools (one folder + one registry entry).
3. No project file leaves the engineer's computer.
4. Every result is explainable: each status or change shows the evidence behind it.
5. The platform can later add sign-in with two roles (admin, engineer) without restructuring the tools.

## Core User Flow

1. The engineer opens the platform and chooses a tool from the header or "All tools".
2. The engineer adds the input files (drag and drop or file picker).
3. The tool inspects the files and shows what it found (inventory, warnings).
4. The engineer reviews the result (check list, decisions, findings) and drills into evidence.
5. The engineer downloads the output (Excel report, bound XML package, CSV).
6. The engineer verifies the output on site / in WorkStation before signing off.

## Features

### Platform

- Shell: header with brand and tool navigation, green tool band, tool directory, 404 page.
- Tool registry: tools load on demand from `src/tools/<id>/`.
- Shared core: `.xbk` reader, object model, safe XML reader, Excel styling, DOM helpers, icons.
- Design system: tokens, shared components (`assets/css/`).

### Upgrade Validator (v2)

- Compare SBO and EBO `.xbk` backups: objects, properties, bindings, programs, graphics.
- Automatic 18-item Database Validation Check List with evidence.
- Per-point roll-up, Excel report with the check list as the first sheet.

### Binding Studio (v4, in progress)

- Read EBO XML exports (Application, Modbus TCP client, RTU master, local/slave) and server backups (`.xbk`, read-only, whole server).
- Bind Modbus points to internal variables in one reviewed step: evidence-ranked suggestions, rules (matching, prefix/suffix, name map, reference settings), decisions, selection.
- Write only the selected `<Reference>` elements into a copy of the export, audited byte for byte; download a ZIP package.
- Validate every binding in the exports or a whole server backup (29 rules: graph, references, Modbus wiring and registers, programs, graphics, alarms, trends, equipment units) with a CSV report.
- Equipment units: replicate one bound unit's bindings to its siblings (tag swapped), generate missing units from a template export.

### Later (not started)

- Sign-in with two roles: admin (manages users, sees activity) and engineer (uses tools).
- Activity log of exports (user, time, tool version, output hashes).

## Scope

### In Scope

- Static, client-side tools that read local files and produce downloadable results.
- Rules that are evidenced by real project exports and tests.

### Out of Scope

- Live connection to EBO servers or controllers; importing into WorkStation.
- Uploading or storing project files on a server.
- AI/heuristic changes that are not reviewable rules.
- Authentication and user management (planned later, see Goals 5).
- For Binding Studio: cross-server bindings, unit/scale inference, deleting or moving objects, replacing occupied bindings.

## Success Criteria

1. Each tool's test suite passes in CI (`npm run check`).
2. The Upgrade Validator check list matches a manual review on two real upgrade projects.
3. Binding Studio reproduces the 4.0 site results on two real projects' exports (suggestions, plan counts, rebuilt bindings, audit findings).
4. A bound package re-parses to the original references plus exactly the selected ones; removing them gives back the original document.
5. Adding a tool needs no change outside its folder, the registry, its stylesheet link and docs.
