# Tool: Program Tester (`program-tester`)

## Purpose
Test a Script or Function Block program of a server backup without a server: force inputs, let time pass, watch the outputs, see why.

## Inputs / outputs
- In: one `.xbk` / `.xbk.zip`, SBO or EBO. Out: screen only.

## Module map (`src/tools/program-tester/`)
| File | Role |
|---|---|
| `programs.js` | Snapshot → programs: inputs, outputs, settings (saved, forced, point, digital), cycle time, diagram or code, functions |
| `diagram.js` | Diagram text (`AutFile`) → blocks with place, wires with corners, notes. An unknown line is an error |
| `formula.js` | Formula of an expression block |
| `memory.js` | Blocks with memory: `NEXT_CYCLE` (result one cycle later) and `TIMED` |
| `simulator.js` | Runs a Function Block program; hands scripts to `script-simulator.js`. Both give `force, release, step, run, read` |
| `script-parser.js`, `script-simulator.js` | Plain English script → statements → run, with `trace` (what each line did) and `setBy` (where a value came from) |
| `drawing.js` | Diagram → SVG |
| `explain.js` | One block or variable → title, sentence, sources, hint |
| `markup.js`, `view.js`, `index.js` | Screen |

## Key facts / rules
- Formula letters go to the pins in **alphabetical order**, capitals or not: `C+2*B` has B on the first pin.
- `&` and `|` in a formula work bit by bit on whole numbers. Directly between analog inputs that is nearly always a mistake: `explain` gives a hint.
- PIDA pins in the file: measured value, setpoint, mode, tracking, gain, Ti, Td, dead zone. The picture in the help shows another order.
- Outputs are bound at the other end: the point reads the program (`readers` in `programs.js`).
- A backup of an upgraded server that did not run yet holds 0 for every program input. Then, and always for scripts, the values of the bound points count (`from: "points"`). Live points are often empty in a backup: the engineer forces them.
- Diagram units: 8 × 9 px in the drawing; block sizes and pin heights were measured on the wires of 89 real programs.
- Script: one line (label) runs per cycle; a Goto stops it and its target runs in the next cycle. Function arguments are passed by reference. Flow type `FallThru` is refused.
- Language rules come from the S2FB converter (`script2fbd`) and the Menta help; Function Block blocks match the simulation of the Menta editor, script timing is not proven on a server (spec 19).

## Tests
`test/program-tester.test.mjs` (made-up programs), `test/program-site.test.mjs` (real backups in `.local-test`, skipped when missing).
