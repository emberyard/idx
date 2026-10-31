# IDX-757 · Context changes, review, and intel

Design only. Lab: `context-lab.html` (same folder). Read on `origin/main` at `c3fc4196` (1 Nov 2026). Codex is not an IDX driver (`docs/adapters/README.md` lists Claude, Gemini, Antigravity, Grok, Cursor). A cell says **unknown** when this repo has no captured API for it.

## 1. Already on main

| Piece | What the person sees | Where |
|---|---|---|
| Context meter | Chip "% context" from the warn level (70%) up; menu row "Context window…". Claude and Grok only; others "Not reported by …" | `apps/renderer/src/chat/ChatStatus.tsx` (`ContextMeter`), `SessionHeader.tsx`. Words: `CLI_FEATURES` in `packages/protocol/src/config.ts` (`contextFrom`: claude, grok). Reading: Claude `getContextUsage` summary after a turn (`packages/adapter-claude/src/driver.ts`) |
| What fills it | Popover inside the meter. Claude: system, tools, MCP, skills, agents, rule and memory files, messages, free, compaction reserve, opened on demand. Grok: total only. Gemini, Cursor, Antigravity: no breakdown | `apps/renderer/src/chat/ContextMapView.tsx`. `CONTEXT_MAP` in config. RPC `session.contextMap` (`apps/renderer/src/host/rpc.ts`). Index: `docs/adapters/README.md` |
| Compaction row | One quiet line "Context compacted · 75.8k→13.3k tokens". Opens to who started it, before/after tokens, hook names. The summary the model keeps is dropped | `COMPACT_ROW` in config. Fold: `apps/renderer/src/chat/timeline.ts`. Tokens: `apps/renderer/src/chat/AgentActivity.tsx`. Drop: `isCliInternalRow` in `packages/adapter-claude/src/sessions.ts` (`isCompactSummary`) |
| Loaded files | Details ▸ "What the CLI loaded": memory files, hooks, skills, agents, commands. Claude full; Gemini, Grok, Cursor: slash commands, rest "Not reported"; Antigravity none | `apps/renderer/src/details/CliLoadedView.tsx`, `DetailsView.tsx`. `CLI_LOADED` in config |
| Shared context pointers | Settings ▸ Shared context. Opt-in, per project, preview then write. Marker `<!-- app-context:begin -->`. If the project has `CLAUDE.md`, a separate ask adds one import line | `INTEL_MANIFEST`, `INTEL_POINTERS` in config. `apps/renderer/src/settings/IntelSettings.tsx`, `SettingsNav.tsx` (section id `context`) |
| Sync check | **Not on main.** PR [#551](https://github.com/emberyard/idx/pull/551) open. Branch `feat/IDX-520-sync-check` (pushed as `claude/busy-lovelace-qjqap1`). Settings ▸ Diagnostics ▸ Sync check, Labs `diagnostics.sync-check`, Limited. Rules: commit with no ticket key, quiet chat with a key and no PR, merged key still not Done in Jira, app code with no docs change. Read-only, "Check now" only | On that branch: `apps/host/src/sync/sync-check-service.ts`, `apps/renderer/src/settings/SyncCheckCard.tsx`, `packages/protocol/src/config-sync-check.ts`, `schemas/sync-check.ts`. RPC `syncCheck.run` |
| Memory record | Details ▸ "What IDX knows". Goals, decisions, open items, files, commands, links, last state. Each line has a source. Labs `chats.memory-record`. Rules only, no model | `CHAT_MEMORY` in config. `apps/renderer/src/details/MemoryView.tsx` |
| Hand-off / fork pack | Chat menu "Fork to another CLI…". New draft, pack in the box, nothing sent until Enter. Pack = record lines with sources + last turns verbatim + transcript path. Claude→Claude uses native Fork. Same Labs switch | `CHAT_FORK` in config. Draft + two-way link: `apps/renderer/src/store/actions.ts` |

Changelog lines that name these (do not edit `changelog.ts` for this ticket): context meter and "What fills it" / "What the CLI loaded" (headlines around the 0.1.4x entries), compaction row, shared-context pointers and the `CLAUDE.md` import ask, Chat memory record and Fork to another CLI, Grok 256k/500k window. Sync check's changelog line lives only on PR #551.

## 2. Gaps

### (a) Context changes

What changed in one chat between turns, and what differs between two chats. Today the meter and the map are a snapshot. The compaction row stores token counts, not what was kept.

| Change | On main | Gap |
|---|---|---|
| Tokens before / after a turn | Meter is the last reading. Compaction row has before→after for that one event | No list of readings, so no "this turn added 12k" |
| Rule or memory file edited | Loaded list is a snapshot, no mtime | No "CLAUDE.md changed since the last turn" |
| Memory line added | Record rewrites after a turn | No diff of the record |
| MCP or skills changed | Map lists them when opened | No "this server appeared" |
| Compaction: kept vs dropped | Summary row exists in the Claude session file and is discarded (`isCompactSummary`) | Person never sees the summary, nor which turns were cut |

### (b) Context review

Read, correct, and approve a compaction summary or a hand-off pack before the next turn uses it. Flag a claim that fights the repo or a newer note.

| Need | On main | Gap |
|---|---|---|
| See the summary | Claude writes it; IDX hides it | No review surface |
| Correct it | — | No edit, and no path that sends the edited text instead |
| Approve before the next turn | Fork pack sits in the composer until Enter (review by editing the box). Compaction is already applied inside Claude | Compaction cannot be stopped from here. Fork has no conflict check |
| Flag a claim vs the repo or a newer note | — | Nothing compares summary sentences to files, git, or later memory lines |

### (c) Intel

One view across Jira, Confluence, memory files, hand-off notes, and git/PRs. Per item: newest dated evidence, how old it is, and where two layers disagree.

| Layer | Dated evidence we already store | Missing |
|---|---|---|
| Jira | Sync check (PR #551) reads status category when the connector is on. Ticket keys in the memory record | Not joined to the other layers. Not on main yet |
| Confluence | Release-history mention in `docs/DEVELOPING.md` only | No reader in the app. **Unknown** as a data source |
| Memory files | Paths in "What the CLI loaded" (Claude) | No file date, no body |
| Hand-off notes | Fork pack text and the two-way chat link | Not listed as evidence next to the ticket |
| Git / PRs | Sync check (branch only) looks at commits and PR links. Memory record stores PR urls it saw in the chat | No "newest commit vs newest Jira comment vs newest note" |

## 3. What each CLI exposes

Do not build a parser until a capture exists. "Unknown" means this repo has no fixture.

| Fact | Claude Code | Codex | Gemini | Grok | Cursor |
|---|---|---|---|---|---|
| Used / window tokens | Yes. SDK `getContextUsage` summary | Unknown. Not a driver | Unknown. Meter says not reported | Yes. Usage on the reply. Window via `session/new` `_meta.contextWindow` | Unknown. ACP result has no usage field (`docs/adapters/cursor.md`) |
| Category breakdown | Yes. `getContextUsage({ detail: 'full' })`, same numbers as `/context` | Unknown | Unknown. `CONTEXT_MAP.cli.gemini` is `none` | Unknown. `/context` is advertised; output not captured (`docs/adapters/grok.md`) | Unknown |
| Which files were loaded | Yes. SDK listing (memory, hooks, skills, agents, commands) | Unknown | Unknown. Terminal commands `/memory`, `/extensions`, `/hooks` exist; output not captured | Unknown beyond advertised slash commands | Unknown beyond advertised slash commands |
| Compaction happened | Yes. Hook `SessionStart:compact`, `/compact` echo, token pair on the row | Unknown | Unknown | Unknown | Unknown |
| Summary text (kept) | Yes, in the session file, flag `isCompactSummary`. IDX drops the row | Unknown | Unknown | Unknown | Unknown |
| What was dropped | Unknown as a list. The summary is the only kept text we have seen | Unknown | Unknown | Unknown | Unknown |
| MCP / skills inventory | Yes, inside the full context usage | Unknown | Unknown | Unknown | Unknown |
| Hand-off pack | Ours (`CHAT_FORK`), not the CLI's. Native Fork keeps the whole Claude history | Unknown | Pack is ours | Pack is ours | Pack is ours |

Antigravity stays a terminal. Same rule: if the terminal does not print it into a capture, the cell is unknown. Do not scrape the TUI.

## 4. Placement

Calm, no extra chip, no sidebar dot. The person opens these; they do not pop over the composer.

| Layer | Where | Why this spot | Avoid |
|---|---|---|---|
| Changes | Inside the context popover, under "What fills it": "Since last turn". Between chats: one section in Details, beside "What the CLI loaded" | The popover is already a deliberate click. Details is where loaded files live | A transcript banner on every turn. A second meter |
| Review | A sheet that replaces Send only when a new compaction summary or a fork pack is about to be used. Same weight as a permission card: Approve, Edit, or (Claude compaction only, and only if we later find a resume path) keep the uncompacted history | The dangerous moment is the next send. Fork already waits in the box; the sheet adds conflict flags, then returns the text to the box | Auto-send. A toast. Blocking ordinary turns that did not compact and are not a fork |
| Intel | Details, project scope, one more mode next to "What IDX knows": "Layers". Read-only | Same panel already holds the memory record. No new window | Settings (that page writes pointer files). Dock badge. A number on the chat row |

Labs (all off by default; `LABS` in config, Limited = projects you pick, same as the memory record):

| Switch id | Name in Settings ▸ Labs |
|---|---|
| `chats.context-changes` | Context changes |
| `chats.context-review` | Review compaction and hand-off |
| `chats.context-intel` | Context layers |

Review depends on Changes (it needs the snapshot). Intel can ship alone and show "not connected" per layer.

Lab variants (see the HTML): A popover + Details, B the review sheet, C the Layers list. Recommend A for changes, B only at the send gate, C as the Details mode. Do not ship three entry points.

## 5. Build, three slices

Hours are one person, including tests. No app code in this PR.

| Slice | Ships | Hours | Tests | Live harness |
|---|---|---|---|---|
| 1. Changes | Store the last context snapshot per chat (tokens, slice totals, loaded file paths + mtimes we already have, memory-record ids). Diff against the previous snapshot after a turn and after a compaction. Show it in the popover and in Details. Claude summary text is stored, still not shown as the transcript. Other CLIs: the rows we cannot fill say "Not reported by …" | 8 | Pure diff in `packages/protocol`. Renderer: popover section and Details section with a fake snapshot. Compaction row unchanged | New `live:context-changes` on the fake Claude SDK: two turns, second snapshot differs by one skill and a compaction. Assert the popover text. Docs-only PR runs no suite (`suite-map.mjs`: docs select none) |
| 2. Review | With the Labs switch on, a compaction or a fork opens the sheet before Send. Flags are rules, not a model: a path in the summary that is not in the repo; a ticket key whose newest memory line is newer than the summary; a decision line dated after the compaction. Edit writes back into the composer (fork) or into a held note (compaction) until we have a captured way to replace Claude's summary — until then the sheet says the CLI already applied it and the note is for the person and the next fork | 10 | Sheet blocks Send until Approve or Dismiss. Flag function: three fixtures (missing path, newer note, no flag). Fork still sends nothing until Enter | `live:context-review`: fake compaction row, open sheet, approve, composer unchanged except the note. `live:layout` because the renderer changes |
| 3. Intel | Details ▸ Layers for the open project. Rows from memory-record links, loaded memory files, git log subjects we already parse if Sync check has merged, hand-off packs linked on the chat. Each row: source, date, age. A conflict is two rows on the same ticket or path whose claims differ and whose dates we have. Confluence stays a row "Not connected" until a reader exists. Jira status only if PR #551 has merged; otherwise "Sync check is not in this build" | 12 | Join of fixture rows: newest date wins, conflict when two claims differ, stale when age exceeds a constant in config. No network | `live:context-intel`: project with two fixture notes and one PR url, Layers shows the newer date and one conflict. Still no Confluence call |

Order: 1, then 2 and 3 in parallel. Slice 2 reads slice 1's snapshot. Slice 3 reads the memory record and, if present, sync check; it does not wait on 2.

## 6. Out of scope

Rewriting a CLI's compaction inside the CLI. Scraping terminals. A model pass over the summary. Background polling. Phone. Editing `changelog.ts` (a fragment lands with the slice that ships UI). Merging PR #551 here.
