# Program Tester "Test all": implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a "Test all programs" run that covers the logic of every program of a backup by itself, compares with the backup before the upgrade and with an engineer's test sheet, and writes one Excel report.

**Architecture:** the simulators of unit 19 get two small options (a probe that reports comparisons and branches, and a fresh start for cases). New pure engine modules build goals, run cases, search for cases, describe outputs, compare versions and read / write the test sheet; one async module runs a whole backup in slices. A panel on the Program Tester screen and a command line use that module.

**Tech stack:** vanilla ES modules, Node `node --test`, ExcelJS (vendor) for the report and for reading the sheet, no new dependencies.

**Spec:** `context/specs/20-program-tester-auto.md` (read it first; this plan argues from it).

## Global constraints

- Engine modules are pure: no DOM, no clock, no `Math.random`; randomness from `seeded(text)` (Task 3), the clock passed in.
- Budget: `MOST_CYCLES = 200_000` per program, `MOST_CASES = 1_000` kept cases, all combinations when `≤ 4_096`.
- Default case start: Monday 5 January 2026 00:00:00 local time.
- Analog candidates around every compared number n: n−1, n−0.1, n, n+0.1, n+1; plus 0 and the saved value.
- Values in the sheet: digital On / Off (also 1 / 0 when read); analog tolerance `max(0.01, |expected| × 0.001)`.
- Words: never "correct"; use reached, same, different, PASS, FAIL, not reached, cannot be tested.
- No file over 1,000 lines; names in the engineer's words; JSDoc on exports.
- Never commit real backups, names or paths. **Commit only when the user asks** (repository rule): the "check" step of each task replaces the commit step.

## Review focus

1. **A program that cannot run at all** (unsupported block, FallThru, no diagram, function): listed as cannot be tested with the reason; the run goes on. Test in Task 7.
2. **An input with no saved value and a setting with none:** cases set every input, so it still runs; a setting without value uses its diagram parameter (unit 19). Test in Task 4.
3. **A program that gives "no value" in every cycle** (division by zero at the start): coverage 0 %, one finding with the case, no endless search. Test in Task 5.
4. **A sheet edited by hand:** extra spaces, "on"/"ON"/"1", comma decimals, rows out of order, a deleted case, an unknown program or name. Read without crashing, unknown ones reported. Test in Task 8.
5. **Very long delays** (hours): hold times come from the program, so the run uses `run(seconds)` and still ends within the cycle budget; goals beyond the budget are not reached, not an error. Test in Task 5.

---

### Task 1: Probes in formulas and simulators

**Files:** modify `src/tools/program-tester/formula.js`, `simulator.js`, `script-simulator.js`; test `test/program-auto.test.mjs` (new).

**Interfaces, produces:**
- `compileFormula(source, { probe })`; `probe(index, kind, a, b)` is called for each comparison (`kind` = the operator, `a`, `b` its sides) and each choice (`kind` = `"?"`, `a` = 1 when the yes branch is taken). `index` counts comparisons and choices from left to right in the text; `compileFormula(...).decisions` = `[{index, kind, text}]`.
- `createSimulator(program, { start, probe, fresh })`: `probe(blockId, index, kind, a, b)` from formulas. `fresh: true` has no effect for Function Block programs; for scripts outputs and own variables start at 0.
- Script simulator: `probe(line, index, kind, a, b)` for each comparison in an `If` condition (index from left to right in that line), and `trace` as today.

- [ ] Test `formula probes report every comparison and choice`: `compileFormula("A>2&B<=C?1:0", {probe})` called with `[3,1,1]` reports `(0,">",3,2)`, `(1,"<=",1,1)`, `(2,"?",1)`; `.decisions` has 3 entries.
- [ ] Test `a script started fresh starts outputs at 0`: a script whose output point is saved as 5 reads 0 after one cycle that does not set it, with `fresh: true`; 5 without.
- [ ] Implement; run `node --test test/program-auto.test.mjs` and `node --test test/program-tester.test.mjs`: all pass.

### Task 2: Goals of a program

**Files:** create `src/tools/program-tester/goals.js`; test in `test/program-auto.test.mjs`.

**Interfaces, produces:** `listGoals(program) → Goal[]`, `Goal = {id, kind, where, text, level}`:
- `kind`: `"on"`, `"off"` (block output), `"true"`, `"false"` (comparison or If), `"branch-yes"`, `"branch-no"`, `"ran-out"`, `"interrupted"` (DELAY, per direction with a setting above 0), `"changes"` (output), `"line"` (script), `"at-min"`, `"at-max"`, `"between"` (PIDA, level `"Info"`).
- `where`: Function Block `{block}` or `{block, index}`; script `{line}` or `{line, index}`; output `{output: name}`.
- `id` is a stable text like `"b12:on"`, `"b7:2:true"`, `"l14:1:false"`, `"out:Fan:changes"`.
- `markReached(goals, observation) → Set<id>`: `observation` is what Task 4 collects for one cycle (below).

