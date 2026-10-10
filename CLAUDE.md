# Hangar — agent notes

- Read `docs/superpowers/specs/2026-10-11-hangar-spec.md` first; it is the contract.
- Design values come from `docs/design/design-language.md` + `packages/tokens`. Never hardcode colours/sizes in components.
- Never hardcode model IDs; use the SDK's `supportedModels()`.
- All constants in `packages/protocol/src/config.ts`.
- Gate before every commit: `pnpm typecheck && pnpm test && pnpm build`.
- Conventional commits. Small commits. No generated artefacts, screenshots or data in the repo.
- Yantra source for salvage only: `../desktop` (read, port behaviour + tests; never copy UI).
