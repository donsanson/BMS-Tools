# Unit 22: Function blocks from a picture and other sources

Status: approach 1 chosen 2026-12-23. Step A (exact files) is built (2026-12-23) and described below; step B (editor screenshots) is not started and waits for example pictures. Extends unit 21 (Script to Function Block).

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

## Acceptance, for approach 1

- [x] Every made-up diagram and, locally, every diagram of the test backups and exports comes out as the `.aut` text it holds.
- [ ] Each made-up diagram photographed in the editor gives the same blocks, formulas and connections as its `.aut`, or names what is open. **No silent difference**, also with JPEG, resized, cut and overlapping pictures.
- [ ] A picture that cannot be read says why ("not at original size") and what to do.
- [ ] No file while an item is open; the report lists every value a person confirmed and every default.
- [ ] Step B: the result runs in the Program Tester's simulator before it is offered. (An exact copy needs no such proof.)

## Decide, for step B

- What the pictures are in practice: editor screenshots, or also photos, PDFs and drawings? One real example of each kind (kept local, never committed) decides more than this table.
