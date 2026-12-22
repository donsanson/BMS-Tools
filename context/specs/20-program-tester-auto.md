# Unit 20: Program Tester, automatic testing ("Test all")

**Status:** design approved by the user 2026-12-22 ("both, sounds right, go ahead"). Builds on unit 19 (`19-program-tester.md`, `context/tools/program-tester.md`).

## Why

Engineers test programs by forcing values one by one in EBO. That is slow and nobody can say afterwards what was covered. The user wants the Program Tester to run every program of a backup by itself, try the whole logic, and give one clear result, for upgrade work and for any other backup.

The tool cannot know what a program is meant to do. It can prove that every part of the logic ran, show what each output does, and compare with something the engineer trusts. The user chose **both** references:

1. the same program **before the upgrade** (a second backup), and
2. **expected results the engineer approved once** (a test sheet in Excel).

## Goals

1. One button, "Test all programs", tests every Function Block and Script program of a backup without any input from the engineer.
2. **Coverage:** the tool creates the inputs itself and keeps going until every goal of the logic was reached, or the budget is used. It says what it could not reach.
3. **Behaviour:** for every output, the logic in plain words, and the test cases with the values the tool saw.
4. **Findings:** likely mistakes, found without expected results.
5. **Before / after:** with a second backup, the same test cases run on both versions of every program; each program is **Same** or **Different**, with the first difference.
6. **Test sheet:** the report contains the cases as rows with expected outputs. The engineer corrects them against the sequence of operation and loads the file back; each row is then **PASS** or **FAIL**.
7. One Excel report for the whole backup.
8. Works on **any** backup the Program Tester can open, not only the eight test sites: what cannot be tested is listed with the reason, never skipped silently.

## Not in this unit

- Several programs together (a point written by one program and read by another). Each program is tested alone, as in unit 19.
- Graphics.
- A live server or controller. So script line timing (`Goto`, `TS`, `Wait`) per cycle, what a controller gives after a division by zero, and `MOD` of a negative or non-whole number stay unproven; the tester says so instead of guessing ("How sure" in `context/tools/program-tester.md`).
- Proving script outputs against a backup: it holds only the values of the points a script is bound to, saved at other moments. Script logic is proven against the S2FB converter instead.
- Saving anything in the browser: the test sheet lives in the Excel file the engineer keeps.
- The Windows app: it stays the Upgrade Validator only.

## Anti-goals

- Never say "logic correct". The words are "reached", "same as before", "PASS against your test sheet".
- Never guess a value: an output without a certain value is a finding with its reason (rule 1 of unit 19).
- Results must not depend on the speed of the computer: the same backup gives the same cases and results every time (fixed seed, budget in cycles, not in seconds).

## Coverage goals

A goal is something the logic can do. The tool tries to make each one happen at least once.

**Function Block**

| Goal | Reached when |
|---|---|
| Each block with an On / Off output (BI not counted) | its output was On once and Off once |
| Each comparison inside a formula (`<`, `>`, `<=`, `>=`, `=`, `!=`) | it was true once and false once |
| Each `?:` choice | both branches were taken |
| Each DELAY | its output followed the input after the delay (ran out) and the input changed back before the delay ended (interrupted), for an on-delay and an off-delay where the setting is above 0 |
| Each output | it had two different values |
| Each PIDA | its output was at UMin, at UMax and between them (Info only: a loop may never need a limit) |

**Script**

| Goal | Reached when |
|---|---|
| Each source line with a statement in the main program | it ran |
| Each `If` / `Else If` condition | it was true once and false once |
| Each output | it had two different values |

Functions called by a script count through their callers. A script function is not tested alone (as in unit 19).

Coverage of a program = reached goals ÷ goals. Goals that the tool proves cannot be reached are not possible here; unreached goals are listed as "not reached", never as errors.

## How the tests are made

Pure engine module(s), no DOM, deterministic.

1. **Free inputs** = the program's inputs and settings. Digital: 0 and 1. Analog: the values found in the logic, near every number the program compares with (−1, −0.1, 0, +0.1, +1 around it), 0, 1, 100, the saved value, and values from the search in step 4.
2. **Cases.** A case starts as after a restart (unit 19 rule 4) at a clock time (below). It is a list of steps: set some inputs, then hold for a time. **The first step sets every input**, so a case never depends on the values saved in a backup. **Settings keep the value of the backup the case runs on**, unless a step sets them: so a setting that changed between two backups shows up in every case that does not touch it. Script outputs and variables start at 0 in a case (not at the value of their point), for the same reason. Hold times are one cycle, each time scale of the program (DELAY times, the unit of a runtime counter RT, numbers a script compares `TS` with) and one cycle less, and a long hold (twice the longest delay, at least 10 cycles).
3. **Search.** Cases are made with a seeded random generator (seed from the program path) and kept only when they reach a new goal. Kept cases are varied (an input changed, a hold shortened or lengthened) to reach more. It stops when all goals are reached, when nothing new was reached for a while, or when the cycle budget is used.
4. **Comparisons that are not reached** get a directed search: the tool watches both sides of the comparison and moves one input at a time (larger and larger steps, then halving) until the comparison changes. This finds limits that are hidden behind formulas (`A*1.8+32 > 80`).
5. **Small programs without memory** (no block or statement that remembers or counts time) get every combination of the candidate values when there are at most 4,096; the report then says "all combinations".
6. **Clock.** A case starts on Monday 5 January 2026 at 00:00:00 unless it says otherwise. When a program uses SECOND, MINUTE, HOUR, WDAY or a script's `Date`, the search may start a case at another time: every day of the week, and on every day five cycles before each hour and minute the program compares with, and their combinations. The start is part of the case (`Clock = Tue 07:59:55` in the test sheet).
7. Each kept case is shortened (steps removed while it still reaches the same goals), so a person can follow it.

