# Subsystem A (protocol + host): deviations from the plan

Plan: `2026-10-11-A-protocol-host.md`. Every place the build differs from the plan is listed here, with why.

## Task 1: config
- `APP_NAME` is `PRODUCT_NAME` (value `"IDX"`), per the IDX rename. Everything user-visible reads `PRODUCT_NAME`.
- Added `DATA_DIR_NAME = 'IDX'`. `idxPaths()` uses it instead of the display name, so renaming the product never moves the user's data folder.
- Added `HOST_TOKEN_BYTES = 32` (was a literal in `start-host.ts`).
- `package.json` keeps the pre-existing `./driver` export; `src/index.ts` keeps `export * from './driver.js'`.
- `test` script is `vitest run` (was `vitest run --passWithNoTests` in the scaffold).
