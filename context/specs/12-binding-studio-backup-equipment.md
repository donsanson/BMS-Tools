# Unit 12: Binding Studio — server backups and equipment replication

## Goal

Let an engineer bind a whole server built from repeated equipment (FCUs, fans, lighting zones) without binding each unit by hand: read the server backup as the complete project, bind one unit as the template, then carry its bindings to every sibling unit with the equipment tag swapped — or generate the sibling units from the template. Validate the whole server from its backup, including units that differ from their siblings.

## Evidence (real backup, 2026-12-09)

One AS-P backup (`.xbk`, 7.1.2.171, 21,791 objects, 1,117 bindings; names in `context/local.md`, label SITE_E):

- **Equipment-first layout**: each unit is one folder holding its own graphic, programs, alarms, trend logs and internal variables (`/Application/<System>/<Unit>/{Graphics,Programs,Alarms,Trend Logs,Internal Variables}`), unlike SITE_A–D (function-first: `Internal Variables/Interface/<device>`).
- **Siblings differ only by the equipment tag**: 8 fan units and 8 lighting zones have the same bindings once the tag is swapped, in destinations and sources alike. One unit uses several tag forms (`<Floor>_Zone 1`, `<floor>-zone 1`, `Z1`). Shared sources stay shared (a program task). Zone graphics link to the *other* zones (`…Zone 2.Link`).
- **Units not yet built**: the Modbus gateway holds 17 FCU/AHU folders (one `TCPDevice` with a folder per unit: `<Gateway>/FCU-…/FCU-…_Sts`); only one FCU exists equipment-first in the application, 13 more have interface variables function-first, with names that differ from the Modbus points by separators only.
- **Analog Modbus commands**: speed and valve commands are `modbus.point.AnalogOutput` (unit 05 only knows BinaryOutput).
- **Defects a check should find**: one fan unit has 0/5 trend logs bound (siblings 5/5); 25 bindings point at deleted objects (`system.placeholder.Nonexist`, 24 outside `/System`), the database marks 24 bindings invalid (`ValidState=1`: the same ones).
- Backups store bindings as `BindingEntry` rows (subject id + property, target id + property); type slots are in `Property` (class 2 = graphic binding, 1 = object link, 6 = variable with `VRTVariableReference`); the server path is in `System/SystemServerNames`.

## Design

### 1. Server backup as input (read-only)
- `.xbk` is accepted next to XML exports (`backup.js`, on `src/core/xbk.js`). It becomes one Document covering the whole server: objects with plain values, bindings (relative reference text computed), type slots (same shape as `<Types>`), root = the server. Placeholder targets and invalid bindings are kept as findings, not as bindings.
- Shadowing (unit 07) already lets the deepest export own an object, so an XML export of a folder owns its objects and receives the written references; the backup supplies everything else (sources, siblings, validation context).
- A backup cannot be written. A proposal whose destination only exists in the backup is shown with status **export needed** (not selectable) and names the folder to export.
- Only one backup per workspace; its server must equal the exports' server.

### 2. Modbus analog command
`iv_to_output` also binds `server.point.AV` → `modbus.point.AnalogOutput`.

### 3. Equipment tag (`equipment.js`)
- From the template folder name and the unit folder name (`Fan A-1` / `Fan A-2`, `FCU 1-A-01` / `FCU 1-B-01`, `Floor_Zone 1` / `Floor_Zone 2`): split into letter/digit runs; the **tag** is the smallest window of runs that contains every differing run and at least one letter run and one digit run (`A-1`→`A-2`, `A-01`→`B-01`, `Zone 1`→`Zone 2`). More than one window, or none: the rule needs an explicit tag map.
- **Forms**: the window matched with any of ` `, `_`, `-` or nothing between runs, case-insensitive, never inside a longer run (`A-1` never matches `A-10`); plus the short form (first letter + digits, e.g. `Z1`) only where the long form's letter run is a word. A replacement keeps the matched text's separators and letter case.
- An explicit `tag_map` (`[[from, to], ...]`) in the rule replaces the derived forms.

### 4. Replicate equipment (`replicate_equipment`, add-only)
- Rule: source = template unit folder, destination = the other unit folder (not inside each other).
- Every binding whose destination lies in the template is mapped: destination path and property with the tag swapped (must exist in the unit; a graphic/program slot must be declared, or be `Task`); source:
  - inside the template → same relative object in the unit (tag swapped);
  - outside, tag present → tag swapped (must exist: `IO1/EF-A-1_Sts` → `IO1/EF-A-2_Sts`);
  - outside, no tag → the same object (shared: tasks, schedules, plant-wide values);
  - inside a sibling of the template (same parent folder) → not replicated: "points at another unit; bind by hand".
