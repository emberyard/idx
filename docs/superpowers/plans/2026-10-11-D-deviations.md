# Subsystem D — deviations from the plan

Plan: `2026-10-11-D-renderer.md`. Every place the build differs from the plan, and why.

## Step 0 — plan recovery
- The plan was split across two planner messages; the seam (mid-`DropdownMenu.tsx`) was joined by dropping the duplicated partial line. Renamed Hangar → IDX throughout, including the `hg-` decl / keyframe prefixes the first pass missed (`css.ts`, `styles.css`).
- `Starting ${PRODUCT_NAME}` boot label: the plan's Task 29 snippet does not import `PRODUCT_NAME`; the import is added at execution.

## Tokens
- **Contract aliases (reconciliation a).** `toCss()` also emits unprefixed `--code-background`, `--code-foreground`, `--terminal-selection`, `--error`, `--success`, `--warning`, `--info`, `--font-mono`, `--text-code` (13px), `--control-radius` inside every theme block, because subsystem E's xterm theme reads them. `TERMINAL_SELECTION` became a named token export.

## Config / protocol
- **`RENDERER` constants are not in `packages/protocol/src/config.ts`.** In this worktree `config.ts` is the minimal stub the lead allowed (`PRODUCT_NAME`, `APP_ID` only; subsystem A owns the real file). `RENDERER` lives in `packages/protocol/src/subsystem-d.ts` and the renderer imports all config through one local module, `apps/renderer/src/config.ts`, exposed as the package subpath import `#config`. Every plan import of `@idx/protocol/config` is rewritten to `#config`. At merge: move `RENDERER` into A's `config.ts` and change the one re-export line.
- `@idx/protocol` exports `./config` and `./subsystem-d` in the same `@idx/source` / dist shape as `./driver`. The renderer resolves workspace packages through the `@idx/source` condition (tsconfig `customConditions` + Vite `resolve.conditions`).
- `predev` dropped: pnpm does not run pre-scripts by default, so `dev` and `build` run the tokens build inline (`pnpm --filter @idx/tokens build && vite …`).
- xterm packages are not installed by D; subsystem E brings them with its terminal files.
