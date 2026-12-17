# Unit 14: Upgrade Validator — no silent faults, wrong pairs refused

## Goal

Every fault the comparison detects reaches the check list (at least one item NOK), and a wrong pair of backups is refused or flagged in the result itself, so the screen, the CLI, the Excel report and the Windows app (unit 15) all show it. Do this **before** unit 15, so the desktop app ships with it.

## Evidence (2026-12-16, real backups of upgrade sites 1 and 2, see `context/local.md`)

Faults were planted one at a time in the database of each site's "after" backup (scripts `.local-test/probe-uv.mjs`, `probe-uv-sp.mjs`, `uv-run.mjs`; real data stays local) and validated against the real "before" backup.

| Planted fault | Site 1 | Site 2 | Status |
|---|---|---|---|
| IO point / value point / setpoint / alarm / trend log deleted | Critical → FAIL, item NOK | same | OK |
| Object renamed | missing (Critical) + only in new | same | OK |
| Binding removed | Critical → FAIL, item 6 NOK | same | OK |
| IO scaling changed | High, item 5 NOK | same | OK |
| Description changed | Medium, item 5 NOK | same | OK (grading to decide, below) |
| Entered setpoint changed | Medium, item A3 NOK | same | OK |
| Value forced | High, item 11 NOK | same | OK |
| Live value changed (bound or IO input) | Info / Low | same | OK by design |
| **Binding re-pointed** to another source | High, item 6 NOK (it was an IO bus binding) | High, **no item NOK** (application binding) | **gap** |
| **Binding disabled** | Medium, **no item NOK** | Medium, **no item NOK** | **gap** |

Broken files (empty, text, half zip, garbage or truncated database) are all refused with a clear message; only two of these cases have a test.

Wrong pairs (engine called directly): same backup twice → **PASS**; before/after swapped → FAIL with no hint; two different servers → FAIL with 11 NOK and no hint. The screen has warnings for these (`pairWarnings()` in `view.js`), but they are untested, missing from the CLI and the report, and "same file twice" matches only an identical name and size.

The real result of both sites matches the expected one: site 1 REVIEW, NOK 1, 18; site 2 REVIEW, NOK 1, 11, 18, A4.

## Design

### 1. Bindings: nothing detected stays out of the check list
- `compare.js` (binding rows, around the `status = "Source changed"` / `"Binding disabled after the upgrade"` code):
  - Disabled after the upgrade (enabled before): severity **High** (was Medium), status `"Disabled in new"` when it would otherwise be `Match`. Disabled before and after: unchanged (Info/Low, note "disabled before and after").
  - Re-pointed (`Source changed`): severity per decision D1 below.
- `checklist.js`:
  - `bindingProblems` also counts `Disabled in new`.
  - Item 18 also reports re-pointed and disabled bindings of every kind (IO bus ones stay in item 6 as well), naming up to 6 points, and is NOK when there are any.
  - Safety net: new additional item **A5 "Other differences"**: NOK when a Critical or High row (objects, properties, bindings, programs, IO points, references; System folder excluded) is not already the evidence of an item that is NOK. Remark lists the rows by tab. This makes any future fault kind visible.
- Verdict rule unchanged (FAIL on Critical, REVIEW on High outside System).

### 2. Pairing checks move into the engine
- New pure function `checkPair(oldInfo, newInfo, oldSnap, newSnap)` in `src/tools/upgrade-validator/pair.js` returning `{ refuse: string|null, warnings: string[] }`:
  - **Refuse** "The same backup was chosen twice": same server name, same backup time and same database fingerprint (SHA-256 of `configuration.db` via `src/core/hash.js`), whatever the file names.
  - Warn: before newer than after (version, then backup time) → "chosen the wrong way round?"; different server names; same version before and after ("no upgrade between these backups"); both SBO or both EBO.
