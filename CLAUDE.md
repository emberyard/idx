# IDX — agent notes

- Read `docs/superpowers/specs/2026-10-11-idx-spec.md` first; it is the contract.
- Design values come from `docs/design/design-language.md` + `packages/tokens`. Never hardcode colours/sizes in components.
- Never hardcode model IDs; use the SDK's `supportedModels()`.
- All constants in `packages/protocol/src/config.ts`.
- Gate before every commit: `pnpm typecheck && pnpm test && pnpm build`.
- Release switch test (live, hidden scratch IDX Dev, fake driver, CDP only): `pnpm build && pnpm live:switch [outDir]`. Covers startup, chat switching and chat pop-out (move/resize, relaunch, Go there, Dock back). Run it before every release; add a section there for any new window/placement bug class.
- Conventional commits. Small commits. No generated artefacts, screenshots or data in the repo.
- Status: v0.1.7 live; v0.1.8 features sit in open PRs. Agents must never run a real sign-in (`claude /login`, `gemini`, `agy`, `gcloud auth`); use fake CLIs and fixtures.
- Yantra source for salvage only: `../desktop` (read, port behaviour + tests; never copy UI).
