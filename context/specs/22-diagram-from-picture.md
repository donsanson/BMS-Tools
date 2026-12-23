# Unit 22: Function blocks from a picture and other sources

Status: approach 1 chosen 2026-12-23. Step A (exact files) is built (2026-12-23) and described below; step B (editor screenshots) is described below. Extends unit 21 (Script to Function Block).

## What is asked

Upload a picture of a function block diagram, or another format, and get the Function Block program.

## The rule that does not change

A script can be checked: the diagram runs next to it, and a difference gives no file. **A picture has nothing to run next to.** What is read from it can only be checked by a person, or by a second source. So the tool never guesses: what it cannot read for certain stays open and is asked, and no file is given while something is open.

## What was tried (2026-12-23, throwaway code, made-up diagrams only)

18 made-up diagrams were opened in the Menta editor 7.1, photographed at normal zoom and read back; the result was compared with the `.aut` each came from. No diagram was read with letters learned from itself.

| Read from the picture | Editor picture, original size (PNG) | The same as JPEG 85 % | Resized to 90 % or 125 % |
|---|---|---|---|
| Blocks and their places | 172 of 180; the other 8 were outside the window | 172 | 0 |
| Wires between visible blocks | 169 of 202 found, 5 wrong, all 5 at the PIDA block; the others stayed open | 169 | 0 |
| Formulas, letter by letter | 43 of 59 exact. 10 of the 16 others named an unknown letter; 6 were wrong or empty without one | 16 | 0 |
| Names above the blocks | Not read: these letters fall between the pixels, so equal letters differ. Needs a tolerant reader and a person's look | - | - |

What this shows:
- The editor draws on an exact grid (5 pixels a unit), with one colour per block, dots at junctions and formula letters that are always the same pixels. Reading an original-size picture without a guess is realistic. The test is a first try, not a finished reader.
- 6 formulas were wrong without a sign of it: a real reader must refuse leftover ink and a wrong start of the line.
- Settings that are not in the picture (limits of an input, description, unit) cannot be read. They get the default values and are listed.
- A resized picture, a photo, a scan or a screenshot from a chat program cannot be read this way.

## The possible sources

| Source | Possible | How sure | Needs |
|---|---|---|---|
| Script text, `.txt` or `.xml` | Yes, unit 21 | Checked against the script | - |
| `.aut`, `FBP_` XML export, server backup `.xbk` | Yes: the file holds the whole diagram as text, and the Program Tester reads it | Exact copy | A small screen to choose programs and save each `.aut` |
| Picture (`.svg`) made by this tool | Yes | Exact, once the settings are stored in it | Small |
| Editor screenshot, PNG, original size, whole diagram in view | Yes, with a review step | Blocks, wires, formulas read or left open; names confirmed by a person | Reader, letter tables, review screen; large |
| Several overlapping screenshots of one large diagram | Probably, by the same reader | Not tried | After the one above |
| PDF printed from the editor | Probably: a PDF can hold lines and letters as such | Not tried | A sample file, and a PDF library in `vendor/` |
| Photo, scan, resized or chat screenshot, hand drawing, diagram of another maker | Not reliably in the browser | Letters and wires would be guessed | An AI service that sees the picture. It breaks the promise "files never leave your computer" |
| Sequence of operation in words, logic sheet | Not by this tool | Meaning is open to reading | A person, or an AI, writes it as a script; unit 21 converts and checks that |

The last two have a way that works today: write what the picture or the text says as an EBO script, by hand or with an AI assistant the company allows, and drop the `.txt` here. The converter then checks its diagram against that script. A person still compares the script with the picture.

## Approaches

1. **Exact files first, then the picture reader (recommended).** Step A: `.aut`, XML and backup in, `.aut` and report out. Step B: reader for original-size editor screenshots with a review screen: the picture on one side, what was read on the other, each open or doubtful item marked, names to confirm. Offline, no guess. Does not help with photos.
2. **Picture reader only.** Reaches screenshots sooner; leaves out the sources that need no reading at all.
3. **An AI service reads any picture.** Covers photos and drawings. Pictures of the plant's logic leave the computer, it costs per use and needs a key, the page's security policy must open up, and what it returns can look right and be wrong. Only with a decision of the company, as an option that is off, with the same review screen.

## Step A: exact files

