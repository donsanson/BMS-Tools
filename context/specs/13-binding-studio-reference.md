# Unit 13: Binding Studio — bind like a reference system, full workflow coverage

## Goal

When an engineer adds a system built with the same patterns or folder structure as one already bound, the studio binds it like the bound one, in a few clicks. Every kind of binding found in a real bound server is covered by a workflow, either by name rules (first system) or learned from a bound reference (every next system).

## Evidence (SITE_E backup, 2026-12-09)

All 1,071 application bindings were removed in memory and rebuilt from the studio's own suggestions (unit 12): **382 reproduced, 15 wrong, 674 missed**. Missed, by kind:

| Kind | Missed | Why |
|---|---|---|
| Graphic value / alarm-state slots, program and FB-module inputs/outputs | ~430 | names chosen by the engineer (`EAFSts` ← `EAF-<unit>_Sts`, `HS` ← `MV-<unit>_Cmd`): not guessable, only learnable from a bound system |
| Graphic links to graphics (`…Zone 2.Link`) | 72 | no workflow for object links |
| Program `Task` | 60 | no workflow |
| IO `Reliability` → graphic `X.OutOfService` slots, "… Sensor Fault" alarms | 72 | not recognised |
| Trend logs `EF-<unit>-Sts_TL` ← point `EF-<unit>_Sts` | 51 | `_TL` suffix not stripped |
| Variable mirroring an IO output (`…_SpdCntrl` ← IO output) | 8 | IO outputs were never sources |

## Design

### 1. Reference system (`from_reference`)
- Files can be added as a **reference**: a bound backup or exports of a similar system (another server, or the same design elsewhere). The reference is read-only and never written; it forms its own project next to the workspace project.
- Rule `from_reference`: source = a folder of the reference (a unit, or a whole top folder such as `Application`), destination = a folder of the current system. Same mechanics as `replicate_equipment` (unit 12), across projects: every reference binding whose destination lies in the source folder is mapped onto the destination folder with the equipment tag swapped (identity when the names are the same); sources outside the folder are moved onto the current server and tag-swapped; counterparts are found by path, else by the only object of the same type with the swapped name. Add-only, attributes copied, cycles refused, links between units kept or pointed back.
- Suggestions: (a) **units** — every folder of the current system with a number in its name, under a parent folder the reference also has, whose name differs from a bound reference folder by a tag (at least half the object names alike), gets the reference unit that would add most; ties go to the nearest name (edit distance: `Fan A-4` for `Fan B-4`). A unit whose name the reference also has bound is left to (b). (b) **the rest** — every top folder present in both (`Application`, …) gets one rule with the same names and a `unit_map` (each renamed unit → its nearest-named reference unit): objects named after a unit (a floor plan showing every fan) follow the unit's new name, each text by the first unit whose tag it carries, never one swap after another. Unit rules are planned first (deeper destination first); the folder-wide rule only decides what they left open.
- A slot keeps its own name when the destination object does not declare the swapped name (site-wide graphics whose slot names were not renamed).

### 2. Workflows for first-time binding
- `program_task` (new): each program's `Task` ← a task object (source = the task, destination = folder with programs). Suggested with the task most programs on the server already use.
- `point_to_trend`: trend log names may end in `_TL`, `-TL`, `_Trend`, `_Log` (stripped).
- `point_to_graphic`: `X.OutOfService` and `X.Reliability` slots read the IO point `X`'s `Reliability`.
- `graphic_links` (new, separate so link slots never add unmatched noise to graphic rules): `X.Link` slots take the graphic, trend log or schedule whose name ends like `X` (word suffix: `Zone 2` / `Floor-zone 2`); unique match only.
- `point_to_alarm`: alarms named `… Sensor Fault` / `…_SnsrFlt` read the IO point's `Reliability` (automatic mode).
- `io_to_iv`: analog IO outputs are also sources (a variable that reads back a speed or valve output); a binary output is a command its variable writes, never its source.

### 3. Easy flow
- Step 1: a second drop zone **Reference system (optional)**.
- Step 2: **Bind automatically** = find suggestions, add them all, build the preview and select the certain proposals (section 4) — then the engineer reviews the rest, validates and exports. Rows learned from the reference say so.

