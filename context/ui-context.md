# UI Context

## Theme

Light only. Product UI for engineers at work (impeccable "Operate" mode): scanability and trust come before expression; the brand lives in precise details. White surfaces on a faintly green-tinted canvas, one brand green, state colours that carry meaning only. Each tool page has the same shell: white header (logo, tool navigation, privacy note), a green tool band with the tool name, then the tool's panels.

## Colors

All components use the tokens in `assets/css/tokens.css`; no hex values in tool stylesheets.

| Role | CSS Variable | Value |
| --- | --- | --- |
| Brand (logo, band, accents, focus, selected tab) | `--brand-500` | `#169E49` |
| Buttons, links, small green text on white (5.1:1) | `--brand-700` | `#0E7F39` |
| Hover / pressed | `--brand-800` | `#0B6A2F` |
| Tints (hover, selection, "after" column) | `--brand-50` / `--brand-100` / `--brand-200` | `#EEF8F1` / `#D7EFDF` / `#B2DFC2` |
| Page background | `--canvas` | `#F4F7F5` |
| Surface | `--surface` | `#FFFFFF` |
| Sunken surface (table heads, groups) | `--surface-sunken` | `#F8FAF9` |
| Primary text | `--ink-900` | `#132019` |
| Secondary text | `--ink-700` | `#2F3D35` |
| Muted text (6.0:1) | `--ink-500` | `#56645B` |
| Border | `--line` / `--line-strong` | `#D9E2DC` / `#BCCAC1` |
| OK / success | `--ok-fg` / `--ok-bg` | `#0F6B33` / `#E3F4E9` |
| NOK / error | `--nok-fg` / `--nok-bg` | `#A3261B` / `#FDECEA` |
| Review / warning / site test | `--site-fg` / `--site-bg` | `#7C5300` / `#FFF4D6` |
| Neutral / N/A | `--na-fg` / `--na-bg` | `#4C5751` / `#EEF1EF` |
| Info | `--info-fg` / `--info-bg` | `#1D5BA3` / `#E8F1FB` |
| Before column | `--before-fg` / `--before-bg` | `#46525D` / `#F1F3F6` |
| After column | `--after-fg` / `--after-bg` | `#0B6A2F` / `#EEF8F1` |

Only large type (≥ 24 px) sits directly on `--brand-500`.

## Typography

| Role | Font | Variable |
| --- | --- | --- |
| UI text | Segoe UI Variable / Segoe UI / system-ui | `--font-sans` |
| Paths, values, code | Cascadia Mono / Consolas | `--font-mono` |

Fixed rem scale: `--text-xs` 12 px, `--text-sm` 13 px, `--text-md` 15 px (body), `--text-lg` 18 px, `--text-xl` 22 px, `--text-2xl` 28 px. Numerals are tabular everywhere.

## Border Radius

| Context | Token |
| --- | --- |
| Inline / small UI (badges, stamps, tags) | `--radius-sm` 4 px |
| Controls (buttons, inputs) | `--radius` 6 px |
| Panels, drop zones | `--radius-lg` 10 px |
| Pills (counts, chips) | 999 px |

## Component Library

Own components in `assets/css/components.css` (no third-party UI kit). Reuse before writing new ones:

- `.panel` / `.panel-head` / `.panel-body` — every content block.
- `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-icon`, `.btn-lg` — with hover, focus-visible, active, disabled, `aria-busy`.
- `.check` — labelled custom checkbox. `.input`, `.select`, `.search`.
- `.badge.sev-*` (findings severity), `.stamp.stamp-*` (sign-off status), `.count` (tab counters).
- `.tabs` / `.tab` (role=tab, arrow keys), `.toolbar`, `table.data` (sticky header, before/after columns, `diff` cells), `.table-foot` (show more).
- `.alert` / `.alert.error`, `.empty`, `.progress`, `.skeleton`.
- `dialog.drawer` — right-side detail panel; `.kv` before/after grid; `.code-diff`.

Tool-specific classes use a short prefix: Upgrade Validator `uv-`, Binding Studio `bs-`, Program Tester `pt-`, Script to Function Block `sf-`.

## Layout Patterns

- Shell: sticky white header (64 px) → green tool band → main column (max 1440 px, 24 px padding, 24 px gap) → footer.
- Tool screens are a vertical stack of panels; step-based tools show a step bar (`aria-current="step"`) at the top of the main column.
- Inputs first (drop zones side by side), results below, detail in the right drawer.
- Tables scroll inside their panel; filters live in a toolbar above the table.
- Responsive: under 760 px drop zones stack, side columns collapse, tables scroll horizontally inside their wrapper; the page itself never scrolls sideways.

## Signatures

- Upgrade Validator — the sign-off sheet: the check list rendered as the form itself, each row stamped OK / NOK / Site test / N/A, evidence one click away.
- Binding Studio — the binding ledger: each proposed reference shown as `source → destination` with the exact `<Reference>` it will write, status counters as filters.
- Program Tester — the living diagram: the program as its programmer drew it, On in green, forced values in amber, every value one click from its reason.

## Icons

Authored SVG set in `src/core/icons.js`: 24 px grid, 1.75 stroke, round caps/joins, `currentColor`. Size 1.125 em inline; 1.5–2 rem for empty states and drop zones. No emoji or Unicode glyphs as icons.

## Motion

150–250 ms ease-out, for state changes only (hover, drawer opening, expand). `prefers-reduced-motion` turns motion off.