**In:** `.aut`, XML exports (`.xml`, with any number of Function Block programs, also mixed with scripts) and server backups (`.xbk`, or the `.zip` around one). They go in the same drop area as scripts.

**Out:** for each Function Block program its `.aut`, **byte for byte as the source holds it**, with the checksum line of the editor; a report (inputs, outputs, settings, blocks, and from a backup the points they are bound to); a picture. No `FBP_` XML: the export already is one.

**Result "Copied".** "Check" when the copy is complete but this tool cannot read all of it (a line it does not know) or the checksum line is missing. Macro blocks are complete in the copy and drawn as one block each; the row says so. "Failed" when the file holds no diagram for the program.

**Choosing.** Each row with files has a checkbox, all ticked at first; the download holds the ticked ones.

**Not in this step:** scripts inside a backup are counted and named as not converted (export them as XML); the inside of macro blocks is neither drawn nor simulated.

**Reader of the Program Tester, changed for this:** exports hold two things the local backups do not. Loose lines (`>0 = …`, wires with two open ends) are skipped: they connect nothing. Macro blocks (`HFB`) hold a page of their own that starts again at block 1; the reader took those for blocks of the outer page and could mix them up without a word. It now refuses them by name, and a repeated number as well.

## Step B: editor screenshots

Decided 2026-12-23: plain scripts, no AI model, nothing leaves the computer. Only pictures of the Menta editor (or the Function Block Editor of EBO, the same program) at normal zoom. Measured in the editor 7.1, at 100 % and 125 % screen scaling:

- The editor draws at the same size on both, so an ordinary Windows screenshot (Snipping Tool, PNG) is exact. A second screen with another scaling, a resized or a phone picture is not, and is refused.
- Frames, wires and dots are exact pixels. A connection has a dot of 5 pixels; lines that cross without one are not connected. Of 8,263 wire pieces in 180 real diagrams 2 are not horizontal or vertical: those stay open.
- Every letter is one of four Windows fonts at a fixed size (names Arial italic 9, formulas Courier New 12, block types Times bold 11, settings Times 9), at whole pixels. `picture-letters.js` holds them, smoothed and not smoothed (Remote Desktop); `make-letters.py` in the fixtures makes it.
- **What the picture does not show**, so a person must give it: the end of a name longer than its block (`Fan_Start_...`), decimals after the second (0.001 shows as 0.00), the points of CURVE, VECTOR and POLY, the limits of an input. In simulation grey boxes cover settings: refused, with the advice to stop it.

**Result: a list** as in spec 23, with a `?` for each open item. The list reader refuses a `?`, so no file can come out while something is open, and everything behind it (checks, layout, report) is what a hand-written list gets. A new layout is made; the places of the picture are not kept.

**Never a silent guess.** A letter counts only when its pixels match and no other letter fits as well. A block type also needs the size that this type has. A wire counts only when it leads from a pin to exactly one output; a loose end or a line out of the picture is open. A branch without a dot is one wire drawn in pieces, or two wires on each other: it is open when it has two sources or a loose end. Blocks cut by the edge, unknown blocks (macros, operators, constants) and settings that differ from what a list can hold are named.

**Screen.** A picture comes in like any file, or with Ctrl+V. A window shows it with a number at each block, the list beside it, and the open items. "Use this list" works when the list is accepted by the list reader and the person has ticked that names, settings and wires were compared.

## Acceptance, for approach 1

- [x] Every made-up diagram and, locally, every diagram of the test backups and exports comes out as the `.aut` text it holds.
- [x] Each made-up diagram photographed in the editor gives the same blocks, formulas and connections as its `.aut`, or names what is open. **No silent difference**, also with noise, other smoothing, resized, cut and overlapping pictures. (22 diagrams, 2026-12-23; 12 pictures are kept as tests.)
- [x] A picture that cannot be read says why ("not at original size") and what to do.
- [x] No file while an item is open. The report lists every setting, as for each list; it does not say which ones a person completed.
- [x] Step B: the result runs in the Program Tester's simulator before it is offered. (An exact copy needs no such proof.)

## Asked for step B, 2026-12-23: editor screenshots only

- What the pictures are in practice: editor screenshots, or also photos, PDFs and drawings? One real example of each kind (kept local, never committed) decides more than this table.
