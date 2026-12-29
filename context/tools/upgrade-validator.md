# Tool: Upgrade Validator (`upgrade-validator`, v2)

## Purpose
Prove an SBO → EBO server upgrade lost nothing: compare the `.xbk` backup taken before with the one taken after, fill in the 18-item Database Validation Check List, export an Excel report.

## Inputs / outputs
- In: two `.xbk` backups of the same server (ZIP: `Configuration/configuration.db` SQLite + `UDT/` program/graphic files + marker files like `1.9.2.45.serverrevision`, `_Site_Servers_AS1.servername`).
- Out: screen (verdict, check list, explorer tabs) and Excel report (one-page `Summary` first, then `Database Validation`, Checklist Evidence, Issues, Points, IO Points, Objects, Properties, Bindings, Programs & Graphics, Code Differences, Unresolved References). CLI: `node scripts/cli.mjs before.xbk after.xbk report.xlsx`.

## Module map (`src/tools/upgrade-validator/`)
| File | Role |
|---|---|
| `pair.js` | `checkPair(before, after)`: same backup twice refused; wrong way round, different servers, same version, both SBO / both EBO warn. Shown in screen, CLI, Excel |
| `compare.js` | Match objects (path → case → unique move), compare effective property values, bindings, program/graphic content; severities; verdict |
| `checklist.js` | `CHECKLIST` (18 items) + `ADDITIONAL` (A1–A6) as data `{no, group, text, action, evaluate(ctx)}` → OK / NOK / Site test / N/A / Not checked. An item returns its open rows in `rows`; A6 (last) reports every open row (Medium or worse) no other item has reported, so a new item must return `rows` too |
| `outcome.js` | The result in plain words: title, sentence, availability table, what was not compared, findings of site / System folder. Sets the verdict |
| `points.js` | One roll-up row per point (IO, AV/BV, BACnet/Modbus points) |
| `report.js` | ExcelJS workbook (styles from `src/core/excel.js`) |
| `view.js`, `tables.js`, `index.js` | Screen, explorer column definitions, mount |
Shared: `src/core/xbk.js` (open backup), `src/core/model.js` (snapshot: objects, effective values, bindings, content), `src/core/util.js`.

## Key facts / rules
- DB tables: ObjectInstance (tree via ParentId; server root `NAME='~'`), PropertyInstance, ConfiguredVariableValue, ForcedVariables, BindingEntry (SubjectId consumer ← TargetId source), ObjectInstancePath, Property (type defaults), Unit, EnumItem.
- SBO stores booleans 1/0 and enums as numbers; EBO stores True/False and names → compare raw keys.
- Values written by a binding are live (Info); properties empty before and filled by EBO are Info; hardware identity (serial, MAC, FullPath…) is Info.
- `private.C…` program types become `udt.x.y` in EBO: content is compared, not the type name. b3 controller scripts (`bacnet.b3.script.*`) are Script Programs.
- Check list item 9 (simulate programs) is always "Site test". Modbus items 13–17 are N/A when the server has no Modbus objects outside `/System`.
- System folder severities are lowered one level.
- Binding re-pointed or disabled after the upgrade: High, item 18 NOK (and 6 / 8 / 11 / 17 by kind). Description changed: Medium, NOK in the item of its kind (user, 2026-12-17).
- Server settings (server object `/`) are compared only with the option `includeServer` (off by default, user 2026-12-17): off → item 1 "Not checked", item 18 does not ask to re-attach.
- `script.Function` is a Script Program: its code is compared. `modbus.folder.*` → plain folder is done by the upgrade (OK).
- PASS only when no item is NOK (v2.8.0). Switched off (`Enabled`, `DisabledByConfiguration`) or overridden (`OverrideState`) after the upgrade: High, also when stored values are left out; not when a binding writes it.
- A lost user account or group (`/System/Domains`, `account.*`) is Critical; other System objects are not. The availability table counts users and groups only (`isUserOrGroup`); lost permissions and settings get their own line, added ones do not.
- A changed stored BACnet value is Medium even if a controller program may write it: the backup does not tell.
- Since unit 24 (`specs/24-upgrade-validator-audit.md`): a binding added to a kept object is Medium (item 18, `addedToKept`); an entered value of a program input without a binding is Medium (item 8, `entered`); access rights (`GroupMembership`, `PermissionFlags`, `Permission`, `Command`) are in A5; whole numbers are compared exactly; dates are left out only for variables and the `VOLATILE` names; a changed type default that nobody set is Low ("Default changed").
- Different servers never PASS (at least REVIEW).

## Tests and data
- `test/engine.test.mjs`, `test/checklist.test.mjs`, `test/upgrade-detection.test.mjs` (planted faults, pairing, broken files, CLI exit codes; synthetic backups from `test/fixture.mjs`).
- `test/upgrade-report.test.mjs`: the report is complete (evidence never cut, item per finding, broken before or by the upgrade).
- `test/upgrade-gaps.test.mjs`: the faults of the unit 24 audit, each with its harmless twin.
- `test/upgrade-site.test.mjs`: expected check list on eight real sites (server settings off and on) and 16 planted faults on sites 1 and 2; paths in `.local-test/upgrade-sites.json` (git-ignored) or the file named by `UV_FIXTURES`; skips when absent.
- Real backups (not in git): two upgrade projects; locations and expected check-list results in `context/local.md`.

## Status / limits
Done (v2.0.0; detection fixes v2.6.0, unit 14; server settings option v2.7.0, unit 17; clear result v2.8.0, unit 18). Windows app: unit 15, separate repo `BMS-Upgrade-Validator-Desktop`; behaviour is changed here only, then the app is rebuilt. Compares stored configuration, not live values; history databases not compared; checked on SBO 1.9 → EBO 7.1 AS-P/AS-P-3.
