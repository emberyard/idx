# IDX — agent notes

- Read `docs/superpowers/specs/2026-10-11-idx-spec.md` first; it is the contract.
- Design values come from `docs/design/design-language.md` + `packages/tokens`. Never hardcode colours/sizes in components.
- Never hardcode model IDs; use the SDK's `supportedModels()`.
- All constants in `packages/protocol/src/config.ts`.
- Gate before every commit: `pnpm typecheck && pnpm test && pnpm build`.
- Release switch test (live, hidden scratch IDX Dev, fake driver, CDP only): `pnpm build && pnpm live:switch [outDir]`. Covers startup, chat switching, chat pop-out (move/resize, relaunch, Go there, Dock back), the ⌘W focus chain + ⌘⇧T (IDX-53), New chat in a project open in another window (IDX-104) and sandbox projects (IDX-108: New sandbox, 3 chats, terminal, Keep + resume after the move, Discard/Delete, quick chat → sandbox). Run it before every release; add a section there for any new window/placement bug class.
- Transcript check (live, hidden scratch IDX Dev, fake driver, CDP only): `pnpm build && pnpm live:transcript [outDir]`. Seeds the v0.1.16 shapes (migrated sandboxes, pasted screenshots, hook lines, /compact rows) and a redacted real transcript after /compact; checks sidebar names/copy/one menu, no raw CLI tags, no false "Updated from terminal", quiet hook row, no $ on a subscription, friendly image names, long lines (IDX-143..149). Run it before a release that touches the chat view.
- Terminal scale test (live, hidden scratch IDX Dev, fake `claude` TUI on the shell PATH, CDP only): `pnpm build && pnpm live:terminals [outDir]`. 120 terminal tabs (30 Claude terminal chats) in 3 windows on the displays there are: hooks (permission needs you, spam never alerts), 1 MB paste, output flood, then clean relaunch and SIGKILL relaunch (windows/bounds, tabs, lazy start, `claude --resume` per chat in its folder, scrollback, memory). Run it before a release that touches terminals, restore or attention (IDX-117).
- Dock menu check (live, hidden scratch IDX Dev, test hook): `pnpm build && pnpm live:dock [outDir]`. Reads the Dock menu main builds (Waiting → Pinned → Recent → actions), its live updates, the one open rule (⌥-click = new window) and window titles (IDX-159). Run it before a release that touches the Dock, attention or window titles.
- Gemini CLI versions IDX is verified against: `GEMINI_CLI.verified` (IDX-107). After a CLI release, run it live against a local fake Gemini server (fake key, scratch `GEMINI_CLI_HOME`), record `packages/adapter-gemini/src/fixtures/gemini-<v>-acp.jsonl`, then move `max`; the unit guard ties the two. Diagnostics notes a newer installed CLI.
- Conventional commits. Small commits. No generated artefacts, screenshots or data in the repo.
- Status: v0.1.17 live. Agents must never run a real sign-in (`claude /login`, `gemini`, `agy`, `gcloud auth`); use fake CLIs and fixtures.
- Yantra source for salvage only: `../desktop` (read, port behaviour + tests; never copy UI).