- Same safety as every workflow: existing references are never changed (`already_bound` when identical, `occupied` otherwise, with reason "bound to the template's object" when the existing source is the template's), cycles refused, attributes copied from the template's reference (`DeltaFilter`, `Retransmit`, `TransferRate`, `Property`), object links (`Link`, `Category`) only when the source is shared.
- Suggestions: for each folder of ≥ 2 sibling units, the most completely bound unit is the template for each sibling that would get at least one proposal.

### 5. Generate equipment (new files)
- Input: a Special export of the template unit folder (with its references) and the new unit names (typed, or offered from field-device folders/IO points named with the unit's tag).
- Output per unit: a copy of the template export in which every `NAME` (and `DESCR`, when it contains the tag) has the tag swapped, and every reference is rewritten: inside the unit → relative to the new objects; outside with tag → the unit's object (must exist in the workspace, else the reference is left out and listed); outside without tag → unchanged. `<Types>`, values and everything else are copied byte for byte.
- Audit: the output parses; same number of objects and same tree; names equal the template's with the tag swapped; every kept reference resolves to the mapped target; masking `NAME`/`DESCR`/`Object` gives the template's signature.
- Packaged as a ZIP of `<unit>.xml` files + manifest, imported into the template's parent folder.

### 6. Validation (new rules)
- `binding_to_deleted_object` (error): backup binding to a placeholder (object deleted after binding).
- `binding_invalid` (warning): backup binding the server marks invalid.
- `differs_from_siblings` (warning): in a set of ≥ 3 sibling units (same parent folder, same structure after tag masking), a binding most siblings have (> half) that this unit lacks or binds to a different source.
- `bound_to_other_unit` (error): a binding in a unit whose source carries a sibling unit's tag (typical after copy-paste in WorkStation).

## Decisions made while building

- Bindings inside `/System` (security groups' workspace lists, server performance logs) are left out of a backup's bindings, and `/System` objects are not checked for slot coverage: they are server configuration that no application export contains. System objects stay as sources (tasks).
- Replicate finds a counterpart by swapped path, else by the only object of the same type with the swapped name (exact, then ignoring case and separators) — units are wired to different IO modules and lay out folders differently (`Trend Log` / `Trend Logs`, an extra sub-folder). Such rows are marked for review (score 0.9).
- Links between units: a slot that names another unit (`Plan.Zone 3.Link`) keeps pointing at it; the template's link to the unit itself becomes the unit's link back to the template. Sibling comparison ignores such slots.
- Units are compared by object name and type base (each unit's graphic/program may have its own type name), never by full path.
- Copy-pasted folders are not re-pointed (that would change existing references): the row says "still bound to the template's object" and validation reports `bound_to_other_unit`; generation is the clean way to make new units.
- Candidate units for generation are offered only when most of the template's tag-carrying outside references exist for that unit, and never when the equipment type word changes (`FCU` → `AHU`).
- A `.zip` holding one `.xbk` (how a backup is usually downloaded) is opened directly.

## Verify when done

- [x] SITE_E backup loads alone (the downloaded `.zip`): 1,521 objects, 1,080 bindings, 24 bindings to deleted objects, 0 further invalid ones; validation finds the fan unit's 5 missing trend logs and a zone graphic reading another zone (9 `differs_from_siblings`), 13 `bound_to_other_unit` (7 zones reading the first zone's program output, the zone graphic, a fan reading another fan's temperature), 13 shared registers on the gateway; no blocker. Names: `context/local.md`.
- [x] Replicate one fan unit to two others after removing their bindings in memory: 64/64 equal to the engineer's. The incomplete fan: 59 already bound + exactly the 5 missing trend logs. Two more fans and three zones: 63/64 and 27/28, each difference an engineer deviation the validation reports.
- [x] The equipment-first FCU: reads Sts/Trp/Temp, commands Cmd (BinaryOutput) and SpdCntrl/VlvCntrl (AnalogOutput); SpdFb (AnalogInput ↔ BV) unmatched; all "export needed" with the backup alone.
- [x] Suggestions on the backup: 13 gateway FCUs (normalized names) + the equipment-first FCU, replicate to the incomplete fan (5).
- [x] Generation on a real WorkStation export (SITE_C AHU graphic, 1.5 MB): types and bytes kept, both audits pass, missing targets left out.
- [x] Unit tests: tag derivation, replicate (moved objects, links, shared, copied folder), export needed, analog command, sibling rules, generate + package, backup reader on a synthetic `.xbk` and a zipped one, workspace rules. 91 tests; `npm run check`.
- [x] Browser (real backup): backup row and location, validation with the Equipment units category, 34 suggestions, review with 5 "Export needed" rows not selectable, Generate panel (template, 18 candidates, ZIP), no overflow at 375 px, no console errors from the app.
- [ ] Site: import a generated unit and a package written from a backup-assisted workspace into a test server.
