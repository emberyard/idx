# IDX-736 One brain for every CLI: how each CLI loads instructions

Checked **1 Nov 2026** from the vendors' current docs (fetched that day) and the repo's own captures. The installed CLIs on the Mac were **not** run here (this was a cloud session): every row marked "Mac check" has to be confirmed once on the Mac with the command in the last column before slice 2 builds on it. Nothing below is from memory of older versions.

Pages that could not be fetched in the cloud session (host blocked): `cursor.com`, `docs.cursor.com`, `docs.x.ai`. For those, the row cites the search result that quoted the official page, and says so.

## Verified table

| CLI | User level | Project level | Imports | Also reads | Source | Confidence |
|---|---|---|---|---|---|---|
| **Claude Code** | `~/.claude/CLAUDE.md`, `~/.claude/rules/*.md` | `./CLAUDE.md` or `./.claude/CLAUDE.md`, `./CLAUDE.local.md`, `.claude/rules/*.md`; files in parent folders load at launch, subfolders on demand | `@path` (relative to the file, absolute ok, 4 hops, skipped inside code spans). Imports outside the project ask once, except user-level files | Reads `AGENTS.md` **only when no `CLAUDE.md`/`CLAUDE.local.md` exists** in the folder or above it (v2.1.277+); setting `claude-md-and-agents-md` loads both | [code.claude.com/docs/en/memory](https://code.claude.com/docs/en/memory) (fetched 1 Nov 2026) | Docs |
| **Gemini CLI** | `~/.gemini/GEMINI.md` | `GEMINI.md` in the workspace folder and its parents; subfolders load just in time when a tool touches them | `@file.md`, relative (`@./x.md`) or absolute | `context.fileName` in `settings.json` (`~/.gemini/settings.json`, or `.gemini/settings.json` in the project) takes a name or a list, e.g. `["AGENTS.md","GEMINI.md"]`. Default is `GEMINI.md` only. `/memory show` prints the combined text, `/memory reload` rescans | [geminicli.com/docs/cli/gemini-md](https://geminicli.com/docs/cli/gemini-md.md) and the same page in the gemini-cli repo (`docs/cli/gemini-md.md`, fetched 1 Nov 2026); settings location from [geminicli.com/docs/cli/configuration](https://geminicli.com/docs/cli/configuration) | Docs |
| **Grok Build** | Global rules in `~/.grok/` are loaded first (the exact file name inside `~/.grok/` is **not** in what could be read) | In every folder: `AGENTS.md`, `Agents.md`, `AGENT.md`, `CLAUDE.md`, `Claude.md`, `CLAUDE.local.md`, plus every `*.md` in `.grok/rules/`; it also reads `.claude/rules/` and `.cursor/rules/`. Nested files apply to their subtree; deeper wins; gitignored files are skipped | Not documented | `--rules` appends text for one run (a `grok` flag, **not** available on `grok agent stdio`, which IDX drives); `grok inspect` lists each rules file with its path and token estimate | [docs.x.ai/build/features/project-rules](https://docs.x.ai/build/features/project-rules) via search result, 1 Nov 2026; IDX-547 capture in `docs/adapters/README.md` | Docs (page quoted by search); user-level file name unconfirmed |
| **Cursor** (`cursor-agent`) | Cursor "User Rules" live in the app's settings, not in a file. No user-level instruction file is documented | `AGENTS.md` in the root (nested ones merge, the closer wins); `.cursor/rules/*.mdc` with frontmatter `description`, `globs`, `alwaysApply` (a plain `.md` in that folder is ignored); `CLAUDE.md` reported as read too | In `.mdc` rules, `@filename` adds a file to the rule's context (editor docs) | Rules apply to Agent chat, not Tab or Bugbot | [cursor.com/docs/context/rules](https://cursor.com/docs/context/rules), [cursor.com/docs/rules](https://cursor.com/docs/rules) and [cursor.com/help/customization/rules](https://cursor.com/help/customization/rules), seen through search results 1 Nov 2026. **These pages describe the editor; none of them says what `cursor-agent` does.** | Editor docs only. **Mac check** |
| **Antigravity** (`agy`) | Reported: `~/.gemini/GEMINI.md` (shared with Gemini CLI) | Reported: `AGENTS.md` and `GEMINI.md` from the folder `agy` is launched in; Antigravity 2.0 (the app) uses `.agents/rules/` | Not documented | Precedence of GEMINI.md over AGENTS.md is a third-party claim | No Google page found. Third-party only: docs.rs `agent-config` (antigravity.md, antigravitycli.md), agentpedia.codes guide, PyPI `AntGravityCLI`. They disagree on `.agents/AGENTS.md` | **Third-party only. Mac check** |

## What this means for IDX (slice 1)

IDX never writes to Claude's `CLAUDE.md`; it is the source. For every other CLI the cheapest honest bridge is a **pointer, not a copy**: the CLI's own file imports the source, so the text lives in one place and there is no second copy to drift or to leak into.

| CLI | Project: what IDX does | User: what IDX does |
|---|---|---|
| Gemini CLI | Adds one marked block to `GEMINI.md` (created if missing) that holds `@./CLAUDE.md` | Adds one marked block to `~/.gemini/GEMINI.md` that holds `@<absolute path of ~/.claude/CLAUDE.md>` |
| Antigravity | Covered by the same `GEMINI.md` block (reported to read it). Shown as "uses Gemini CLI's file"; no separate write | Same, via `~/.gemini/GEMINI.md`. Shown with the note that Google documents neither |
| Grok Build | Nothing to write: it reads `CLAUDE.md` (and `.claude/rules/`) itself. Status reads "in sync" when the source is a `CLAUDE.md` it reads | Not offered yet: the global file name inside `~/.grok/` is not confirmed, and IDX does not write into `~/.grok` |
| Cursor | Creates its own file `.cursor/rules/idx-shared-instructions.mdc` (`alwaysApply: true`, body `@CLAUDE.md`). Never edits `AGENTS.md` or a rule the person wrote | Not offered: Cursor has no user-level file |

Open risks (all need the Mac check):

1. Does `cursor-agent` read `.cursor/rules/*.mdc` and honour `@file` inside it? If it also reads `CLAUDE.md` itself, the text loads twice (a cost, not a harm).
2. Does `agy` read `GEMINI.md` and `AGENTS.md` from its launch folder as the third-party guides say?
3. The file name for Grok's global rules in `~/.grok/`.
4. Gemini's import of an absolute path outside the workspace: Gemini may ask for trust or skip it; `/memory show` in a Gemini terminal shows whether the text arrived.

Mac check commands (read-only, in a scratch folder with a one-line `CLAUDE.md`): `gemini` then `/memory show`; `grok inspect`; `cursor-agent` and ask "what instructions did you load?"; `agy` likewise. Record the outcome here and change the `verified` column in `SHARED_INSTRUCTIONS.targets` (config-shared-instructions.ts).

## Not in slice 1

Claude's auto memory (`~/.claude/projects/*/memory`), `.claude/rules/` (Grok already reads it), skills, commands and MCP servers. Those need their own per-CLI mapping; the table above is the base for them.
