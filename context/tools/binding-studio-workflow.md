# Binding Studio — binding workflow, step by step

How to bind a Building Operation (EBO) server with Binding Studio: field points into internal variables, commands out to field devices, alarms, trend logs, programs and graphics, and whole equipment units — for every folder layout. Examples use generic names (`FCU 1-A-01`, `Zone 1`).

The rules that never change: your files are never modified (the tool writes new copies), an existing binding is never overwritten, and nothing is written that you did not select and validate. Always import the result into a test server (or a PCT copy) before the live one.

---

## 0. What to give the tool

| You have | Add it as | What it gives |
|---|---|---|
| A **server backup** (`.xbk`, or the `.zip` WorkStation saved, unpacked) | the whole server, **read-only** | every object and every binding: validation of the whole server, sources for every workflow, suggestions. Cannot be written to. |
| **XML exports** made with the **Special** option | the objects you want to bind | the tool writes the new references into copies of these files. A Standard export can be inspected but never written (it leaves references out). |
| One **unit folder** exported alone (Special), e.g. `FCU 1-A-01` | a template | generate the unit's siblings (section 5.3) |
| A **bound similar system** (its backup or exports): another floor, building or site built the same way | the **Reference system** (step 1, second drop zone), read-only | the new system is bound like it: every binding kind, the engineer's own names included (section A) |

Best practice: **backup + the exports of the folders you will bind**. The backup supplies everything else (field points, tasks, other units); an export always wins over the backup for its own objects, so references go into the export. Rows whose object is only in the backup show **Export needed** and name the folder to export.

How to export from WorkStation: right-click the folder → **Export**, choose the **Special** option (it keeps references), save the `.xml`. Export the smallest folder that holds what you will bind (one equipment folder, the `Application` folder, one graphic). The tool infers where an export came from; check the **Location** column on step 1 and correct it if needed.

---

## A. The fast way: bind a new system like a bound one

Use this whenever a system built the same way is already bound (the previous floor, the same design on another site). It covers every binding kind the reference has — field points, commands, alarms, trend logs, program inputs and tasks, graphics and their links, floor plans — including names no rule could guess (`EAFSts` on a graphic ← `EAF-<unit>_Sts`).

1. **Step 1 — your system:** drop the new server's backup and the Special exports of the folders you will bind (usually `Application`).
2. **Step 1 — Reference system:** drop the bound system's backup (or its exports) on the second drop zone. Its server and unit names may differ (`Fan A-1` there, `Fan B-1` here); folders and object names follow the same pattern.
3. Click **Bind automatically**. The tool finds the rules, adds them all, builds the preview and selects only the **certain** proposals (same name, or the same object of a unit at its own path):
   - each unit of your system (a folder with a number in its name, under the same parent folder as in the reference) is bound like its nearest-named unit there, unit name swapped in every name;
   - everything else (site-wide graphics, floor plans, shared programs) is bound like the same folder there; objects named after a unit follow that unit's new name.
4. **Review** (section 6): rows learned from the reference show *Like the reference*. Proposals that are **not selected** need your eye: similar names, objects found in another folder (a migration with renamed folders), an inferred task, an alarm whose property is a default. Tick the ones that are right (*Select proposals in view* selects a filtered set). Check *Unmatched*: an object the reference has but your system does not, or a different name. *Another unit's object* means the only evidence pointed at a sibling unit's own point: it was refused, bind it yourself if it really is intended.
5. **Validate selection**, **Export package**, import on a test server.

Tips:
- One bound unit per group in the reference is enough for the units; whatever the reference has bound elsewhere is bound here too.
- A reference copy mistake (a zone graphic reading the neighbouring zone) is **not** copied: each unit reads its own objects. Run *Validate all bindings* on the reference to see those mistakes.
- Without a reference, **Bind automatically** still works with the name rules below (sections 2–5) and the units you already bound (Replicate); review is then more important.
- What the tool never does: change an existing binding, point a unit at a sibling unit's own object, copy another equipment's points onto a new object, or pick between several objects of the same name. When it cannot tell, the row stays open for you.

### Which case is yours

| Case | Give the tool | Expect |
|---|---|---|
| **New project**: a few bindings already made by hand | the new server's exports (and its backup); bind one complete unit of each kind first | units are replicated from the bound one; names follow your examples; what no example shows stays open |
| **Migration**: old system bound, new system to bind | the new system's exports/backup + the **old system as reference** | each object takes the old object's bindings, also when folders were renamed or moved; moved objects wait for your tick |
| **Different folder structure**, bindings follow the points | exports + rules per workflow (sections 2–4) with the right source and destination folders | matched by point names; similar names wait for review |

---

## 1. Find your folder layout

Look at where the internal variables and the field points of one piece of equipment live:

