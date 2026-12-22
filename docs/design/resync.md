# Catching up after a reconnect (ticket 1876)

A dropped socket and a restarted engine lose the same thing: the events sent meanwhile. `apps/renderer/src/store/resync.ts` is the one
place that makes a window right again. A source that keeps host data registers a name and a `catchUp()`; nothing else listens for the
reconnect to read again.

## Rules

- Order: the chat in front, then the lists, then what is on screen, the other opened chats, and component reads. `RESYNC.parallel` at once.
- A failed catch-up is retried (`RESYNC.retryMs`) without holding up the others. A second reconnect drops the run and starts a new one.
- It only reads. It never repeats an action.
- Each answer is applied as it lands. Events and answers arrive on one ordered socket, so an answer already includes every event sent before it.
  No host sequence number is needed.
- A chat joins its newest page to the rows it held when the connection was lost, not to rows that arrived since, and reads older pages until
  the two meet (`RESYNC.gapPages`).
- No boot id: the same reads are needed for a new engine as for a dropped socket. Terminals already tell the two apart by their stream id.

## Sources

"Before" is what the code did on a reconnect before this ticket.

| Host-backed state | Before | Now | What showed if not |
| --- | --- | --- | --- |
| Chat in front: messages, approval cards | reloaded | `chats` task, first | stale reply, old card |
| Other opened chats | marked unloaded or left | `chats` task each | missed replies, old cards, queued message stuck |
| Chat list, attention, projects, accounts, snoozes, limit resume, live chats, sub-agents, windows | partly | `storeSources` (hydrate) | archived or finished chats still listed, wrong status |
| Compare runs, Claude defaults, phone access | no | `storeSources` | old values |
| Account meta, sidebar prefs, safety prefs, Labs | own reconnect handlers | registered | (handled, now in one place) |
| Terminals | own handler | `terminals` | dead terminal |
| `useAsync` reads | no | re-read quietly, data stays on a failure | old value until reopened |
| `useLive` feeds | own handler | `useResync` | old feed |
| Cards, pages and chips holding a host answer | mostly no | `useResync` / `useCatchUp` in the component | old value until reopened |
| Models and modes per chat | read on demand | unchanged | read again when asked |
| Typed text, scroll, focus, open panels | kept by the window | untouched | |

## The guard

`store/resync.guard.test.ts` fails a renderer file that reads from the host or listens to a host event and registers nothing. The rule is by
method name (`resync.guardRule.ts`), so a new kind of read needs its word added there. Exceptions, each with its reason, are
`RESYNC_EXCEPTIONS` in the same file.

## Not covered

- A sign-in that was running while the engine restarted still reads "running".
- Component epoch reads (`useResync`) are not retried if they fail; store sources, `useAsync` and `useCatchUp` are.
- Chat history older than the newest page (and the pages needed to close a gap) is not checked again.
- One-off host commands and notices missed while disconnected are not replayed.