### 4. Never assume (added 2026-12-10)
The three real cases are: a **new project** where a few bindings are made and the rest follow the same folders and names; a **migration** where the old system's bindings are carried to the new one; and a **different folder structure** where bindings follow the points. Measured on SITE_E with only one unit per group bound, the tool proposed 306 wrong bindings: "copy bindings" suggested between sibling units copied a unit's own points onto the others. Rules now:
- **A unit never reads a sibling unit's own object** (any rule, suggested or written by hand): such a proposal is withdrawn, the destination stays free for a later rule (Replicate, reference), and if nothing else decides it the row shows **Another unit's object** with the refused source as a candidate. Exceptions: the slot names that unit (a link), or the engineer chose the source.
- **A copy never points a new object at another equipment's points**: refused when the source lies in the reference object's equipment folder (a folder with a number) or is named after it, and the destination is elsewhere. Copies between equipment folders are not suggested (Replicate swaps the names instead).
- **Counterparts are searched nearest first**: from the deepest existing folder of the wanted path outwards; several at the nearest level that has any → not guessed.
- **Alarms read what your existing alarms of that type read** on that kind of point when every example agrees (comm-loss alarms read a variable's `VALIDATION`); an enumeration alarm with no example is proposed for review with a note.
- **Bind automatically selects only certain proposals** (`isCertain`): same name (exact, ignoring case/separators, the rule's affix), the same object of a unit at its own path, or the engineer's choice. Similar names, objects found in another folder, inferred tasks and default alarm properties stay unselected for review.

Measured on SITE_E (2026-12-10; wrong = differs from the engineer's binding; auto-selected = what Bind automatically ticks):

| Case | Reproduced | Left open | Auto-selected wrong |
|---|---|---|---|
| New project, one unit per group bound, no reference | 808 / 943 (86 %) | 120 | 7 of 705 — all the site's own defects (zone 6 graphic reading zone 5, a fan reading another fan's sensor, a summary slot), plus one fan graphic reading the IO point through its variable |
| New project, only 10 bindings in each sample unit | 591 / 1,041 (57 %) | 434 | 5 of 472 — site defects |
| Migration into renamed folders (`Internal Variables` → `Points`, unit graphics in one folder), old system as reference | 1,057 / 1,071 (98.7 %) | 7 | 0 of 427 (630 more correct ones wait for review because their object moved) |
| Similar system, renamed units, full reference / one unit per group | 1,059 / 1,057 of 1,071 | 1 / 0 | 4 / 6 — site defects |

Before these rules the first case was 517 reproduced with 306 wrong. With few bindings made, what was not made cannot be learned and stays open rather than guessed. Every case also proposes 57 bindings the engineer has not made yet (gateway FCU points into FCU variables, a fan's missing trend logs, lighting alarm-state slots): matched by exact names, to review.


## Verify when done

- [x] Similar system simulated from SITE_E (target: every application binding removed, server renamed, fan units renamed with another tag): reference = the whole bound backup → **1,064 / 1,071 (99.3 %), 0 missed**; reference with only one unit per group bound → **1,057 / 1,071 (98.7 %), 0 missed**. Every "wrong" row is the engineer's own copy mistake (zones reading zone 1's program output, zone 6's graphic reading zone 5, one fan's program reading another fan's sensor): the tool binds each unit to its own objects (list in `local.md`). Site test added.
- [x] Without a reference (first system): 382 → **497** correct, 15 wrong. The ≥ 600 target was not met: the rest are names chosen by the engineer (graphic and program slot names that no rule can guess) and tasks/links with no evidence once every binding is removed. The reference system is the answer for those; target revised.
- [x] Unit tests (`test/binding-reference.test.mjs`, 9): `unitsSwapper`, `from_reference` (same names on another server, idempotent, needs a reference), reference suggestions (units by nearest name, folder-wide rule with the unit map, floor-plan slots), workspace with reference files (separate ids, part of the digest, writes only on this server), `program_task`, trend suffix, Reliability slot, analog/binary IO outputs.
- [x] All earlier tests pass; `npm run check`; browser: reference drop zone, Bind automatically, review, validate, export.
- [x] Never assume (section 4): 5 tests (sibling unit refused / later rule decides / explicit allowed; copy refused for own and named points, no copy suggestions between equipment; migration into renamed folders; alarm property from evidence and unknown → review; `isCertain`); the four measured cases above. 107 tests.
