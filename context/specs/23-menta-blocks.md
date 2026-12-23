# Unit 23: Every block of the Menta editor, and programs from a drawing

Status: steps 1, 2 and 3 built (2026-12-23, results below); only OPT is left out. Extends units 19 (Program Tester), 21 and 22 (Script to Function Block).

## Rule

EBO supports only what its Menta editor offers. The tools read, simulate and write **only blocks, operators and formula functions of that editor**, with the editor's own names, inputs and settings. A drawing that asks for something else is built from existing blocks, and the report says so (a "reset dominant" SR does not exist: SR changes over when both inputs are on, so the set side gets "and not reset").

Source of the list: `MentaBlocks.xml` that EBO 7.1 installs with the editor (blocks, pins, types, sizes, settings), and the help of the editor for what they do. Where the help and the simulation of the editor differ, the simulation counts (as in unit 19).

## All blocks

61 blocks for EBO programs. **Bold** = the Program Tester simulates it today (35).

| Group | Blocks |
|---|---|
| Inputs and outputs | **BI BO RI RO**, II IO PI PO |
| Values | **PVB PVI PVR** |
| Formula | **XPB XPI XPR** (functions ABS ACOS ASIN ATAN COS EXP INT LN LOG SIN SQRT TAN and `**`: all supported) |
| Logic | **AND OR NOT SR TRIG XOR PULSE** |
| Limits and comparing | **HYST**, AHYST LIMIT MAX MIN |
| Delay and hold | **DELAY DELB DELI DELR SHB SHR**, SHI |
| Control and filter | **PIDA PIDP RAMP**, PIDI FILT OPT SEQ |
| Totals | **ACCUM INTEG RT** |
| Clock and system | **HOUR MINUTE SECOND WDAY TCYC**, DATE MONTH RST ERROR |
| Sources | NCYC OSC |
| Curves and conversion | CURVE ENTH POLY PRCNT VECTOR |
| Schedule and alarm | ALARM TSCHI |

- 29 operators (a formula drawn as small blocks: + - * / %, comparisons, bit operations, switches, constants, conversions). All are simulated.
- Macros: `HFB`, with `HFAI HFAO HFDI HFDO` as its inputs and outputs. Only a way of drawing: the controller gets one flat program. Read, simulated and drawn with a page per macro.
- Named constants (`DELAY (Start_Delay,0)`): read, with the value saved in the backup.
- **Left out:** AI AO DI DO CNT DOPU STRIN STROUT ERR TSCH. They are for older controllers; the help says so for most, and the others are not in the editor's list.

## What real programs use

180 different exported Function Block programs, all present on this computer:

| | Programs |
|---|---|
| Run completely before step 1 | 85 |
| Run completely after step 1 | 177 |
| Have only known block types | 95 (10 of them stop at a named constant or another setting) |
| + macros | 153 |
| + XOR | 159 |
| + PULSE and HYST | 163 |
| + PIDP | 169 |
| + operators | 180 |

The last five rows count block types only, so they are the most that can be reached. The other missing blocks are in none of the 180.

## Steps

Each step is usable on its own. A block counts as done when its values equal the editor's simulation, cycle by cycle, with a cycle of 1 s and one other cycle time; the numbers go into the tests (made-up diagrams). A block that is not done is refused by name, never guessed.

1. **Open the real programs.** Named constants; macros (opened into one flat program; the picture shows the inside per macro); XOR, PULSE, HYST, PIDP; all operators. *Done when* every one of the 180 runs, or says exactly what stops it, and programs without macros give the same values as before.
2. **Programs from a drawing.** The tool takes a short list of blocks and wires (below) and gives the `.aut`, picture and report. It accepts only blocks of the table above, checks the number and type of inputs, and refuses an open input or a loop without memory. The result opens in the Program Tester for testing against the drawing. *Done when* the two fan sheets of 2026-12-23, written as lists, give the same behaviour as the programs made by hand (rewritten with made-up names for the repository).
3. **The other blocks**, in the order of likely use: LIMIT MAX MIN PRCNT FILT AHYST; SHI DATE MONTH RST NCYC OSC; CURVE VECTOR POLY; II IO PI PO; PIDI SEQ ENTH. ALARM: the output only, the alarm itself is not simulated. TSCHI and ERROR: values that a person sets, like an input. OPT last: it learns over days, and is refused unless it can be proven.

The list for step 2, one line per block (`name = BLOCK (settings) <- inputs`):

```
Room_Temp = RI
Run       = BI
Cold      = XPB {A<20} <- Room_Temp
Wait      = DELAY (120,0) <- Cold
Fan       = BO <- Wait
```

## Step 1: result (2026-12-23)

- 177 of the 180 programs run. The other 3 say what stops them: 2 have a formula with a missing `&` (`a&b!c`; the editor accepts it and ignores a part, the tester does not), 1 divides by zero with the test inputs.
- The 75 programs without macros and constants give the same values as before (343,800 compared).
- Measured in the editor, all in `test/fixtures/menta-editor`: a macro's pins follow the order of its HF blocks in the file; PULSE and HYST act without a delay; the pins of PIDP are MV, SP, Mode, G, Ti, Td, DZ, TSg; PIDP starts again from its last output when a gain or time changes.

### Drawings that engineers can read

Asked for on 2026-12-23. Reference: the 180 real diagrams, which have a median of 0 crossings, sections one below the other and inputs beside their block. Rules of `layout.js`:

