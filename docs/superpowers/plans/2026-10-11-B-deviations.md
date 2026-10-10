# Subsystem B — deviations from the plan

Plan: `2026-10-11-B-adapter-claude.md`. Each entry: what the plan said, what was built, why.

## Reconciliation (binding, from the orchestrator)

1. **Contract location.** Plan Task 1 creates `src/contract.ts`. The contract is already committed as
   `packages/protocol/src/driver.ts` (`@idx/protocol/driver`). No `src/contract.ts` exists; every contract
   type is imported from `@idx/protocol/driver`. Plan Task 1's `contract.test.ts` is skipped; a small
   `test/contract-import.test.ts` checks the re-export instead.
2. **`DriverMessage.partial`.** The protocol contract adds `partial?: boolean`. Streamed upserts set it.
3. **Source imports without a build.** `@idx/protocol` is a `workspace:*` dependency. `tsconfig.json` sets
   `customConditions: ["@idx/source"]` and `vitest.config.ts` sets `resolve.conditions: ['@idx/source']`.
   `tsconfig.build.json` resolves the built `dist` (root `pnpm build` is topological).

## Scaffold (Task 1)

- Peer deps pinned exactly (verified on npm 2026-10-11): `@anthropic-ai/sdk` 0.133.0,
  `@modelcontextprotocol/sdk` 1.32.1, `zod` 4.6.5 (matches `@idx/protocol`), `@types/node` 22.20.5.
  The plan used ranges.
- `typecheck` is `tsc -p tsconfig.json` with `noEmit` in the tsconfig (matches `@idx/protocol`).
- The package exports an `@idx/source` condition too, so the host can consume source without a build.
