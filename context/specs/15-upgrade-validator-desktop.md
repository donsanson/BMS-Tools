# Unit 15: Upgrade Validator as a Windows application (.exe)

## Goal

Engineers in the organisation install **BMS Upgrade Validator** on a Windows 10/11 laptop like any other program, open it from the Start menu or by double-clicking a `.xbk`, validate an SBO → EBO upgrade **offline**, and save the Excel report where they choose. Results are identical to the web version. The web version and its CI keep working unchanged. Build after unit 14 (detection fixes), so the app ships with them.

## Options considered (2026-12-16)

| | A. Windows host around the existing app (WebView2) | B. Rewrite in .NET (WPF/WinUI + C# engine) | C. Command-line `.exe` (Node single executable) |
|---|---|---|---|
| Code reuse | 100 % (same files as the web version) | logic only; ~2,800 lines of engine + report ported to C#, tests ported | 100 % of the engine |
| Effort | days | weeks, plus parity proof | 1–2 days |
| Codebases | one | two (web + .NET) unless the web version is retired | one |
| Libraries | sql.js, JSZip, ExcelJS (as today) | `Microsoft.Data.Sqlite`, `System.IO.Compression`, ClosedXML / OpenXML SDK | as today |
| Fit | installed, offline, signed, IT-deployable app | fastest, no memory ceiling, best Windows integration, C# team | batch / scripted runs only |

**Decision: A now** (a small .NET 8 WPF program hosting WebView2), **C as an optional extra** for batch runs. **B only for a concrete reason** (backups too large for the browser engine, an organisation rule requiring a native .NET app, a C# maintenance team, or live controller access via EBO Web Services); if B is chosen later it becomes its own unit with the parity method in "Later: route B" below. Confirm A with the user at the start of the chat.

## How the app works

```
BMS Upgrade Validator.exe  (.NET 8, WPF, one window)
 └─ WebView2 (Microsoft Edge engine, built into Windows 10/11)
     └─ https://app.bmstools.local/index.html#/tools/upgrade-validator
         served from the install folder's web\ (virtual host mapping, no web server, no network)
```

- The `web\` folder is a copy of `index.html`, `assets/`, `src/`, `vendor/` from this repo (the same files the web version uses). No change to the engines.
- Everything still runs inside the page: backups are read in memory, nothing is written except the report the user saves. The .NET part only hosts, saves files and passes double-clicked files in.

## Repository layout: a separate private repository (decided 2026-12-17)

The Windows app lives in its **own folder and private repository**, outside OneDrive: `C:\dev\BMS-Upgrade-Validator-Desktop` (it has its own `CLAUDE.md`, tracker and git-ignored `context/local.md`). It reuses this repo's web files at build time; it never holds its own copy in git.

```
BMS-Upgrade-Validator-Desktop/           (private repo, outside OneDrive)
  CLAUDE.md, README.md, context/         start here; tracker; local.md (paths, git-ignored)
  src/UpgradeValidator.Desktop/          WPF project (.csproj, App.xaml, MainWindow.xaml(.cs))
    Assets/app.ico                       from this repo's assets/brand (wizard, green #169E49)
  build.ps1                              copies index.html, assets/, src/, vendor/ from this repo
                                         ($env:BMS_WEB_SOURCE, default path in its local.md) into web/,
                                         records this repo's commit and version, runs dotnet publish,
                                         builds the installer and the portable zip
  installer/                             WiX v4 (MSI) or Inno Setup script — pick one, see D3
  .github/workflows/                     Windows build (checks out this public repo at a tag as the web source)
```
- Why outside OneDrive: .NET builds write thousands of `bin/obj` files that OneDrive would sync and lock mid-build. This repo can stay in OneDrive (the build only reads it); keep it "Always keep on this device".
- Version: the app version = this repo's `package.json` version it was built from (plus a desktop build number); the About dialog shows both and the web commit.
- Validator behaviour is fixed **in this repo only** (with its tests), then the app is rebuilt.
- Web-side changes allowed (small, tested here): a tool filter (below) and an optional file hand-off hook. Nothing else in `src/` changes for this unit.

## Design details

### Window and web content
- NuGet `Microsoft.Web.WebView2`. On start: `await webView.EnsureCoreWebView2Async(env)` with a user-data folder under `%LOCALAPPDATA%\BMS Tools\UpgradeValidator\WebView2` (not the install folder).
- `CoreWebView2.SetVirtualHostNameToFolderMapping("app.bmstools.local", <installdir>\web, CoreWebView2HostResourceAccessKind.Deny)`; navigate to `https://app.bmstools.local/index.html?tools=upgrade-validator#/tools/upgrade-validator`.
- The page's CSP (`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; …`) already fits: same origin, WebAssembly allowed. `.wasm` is served with the right type by the mapping; verify sql.js loads.
- Title "BMS Upgrade Validator", app version in the title bar and About dialog (from the assembly version = `package.json` version).

### Show only the Upgrade Validator
- Shell change in `src/shell/main.js`: if the URL has `?tools=<id>[,<id>]`, the registry list is filtered to those ids (navigation, directory and routes). Unknown ids are ignored. Test in `test/registry.test.mjs` (filter function exported as pure code). The web version without the parameter is unchanged. This also allows a later "BMS Tools" desktop app with both tools.

### Lock it down (it must behave like an offline app, not a browser)
- `NavigationStarting`: cancel any URI that is not `https://app.bmstools.local/...`; open `https://` links the user clicks (e.g. docs) in the default browser via `Process.Start` only after a confirmation, or not at all.
- `NewWindowRequested`: cancel (open externally as above).
- Release build: `AreDevToolsEnabled = false`, `AreDefaultContextMenusEnabled = false`, `IsStatusBarEnabled = false`, `AreBrowserAcceleratorKeysEnabled = false` (keep Ctrl+F off unless wanted), no remote debugging port, `IsWebMessageEnabled` only if the hand-off hook is used.
- No telemetry, no update calls, no network: the app must work with the network adapter disabled.

### Saving the Excel report
- The page creates the workbook as a download. Handle `CoreWebView2.DownloadStarting`: show a WPF `SaveFileDialog` (default name as the page suggests, default folder Documents or last used), set `ResultFilePath`, and set `Handled = true` so no browser download UI appears. Cancelling the dialog cancels the download.

### Opening backups
- Drag and drop onto the drop zones and the file picker work inside WebView2 as in the browser (verify).
- Double-click / "Open with" a `.xbk` (file association from the installer) and command line `UpgradeValidator.exe before.xbk after.xbk`: the host reads the files and hands them to the page. Mechanism: map the files' folder to a second virtual host (`files.bmstools.local`, read-only, only the passed files' folders) and `PostWebMessageAsJson({ open: ["https://files.bmstools.local/…/x.xbk"] })`; a small hook in the Upgrade Validator screen (`view.js`) listens for `window.chrome.webview` messages, fetches the URLs and fills "before"/"after" in order (one file → "after" if "before" is set, else "before"). The hook does nothing in a normal browser. Test the ordering logic as a pure function.
- Optional (D4): support `.xbk.zip` downloads by extracting the inner `.xbk` in the page, as Binding Studio already does.

### Packaging and installation
- `dotnet publish -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true` → one `.exe` (~70 MB, no .NET install needed on target) + `web\` folder next to it. (Framework-dependent is ~1 MB but needs the .NET 8 Desktop Runtime on every laptop; choose in D3.)
- WebView2 Runtime: present on Windows 11 and updated Windows 10. The installer runs the Evergreen bootstrapper if missing (or ship the Fixed Version runtime for fully offline install; D3).
- Installer (D3): **MSI (WiX v4)** for IT deployment via Intune/SCCM, per-machine to `Program Files\BMS Tools\Upgrade Validator`, or per-user (no admin) to `%LOCALAPPDATA%\Programs`. Start menu shortcut, `.xbk` association ("Open with BMS Upgrade Validator", not forcing default), clean uninstall (remove the WebView2 user-data folder too). Also a **portable zip** (exe + web folder) for laptops where installing is not allowed.
- **Code signing** (Authenticode) of the exe and MSI with the organisation's certificate, timestamped; unsigned builds trigger SmartScreen warnings and are blocked by many IT policies. Never commit certificates or passwords; sign in CI with a secret or locally.
- Updates: no auto-update (offline, no network calls). New versions ship as a new MSI (IT redeploys) or via an MSIX App Installer file on an internal share if the organisation prefers (D3).

### Optional: command-line `.exe` (route C)
- `scripts/cli.mjs` as a Node single executable application (`node --experimental-sea-config`, Node ≥ 20) → `uv-cli.exe before.xbk after.xbk report.xlsx`, exit codes from unit 14 (0 ok/review, 1 FAIL, 2 refused). Useful for validating many controllers in a script. Ship in the same installer under `cli\` if wanted (D5).

### CI
- In the desktop repo: a workflow on `windows-latest` that checks out this public repo at a tag as the web source, sets up .NET 8, runs `build.ps1 -NoInstaller`, smoke-start test optional; upload the portable zip as a build artifact. Release workflow (on tag `vX.Y.Z`): build, sign (if the secret exists), attach MSI + zip to the GitHub release. This repo's Node CI job is unchanged and still gates every validator change.

## Developer setup (this machine)
- .NET 8 SDK is **not installed** (only the runtime): `winget install Microsoft.DotNet.SDK.8`. Optional: Visual Studio 2022 Community with ".NET desktop development".
- WebView2 Runtime is installed. WiX: `dotnet tool install --global wix` (if D3 = WiX).
- Real backups for testing: `context/local.md` (upgrade sites 1 and 2) — never copy them into the desktop repo.

## Decisions (answered by the user, 2026-12-17)
- **D1 → Route A**: the user asked that it runs as an `.exe` on other computers; route A does.
- **D2 → Upgrade Validator only**: Binding Studio must not be built into the app.
- **D3 → one `.exe`, no installer**, self-contained, unsigned (no certificate). .NET 10 instead of .NET 8, whose support ended in November 2026.
- **D4 → yes**, `.xbk.zip` opens directly.
- **D5 → no** command-line exe.

## As built (where it differs from the design above)
- The web files are **embedded in the .exe** and served by the host from memory (`WebResourceRequested`), not from a `web\` folder: one file, and the page can reach nothing else. `build.ps1` leaves out `src/tools/binding-studio` and its stylesheet.
- Backups given on the command line (or dropped on the .exe) are served as `https://app.bmstools.local/backup/0`, `/1` on the same host, because the page's CSP allows only its own origin. The page says `upgrade-validator-ready`, the host answers `{ open: [{ name, url }] }`.
- No installer, so no Start menu entry, no `.xbk` association, no portable zip, no About dialog: the version is in the title bar, the web commit in the file properties.
- WebView2 runs in private mode (nothing about the backups stays on disk) with name resolution blocked. Its sign-in component still contacted Microsoft at start until `msOneAuthWAM` and `msForceOneAuthWAM` were disabled; `test/app.test.mjs` measures this because the runtime updates itself.
- Not built: Windows CI and release workflow (the desktop repo has no GitHub remote yet), signing.

### Questions as asked
- **D1** Route A confirmed (vs B .NET rewrite)?
- **D2** Upgrade Validator only, or "BMS Tools" desktop with Binding Studio too (same host, `?tools=` without filter)?
- **D3** Install type: MSI per-machine (IT) / per-user / MSIX; self-contained vs framework-dependent; WebView2 bootstrapper vs fixed runtime; is there an organisation code-signing certificate?
- **D4** Accept `.xbk.zip` directly?
- **D5** Ship the command-line exe too?

## Later: route B (.NET port), only if decided
Port `src/core/xbk.js`, `model.js`, `util.js`, `src/tools/upgrade-validator/compare.js`, `checklist.js`, `points.js`, `report.js` to a C# class library (`Microsoft.Data.Sqlite`, `System.IO.Compression`, ClosedXML). The JS tests are the specification: port them to xUnit, then run JS and C# on both real sites and on the planted-fault probes and require **identical** check lists, verdicts, severities and row counts before switching. Keep one source of truth for the check-list texts (generate a JSON from `checklist.js`).

## Verify when done
- [x] Decisions D1–D5 recorded above.
- [ ] Second Windows 10 / 11 computer without Node and .NET: the `.exe` starts. (So far only simulated: copied alone to an empty folder, no .NET or Node on the PATH.)
- [x] Upgrade sites 1 and 2 validate with exactly the same check list and verdict as the web version and the CLI (expected results in `context/local.md`).
- [x] Unit 14 behaviour present (same files, same item remarks): planted faults NOK, same-backup refusal, pairing warnings.
- [x] Excel report saved through a Save dialog; cancelling saves nothing. (The message shown when the chosen file is open in Excel is not exercised.)
- [x] Command-line arguments fill before/after correctly (no association without an installer).
- [x] No network connection from the app or its browser processes (measured for 15 s).
- [x] Navigation to other sites blocked (tested); DevTools, context menu and browser keys switched off in Release.
- [x] Documented as unsigned until a certificate exists.
- [ ] `npm run check` green (done); Windows CI job (waits for the GitHub repository).
- [x] Docs: desktop repo `README.md` and tracker, `context/tools/upgrade-validator.md` (desktop section), `architecture.md` (desktop boundary), tracker, build plan, README (download/install), CHANGELOG, version bump.