- [ ] Test `goals of a made-up Function Block program`: diagram BI A, BI B, XPB `{A&B}`, DELAY (5,0), SR, BO OUT gives exactly the ids for the XPB on/off, DELAY on/off/ran-out/interrupted (on side only), SR on/off, OUT changes, and the XPB has no comparison goals.
- [ ] Test `goals of a script`: one If with `A > 3 and B < 2`, two statements: line goals for each statement line, true/false for both comparisons and for the If, output changes.
- [ ] Implement; tests pass.

### Task 3: Seeded random numbers and candidate values

**Files:** create `src/tools/program-tester/candidates.js`; test in `test/program-auto.test.mjs`.

**Interfaces, produces:**
- `seeded(text) → () => number` in [0,1), same text same series (hash of the text, then mulberry32).
- `candidatesFor(program) → Map<name in lower case, number[]>` for inputs and settings, as in the global constraints; digital `[0, 1]`.
- `holdTimes(program) → number[]` seconds: one cycle, each DELAY time and that time minus one cycle, the long hold `max(2 × longest delay, 10 × cycle)`; script `TS` numbers compared work like delays.
- `clockStarts(program) → Date[]`: only the default when no clock block / `Date`; otherwise also every weekday 00:00:00 and 10 s before each compared hour (0–23) and minute (0–59).

- [ ] Test `seeded series repeat` and `candidates come from the numbers the program compares with` (`{A>26}` on a real input gives 25, 25.9, 26, 26.1, 27, 0 and the saved value; digital input gives 0, 1).
- [ ] Implement; tests pass.

### Task 4: Running a case

**Files:** create `src/tools/program-tester/cases.js`; test in `test/program-auto.test.mjs`.

**Interfaces:**
- `Case = {clock: Date, steps: {set: {[name]: number}, hold: seconds}[]}`; the first step sets every input (spec).
- `runCase(program, testCase, { goals }) → {checks, reached: Set<id>, problems, cycles}`:
  - `checks`: `[{time, outputs: {[name]: number|null}, reason?}]` at every output change and at the end of each hold; `null` with `reason` when there is no certain value.
  - `reached`: goal ids met in this case (using the probes of Task 1 and block values after every cycle).
  - `problems`: `[{time, output, reason}]`, first occurrence of each reason.
- Settings not set by the case keep the program's saved values (spec). Script: `fresh: true`.

- [ ] Test `a case sets inputs, holds and records the output changes`: on-delay 5 s program, case A=1 hold 10 s → checks at 5 s (OUT 1) and 10 s; goals ran-out reached, interrupted not.
- [ ] Test `an input without a saved value still runs` and `a setting not set by the case keeps the backup value`.
- [ ] Implement; tests pass.

### Task 5: Search (exploration)

**Files:** create `src/tools/program-tester/explore.js`; test in `test/program-auto.test.mjs`.

**Interfaces, produces:** `explore(program) → Exploration`:
`{goals, reached: Set<id>, cases: Case[], allCombinations: boolean, cycles, problems, testable: true}` or `{testable: false, reason}`.

Algorithm (spec "How the tests are made"):
1. Not testable when `createSimulator` throws or the program is a function.
2. No memory blocks / statements and the product of candidate counts `≤ 4_096`: run each combination as a one-step case with the long hold; `allCombinations = true`.
3. Otherwise: seeded loop. New case = 1–6 steps, each step sets 1–3 inputs to candidates (first step all inputs), hold from `holdTimes`, clock from `clockStarts`. Keep a case when it reaches a new goal; with probability 0.5 vary a kept case instead of making a new one. Stop when all goals are reached, after 300 cases without a new goal, or at the budget.
4. Directed search for each comparison goal still open: pick an input it depends on (upstream in the diagram; any input for a script), try value + d for d = ±1, ±10, ±100, …, ±10⁶, then halve between the last two values while the comparison side difference `a − b` changes sign; keep the case that flips it.
5. Shorten each kept case (drop steps from the end, then single steps) while it still reaches the same new goals.

- [ ] Test `every goal of a small latch program is reached` (SR with two inputs and a 5 s delay: 100 %).
- [ ] Test `a limit behind a formula is found`: XPB `{A*1.8+32>80}` reaches true and false.
- [ ] Test `a contradiction is not reached`: `{A>5&A<3}` true stays open.
- [ ] Test `small logic without memory gets all combinations`: 3 digital inputs → 8 cases, `allCombinations`.
- [ ] Test `same program twice gives the same cases`.
- [ ] Test `no value in every cycle ends`: `{100/A}` with A only 0 possible (A from a setting 0, no input): finishes, problem reported.
- [ ] Test `a 2 h delay is still handled`: ran-out reached within budget.
- [ ] Implement; tests pass.

### Task 6: Findings and behaviour in plain words

**Files:** create `src/tools/program-tester/findings.js`, `src/tools/program-tester/describe.js`; tests in `test/program-auto.test.mjs`.

