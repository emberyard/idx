# Subsystem D — deviations from the plan

Plan: `2026-10-11-D-renderer.md`. Every place the build differs from the plan, and why.

## Step 0 — plan recovery
- The plan was split across two planner messages; the seam (mid-`DropdownMenu.tsx`) was joined by dropping the duplicated partial line. Renamed Hangar → IDX throughout, including the `hg-` decl / keyframe prefixes the first pass missed (`css.ts`, `styles.css`).
- `Starting ${PRODUCT_NAME}` boot label: the plan's Task 29 snippet does not import `PRODUCT_NAME`; the import is added at execution.

## Tokens
- **Contract aliases (reconciliation a).** `toCss()` also emits unprefixed `--code-background`, `--code-foreground`, `--terminal-selection`, `--error`, `--success`, `--warning`, `--info`, `--font-mono`, `--text-code` (13px), `--control-radius` inside every theme block, because subsystem E's xterm theme reads them. `TERMINAL_SELECTION` became a named token export.
