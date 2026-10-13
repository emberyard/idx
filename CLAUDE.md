# IDX — agent notes

- Read `docs/superpowers/specs/2026-10-11-idx-spec.md` first; it is the contract.
- Design values come from `docs/design/design-language.md` + `packages/tokens`. Never hardcode colours/sizes in components.
- Never hardcode model IDs; use the SDK's `supportedModels()`.
- All constants in `packages/protocol/src/config.ts`.
- Gate before every commit: `pnpm typecheck && pnpm test && pnpm build`.
- Release switch test (live, hidden scratch IDX Dev, fake driver, CDP only): `pnpm build && pnpm live:switch [outDir]`. Covers startup, chat switching, chat pop-out (move/resize, relaunch, Go there, Dock back), the ⌘W focus chain + ⌘⇧T (IDX-53), New chat in a project open in another window (IDX-104) and sandbox projects (IDX-108: New sandbox, 3 chats, terminal, Keep + resume after the move, Discard/Delete, quick chat → sandbox). Run it before every release; add a section there for any new window/placement bug class.
- Gemini CLI versions IDX is verified against: `GEMINI_CLI.verified` (IDX-107). After a CLI release, run it live against a local fake Gemini server (fake key, scratch `GEMINI_CLI_HOME`), record `packages/adapter-gemini/src/fixtures/gemini-<v>-acp.jsonl`, then move `max`; the unit guard ties the two. Diagnostics notes a newer installed CLI.
- Conventional commits. Small commits. No generated artefacts, screenshots or data in the repo.
- Status: v0.1.15 live. Agents must never run a real sign-in (`claude /login`, `gemini`, `agy`, `gcloud auth`); use fake CLIs and fixtures.
- Yantra source for salvage only: `../desktop` (read, port behaviour + tests; never copy UI).