**Interfaces, produces:**
- `findingsOf(program, exploration) → [{level: "Check"|"Info", text, where, case?}]` for the rows of the spec's findings table. "Input changed no output": re-run the kept cases with that input held at its first value; no output check differs.
- `describeOutputs(program) → Map<output name, text>`: Function Block expression back to inputs, settings and memory blocks, e.g. `Fan = DELAY on 60 s (Run AND NOT Fire)`; formula letters replaced by the wired names; cut at 300 characters with "…". Script: the source lines that set the output, joined with " | ".

- [ ] Tests: `an unused input is found`, `a division by zero is a finding with its case`, `& between numbers is a finding`, `behaviour line of a delay, NOT and AND`.
- [ ] Implement; tests pass.

### Task 7: Before / after

**Files:** create `src/tools/program-tester/versions.js`; test in `test/program-auto.test.mjs`.

**Interfaces, produces:**
- `matchPrograms(before[], after[]) → [{before?, after?}]` by path (case ignored), then unique name.
- `compareVersions(before, after, beforeExploration, afterExploration) → {result: "Same"|"Different"|"Only before"|"Only after"|"Not testable", reason?, first?: {case, time, output, before, after}}`. Both sets of cases on both versions; values at every check of the before run; change times may differ by one cycle of the slower program.

- [ ] Tests: identical → Same; for each planted change (AND→OR, `<`→`>`, NOT removed, SR inputs swapped, delay +5 s, setting changed in the after backup) → Different with a first difference; only one side → Only before / Only after; unsupported block on one side → Not testable.
- [ ] Implement; tests pass.

### Task 8: Test sheet

**Files:** create `src/tools/program-tester/sheet.js`; test in `test/program-auto.test.mjs`.

**Interfaces, produces:**
- `sheetRows(results) → [{program, case, time, set, expected}]` from the kept cases (rows at checks, spec format; `Clock = Mon 00:00:00` in the first row when the case uses the clock).
- `readSheetRows(rows: (string|number)[][]) → {cases: Map<program path, Case & {rows}>, problems: string[]}` from the cell values of the "Test sheet" sheet (header row found by its titles).
- `checkSheet(program, sheetCases) → [{row, result: "PASS"|"FAIL", text}]`.

- [ ] Tests: `the report's rows read back give PASS everywhere`, `one changed expected value gives one FAIL with the text`, `hand-edited values are read` (" on ", "OFF", "1", "26,5"), `unknown program and unknown name are problems`.
- [ ] Implement; tests pass.

### Task 9: Whole backup and Excel report

**Files:** create `src/tools/program-tester/test-all.js`, `src/tools/program-tester/test-report.js`, `scripts/test-programs.mjs`; test `test/program-auto.test.mjs`, real backups `test/program-auto-site.test.mjs` (skips without `.local-test`).

**Interfaces, produces:**
- `testBackup(programs, { before?, sheet?, onProgress?, shouldStop? }) → Promise<BackupResult>`, yields after each program (`await` a resolved promise; in the browser the view passes a yielding `onProgress`). `BackupResult = {programs: [{program, exploration, findings, behaviour, versions?, sheet?}], before?: {...}, stopped}`.
- `buildTestWorkbook(result, ExcelJS, meta) → Promise<Uint8Array>`: sheets Summary, Findings, Not reached, Differences, Behaviour, Test sheet (spec); `testReportName(meta)`.
- CLI as in the spec; prints one line per program and the totals.

- [ ] Test `a made-up backup with an unsupported block, a FallThru script and a program without diagram`: three cannot-be-tested rows, the rest tested.
- [ ] Test `the workbook has the six sheets and its Test sheet reads back` (ExcelJS from `vendor/exceljs.min.js` in Node as `report` tests do).
- [ ] Site test: every program of each real backup: no crash, before / after Same for every matched program; planted changes on the after side (as unit 19's stress test) → Different for at least 297 of 304, target all; prints coverage.
- [ ] Implement; tests pass; `npm run check` green.

### Task 10: Screen

**Files:** modify `src/tools/program-tester/markup.js`, `view.js` (keep under 1,000 lines: put the new panel in `auto-view.js`), `assets/css/tools/program-tester.css`; docs `context/tools/program-tester.md`, `README.md`, `CHANGELOG.md`, `context/progress-tracker.md`, `context/specs/00-build-plan.md`.

**Interfaces:** `createAutoPanel(root, { programs, openProgram(p), replay(p, testCase) })` in `auto-view.js`; `view.js` gets `replay(program, testCase)`: restart, set the clock start, force each step, run each hold.

- [ ] Panel as in the spec: Test all, Stop, Before upgrade drop, Test sheet input, progress in `role="status"`, result table with filter, Download Excel report; row opens the program with its case list and Replay.
- [ ] Browser check with a real backup and the before backup: run, stop, replay, filters, download; no console errors; 375 px without sideways scroll; every control named (impeccable craft floor).
- [ ] Docs updated; `npm run check` green; name scan of the changes clean.
