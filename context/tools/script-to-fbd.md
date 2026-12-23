# Tool: Script to Function Block (`script-to-fbd`)

## Purpose
Converts EBO Script programs into Menta Function Block programs and proves each diagram against its script before giving any file. Function Block programs that already exist, in `.aut` files, XML exports and server backups, come out unchanged as `.aut` with a report and a picture (spec `22-diagram-from-picture.md`, step A). A list of blocks and wires, written down from a drawing, becomes a program too (spec `23-menta-blocks.md`, step 2). Port of the desktop S2FB converter 1.3.0 (Python); spec `context/specs/21-script-to-fbd.md`.

## Inputs / outputs
- In: script exports (`.xml`, any number, or a folder) and `.txt` scripts. Functions in any file serve all programs.
- In, for diagrams: `.aut`, exports (`.xml`, mixed with scripts or not), backups (`.xbk`, `.zip`). Scripts in a backup are counted, not converted.
- In, from a drawing: a `.txt` list, one line per block: `Wait = DELAY (120,0) <- Cold`. The page gives a guide with every block.
- In, from a screenshot of the Menta editor (`.png` and others, or Ctrl+V): a window shows what was read as such a list, with a `?` for each open item. The person completes and compares it; then it is a list like any other (spec 22, step B).
- Out, per program: `<program>.aut` (open it in the Function Block Editor), `<program>_report.txt`, `FBP_<program>.xml`. For all: a zip with these, `summary.csv`, `HOW TO LOAD IN EBO.txt` and a picture (`.svg`) of each diagram.
- Result: **Converted** (equal to the script in the check), **Made** (from a list: the diagram has exactly its blocks and wires; whether the list is what the drawing asks, a person must compare), **Copied** (a diagram, byte for byte as in the source), **Check** (files are given, and the row says what a person must look at: a PIDA block, a Public kept inside the diagram, an output that never changed or is never written, a script the simulators could not run, a value at a limit that rounding can move), **Refused** (the script uses something that cannot be converted for certain; the line is named), **Failed** (unreadable file, or the diagram did not equal the script: no files are given), **Function** (built into its callers).

## Module map (`src/tools/script-to-fbd/`)
| File | Role |
|---|---|
| `convert.js` | The pipeline: `convertFiles(files, {pida, date, ids})`; chooses the form of each program |
| `parse.js` | Export or text → program, statements, variables |
| `expr.js` | Expressions: one shared object per expression (`===` is equality), rules to fold and simplify, evaluation |
| `analyse.js` | Script → one expression per output and memory, exact (line by line) or simplified; kinds; functions built in; Publics |
| `boolmin.js` | Shortest And / Or form (Quine-McCluskey), latch detection |
| `graph.js`, `layout.js` | Blocks and connections; columns, wires, wire lines of the `.aut` |
| `blocks.js` | The blocks this tool writes: pins, types, settings, sizes. Used by the layout and the lists |
| `block-list.js` | A list of blocks and wires → checked → diagram, report; the guide |
| `picture.js` | Screenshot (pixels) → blocks, wires, questions and the list. `picture-letters.js`: the letters as Windows draws them, made by `test/fixtures/editor-pictures/make-letters.py` |
| `picture-window.js` | The window that shows the picture, the questions and the list |
| `menta.js` | Expression → Menta formula text, and that text → calculation |
| `selftest.js` | The converter's own check (script model against diagram model), decides simplified or exact |
| `pidlift.js`, `pid.js` | A PID function call → a PIDA block |
| `files.js` | Text of the `.aut`, the XML and the report |
| `crosscheck.js` | The independent check: the `.aut` text in the Program Tester's simulators |
| `diagrams.js` | Diagrams out of `.aut`, exports and backups: the bytes, what they are bound to, the report. Backups are read on the page, not in the worker: their libraries need it |
| `results.js` | Rows for the screen, final report, zip contents, pictures |
| `python.js`, `pyset.js` | What the results depend on in Python: its random numbers, rounding, number text, and the order of a set |
| `view.js`, `worker.js`, `index.js` | Screen; the conversion runs in a worker, or on the page when none can start |

