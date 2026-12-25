---
name: verify
description: Check your own change to the app by using the real Mac app, hidden and on fake agents. Use after changing what the app does (sending, approvals, questions, the Inbox, search, new chat, restart), before saying it works.
---

# Verify in the real app

Run by hand for a change to what the app does. It is **not** a merge gate: the gate stays `node scripts/dev/gate.mjs`, and the live suites stay switched off (see "Live UI suites" in `CLAUDE.md`). Skip it for docs, words or refactors with no change in behaviour.

## Run

```sh
pnpm build
scripts/live/live-lock.sh --exclusive=verify verify node scripts/verify/run.mjs            # all walks
scripts/live/live-lock.sh --exclusive=verify verify node scripts/verify/run.mjs approve    # or name the ones you need
```

All walks take about five minutes after the build. Run one heavy job at a time.

It starts a hidden app on a scratch data folder and HOME with a fake `claude`, seeds 6 projects and 40 chats (6 waiting, 7 finished, 3 working), drives it over the debug port, and stops everything it started. No window, no sign-in, no network service, no model call.

| Walk | Proves |
|---|---|
| `send` | a typed message is sent and answered, the box empties |
| `approve` | Allow on an approval card lets the chat go on |
| `question` | a picked option and Submit reach the agent |
| `inbox` | every waiting chat is listed; answering there removes the row |
| `search` | Command K finds a chat by title and Enter opens it |
| `new-chat` | nothing is made until the first send, which makes one chat |
| `drafts` | words and pictures stay in their own chat: switching, history search, New chat, two windows, a failed send, quit |
| `terminal` | a chat staying in its terminal shows done, its new reply, name and usage (agents too); what was said there is in the chat view afterwards and the next message continues it on the same account: `/clear`, `/resume`, the CLI started by hand, an app restart, no hooks, and a chat already hit |
| `long-chat` | 3,000 messages: the row being read never jumps, search, Latest, prompts, copy all, 900 and 2560 wide (3 min) |
| `restart` | quit and reopen keeps the chats, their messages and an unsent draft |

## If your change is not covered

Add a few lines to the matching walk, or a walk, in `scripts/verify/walks.mjs`. Seeding and page helpers are in `scripts/verify/app.mjs`; the fake agent's prompts are listed at the top of `scripts/live/fake-claude-sendnow.mjs`. `VERIFY_KEEP=1` keeps the scratch folder for a look afterwards.

## Report

Paste the `PASS` / `FAIL` lines and the total, with the commit. On a `FAIL`, look at the picture in `/private/tmp/idx-verify-out` before changing anything, and say whether the app or the walk was wrong. Say what the walks did not cover (other agents, the phone, looks and layout).