| Layout | Looks like | Use |
|---|---|---|
| **Function-first** | `Application/Internal Variables/Interface/<device>/<points>`, graphics in `Application/Graphics`, alarms in `Application/Alarms` | rules per workflow and folder (sections 2–4); suggestions find them |
| **Equipment-first** | `Application/<System>/<Unit>/{Internal Variables, Graphics, Programs, Alarms, Trend Logs}` — one folder per FCU, fan or zone | bind **one** unit (sections 2–4), then **replicate** it to its siblings or **generate** missing ones (section 5) |
| **Gateway with unit folders** | one Modbus device holding a folder per unit: `Modbus Network/Gateway/<Unit>/<points>` | Modbus read rule per unit folder (section 2); suggestions use the unit folder as the source |
| **Mixed** | some units equipment-first, others function-first, point names with different separators (`FCU 1-A-02_Sts` vs `FCU-1-A-02_Sts`) | each rule has its own source and destination folder; use **Normalized** matching for separator differences |

---

## 2. Field points into internal variables

1. Step 1: add the exports (or the backup + the export of the internal-variable folders).
2. Step 2: **Find suggestions**. Each suggestion was planned on your files; the evidence says how many points match and how (`container names match`, `matched on point names`, `normalized`).
3. Add the suggestions you agree with, or write the rule:
   - Workflow **Modbus read → internal variables**: source = the Modbus device, or the unit folder under a gateway device; destination = the folder with the internal variables.
   - Workflow **IO point → internal variable**: source = the IO module folder; destination = its internal-variable folder.
   - Workflow **Device status → internal variable**: source = the Modbus device; destination = the folder with the `Device Status` BV (change the name under *Status point name* if yours differs).
   - Other feeders: **Program output → internal variable**, **Any point → internal variable** (BACnet, another variable).
4. Name differences:
   - case or separators only (`FCU 1-A-02_Sts` / `FCU-1-A-02_Sts`) → **Normalized** matching;
   - a fixed ending on every variable (`SI-01_INT` from `SI-01`) → **Destination suffix** `_INT` (a variable without it is never touched);
   - one odd name → **Map destination name … to source name**;
   - similar names (`Supply Temp` / `SupTmp`) → **Similar** matching, then review each row.
5. Reference settings (*DeltaFilter*, *Retransmit*, *TransferRate*) are written as you set them on the rule.
6. Type rules: analog to AV, binary or bitmask bit to BV. An analog field point next to a BV (or the reverse) stays **unmatched**: fix the variable's type in WorkStation, or bind by hand if intended.

## 3. Commands out to field devices

- **Internal variable → Modbus command**: BV → BinaryOutput, AV → AnalogOutput (speed, valve). Source = the folder with the command variables; destination = the Modbus device or unit folder. Never suggested: you write this rule deliberately.
- **Internal variable → IO output**: AV/BV → IO output points.
- **Internal variables → Modbus local**: publish variables to a Modbus slave device. Each variable must already have exactly one source (or one proposed in the same run).

## 4. Application: alarms, trend logs, programs, graphics

Use the suggestions (one rule per workflow and top folder, **Similar** matching), then review.

| Workflow | Destination | Matches by |
|---|---|---|
| Point → alarm | alarm `MonitoredVariable` | the alarm name without `_Alm`, `_Flt`, `_HiAlm`, …; `_Flt` enumeration alarms read the IO point's **Reliability** (rule option *Alarm reads*) |
| Point → trend log | `LogPoint` | the trend log name without `_TL`, `-TL`, `_Trend`, `_TLog`, `_Log` |
| Point → program input | inputs of Function Block / Script programs | the input name; an input named like an alarm (`…Alm`, `…Fault`) reads the alarm state |
| Point → graphic | graphic bindings | `X.Value` ← point `X`; `X.Display.AlarmState` ← alarm of `X`; `X.OutOfService` / `X.Reliability` ← IO point `X`'s Reliability |
| Graphic links | `X.Link` slots of graphics | the graphic, trend log or schedule whose name ends like `X` (`Zone 2.Link` ← `Floor-zone 2`); only a single match is proposed |
| Program task | each program's `Task` | source = the task (`/Server/System/Tasks/Task 1`), destination = a folder with programs; suggested with the task most programs already use |

### Graphics in detail

- **A new graphic** (all slots empty): rule *Point → graphic*, source = the folder with its points (e.g. the unit folder or `Application`), destination = the graphic or its folder. Slot names are the names the graphic designer gave (`Fan.Status.Value`, `TT-01.Value`); with **Similar** matching unclear slots become *ambiguous* with ranked candidates — open the row and **Use this source**.
- **A replacement graphic** (new design, same plant): rule *Copy bindings from a reference*: source = the old (bound) graphic, destination = the new one. Each slot takes the old graphic's binding for the same or a similar slot name.
- **One graphic per unit**: bind it in one unit, then replicate (section 5). Links to the other units' graphics (`Zone 3.Link`) are kept pointing at that unit; the template's link to the unit itself becomes the unit's link back to the template.
- A graphic exported alone is placed in its real folder automatically (step 1 shows *same object found in another export*).
- Object links: graphic `X.Link` slots have their own workflow (*Graphic links*), program `Task` too (*Program task*). Alarm `Category` is copied by replication and by a reference system, never guessed.

