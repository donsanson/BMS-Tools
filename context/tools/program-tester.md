# Tool: Program Tester (`program-tester`)

## Purpose
Test a Script or Function Block program of a server backup without a server: force inputs, let time pass, watch the outputs, see why. **Test all programs** (unit 20, spec `20-program-tester-auto.md`) does it for every program of the backup: cases that cover the logic, findings, before / after and a test sheet with PASS / FAIL.

## Inputs / outputs
- In: one `.xbk` / `.xbk.zip`, SBO or EBO, or one Function Block program as `.aut` (no saved values, no bindings, cycle of 1 s assumed). Optional for Test all: the backup from before the upgrade, and a corrected Test sheet (`.xlsx`).
- Out: screen; Test all also gives an Excel report (`Program test <server> <date>.xlsx`: Summary, Findings, Not reached, Differences, Logic, Coverage, Behaviour, Test sheet). Logic: what each program does; Coverage: every goal, Reached or Not reached, and the case that proved it (numbered as in the Test sheet).
- Command line: `node scripts/test-programs.mjs <backup.xbk> [report.xlsx] [--before <backup.xbk>] [--sheet <file.xlsx>]` (exit 0 tested, 1 something to check, 2 nothing tested).

## Module map (`src/tools/program-tester/`)
| File | Role |
|---|---|
| `programs.js` | Snapshot → programs: inputs, outputs, settings (saved, forced, point, digital), cycle time, diagram or code, functions |
| `diagram.js` | Diagram text (`AutFile`) → blocks with place, wires with corners, notes. An unknown line is an error |
| `formula.js` | Formula of an expression block |
| `points.js` | Which blocks are inputs, outputs and settings, and which of them are On/Off or whole |
| `curves.js` | Blocks with settings but no memory: LIMIT, MAX, MIN, PRCNT, CURVE, VECTOR, POLY, ENTH |
| `memory.js` | Blocks with memory: `NEXT_CYCLE` (result one cycle later) and `TIMED` |
| `simulator.js` | Runs a Function Block program; hands scripts to `script-simulator.js`. Both give `force, release, step, run, read` |
| `script-parser.js`, `script-simulator.js` | Plain English script → statements → run, with `trace` (what each line did) and `setBy` (where a value came from) |
| `drawing.js` | Diagram → SVG |
| `explain.js` | One block or variable → title, sentence, sources, hint |
| `goals.js` | What a test must reach: each comparison both ways, each branch, each timer run out and interrupted, each output changed (`listGoals`, `createTracker`) |
| `candidates.js` | Values worth trying (numbers the program compares with, ±1, ±0.1, 0, 1, 100, saved), hold times from the timers, clock starts; seeded random |
| `cases.js` | `runCase`: one test case (clock, steps of set + hold) → checks, timeline, goals reached |
| `explore.js` | The search: all combinations for programs without memory, else seeds, random cases (at most half the cycles), directed search per open goal (On / Off parts of a script condition solved on the condition first), shortening, boundaries, sweep (every input at each candidate, then -100 and max(1000, 10 × highest): a problem only there is Check "check the range"), faults, proof (first kept case per goal); `tried` = every value set per input |
| `outline.js` | What a program does in plain words: purpose (its Description comment), In short (reads, sets, the steps' flow), each script step ("When A is On and B, C and D are all Off: goes to X", "adds 1 to Count"), timing, functions; diagram timers, memories, clock |
| `mutants.js` | Faulty copies of an FB program (AND↔OR, NOT left out, SR swapped, DELAY one cycle longer, comparison turned round) and of a script (in each If condition: comparison turned round, And↔Or, Not left out; "the 2nd Or" when a line has several); a case catches one when an output differs. For a script copy the search first looks for input values where the two conditions disagree |
| `verdict.js` | One verdict per program (Fail, Check, Not tested, Pass, In callers), the overall result PASS / CHECK / FAIL and the CLI exit code |
| `describe.js`, `findings.js` | What sets each output in plain words; findings (Fail / Check / Info). `describe.js` also says diagrams in words (`wordsOf`: each block's words follow `memory.js`; a block with memory or time inside another gets a short form: "X for 60 s", "the moment X", "X (latched until Y)", "the running total of X (block N)") and formulas (`formulaWords`, with the grammar of `formula.js`, so it accepts and refuses the same formulas; `&` and `|` between On/Off values are "and" / "or"); the goals of a diagram use the same words |
| `test-worker.js` | Test all in a Web Worker so the page stays usable; `relinkResult` (test-all.js) puts the page's own program objects back into the copied result (the bench compares programs by identity). No worker: the run happens on the page |
| `versions.js` | `matchPrograms`, `compareVersions`: the cases of both versions on both versions |
| `sheet.js` | Test sheet rows, reading a corrected sheet, `checkSheet` → PASS / FAIL |
| `test-all.js`, `test-report.js` | Whole backup (yields after each program); Excel report and reading the Test sheet back |
| `markup.js`, `view.js`, `auto-view.js`, `index.js` | Screen; `auto-view.js` is the Test all panel, `view.js` has `replay` |

## Key facts / rules
- Formula letters go to the pins in **alphabetical order**, capitals or not: `C+2*B` has B on the first pin.
- `&` and `|` in a formula work bit by bit on whole numbers. Directly between analog inputs that is nearly always a mistake: `explain` gives a hint.
- PIDA pins in the file: measured value, setpoint, mode, tracking, gain, Ti, Td, dead zone. The picture in the help shows another order.
- Outputs are bound at the other end: the point reads the program (`readers` in `programs.js`).
- A backup of an upgraded server that did not run yet holds 0 for every program input. Then, and always for scripts, the values of the bound points count (`from: "points"`). Live points are often empty in a backup: the engineer forces them.
- Diagram units: 8 × 9 px in the drawing; block sizes and pin heights were measured on the wires of 89 real programs.
- Script: one line (label) runs per cycle; a Goto stops it and its target runs in the next cycle. Function arguments are passed by reference. Flow type `FallThru` is refused.
- Script arrays: `Numeric V[60]` (own variables only), places from 1; `V[i]` reads and writes, a place outside 1 … size or not whole is an error; a whole array counts as its values in `Average`, `Sum`, `Maximum`, `Minimum`. `For i = a To b [Step s] … Next [i]` runs within the cycle (Step 0 is an error). `Second`, `Minute`, `Hour`, `Day`, `Month`, `Year` read the clock of the cycle, as the clock blocks do. `Wait n` stops the program for n seconds, then it goes on with the statement after the Wait, also inside If and For; Wait is not yet compared with a live server. `Op!!` in a diagram is NOT (checked against saved outputs of a real program).
- Script variables: a Public is the script's own memory, so its saved value only starts it and the script's value then carries from cycle to cycle (a forced value holds). A `Boolean` variable or output holds 1 for any value that is not 0; a `Numeric` output keeps its number, also on a digital point (the point turns it into On). A function changes an argument of the caller back only when that is not an Input. An `Else If` or `Else` after the `Else` is refused. `MOD` of whole numbers from 0 up is calculated; of a negative or non-whole number it has no certain value (Check): the sources do not agree on the controller's rule.
- `Select Case` is read as the If with Else If branches that does the same; its Case lines are the branches.
- A script function is not run on its own: its row names the programs that call it (Info), or says that none does (Check).
- Language rules come from the S2FB converter (`script2fbd`) and the Menta help; Function Block blocks match the simulation of the Menta editor, script timing is not proven on a server (spec 19).

- Verdicts: **Fail** = an error of the program's own logic in some case (division by zero, an index outside the list, a list without its place, an index on a name that is no list, Goto to a missing line, Step 0, a Wait of no time, no result such as the root of a negative, a function calling itself), a difference from the backup before, a FAIL row of the test sheet, or a program missing after the upgrade. **Check** = the tester cannot tell its own gap from an error (a name it does not know, a cycle over its 10,000-statement limit, a goal not reached, an output that never changes, an input not connected, a new program). **Not tested** is never counted as passed. Overall: FAIL if any Fail, else CHECK if any Check or Not tested (or the run stopped, or sheet rows could not be read), else PASS; the CLI exits 0 only on PASS.
- A logic mistake that still gives a valid value (a comparison turned round, And for Or) has no wrong result to see without an expected one: it fails only against the backup before or the corrected test sheet. The faulty copies show whether the cases would catch such a change.
- Values: cases start fresh (script variables 0, memory as after a restart), never from the backup's values, which are mostly 0. Each analog input tries 0, 1, 100, its saved value and each compared number ±0.1 and ±1, then -100 and far above; On / Off inputs both. Programs are tested one by one: an output of one that feeds another is set like any input.
- Test all: deterministic (random series seeded with the program path); a case starts on Monday 5 January 2026 00:00:00 (a program that reads the clock also just before every hour and minute it compares with, and on every day of that week only when it reads the weekday or the date; a script that reads Second also holds for a minute, a Wait time is a hold time) with every input set, outputs and script variables at 0. Budgets per program: 200,000 cycles, 5,000 runs, 1,000 cases in every phase; the fault phase has the same cycles and runs again of its own. A program without memory keeps all its combinations only when they fit in 1,000. A step starts in the last cycle at or before its time (the sum of the holds before it), so times off the cycle grid do not drift. A program that throws gets the finding "Could not be tested: …" and the run goes on.
- A reached goal does not prove its effect reaches an output (a delay that resets a latch shows only when the latch was set and no other reset is on). The faulty copies check that; a copy no case catches is an Info finding. Scripts get no faulty copies yet.
- Before / after: different input, setting or output names → Different; else the cases of both versions run on both; change times are compared exactly when the cycles are equal, within one cycle of the slower program when not. A changed saved setting that changes no output is still Different.
- The test sheet has no hold column: a step lasts until the next row with Set of the same case; the run starts at 0 s, with nothing set until the first Set row. "no value" can be expected but not set. Rows of a program that cannot be tested get "Not tested" with the reason. Tolerance `max(0.01, |expected| × 0.001)`.

## How sure (what proves the simulator)

| Part | Proven by | Result (2026-12-22) |
|---|---|---|
| Function Block blocks | Cycle by cycle against the simulation of the Menta editor 7.1 (spec 19) | All blocks except OPT (refused by name); where the help and the editor differ, the editor counts. II, PI, TSCHI and ERROR are values a person sets: the editor alone cannot give them one |
| Function Block programs | Outputs without memory against the value the controller saved (`program-site.test.mjs`, and 5 further backups locally) | 179 of 179 on 16 site backups, 18 of 18 on 5 further, 0 wrong |
| Script logic | Each script that the S2FB converter (`script2fbd`, `prep`) turns into a diagram runs as script and as diagram (the diagram in the editor-checked block simulator), same inputs, every cycle compared. `program-s2fb.test.mjs` keeps 5 made-up scripts (conditions, And / Or / Not, Else If, nesting, Maximum / Minimum / Abs / Round / Int, two lines with Goto) | Real scripts locally: 22 of 26 convertible scripts equal for 3,000 cycles. The 4 others differ by the converter's design, checked one by one: its SR outputs change one cycle after the script (2), it merges a two-line step into one formula (1), it gives 0 for a division by zero (1). A planted `>=` → `>` fails the test |
| Script code reading | The 109 distinct scripts of 5 backups | 108 read; 1 refused with its line (a statement not supported yet) |
| Script outputs against a backup | Not possible: a backup holds no values of a script's own, only those of the points it is bound to, saved at other moments (an input point often holds a default 0). Counted in the site test, never asserted | — |

Not proven, and how the tester deals with it:
- Line timing per cycle (one line a cycle, `Goto`, `TS`, `Wait`) on a live server: noted on the bench ("not yet compared with a live server"). Values that settle under constant inputs do not depend on it. The converter starts a `Wait` one cycle later than the tester (`waitFromNext` gives its reading; unit 21 uses it).
- What a controller gives after a division by zero, the root of a negative number and the like: unknown (the converter assumes 0). Such a case stays **Fail** ("… has no defined value. Guard this in the program."): the program does not guard it, whatever the controller shows.
- `MOD` of a negative or non-whole number: Check, as above.
- Both sources agree but a server was not asked: `-2^2` is 4 (the sign first), an `Integer` variable keeps a fraction.
- Differences found in the converter (not changed here): SR one cycle later; a two-line step merged; its rule for `**` in a formula (help: the sign after the power) differs from the Menta editor (`-A**2` = (-A)²), and the editor counts.

## Tests
`test/program-tester.test.mjs` (made-up programs), `test/program-site.test.mjs` (real backups in `.local-test`, skipped when missing), `test/program-s2fb.test.mjs` with `test/fixtures/s2fb` (made-up scripts and the S2FB converter's diagrams of them: script and diagram equal in every cycle). Test all: `test/program-auto.test.mjs` (made-up programs and a made-up backup), `test/program-auto-site.test.mjs` (real pairs: before / after Same for every program, Test sheet all PASS; about 3 minutes).

**RAMP (2026-12-23):** starts at 0, one cycle late, at most the increment per second; compared with the editor's simulation at 1 s and 0.5 s. All blocks of the editor: `../specs/23-menta-blocks.md`.

**Diagrams from exports (2026-12-23):** loose lines (`>0 = …` with open ends) are skipped. `readSheet(text)` gives one flat `diagram` for the simulator and `pages` for the picture: the first page and one per macro block (`HFB`). A block n inside macro m has the number m × 1000 + n, because each page starts again at block 1.

**Blocks of unit 23, step 1 (2026-12-23):** macros, named constants, XOR, PULSE, HYST, PIDP and all operator blocks, each equal to the editor's simulation cycle by cycle at two cycle times (`test/fixtures/menta-editor`, the values as the editor showed them). A formula with a missing operator (`a&b!c`) is an error here; the editor accepts it and ignores a part. `formula-shape.js` holds the size and pins of a formula block, for the picture and for the converter.

**Blocks of unit 23, step 3 (2026-12-23):** the other 25 blocks of the editor, all but OPT; the measured rule of each is in spec 23, "Step 3: result". `test/menta-blocks.test.mjs` covers what surrounds their values: words, test values near their limits, hold times, faulty copies, drawing. A new block needs an entry in `simulator.js`, `curves.js` or `memory.js` and in `explain.js`, `describe.js`, `drawing.js`, `candidates.js`, and in `script-to-fbd/blocks.js` for lists.