Budget: at most 200,000 cycles per program, and at most 1,000 cases kept. Both are constants in the code.

## Findings (no expected results needed)

| Finding | Level |
|---|---|
| A goal was not reached: logic that never switches, a condition that is never true, a line that never runs | Check |
| An input or setting that is not connected to any output (no path in the diagram, never read in the script) | Check |
| An input or setting that is connected but did not change an output in the tested cases | Info |
| An output that never changed | Check |
| An output without a certain value in a case (division by zero, square root of a negative number, …), with the case | Check |
| `&` or `|` between numbers (the hint of unit 19) | Check |
| The program cannot be tested, with the reason (unknown block, flow type FallThru, no diagram, …) | Check |
| PIDA never at a limit | Info |

Each finding names the program, the block or line, and when there is one, the case that shows it.

## Behaviour in plain words

For every output of a Function Block program: the logic as one line built from the diagram, back to the inputs, settings and memory blocks, for example `Fan = DELAY on 60 s (Run AND NOT Fire)`. Formula letters are replaced by what is wired to them. Long lines are cut with "…". For a script: the source lines that set the output.

## Before / after

- Programs are matched by path (case does not matter), then by name when it is unique on both sides.
- The cases of both versions are run on both versions. Outputs are compared at the end of every hold, and the times at which an output changes must agree within one cycle of the slower program. So a different cycle time alone is not a difference; a different cycle time that makes a delay or a controller behave differently is.
- Result per program: **Same**, **Different** (first case, time, output, before value, after value), **Only before**, **Only after**, or **Not testable** (with the reason).
- A program whose logic text is identical is still run: settings and cycle time may differ.

## Test sheet

The report's sheet "Test sheet" has one row per check:

| Program | Case | Time (s) | Set | Expected | Result | Note |
|---|---|---|---|---|---|---|

- `Set`: the inputs set at that time, `Name = value; Name = value`; the first row of a case sets every input and may set `Clock`. Settings appear only when the case sets them, so a later backup with another setting can give FAIL. `Expected`: the outputs at that time, in the same form. A time that is not a whole number of cycles means the last cycle at or before it.
- Rows are made at every time an output changed and at the end of each hold.
- The engineer changes `Expected` where the program is wrong for the sequence of operation, may delete rows and may add cases (a new case number, its rows in time order).
- Loading the sheet with a backup runs every case and fills `Result` with PASS or FAIL (`FAIL: Fan is Off, expected On`). A row of an unknown program or name is reported, not skipped.
- Values: On / Off or 1 / 0 for digital, numbers with a tolerance of 0.01 or 0.1 % for analog.

## Screen

On the Program Tester page, after a backup is opened, a panel above the program list:

- **Test all programs** button, with progress ("Program 12 of 102 …") and Stop.
- Optional: **Before upgrade** drop area for a second backup, and **Test sheet** to load an `.xlsx`.
- Result table: program, kind, coverage, findings, before / after, test sheet. Filter: all / with findings / different / FAIL.
- Clicking a program opens it in the bench of unit 19 with its cases. **Replay** a case: the bench restarts, forces the case's values and runs to the end, so the engineer can follow it in the diagram or the code.
- **Download Excel report**.

The page keeps answering during the run (work in slices with `await`). Same look as unit 19 (impeccable, `ui-context.md`).

## Excel report

Sheets: **Summary** (backup, before backup, test sheet, date, counts, verdict line per program), **Findings**, **Not reached**, **Differences**, **Behaviour**, **Test sheet**. Same style as the Upgrade Validator (`src/core/excel.js`). File name `Program test <server> <date>.xlsx`.

## Command line

`node scripts/test-programs.mjs <backup.xbk> [--before <backup.xbk>] [--sheet <file.xlsx>] <report.xlsx>`, same engine. Used for acceptance on real backups.

## Verification

- [ ] Unit tests with made-up programs: every goal kind reached; a hidden limit behind a formula found; a contradiction (`A>5 AND A<3`) reported as not reached; an unused input reported; division by zero reported with its case; all combinations for a small program; same results twice (seed).
- [ ] Before / after: identical programs are Same; each kind of planted change (AND / OR, `<` / `>`, NOT removed, set / reset swapped, delay 5 s longer, setting changed) is Different. On the real backups at least the 297 of 304 planted changes the stress test of unit 19 found, aiming for all.
- [ ] Test sheet: the report loaded back gives PASS on every row; one changed `Expected` gives exactly one FAIL; unknown names are reported.
- [ ] All programs of the 16 real backups: no crash, coverage per program in the summary, before / after Same for every program of each site.
- [ ] A made-up backup with an unsupported block, a FallThru script and a program without diagram: each listed as not testable with its reason, the others tested.
- [ ] Screen: run, stop, replay, filters, download; no console errors; 375 px without sideways scroll; every control named.
- [ ] `npm run check` green.