- One section per group of outputs that share logic. An input, a setting and a `_Prev` stand right before the block that uses them.
- Wires are upright or level, never run over a block or its name, never lie on another source's wire, and two wires above each other on one line are at least 12 rows apart.
- Of a set of arrangements (32, and as many for each block at which a loop can end) the one with the fewest crossings, then the shortest wires, is taken and improved by small changes. A formula may get other letters (`b&a`), because Menta orders the pins by letter.
- Two limits of one value become a `HYST` block when that is exactly equal (`>=` / `<=`), instead of a formula with a loop.
- A name that the converter makes up (`T1`, `Line`, `_Prev`) is never one that the script uses.
- More than 2 crossings per wire: the row says "Hard to read" and advises to split the script.

Measured on 14 different converted real programs: crossings per wire from 0.6 to 0.11 (median); all but one below 0.6. That one has 375 blocks and stays a web. Eight made-up programs loaded in the editor without a message and gave the same 660 values in its simulation.

## Step 2: result (2026-12-23)

A `.txt` with lines like the ones above is a list (`block-list.js`); the page has a short example and gives a guide with all blocks (`LIST_GUIDE`), which is itself a list. The Program Tester opens the `.aut`.

- **Blocks:** the 35 that the Program Tester simulates (`blocks.js`: pins, types, settings and sizes from `MentaBlocks.xml`; the pin heights equal the wire ends in the 180 real diagrams). The other blocks followed in step 3; unknown ones are refused as "the Menta editor has no block X".
- **Refused, all mistakes at once with their lines:** open, double or extra inputs, unknown names, a name used twice, wrong settings, a formula that does not read, a loop without memory, a block that no output depends on, and a wire of another type than its pin. The editor opens a wrong type without a word and does not convert the value: a whole 1 on an RO reads 1.4e-45 in its simulation. Only formulas take every type. PIDA and PIDP need their pins by name.
- **Said, as a Check:** an input that is not used, an SR whose sides can be On together, an output without a value or that never changes in a run with random inputs, a diagram that is hard to read.
- **Always said:** the tool checks the list, not the drawing. A person compares the picture with the drawing.
- **The two fan sheets**, written as lists, gave the same 240,000 values as the programs made by hand. Lists with every block of the table opened in the editor without a message and gave the same 636 values in its simulation; the clock blocks were only seen to count on, because the simulation starts at midnight.
- 171 random lists with loops: every wire as in the list, none over a block.
- Not simulated in the editor: names of more than 20 characters, which its older device refuses. Real EBO programs have inputs and outputs with up to 27, the limit here.

## Step 3: result (2026-12-23)

All blocks of the editor except OPT are simulated, explained, drawn and allowed in a list. OPT learns over days, so its result cannot be proven; it is refused by name.

Measured in the simulation of the Menta editor 7.1, cycle by cycle at 1 s and mostly at 0.5 s or 2 s; the values are in `test/fixtures/menta-editor`. Where the help says something else, the editor counts:

- **LIMIT** below Min gives Min, above Max gives Max. **PRCNT** stays within 0 to 100. **AHYST** starts at 0; between its limits it keeps Fall coming from below and Rise from above.
- **FILT** shows its result one cycle later and starts at 0; a time constant shorter than a cycle does not filter.
- **SHI** works as DELI with a hold. **NCYC** counts from first to last and starts again. **OSC** starts On, both times rounded up to whole cycles. **RST** is 0 in a simulation.
- **CURVE**: at two points with the same x, the first one counts up to and at that x (the help says the second). **CURVE** with one point reads memory by accident in the editor: refused. **ENTH** calculates in °C and kJ/kg here; on a computer with US settings the editor makes °F and BTU/lb of it.
- **SEQ**: stage n is On above n·100/(M+1) plus a positive hysteresis, Off below it plus a negative one. One start per Period and at most one per cycle; all go Off at once. Rotation: the stage that is On the longest goes Off first.
- **ALARM** is a DELAY with whole seconds. Only its output is simulated: the alarm itself is made in EBO.
- **PIDI** is not PIDA with another output: the proportional part follows the measured value, not the error. Its result comes one cycle later; Mode 2 and 3 run fully open and closed.
- **PO** adds up the seconds asked for (negative ones do not count) and is 1 for one cycle when MinPulse, or one cycle if that is shorter, is reached; then it starts again from 0. The pulse itself is made by the I/O module and can be longer. **IO** passes its value on.
- **II, PI, TSCHI, ERROR** are values that a person sets, like an input. They need WorkStation: the editor alone opens them but cannot give them a value, so this part is not measured. The report of a list says so.

Lists: settings of any length for CURVE, VECTOR and POLY; every setting is checked (order of x, at least two points, 1 to 16 stages, whole seconds). A formula must have less than 500 characters (Schneider Electric, knowledge base article 376049, as quoted by a web search; the page itself could not be opened). Two lists with 19 of the new blocks opened in the editor without a message and gave the same 360 values in its simulation.

Not proven: a run on a live server.

## From picture to list

The picture itself is not read by the web page in this unit. Reading any drawing needs a person or an AI service, and pictures would leave the computer (unit 22, approach 3). So: a person or an AI assistant that the company allows writes the list from the picture; the tool checks the list against Menta's rules and draws it; a person compares the two drawings. Step B of unit 22 (screenshots of the editor) stays possible and gives the same list.

If the drawing exists as SVG, its texts and lines are exact. Reading that format can follow when there is a sample.

## Not in this unit

Changing an existing EBO program; writing macros; alarms and schedules as EBO objects.
