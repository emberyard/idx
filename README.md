# Hangar

Chat-first cockpit for Claude Code and agent sessions across projects. macOS. Successor to Yantra.

- Spec: `docs/superpowers/specs/2026-10-11-hangar-spec.md`
- Design language: `docs/design/design-language.md`
- Plans: `docs/superpowers/plans/`

Monorepo (pnpm): `apps/host` (daemon) · `apps/desktop` (Electron) · `apps/renderer` (React) ·
`packages/protocol` · `packages/adapter-claude` · `packages/adapter-gemini` · `packages/tokens` ·
`packages/salvage/*`.

Gate: `pnpm typecheck && pnpm test && pnpm build`.
