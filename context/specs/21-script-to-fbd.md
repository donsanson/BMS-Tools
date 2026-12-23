# Unit 21 — Script to Function Block (BMS Tools tool)

Status: approved 2026-12-22; built 2026-12-23 on branch `script-to-fbd` (plan: `21-script-to-fbd-plan.md`).

## Why

Engineers convert EBO Script programs into Menta Function Block programs. Today that is the S2FB Converter: a Windows exe (Python, about 3,300 lines) that needs EBO WorkStation on the same PC for its load check. As a BMS Tools tool it runs in any browser, offline, with the files staying on the computer like the other tools. It is also checked by the Program Tester's simulators, whose blocks were compared with the Menta editor (unit 19).

## Goals

- Drop the script exports (`.xml`, one or many, or a folder), with the function files the scripts call (for example Range, PIDfct). Plain `.txt` scripts are accepted as well.
- For every program, give exactly what the desktop converter gives, from the same input:
  - the `.aut` to load in EBO;
  - the report (what to bind, the logic of every block, the test results);
  - the `FBP_<program>.xml` import file;
  - `summary.csv`;
  - `HOW TO LOAD IN EBO.txt`.
- The same form choice and the same refusals as the desktop converter (1.3.0):
  - simplified only when it matches the script on every scan, otherwise exact (line by line);
  - same-cycle latches;
  - powers as the Menta editor reads them;
  - refused constructs named with their line.
- The PIDA option, on by default, as in the desktop converter.
- A self-test that does not rely on the converter's own model: each converted diagram runs in the Program Tester's block simulator next to the script in its script simulator, with seeded inputs, compared every cycle (3,000 cycles). A program that differs is **Failed**, and the report shows the first cycle that differs, with its inputs. This is the check `test/program-s2fb.test.mjs` already makes.
- The diagram is drawn on screen (the Program Tester's drawing), so a person can read what was made before loading it.
- Downloads:
  - all programs in one `.zip`;
  - one program's files on their own.

## Ruling: the checksum line (2026-12-22)

The desktop converter's final `.aut` ends its diagram with `:NNNNN`, a checksum that only the Menta editor computes. The converter's rulebook says it must never be guessed. Tested in the Menta editor 7.1 with a made-up diagram:
- A wrong checksum is refused: "Errors detected in file … Line: 13".
- No checksum line: the file opens cleanly, with no message.
- File > Save then writes 1993. That is the number the desktop converter's run wrote for the same diagram, so the checksum depends only on the content.

So this tool writes the `.aut` without the checksum line, and the editor adds it at step 4 of "How to load" (File > Save). "Same files" in this spec means the desktop converter's files without that line. The XML import file carries the same `.aut`. The report says "checksum: added by the Menta editor when you save the program".

## Not in this unit

- The check that the Menta editor loads the `.aut`. A browser cannot start the editor. EBO compiles the `.aut` when it is saved (step 4 of "How to load"), so a file it refuses shows there. The report says it was not load-checked.
- The equipment supervision generator (`equip2fbd`): a separate tool.
- Settling the rules that no controller has proven (MOD of negative or non-whole numbers, division by zero, roots and logs of non-positive numbers, `Wait` timing). They stay as in the desktop converter and are listed as unproven in every report that uses them (see `context/tools/program-tester.md`, "How sure").
- Replacing the desktop exe. It stays until this tool has given identical files on the real exports. Retiring it is a separate decision.
- The Windows Upgrade Validator app: it stays the validator only.

## Anti-goals

- Never a second set of conversion rules. The port gives the same bytes as the desktop converter. Where they differ, one of them has a bug, and it is fixed in both (the desktop converter first, with its test).
- Never a diagram that differs from its script delivered as converted.
- Nothing leaves the computer. No network calls.
- The public repo gets the conversion rules in our own words (`context/tools/script-to-fbd.md`). It never gets the converter's site lessons, real exports, or real program or point names. The test scripts are made up.

## How it is proven

1. **Same files as the desktop converter.** Made-up scripts covering every rule are committed with the `.aut`, report and XML that the desktop converter wrote for them. The test requires identical text, apart from the date line.
   - Locally, not committed: the same comparison on every real export in `.local-test`.
2. **The diagram does what the script does**: the cross-check with the Program Tester's simulators above, on every made-up script.
3. **Planted faults**: changing a rule in the port (a latch one cycle late, `>=` as `>`, a lost sign of a power) fails both checks.
4. **Load check, once by hand**: the made-up `.aut` files from the port, loaded in the Menta editor with the desktop converter's load check, all accepted.

## Screen

The same three steps as the desktop converter, in the BMS Tools shell:
1. **Script programs**: a drop zone and the list.
2. **Options**: PIDA, pictures.
3. **Convert**: the results table, with these columns:
   - Program;
   - Result (Converted, Failed, Function, Refused);
   - Form;
   - Details.

Selecting a row opens the drawer with the report, the diagram and the self-test. "How to load in EBO" is shown on the page.

Tool id `script-to-fbd`, class prefix `sf-`. The name in the navigation is "Script to Function Block".

## Verification

- [x] Identical `.aut`, report and XML to the desktop converter 1.3.0 on every committed made-up script, apart from the places on the sheet. The differences on purpose, most from the review, are in `context/tools/script-to-fbd.md`; real exports were identical before it.
- [x] Every converted diagram equals its script for 3,000 cycles in the Program Tester's simulators. A planted difference is reported as Failed, with its cycle.
- [x] The refused constructs give the same message and line as the desktop converter.
- [x] The made-up `.aut` files load in the Menta editor (once, by hand).
- [x] Zip and single downloads open, and the files in them equal the ones on screen.
- [ ] Screen: keyboard only, 375 px without sideways scroll, no console errors, works offline.
- [ ] `npm run check` green. Docs updated: tool notes, README, CHANGELOG, progress tracker.
