# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [2.10.0] - 2026-12-29

### Fixed

- **Upgrade Validator** now reports faults that passed unseen before:
  - a binding added to an object that was there before the upgrade (item 18), also when it hid a changed setpoint;
  - a difference in the last digits of a long whole number, such as a BACnet instance number;
  - a changed start or stop date of a log;
  - another entered value on a program input that no binding writes (item 8);
  - an object switched off after the upgrade when the old backup did not hold the switch;
  - a force to another value on BACnet, Modbus and other objects;
  - a user in another group and a permission with other rights (item A5);
  - a program or graphic without content in both backups, which was called identical.
- **Upgrade Validator** shows, as Low, a setting that was never set and has another default in the new version.
- Server names with an underscore are read whole.
- **Upgrade Validator, report**: the evidence lists every object of an item; before, lists stopped at 25 lines and programs at 60 without saying so. Changed and missing programs come first.
- **Upgrade Validator, report**: a check an option left out is "Not checked" instead of "N/A".

### Added

- **Upgrade Validator, report**: the check list item of each finding on the Issues sheet; whether a broken binding was already broken before the upgrade; which bindings use a missing object; the new IP address and port of a device that became a TCP device.

## [2.9.0] - 2026-12-29

### Added

- **Script to Function Block**, a new tool: converts Script programs (WorkStation exports or text) into Function Block programs. Each program gives the `.aut` for the Function Block Editor, a report with what to bind and the logic of every block, and the EBO import file; all together in one zip. It gives the same logic as the desktop S2FB converter, drawn the way engineers do: a section per output, inputs beside the block that uses them, few crossing wires, none over a block. On and Off at two limits is one `HYST` block. Before it gives any, the diagram runs next to the script for 3,000 cycles in the Program Tester's simulators: a program that differs is Failed, with the cycle and the inputs, and one with a point only a person can judge (a Public variable kept inside, a PIDA block, an output that never changed) is Check. What cannot be converted for certain is refused, with its line. It also takes existing Function Block programs out of `.aut` files, XML exports and server backups, unchanged, with a report and a picture.
- **Script to Function Block, programs from a drawing**: write the blocks of a drawing in a text file, one line per block (`Wait = DELAY (120,0) <- Cold`), and get the program with its picture and report. Only blocks of the Menta editor are accepted, and every mistake is named with its line, also those the editor opens without a word. The page has a guide with every block.
- **Script to Function Block, programs from a screenshot of the Menta editor**: add a screenshot or press Ctrl+V. The tool reads its blocks, names, formulas, settings and wires by comparing pixels with what the editor draws (no AI, nothing leaves the browser) and shows the list next to the picture. What the picture does not show, like the end of a long name or a third decimal, is asked; no file comes out while anything is open. A resized picture, a running simulation, a photo or a drawing is refused, with what to do.
- **Program Tester** also opens a single Function Block program (`.aut`).
- **Program Tester**: macro blocks (the picture shows the inside of each), named constants, the blocks `XOR`, `PULSE`, `HYST`, `PIDP` and `RAMP`, and all operator blocks, with the values of the Menta editor's simulation.
- **Program Tester and Script to Function Block**: 25 more blocks of the Menta editor, from `LIMIT`, `MAX`, `MIN`, `FILT` and `CURVE` to `SEQ`, `ALARM`, `PIDI` and `PO`, with the values of the editor's simulation. `II`, `PI`, `TSCHI` and `ERROR` are inputs that you set. Only `OPT` is left out: it learns over days, so its result cannot be checked.
- **Program Tester, scripts**: `Select Case` (`Case 1, 2`, `Case 3 To 5`, `Case Is > 8`, `Case Else`) and `Turn <name> On`.
- **Program Tester**, a new tool: opens a server backup and runs its Function Block and Script programs without a server. Force inputs, let time pass, watch the outputs, and follow in the diagram or the code why an output has its value. Function Block timers, memories and PID controllers give the same values as the simulation of the Menta editor; outputs of scripts that depend on timing say that they are not yet compared with a live server.
- **Program Tester, Test all programs**: every program of the backup is tested automatically. The tester makes test cases until each condition was true and false, each branch ran, each timer ran out and was interrupted and each output changed, and checks with small faulty copies of each block (a delay one cycle longer, a comparison turned round, AND for OR) that the cases would see a change. It lists what to check (inputs not connected, outputs without a certain value, goals no case reached, `&` between numbers), says in plain words what sets each output, and compares every program with the backup from before the upgrade. The Excel report holds a Test sheet: check its Expected column against the sequence of operation, load it again and each row gets PASS or FAIL. Each case can be replayed on the bench. Also on the command line: `node scripts/test-programs.mjs`.
- **Program Tester, scripts**: arrays (`Numeric V[60]`, `V[i]`, `Average(V)`, `Sum(V)`), `For … Next` loops, the clock words `Second`, `Minute`, `Hour`, `Day`, `Month`, `Year`, and `Wait`. Programs that average or total a value over a minute or a day can now be run and tested. The `Op!!` block (NOT) is supported. A script function names the programs that call it instead of showing "Not testable". A backup whose script functions are stored as plain text instead of base64 now opens (before, it could not be read at all, also in the Upgrade Validator).
- **Program Tester, a result per program**: Test all now gives each program **Fail**, **Check**, **Not tested**, **Pass** or **In callers**, and the run an overall **PASS / CHECK / FAIL** (screen, the first lines of the Excel report, and the command line, which exits 0 only on PASS). A program error such as a division by zero or an index outside a list in some case is a Fail, as is a difference from the backup before or a FAIL row of the test sheet. Scripts now get faulty copies too (a comparison turned round, And for Or, Not left out), with cases made to catch them.
- **Program Tester, every value**: each input is now tried at every one of its values (not only those a goal needed) and also below zero and far above, so an error such as a division by zero at one value is found. A problem seen only below zero or far above is a Check ("check the range"), not a Fail. Each program lists the values tried per input, and each finding shows its case with a Replay button. "What it does" now reads in plain words ("When Run is On and Fail is Off: goes to Normal", "adds 1 to Count") with a one-line In short.
- **Program Tester, Function Block programs in plain words**: what sets each output, the goals and the timing of a diagram now read like the scripts ("On once Level is above 90 (latched until Level is below 85) has lasted 30 s", "the running total of P (block 6), taken the moment the clock's second is 0") instead of block formulas such as `SHR 0(ACCUM 0(…))`. The words follow what the simulator does with each block, and the formula reader refuses exactly the formulas the simulator refuses.
- **Program Tester, the page stays usable during Test all**: the programs are tested in the background, so the page answers while a long program is tested (before, it could stop responding for a minute). Where the browser cannot start the background test, it runs on the page as before.
- **Program Tester, what was tested**: each program shows **What it does** (its purpose from its own comment, what it reads and writes, each step of a script with where it goes and when, its timers and functions) and **What was tested** (every goal, reached or not, with the case that proved it and a Replay button). The Excel report has the same as two new sheets, Logic and Coverage.

