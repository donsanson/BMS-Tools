# Unit 17: Upgrade Validator — server settings as an option, gaps found on six more sites

Number 16 is reserved for Binding Studio. Requested by the user 2026-12-17. **Done** (v2.7.0).

## Goal

The "before" backup comes from a live, connected server; the "after" backup from a new controller that is not connected yet. Network settings and the Enterprise Server path then differ by design and hide the real result. Make that comparison an option, and confirm the tool on six more real upgrades.

## Design

- Option `includeServer`, **off by default**: tick box "Compare server settings" on the screen, `--server-settings` in the CLI.
- Off: no property of the server object (`/`) is compared; item 1 is N/A and says it was not compared (version and hardware are still named); item 18 does not ask to re-attach to the Enterprise Server but still lists the bindings that read other servers. The screen verdict and the Excel Summary say that server settings were not compared.
- On: as before. DNS server and domain name now belong to item 1 (they showed in A5).

## Evidence: six more upgrades (sites 3–8)

An independent recount of the databases (Python, no code of the tool) agreed on all six: no object or binding lost, no setting different, same forced points. It and the review of the rows found these gaps, all fixed with a test:

| Gap | Fix |
|---|---|
| Modbus device changed from serial to TCP: items 13 and 14 said OK | Both NOK; device, types and new settings named |
| Script function code (`script.Function`) was not compared | Compared like a script program, item 8 |
| IO point forced after the upgrade: item 5 named it but said OK | Item 5 NOK (as item 11 does for variables) |
| Object moved or of another type: only in some items | Safety net A5 also covers these |
| Item 18 NOK for unresolved references without naming them | Named in the remark |
| Modbus item "OK, 0 settings compared" | N/A, "nothing set in either backup" |
| Server property without a value, gone after the upgrade: High | Info |
| Modbus folder turned into a plain folder by the upgrade: Medium | Expected, OK |

## Verification

- [x] Synthetic test per row above and for the option on and off (`test/upgrade-detection.test.mjs`).
- [x] Expected check list of eight real sites, option off and on (`test/upgrade-site.test.mjs`).
- [x] Screen: option off, on, off; 375 px wide; no console messages.
- [x] Windows app rebuilt; same check list as the engine on all eight sites.
