# BMS Tools — start here

Browser-only engineering tools for EcoStruxure Building Operation projects. Static site (no backend, no build step), files never leave the browser. Repo: `donsanson/BMS-Tools` (named `ebo-upgrade-validator` until 2026-12-17; the local folder is still `EBO-Upgrade-Validator`) (public; GitHub Pages: https://donsanson.github.io/BMS-Tools/).

## Quick facts

| | |
|---|---|
| Tools | `upgrade-validator` (SBO→EBO backup comparison + 18-item check list) · `binding-studio` (every EBO binding from XML exports and backups — internal variables as the hub, alarms, trends, programs, graphics, copy/replicate/reference — reviewed, validated, exported as bound copies; plus validation of all bindings) · `program-tester` (runs the Function Block and Script programs of a backup offline: force inputs, watch outputs, follow the logic) · `script-to-fbd` (Script programs → Function Block programs, each checked against its script) |
| Per-tool context | `context/tools/<id>.md` — read only the one you work on (Binding Studio also: `binding-studio-workflow.md`) |
| New chat / skills / gotchas | `context/working-with-claude.md` — how to start, skills, easy-to-miss rules, which chat did what, what is waiting |
| Run | `npm start` → http://localhost:8080 · CLI: `node scripts/cli.mjs before.xbk after.xbk out.xlsx` |
| Check (= CI) | `npm run check` (ESLint, Prettier, `node --test test/*.test.mjs`) |
| Test data | Real backups/exports are never committed; where they are is in `context/local.md` (git-ignored); browser copies go in `.local-test/` |
| Brand | green `#169E49` + white, wizard logo (`assets/brand/`); UI per `context/ui-context.md` + impeccable skill |
| Next / later | `context/progress-tracker.md`; scaling (backend, auth, AI) in `context/architecture.md` → "Scaling plan" |

## Read in this order (only what the task needs)

0. `context/local.md` if present — machine-specific paths and real site data (git-ignored)
1. `context/progress-tracker.md` — current phase, completed work, open questions, next steps; then `git status` (another chat may have left uncommitted work: build on it, never revert it)
2. `context/working-with-claude.md` — skills, method, gotchas, chats so far, waiting requests
3. `context/tools/<id>.md` — the tool you are changing
4. `context/architecture.md` — boundaries, storage, invariants, scaling plan; `context/system-design.md` — the platform end to end, hosting, gaps
5. `context/code-standards.md` and `context/ui-context.md` — conventions and design system
6. `context/ai-workflow-rules.md` — workflow and context-efficiency rules
7. `context/project-overview.md` — product scope and success criteria
8. `context/specs/00-build-plan.md` and the unit spec you implement; `context/adding-a-tool.md` for a new tool

## Rules

- Implement a unit only against its spec in `context/specs/`. Do not break existing tools: `npm run check` (including `test/registry.test.mjs`) must stay green.
- Update `context/progress-tracker.md` after each meaningful change, and the relevant context file when architecture, scope, standards or a tool's behaviour change. Write down anything a new chat would otherwise have to rediscover.
- Engineering behaviour: Karpathy guidelines (think before coding, simplicity first, surgical changes, goal-driven verification). UI work: impeccable skill + `context/ui-context.md`.
