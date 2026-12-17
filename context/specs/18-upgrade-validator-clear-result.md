# Unit 18: Upgrade Validator — clear result, remaining gaps, traceable report

**Done** (v2.8.0). Requested by the user 2026-12-17: check that everything is still available in EBO after the upgrade; a report that does not confuse engineers; the detailed report as well; enterprise standards.

## 1. Result message

The first thing on the screen and in the report answers "is everything still there?". The internal codes (PASS / REVIEW / FAIL, CLI exit codes) stay.

| Code | Title | When |
|---|---|---|
| PASS | ALL AVAILABLE, NO OPEN ITEMS | Nothing missing, no check list item NOK |
| REVIEW | ALL AVAILABLE, n ITEMS TO CHECK | Nothing missing, n items NOK |
| REVIEW | ALL AVAILABLE, CHECK THE BACKUPS | No item NOK, but the backups look like two servers |
| FAIL | ITEMS MISSING | An object, program, binding or user account is missing |

PASS is impossible while an item is NOK. "No changes" is not claimed: live values always differ.

## 2. Gaps from the audit (677 single changes on real backups)

| # | Gap | Rule |
|---|---|---|
| 1 | PASS with NOK items | Verdict follows the check list |
| 2 | Trend log switched off | High, item 12 |
| 3 | Program switched off | High, item 8 |
| 4 | Alarm disabled, setting empty before | High, item 7 |
| 5 | Entered BACnet value or its default changed | Medium, A2 |
| 6 | Binding transfer rate, delta filter, retransmit | Medium "Update settings changed", item 18 |
| 7 | Time zone said "identical" when the System folder was left out | Time settings are always read when server settings are compared |
| 8 | Output overridden after the upgrade | High, item 5 |
| 9 | User account or group lost | Critical, new item A5 |
| 10 | Medium findings no item reported (descriptions of programs, graphics, folders, …) | Safety net, now A6, covers Medium too |

A property written by a binding is a live value and never triggers rules 2–5 and 8.

## 3. Report

- **Summary is the first sheet:** result, "Is everything still there?" (before, after, missing, added per kind), "What to check" (one line per open item: found, what to do), "Not checked", backups and traceability, how to read.
- The check list, evidence and all comparison sheets follow unchanged.
- Traceability: tool version, time, options, file name, backup time and SHA-256 of both backup files, whether matching rows are included.

## 4. Screen

Same title, sentence and availability table as the Summary; names what was not compared. Changing an option after a run says that the result is out of date.

## Verification

- [x] One test per rule, written first; each message case; report Summary content.
- [x] Eight real sites: expected lists unchanged, no new false alarm.
- [x] Screen at desktop and 375 px; no console messages.
- [x] Windows app rebuilt; same result on all eight sites.

## Not in this unit

Trend history comparison, count of settings filled in after the upgrade, batch mode, engineer comments per item.
