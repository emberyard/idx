# UX writing

One word for one idea, plain words, short. Every sentence a person reads in the desktop app, the phone web app and the iPhone app follows this page. The words live in `packages/protocol/src/config*.ts` (`GLOSSARY`, `ACTION_COPY` and the per-feature tables); components never spell them. `apps/renderer/src/uxWriting.test.ts` fails the build when a banned word appears in copy.

## Glossary

| Idea | Say | Never say | Why |
|---|---|---|---|
| The landing page | Inbox | Home, Board, Cockpit, command board | One page, one name. Keys, store ids and `data-` attributes may still say `home`. |
| A conversation with an agent | chat | session, thread, task (for a chat), turn | People start chats. "Session" is the code word. |
| One request and its answer | reply (the answer), message (what you typed) | turn | "Turn" is developer talk. "Your turn / AI's turn" is a turn-taking phrase and stays. |
| The mode that never stops to ask | Run without asking | Bypass, full access, yolo | Says what it does. Internal ids (`bypass`, `BYPASS_HELD`) keep their names. |
| Take a chat out of view | Archive (Archived, Archive chats…) | Park, Put away, Done with this | One verb. A chat is never deleted. |
| Come back to a chat at a time | Snooze | Remind, Hide | Only where it truly means "remind me later". |
| The program that runs a chat | the agent, or its name (Claude, Gemini CLI) | CLI, harness, binary | Vendor product names that contain "CLI" (Gemini CLI, Cursor CLI, Codex CLI) are allowed. |
| A plan's five-hour usage window | 5-hour | Session | "Session" is not a chat. |
| Chats that wait on you | Needs you | Waiting, Attention | Waiting and attention stay in code ids. |
| A finished chat / its answer | Finished / Result | Done (as a status) | |
| A running chat | Working | Running | |
| A folder you work in | project (sandbox is a kind of project) | place, workspace | |
| Experimental features | Labs | Experimental, Preview | |
| Review of changes | Changes | Diff, Review (as a tab name) | |
| Settings path | Settings ▸ Page ▸ Row | `>` | One arrow. |
| Allow an action | Allow | Approve (except "Approve plan") | |
| Hidden or opened in a window | Open in new window (a project), Pop out (a panel) | Detach | |

Existing banned phrases (`GLOSSARY.banned`: quick chat, All projects, Log in, full access…) still apply.

## Rules

1. **Plain words.** Write what the person sees and can do. No ids, flags, event names, file formats or protocol words. Gloss a technical word once, or drop it.
2. **Verbs on buttons.** A button says what it does: Archive, Allow, Send, Start chat, Try again. Never OK, Submit, Yes, Confirm.
3. **Name the object.** "Archive 3 chats", not "Archive". "Delete this folder", not "Remove".
4. **Say what is kept.** A risky or surprising action says what happens to the person's files and chats ("Nothing is deleted").
5. **Short.** One idea per sentence. A tooltip is one sentence. Cut a word if nothing is lost.
6. **No blame, no drama.** An error says what happened and the next step. No exclamation marks, no "Oops".
7. **One spelling.** British ("colour"), sentence case for titles, `…` (one character) for "more input needed", `▸` in settings paths.
8. **Numbers are counted nouns.** "1 chat", "2 chats", never "chat(s)".
9. **Where words live.** New text goes in the shared copy tables, never in a component. A new banned word goes in `uxWriting.test.ts`; a literal that must keep an old word (a vendor's own screen text, saved data, a note handed to the agent) goes in its `KEEP` list with the reason.

## Allowed contexts for the old words

- Identifiers, object keys, file paths, ids and CSS classes (not shown to a person).
- The agent's own screen text matched in output (Gemini's "Allow for this session").
- Saved data the app matches (the old default chat title "New session").
- Notes written for the agent, not shown in the app (the working-rules pack, tool descriptions in `control-tools.ts`).
- Hidden search keywords for old names (`settingsIndex.ts`, the palette aliases), so people who search "bypass" still find Run without asking.
