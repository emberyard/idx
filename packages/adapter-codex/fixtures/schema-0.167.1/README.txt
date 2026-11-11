Trimmed copy of the generated TypeScript schema of `codex app-server` at tag rust-v0.167.1:
https://github.com/openai/codex/tree/rust-v0.167.1/codex-rs/app-server-protocol/schema/typescript
Fetched 11 Nov 2026 (npm `@openai/codex` dist-tag latest = 0.167.1). Only the files IDX reads are kept; the generated header in each file says so.
Source: OpenAI Codex, Apache-2.0 (https://github.com/openai/codex/blob/main/LICENSE). Not edited.

This is the stable-surface schema plus fields marked experimental (the repo's generated output includes both). IDX never sets
`initialize.capabilities.experimentalApi` (always false), so it uses neither.

The owner can regenerate the schema of the build installed on this Mac with `codex app-server generate-ts --out <dir>` and compare:
a difference in a file named here is what `docs/adapters/codex.md` calls "schema drift".
Safety facts read from the Rust source of the same tag (not copied here):
- codex-rs/core/src/safety.rs `assess_patch_safety`: a patch outside the writable roots of a read-only policy is `AskUser` (an approval request) under `on-request`, and rejected under `never`.
- codex-rs/core/src/exec_policy.rs `render_decision_for_unmatched_command`: under `on-request` with a restricted sandbox a command that does not ask to leave the sandbox runs inside it with no request; one that asks to leave it is a `Prompt` (an approval request).