## 5. Equipment units (FCUs, fans, lighting zones)

### 5.1 Bind the first unit (the template)

Bind one unit completely with sections 2–4: variables from the field, commands, alarms, trend logs, program inputs and the graphic. Import it, check it live, then re-export it (Special) or take a new backup.

### 5.2 Replicate to units that already exist

1. Add the backup (or the export of the parent folder, e.g. `Application/Fans`).
2. **Find suggestions**: for every unit that misses bindings its siblings have, a rule *Replicate a unit's bindings* is offered, with the sibling that adds most as template.
3. Or write it: workflow **Replicate a unit's bindings**, source = template unit folder (`Fans/Fan A-01`), destination = the other unit (`Fans/Fan A-02`).
4. The equipment tag is read from the two folder names (`A-01` → `A-02`, `Zone 1` → `Zone 2`) and swapped in every name, in all its forms (`Zone 1`, `zone 1`, `Z1`); `A-1` never matches `A-10`. If the folder names do not show the tag, type it under *Template tag / …replaced by*.
5. Each binding of the template is carried over: the unit's own objects; field points with the tag swapped (found by name if the unit is wired to another IO module or folder — marked *review*); shared objects (tasks, schedules, plant values) unchanged; another unit's object only where the slot names that unit.
6. A row **Still bound to the template's object** means the folder was copied in WorkStation and still reads the template's point: delete that binding in WorkStation (or regenerate the unit, 5.3), then replicate again.

### 5.3 Generate units that do not exist yet

When only the template unit exists in the application but the field devices of all units do (e.g. a gateway with a folder per FCU):

1. Export the template unit folder alone (Special) and add it together with the backup (or the field-device exports).
2. Step 2, panel **Generate units from a template**: choose the template export. The tool lists the units whose field points exist (*n of m outside references found*); tick them, or type more names.
3. **Generate**: a ZIP with one `<unit>.xml` per unit. Each is the template with the tag swapped in names, descriptions and values, and every reference re-targeted to the unit's own objects and field points. References whose target does not exist for that unit are left out and listed in `manifest.json` (`left_out`).
4. Import each file into the folder named in `manifest.json` (`import_into`). Then validate (section 7) and bind what was left out.

Do not copy-paste a unit folder in WorkStation and rename it: the copy keeps the template's names and still reads the template's field points.

## 6. Review, validate and export

1. **Build binding preview**. Every destination gets a status:

| Status | Meaning | What to do |
|---|---|---|
| Proposed | one compatible source; select it to write | review the source and *how it matched* |
| Already bound | already reads that source | nothing |
| Occupied, preserved | reads something else; never changed | check it is right (validation shows cross-unit mistakes) |
| Unmatched / Ambiguous | no single source | open the row: **Use this source**, or adjust the rule (matching, suffix, name map) |
| Export needed | right binding, but the object is only in the backup | export the named folder (Special), add it, preview again |
| Upstream missing / Unsupported role / Feedback cycle | refused for safety | read the reason; fix the project or bind by hand |

2. Select proposals (filters do not change the selection), **Validate selection**: the references are written into copies, the XML is audited and the diff is shown. Changing the selection or the rules asks for a new validation.
3. Acknowledge warnings if asked (sources outside your files, unqualified version), **Export package**: ZIP with `NN_<file>_bound.xml`, `manifest.json`, `changes.diff`, `IMPORT_NOTES.txt`.
4. Import on a test server first: right-click the folder the export came from → **Import**, choose the `_bound.xml`. The file holds the same objects plus the new references; accept replacing the existing objects when WorkStation asks. Import Application changes before Modbus-local changes. Check binding errors, live values and trends, then re-export (or back up) and validate again.

## 7. Validate a whole server

Add the backup (alone is enough) and open **Validate all bindings**. Every reference is checked (29 rules); filter by severity and category, download the CSV.

| Finding | Typical cause | Fix |
|---|---|---|
| Binding points at an object that no longer exists | the source was deleted after binding | rebind or remove the binding |
| Reads another unit's object | a unit folder copied from another and not re-pointed | rebind to the unit's own object (or regenerate the unit) |
| Differs from the same binding in most sibling units | one unit was missed or bound differently | replicate from a complete sibling (5.2) |
| Two points on one device read the same register / register differs from identical devices | copied device configuration not edited | correct the register in WorkStation |
| Command point has no source / field point not used | units not bound yet | bind (sections 2–3) |
| Unbound graphic binding / program input | slots left empty | bind (section 4) or remove the slot |
| Variable name does not match the field point / folder belongs to another device | wrong wiring | rebind |

Bindings inside the server's `System` folder (security, server logs) and the type libraries under `System` are not application bindings and are not checked.

## 8. Mapping files

**Save mapping** keeps your rules (including explicit choices and tag maps) as JSON; **Load mapping** reuses them on the next export of the same site, e.g. after the engineer adds points. 3.0 desktop mapping files load too.