## Key facts / rules
- **Screenshots: only what matches is read.** Normal zoom, original size, simulation stopped. Letters are laid side by side as Windows does and must equal the pixels within 100 of 255, with no other text that fits almost as well; a wire needs exactly one source. A higher tolerance leaves more open, not less, because letters start to look alike. Measured: 22 made-up diagrams (247 blocks, 292 wires) without a silent difference; other smoothing and noise only leave more open.
- **A screenshot does not show** the end of a name longer than its block, decimals after the second, the points of CURVE, VECTOR and POLY, the limits of inputs. The first three are asked, the last is said in the window. TimeConst of RI is read and named, but this tool writes 0.
- **Forms.** Simplified: one expression per value, only when it equals the script on every scan; otherwise exact: a `Line` number in an XPI + DELI, one state per label or Wait. PIDA block: optional, close to the script's PID, not identical; the report gives the measured difference.
- **Same blocks, formulas, connections and reports as the desktop converter, except for the points below.** A change of a rule belongs in both. `make.py` in the fixtures folder writes the expected files with the desktop converter. The tie order in `boolmin.js` follows Python's set order: with another order 14 of 45 real programs get a different (equal) formula.
- **Where the port differs on purpose:**
  - The checksum line of the `.aut` is left out: only the Menta editor knows it. It accepts a file without one, refuses a wrong one, and adds it on File > Save.
  - A line break never comes between the two stars of `**` (the desktop converter can split them; the editor loads that with the same checksum, but how it calculates it was not checked).
  - Wires of two sources never lie on each other (`sharedWires` in `layout.js`, tested). In the desktop converter's drawings they do, in 20 of 31 real programs, and look connected; the logic is right in both.
  - The layout is another one, made to be read by engineers (rules and measurements in spec 23, step 1). A formula can have other letters, so that its wires cross less (`swapLetters` in `menta.js`); the logic is the same.
  - On at one limit and Off at another (`>=` and `<=`) is one `HYST` block, not a formula with a `_Prev` loop. With `>` or `<` HYST is not equal at the limit, so the formula stays.
  - Helper names (`T1`, `Line`, `<name>_Prev`) skip every name the script uses. The desktop converter can give two blocks one name.
  - A diagram with an empty column is drawn (the desktop converter stops with "max() iterable argument is empty").
  - `X = 1` on a Numeric input stays a comparison (RI). The desktop converter makes X a binary input, so 2 counts as 1.
  - The simplified form needs a proof that every line gives the same values (`provenEqual`: all combinations of the conditions). The desktop converter compares 600 random samples, which miss a rare condition.
  - A part that can fail (division, root, logarithm) is not moved out of the condition that guards it.
  - A PID gain that any statement can change is not a constant (the desktop converter overlooks a one-line If).
  - Refused: flow type FallThru, two different functions with one name, no written output, logic that would grow beyond 20,000 terms.
  - Report: independent check and load check added; no reference to the rulebook. `summary.csv` has no user name. Two programs with one name get `name (2)`.
- The `.aut` names the device `Xenta 700`, as EBO does. The editor started outside WorkStation refuses that one ("The device type is not supported"); to load-check there, replace the `[Dev]` line by `,TAC Xenta 281,,,1,1,0`.
- An expression is shared through a table that `forgetExpressions()` empties before each program: never keep one in a module constant.
- A latch is one expression with its own previous value (`<name>_Prev`), not an SR block: SR shows its result a cycle late.
- Assumed, not proven on a controller (every report says so): MOD of negative or fractional values, division by 0 and roots outside their range as 0, `Wait` counted from the scan after it is reached.

## How sure
| What | Proven by | Result (2026-12-23) |
|---|---|---|
| Same files as the desktop converter | Text of `.aut` without the places and with the letters in one order, report and XML: 18 made-up conversions (test); locally 45 real programs and 520 random scripts (267 of them convertible) before the review of 2026-12-23 | Identical at that time. Since the review the port differs on purpose as listed above; the made-up ones are still identical, except two (a HYST block, helper names) |
| The diagram does what the script does | `crosscheck.js`: 3,000 cycles, changing inputs of the type the script declares, every output, two simulators that share no code with the converter (the rules for reading a script came from the same source, so a wrong reading both share would not show) | 17 made-up and 31 real programs: all equal. 111 random diagrams: no difference; some have no certain value to compare (a division by 0 in every cycle), and say so |
| The check notices a fault | A planted fault (`>=` as `>`) in the test | Found, with its cycle and inputs, also when another output has no value |
| The editor loads the files | All 18 made-up conversions opened in the Menta editor 7.1 (with the `Xenta 281` device line, see above) | No message; File > Save added a checksum to each |
| Lists: the editor calculates the same | Lists with every block that the editor alone can simulate, inputs made by a counter, 12 cycles (2026-12-23) | All 996 values equal. II, PI, TSCHI, ERROR and RST open without a message; their value was not measured |
| The editor calculates the same | Eight of them with the new layout, inputs made by a counter, 12 cycles in its simulation (2026-12-23) | All 660 values equal |

Known limit: the check uses random inputs, so a condition such as four exact numbers at once is not reached by it; what makes the diagram right there is the way it is built (each rule keeps the value for all inputs), not the check.

Not proven: opening the files as delivered (`Xenta 700`, no checksum line) in an editor started from WorkStation; a converted program running on a live controller; the PIDA form cycle by cycle.

Diagrams, 2026-12-23: 82 local exports with 338 programs give the same bytes as a separate extraction in Python (8 of them hold no diagram and say so); 178 programs of 16 local backups; 20 programs that are in both an export and a backup are identical from both. All are drawn, each macro block (`HFB`) with a page of its own.

## Tests
`test/block-list.test.mjs` with `test/fixtures/block-list` (made-up fan programs) for the lists.
`test/script-to-fbd.test.mjs` with `test/fixtures/script-to-fbd` (made-up scripts only). `make.py` there needs the desktop converter's folder: `python -B make.py <script2fbd folder>`.