- `compareSnapshots` result gets `pair: { warnings }`; a refusal throws a clear error before comparing.
- Different servers: verdict can never be PASS (at least REVIEW).
- `view.js` uses `checkPair` instead of `pairWarnings()` (delete the old function); warnings show above the verdict.
- `report.js`: warnings at the top of the `Database Validation` sheet and in Summary.
- `scripts/cli.mjs`: prints warnings to stderr; exit code 2 on refusal, 1 on FAIL, 0 otherwise (document in README).

### 3. Decisions (answered by the user, 2026-12-17)
- **D1 → High (REVIEW)**, made visible by item 18. Asked: re-pointed binding: keep High (REVIEW) or make **Critical** (FAIL)? Recommendation: Critical, the point now reads a different value.
- **D2 → Medium (item 5 NOK)**, as before. Asked: description changed: keep Medium (item 5 NOK) or **Low** (shown, no NOK)? Recommendation: Low, cosmetic edits should not fail a sign-off unless the organisation's checklist says so.

### 4. Tests
- `test/engine.test.mjs` / `test/checklist.test.mjs` (synthetic backups from `test/fixture.mjs`; extend the fixture where needed — it must be able to make disabled bindings, re-pointed bindings, alarms, trend logs, renames, forced values):
  - one test per planted fault in the table above: expected severity, verdict, and **at least one item NOK** (and the expected item numbers);
  - pairing: same backup under another name refused; swapped, different servers, same version, both SBO each warn; different servers never PASS;
  - broken files: empty, text, half zip, garbage database, truncated database → clear error (today only two cases).
- `test/upgrade-site.test.mjs` (new, skips when the backups are absent, like `test/binding-site.test.mjs`): real site 1 and 2 expected check lists, and the planted-fault probe run against both (port `.local-test/probe-uv.mjs` into the test; paths from env `UV_FIXTURES` or the defaults in `context/local.md`; no real names in assertions — use counts and item numbers).
- CLI exit codes.

### 5. Screen and report
- Pairing warnings in one fixed place above the verdict; refusal shown as an error on the drop zones.
- Item remarks name the faulty points for re-pointed and disabled bindings.
- Browser check: broken files read clearly on screen (so far only checked in the engine), 375 px width, no console errors.

## Out of scope
Live values, active alarms, trend history (not in a backup; item 9 stays "Site test"); reading values from the controller (EBO Web Services) is a possible later unit.

## Verify when done
- [x] Decisions D1 and D2 recorded above.
- [x] Every planted fault makes at least one item NOK (14 synthetic faults; 14 faults on each real site, each named in the evidence of its own item).
- [x] Same backup twice is refused even when renamed; other pair cases warn in screen, CLI and Excel.
- [x] Real site 1 and 2 results unchanged (REVIEW; NOK 1, 18 and 1, 11, 18, A4); the only difference is the new item A5, OK on both.
- [x] `npm run check` green; browser check done (broken files, refusal, warning, 375 px, no console messages).
- [x] Docs: `context/tools/upgrade-validator.md`, tracker, build plan, README (CLI exit codes), CHANGELOG, version bump (2.6.0).

## As built (differences from the design above)
- `checkPair(before, after)` takes the two `info` objects only: `openBackup` now stores the database fingerprint (`info.dbHash`), so the screen can check the pair before comparing. On plain http hosts Web Crypto is missing; the fingerprint is then empty and the database size decides.
- A5 knows what the other items reported because each item returns the rows it holds open (`rows`). The IO Points tab is not checked separately: its severity is rolled up from the object and property rows, which are. A Critical row in the System folder is included, because it makes the verdict FAIL.
- Found while testing: an IO point newly forced after the upgrade was High but made no item NOK. A5 now shows it.
- CLI: every error ends with exit code 2 (before, an unreadable backup ended with 1, the code for FAIL).
- Not changed: Medium findings (description, entered setpoint) make their item NOK but leave the verdict PASS when nothing else differs. Medium findings outside the items (e.g. a schedule's stored value) show only in the Issues tab.
