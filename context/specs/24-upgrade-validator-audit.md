# Unit 24: Upgrade Validator — faults that passed unseen

**Built 2026-12-29** on branch `validator-audit`. Requested by the user: run the tests, audit the validator, address the gaps, recommend features.

Method: read the comparison, list what it could miss, measure each suspicion on nine real upgrades, plant each fault in a made-up backup and see whether the check list names it. Only faults that really passed were changed.

## Gaps and rules

| # | Fault that passed | Rule now |
|---|---|---|
| 1 | Binding added to an object that was there before; it also turned a changed setpoint into a "live value" | Medium, item 18. Bindings of added objects belong to A4 |
| 2 | Whole numbers of seven digits or more were compared to six digits (a BACnet instance has up to seven) | Every digit counts; measured numbers keep six, also when only one version stores a decimal |
| 3 | A configured date (start or stop time of a log) counted as a passing time | A setting (High); only variables and the known passing times are left out |
| 4 | Entered value of a program input that no binding writes | Medium, item 8. Outputs stay Low: they are running values |
| 5 | Switched off after the upgrade when the old backup did not hold the switch | High, as when it did |
| 6 | Forced before and after, to another value, outside IO and variables | High |
| 7 | User in another group, permission with other rights | Item A5. Other settings of the built-in groups are changed by the upgrade itself and stay out |
| 8 | Program or graphic without content in both backups was "Identical" | "Content unavailable", Medium |
| 9 | The new version has another type default and the object never set the value | Shown as Low, "Default changed" |
| 10 | Server names with an underscore were cut | Read whole. `West_AS1` and `AS1` count as the same server: the marker writes a folder below Servers the same way |

Inputs are told from outputs by `Property.ParameterFlags`: `0x20000` marks a variable of the program itself, `0x1` one that others cannot write (all bound inputs of the nine sites lack it, all outputs have it).

## The report

Asked 2026-12-29: is everything an engineer needs in the report? Read on nine real upgrades, and its counts compared with plain SQL on three of them (equal, without the templates of the platform that hang outside the site's folders).

- The evidence is never cut in the Excel file (the screen shows the first 60 lines). Changed and missing programs come before the identical ones.
- Issues sheet: column "Check list item". Every serious finding of the site has one.
- Item 18: bindings broken by the upgrade and before it are named apart; a missing object is listed with the bindings that use it, or "No binding uses it".
- Items 13 and 14: a device that became a TCP device is named with its new address.
- "Not checked" (an option was off) is another status than "N/A" (not used on this server).

## Not changed

- Values that a program or a binding writes: the backup does not tell whether they are right.
- Platform differences in `/System` other than accounts.

## Result

- `test/upgrade-gaps.test.mjs`: one test per gap, each failing before the change, with the harmless twin beside it.
- `test/upgrade-report.test.mjs`: one test per point of the report.
- `test/upgrade-site.test.mjs`: two more faults planted in two real sites.
- The open items of the nine real upgrades did not change: no false alarm, and no such fault in them.