### Fixed

- **Program Tester**: a diagram whose branches meet again many times could keep Test all busy for many minutes, because the words for its outputs were written out for every path and again for every test case. The largest such program tried now takes a minute and a half.
- **Program Tester, scripts**, found by checking the simulator against independent sources (the S2FB converter's diagrams of the same scripts, and a fresh review):
  - A Public variable that the script writes now keeps the script's value from cycle to cycle. Before, it went back to the backup's value every cycle, so a first-start flag ran its block every cycle and a counter or latch kept in a Public never moved.
  - A `Boolean` variable or output holds 1 for any value that is not 0 (`B = 5` then `If B = On` is true).
  - A function no longer changes an Input of the program that calls it.
  - An `Else If` or `Else` after the `Else` is refused with its line instead of being run.
  - `MOD` of a negative or non-whole number is a Check ("the controller's rule … is not known") instead of a guessed value.
  - A program error now reads "… has no defined value. Guard this in the program." instead of claiming what the controller shows.
  - What each part of the simulator is proven by, and what is not, is written down (`context/tools/program-tester.md`, "How sure"). A new test runs made-up scripts both as script and as the converter's diagram and compares every cycle.

## [2.8.1] - 2026-12-17

### Changed

- "Users and groups" counts only users and groups. Before, it also counted the folders, profiles and permissions behind each login, so permissions that EBO adds itself looked like added users. A lost permission or user setting still makes item A5 NOK and gets its own line, "Permissions and user settings".

## [2.8.0] - 2026-12-17

### Added

- **Upgrade Validator, result in plain words**: "ALL AVAILABLE, NO OPEN ITEMS", "ALL AVAILABLE, n ITEMS TO CHECK" or "ITEMS MISSING", with a table that counts every kind of object before, after, missing and added. Shown on the screen, in the report and by the command line.
- **The report starts with a one-page Summary**: result, what is still there, what to do for each open item, what was not checked, and the basis of the report (tool version, options, SHA-256 of both backup files). The check list and all detail sheets follow.
- Check list item A5 "User accounts and groups are still there"; the safety net is now A6 and also covers Medium findings.
- A binding whose transfer rate, delta filter or retransmit changed makes item 18 NOK.

### Changed

- PASS is only given when no check list item is NOK.
- A trend log, program or alarm switched off, or an output overridden, after the upgrade makes items 12, 8, 7 or 5 NOK. Changed stored BACnet values make A2 NOK.
- Item A3 names the changed setpoints. Options that were off are named in the result.
- Findings of the platform's System folder are counted and listed apart from those of the site.

### Fixed

- The time zone was called identical when the System folder was left out and it had not been compared.

## [2.7.0] - 2026-12-17

### Added

- **Upgrade Validator, option "Compare server settings"** (command line `--server-settings`), off by default: network settings and the Enterprise Server path differ by design while the upgraded server is not connected. When it is off, check list item 1 is N/A and the result says the settings were not compared.
- The code of script functions is compared (check list item 8).

### Changed

- A Modbus device that became another type (serial to TCP) makes items 13 and 14 NOK; an IO point forced after the upgrade makes item 5 NOK; objects that moved or changed type always reach the check list (A5).
- Item 18 names references to objects that do not exist. Modbus items with nothing to compare are N/A instead of OK.

### Fixed

- A server property without a value that no longer exists was graded High, and a Modbus folder converted by the upgrade Medium.

## [2.6.0] - 2026-12-17

### Added

- **Upgrade Validator, additional check A5 "Other differences"**: any Critical or High finding that no check list item reports makes A5 NOK, so nothing serious stays only in the detail tabs.
- **Pairing checks in the result**: the same backup chosen twice is refused, even under another file name. Different servers, the wrong way round, the same version and two SBO or two EBO backups give a warning on the screen, in the Excel report and in the command line.
- Command line exit code 2 when nothing was validated.
- A `.zip` that holds one `.xbk` (a folder downloaded as zip) opens directly in the Upgrade Validator.
- For the Windows app: `?tools=<id>` limits the suite to the named tools, and backups opened with the app are handed to the Upgrade Validator.

### Changed

- A binding re-pointed to another source or disabled after the upgrade makes check list item 18 NOK and is named there, whatever kind of binding it is. A disabled binding is now graded High (was Medium).
- Backups of different servers can no longer give PASS.

### Fixed

- Command line: an unreadable backup ended with exit code 1, the code for FAIL; it now ends with 2.

## [2.5.0] - 2026-12-09

### Added

- **Bind like a reference system**: add the backup (or exports) of a bound system built the same way as a second, read-only input. Each unit of the new system is bound like its nearest-named unit there (unit names swapped in every name; server may differ), and everything else like the same folder there; floor plans and other objects named after a unit follow its new name. Covers every binding kind the reference has, including names chosen by hand.
- **Bind automatically**: one click finds the rules, adds them, builds the preview and selects only the certain proposals; similar names, moved objects, inferred tasks and default alarm properties wait for your review.
- **Never assume**: a unit never reads a sibling unit's own object (new status *Another unit's object*, refused unless you choose it); a copy never points a new object at another equipment's points and copies between equipment are no longer suggested; objects are found inside their own unit first when folders were renamed; alarms read the property your existing alarms of that type read.
- New workflows **Program task** (each program's `Task`) and **Graphic links** (`X.Link` slots to graphics, trend logs, schedules).
- Trend logs named with a suffix (`_TL`, `-TL`, `_Trend`, `_Log`), graphic `X.OutOfService` / `X.Reliability` slots, "Sensor Fault" alarms and analog IO outputs read back by variables are matched.
- Workflow guide section A: binding a new system like a bound one.

### Changed

- Binding Studio engine 4.5 (manifest `tool_version`).

## [2.4.0] - 2026-12-09

### Added

- **Server backups in Binding Studio**: a `.xbk` (or the `.zip` holding it) is read as the whole server, read-only: every object, binding and graphic/program slot. It validates the whole server alone and supplies the context for the exports you bind; an export always owns its own objects and receives the written references. Proposals whose object is only in the backup show **Export needed** with the folder to export.
- **Replicate a unit's bindings**: another unit (FCU, fan, lighting zone) takes every binding of a template unit with the equipment tag swapped (`A-1` → `A-2`, `Zone 1` / `zone 1` / `Z1` → `Zone 2` …), in destinations and sources. Field points wired to another IO module or folder are found by name (marked for review); shared objects (tasks) are kept; links to other units' graphics are kept or turned into the link back to the template. Suggested for every unit that misses bindings its siblings have.
- **Generate units from a template**: from a Special export of one bound unit, new units are written as new XML files with the tag swapped in names, descriptions, values and references; references whose target does not exist are left out and listed. Candidate units are offered from the field-device folders (with how many of their references were found).
- **Modbus analog commands**: internal AV → Modbus AnalogOutput.
- **Validation**: 4 new rules (29): bindings to deleted objects, bindings the server marks invalid, units that differ from most of their siblings, units that read another unit's object.
- Modbus gateways with one folder per unit and names that differ only by separators (`FCU 1-A-02_Sts` / `FCU-1-A-02_Sts`) are suggested.
- Step-by-step binding workflow guide: `context/tools/binding-studio-workflow.md`.

### Changed

- Binding Studio engine 4.4 (manifest `tool_version`).

## [2.3.0] - 2026-12-03

### Added

- **Copy bindings from a reference**: a new graphic or program takes the bindings of the old one, slot by slot, even when slot names differ by separators, leading zeros (`P-002` / `P-02`) or member name (`Start Stop.Value` / `Start Stop.SysCmd`, marked for review). Suggested automatically for graphics and programs with unbound slots.
- **Internal variables as the hub**: new workflows program output → internal variable and any point (BACnet, IO, another variable) → internal variable; program inputs named like an alarm read the alarm state. Workflows are grouped in four sections in the rule editor.
- Explicit choices can name the property (`/path#Property`), e.g. one output of a program.

### Changed

- Rules for application workflows may overlap: they are planned in a fixed order and a later rule only decides what earlier rules left open (Modbus rules unchanged).
- Screen texts and the tool summary describe all workflows, not Modbus only.

### Fixed

- A relative reference that climbed above its server was resolved to a path outside the server; it is now listed as unresolved.
- An export's location could not be inferred when the only evidence was another export that itself still had to be placed (inference now runs in passes).

## [2.2.0] - 2026-12-03

### Added

- **Binding Studio: all application bindings.** New workflows besides Modbus: IO point → internal variable, internal variable → IO output, point → alarm (`MonitoredVariable`; `_Flt` enumeration alarms read the IO point's Reliability), point → trend log, point → program input, point → graphic (`X.Value` and `X.Display.AlarmState` slots). Suggestions offer one rule per workflow and top folder.
- **Similar-name matching** (`similar`): names that differ by separators, case, equipment words, a dotted prefix or BMS abbreviations (Sts/Status, Flt/Fault, Pwr/Power, …) are matched within the folder structure. Tags with numbers never match loosely; generic names must come from the destination's own equipment folder; unclear cases are left ambiguous with ranked candidates.
- **Candidate picker**: choose a source for an ambiguous row; the full-path choice is stored in the rule and the mapping file. Review shows how each row matched.
- **Export location**: an object exported from a sub-folder (e.g. one graphic) is placed in its real folder (inferred, editable), and replaces its copy in the Application export.

### Fixed

- An export of a single graphic or folder was rejected ("Reference escapes root"); unresolvable references are now listed instead of failing the file.

## [2.1.0] - 2026-12-03

### Added

- **Binding Studio** tool (port of Binding Studio 4.0 to the browser): XML export inventory, evidence-ranked rule suggestions, rule editor and mapping files, decision review with the export gate (validate → acknowledge → ZIP package), validation of all bindings (25 rules) with CSV.
- Safe XML core (`src/core/xml.js`: strict scanner with exact offsets, DTD/entity refusal, limits) and SHA-256 helper.
- Context system: `CLAUDE.md`, `context/` (overview, architecture incl. scaling plan, UI, code standards, AI workflow rules, progress tracker, per-tool files, build plan and specs).
- Registry contract test: every tool loads, exposes `mount`, has a stylesheet and a context file.

### Fixed (vs Binding Studio 4.0)

- Exports with the same file name could be patched into the wrong file (documents now have unique ids).
- An explicit name map did not match when a source prefix/suffix rule was set.
- An identical export added twice was validated twice.
- Several references into one self-closing element produced overlapping edits.
- The diff marked unchanged lines between two nearby insertions as changed.

### Changed

- `docs/` moved into `context/`.

## [2.0.0] - 2026-12-03

### Added

- Database Validation Check List: all 18 sign-off criteria evaluated automatically (OK / NOK / Site test / N/A) with remarks and evidence, plus additional checks (graphics, BACnet, entered setpoints, engineering added after the upgrade).
- Per-point roll-up: for every IO point, value object and BACnet/Modbus point, its settings, value, forcing, the bindings into it and the bindings that read from it.
- Excel report: "Database Validation" sheet in the sign-off layout, "Checklist Evidence" and "Points" sheets.
- Object details now list every property and binding of the object.
- b3 controller script programs are compared line by line.
- Multi-tool shell (`src/shell/`) with a tool registry, so more tools can be added.
- ESLint, Prettier, CI (lint, format, tests), Dependabot, contribution and security guides.

### Changed

- New interface in the brand colours (green #169E49 and white) with the wizard logo.
- Values written by a binding are reported as live values (Info), not as differences.
- Properties that were empty before the upgrade and are filled in by the new version are reported as Info.
- Repository layout: `src/core/`, `src/shell/`, `src/tools/upgrade-validator/`, `scripts/` (was `tools/`).

## [1.0.0] - 2026-12-02

### Added

- First release: compare two `.xbk` backups (objects, properties, bindings, programs, graphics, IO points) in the browser and export an Excel report.
