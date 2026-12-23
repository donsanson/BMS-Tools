# Unit 21 plan — Script to Function Block

Spec: `21-script-to-fbd.md` (approved 2026-12-22). Executed inline (the same method as unit 20); the ledger is in `.superpowers/sdd/21-script-to-fbd-plan/progress.md`.

**Goal:** the S2FB converter 1.3.0 as the BMS Tools tool `script-to-fbd`. Same files as the desktop converter apart from the checksum line, self-tested in the Program Tester's simulators, offline.

**Source:** the desktop converter (`script2fbd.py`, `layout2.py`, `boolmin.py`, `pidlift.py`; path in `context/local.md`). It is ported part for part, with the same names, so each part can be compared with its original.

## Global constraints

- Vanilla ES modules, no dependencies, no network. Tokens and components from `assets/css`, prefix `sf-`.
- No real exports, site, program or point names in the repo. Fixtures are made up.
- The desktop converter is not changed. Where the port and it disagree, the port is wrong, unless the converter has a bug; that is then reported and fixed in the converter first, with a test.
- Python details to reproduce exactly: `repr()` of floats (scientific notation below 1e-4 and from 1e16), `str(int(v))`, the order of dicts (insertion) and of `sorted()`, and `rjust`.

## Tasks

1. **Fixtures.** `test/fixtures/script-to-fbd/make.py <converter folder>` runs the desktop converter's own `prep` and its writers with a fixed date and no editor. For each made-up script in `scripts/` it writes the expected `.aut` (no checksum line), `FBP_*.xml` (the decoded AutFile and MappingFile plus the rest of the text), the report and `result.json` (form, error, mismatches). GUIDs and type names are replaced by placeholders in the order they appear. Scripts cover every rule of the rulebook: conditions, And/Or/Not, Else If, Select Case, nested If, functions with write-back, Range, Max/Min/Average/Abs/Round/Int, powers, latches, Goto steps, Wait, Publics (flag, setting, state), feedback inputs, PID (PIDA and exact), long expressions (CSE), refusals.
2. **Expressions and statements** (`expr.js`, `parse.js`): the export reader, the expression nodes (interned, so equal nodes are the same object), parser, simplifiers, built-in calls, `fold`, `ctx_simplify`, `eval_ast`, `sample_equal`.
3. **Analysis** (`analyse.js`): symbolic execution, exact and simplified forms, typing, Publics, feedback inputs.
4. **Blocks and files** (`graph.js`, `boolmin.js`, `layout.js`, `pidlift.js`, `files.js`): build the graph, CSE, merge, prune, layout and wires, the `.aut`, the XML, the report.
5. **Converter self-test and pipeline** (`check.js`, `convert.js`): `ScriptSim`, `GraphSim`, `menta_eval`, `verify`, `verify_settled`, the form choice and PIDA path. Test: every fixture gives the expected files, byte for byte after the placeholders.
6. **Independent self-test** (`crosscheck.js`): each converted diagram in the Program Tester's block simulator against the script in its script simulator, 3,000 cycles. A difference is **Failed**, with its cycle.
7. **Screen and downloads** (`index.js`, `view.js`, `assets/css/tools/script-to-fbd.css`, registry): drop zone, options, results table, drawer (report, diagram, self-test), "How to load in EBO", zip of all and per program.
8. **Docs and checks**: tool notes, README, CHANGELOG, progress tracker, `npm run check`, local comparison on the real exports, the made-up `.aut` loaded in the Menta editor, one fresh review of the branch.
