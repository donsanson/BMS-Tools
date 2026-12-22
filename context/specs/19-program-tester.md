# Unit 19: Program Tester

**Built 2026-12-17.** Requested by the user: an engineer forces values like in EBO, but offline and from a backup, for Function Block and Script programs, and can follow the logic. First version of a separate tool in this suite. How it works: `context/tools/program-tester.md`.

## Scope

1. Open one server backup (SBO or EBO) and list its Function Block and Script programs.
2. For one program: inputs and settings with the value of the backup and their point; force and release; outputs with value, time of change and value in the backup.
3. Time: one cycle, a number of seconds / minutes / hours at once, live at real speed, restart (forced values stay).
4. Logic: the diagram as drawn in the Menta editor with live values and On wires in green; for a script its code with the lines that ran. "Why this value?" follows an output back to the inputs in plain words. An input or setting can be forced there too.

Not in this version: test sheets with PASS / FAIL, Excel report, before / after comparison of behaviour, several programs at once, the Windows app.

## Rules

1. Never guess. An output that depends on something unknown gives a reason, not a value; other outputs of the program still work.
2. An input without a value is asked for. It is set to 0 only when the engineer presses the button for it.
3. Only inputs and settings can be forced. A forced value wins over the one in the backup.
4. The program starts as after a restart, because a backup holds no block states. The screen says so.
5. Results that depend on the timing of a script carry a note until they were compared with a live server. Function Block results carry none: all blocks were compared with the simulation of the Menta editor (below).
6. Nothing is sent anywhere and nothing in the backup is changed.

## Verification

- [x] Every program of the eight sites loads and is drawn, before and after the upgrade; block and wire counts equal an independent count (16 backups).
- [x] Every output that plain logic decides equals the value saved by the controller: 149 of 149 on the backups made before the upgrade.
- [x] The 13 script programs of the sites are accepted; unknown statements are refused with their line number.
- [x] Unit tests with made-up programs for blocks, formulas, scripts, drawing, explanation and refusals.
- [x] Screen in the browser with a real backup: no sideways scroll at 375 px, every control has a name, no console errors.
- [x] Memory, timer and PID blocks against the simulation of the Menta editor.
- [x] Script logic against the S2FB converter's diagrams of the same scripts, run in the editor-checked block simulator (2026-12-22): 22 of 26 convertible real scripts equal for 3,000 cycles, the 4 others differ by the converter's design; 5 made-up scripts in `test/program-s2fb.test.mjs`. See `context/tools/program-tester.md`, "How sure".
- [ ] Script timing (one line per cycle, `TS`, `Wait`) against a live server.
- [ ] Script outputs against saved values: not possible from a backup (only the values of the bound points, saved at other moments).

## Comparison with the Menta editor (2026-12-17)

Made-up diagrams that change their own inputs (a cycle counter feeds formulas) ran in the simulation of the Menta editor 7.1 and in the Program Tester, with cycles of 1, 0.7, 0.5 and 0.2 s. The editor's values are in `test/program-tester.test.mjs`. Where the help and the editor differ, the editor counts:

- INTEG, RT and PIDA show their result one cycle later, like ACCUM. PIDA starts at 0 and as if error and measured value were 0 before.
- PIDA: between two control intervals, and when off, the output follows the tracking input within the limits. Modes 2 and 3 act at once and ignore the travel time.
- TRIG: an input that is On in the first cycle gives a pulse.
- Formulas: `-A**2` is (-A)²; powers run from left to right; bit operations wrap to 16 bits; `%` and `>>` take whole numbers without a sign.
- Refused, because the editor gives no sensible value: TRIG above mode 3 (help and editor differ) and `~`.

Not covered: a live server, and the 32767 limit of RT (from the help).

## Stress test (2026-12-17, one-off)

All 102 programs of the eight sites (script functions left out):

- 1,000 cycles each with random inputs: no crash, no invalid value, the same result when repeated, and the same result for the program before and after the upgrade (102 pairs).
- 3,000 damaged diagram files: 2,080 refused, 920 still readable and run, no crash.
- 30 simulated days: running time and a 24 h delay exact. A made-up chain of 20,000 blocks gives the right value but needs 9 s to prepare; the largest real program has 71 blocks.
- 304 planted errors (AND / OR, `<` / `>`, NOT removed, set and reset swapped, delay 5 s longer): 297 changed an output in 12,000 cycles. The other 7 (six delays, one set / reset) were not looked into. Inputs must be held for minutes and come near the limits: with inputs that changed all the time only 237 were noticed.
