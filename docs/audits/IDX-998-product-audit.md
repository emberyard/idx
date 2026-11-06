# Product audit, 7 Nov 2026

Read-only on the app. This file is the markdown copy of the ranked choices. The HTML report for the morning review is built beside the overnight notes (`PRODUCT-AUDIT.html` in the research overnight folder for this date). No app behaviour changed.

## Answer

The app can run seven coding tools. Welcome, the phone and past-chat search still behave as if there were four. Fix that list before a visual redesign.

Measured in source on 7 Nov 2026:

- Welcome lists 5 tools (`FIRST_RUN.clis` in `packages/protocol/src/config.ts`). Labels name 7 (`MODELS.providerLabel`).
- A phone may start 4 (`PHONE_REMOTE.kinds`).
- Settings has 12 sections (`SIMPLER.sections`). The simpler layout is already always on.
- Six permission modes. The menu shows four, then More.
- Web links default to the built-in browser (`OPEN_LINKS.default` is `panel`).
- Kimi, OpenCode and DeepSeek Harness default off (`config-control.ts`).

Older screen folders (21 Oct through 4 Nov) were opened to confirm captures exist. They were not re-shot. The installed app was not opened.

## Decisions

1. Show every installed tool on welcome, in New chat, and on the phone. Yes. DeepSeek stays preview and off.
2. One Activity page (usage, time, approvals) and one Tell me page (Mac, phone, email). Yes.
3. Open links in the Mac browser unless asked. Yes.
4. Do not open a second Codex ticket. `IDX-904` already tracks it.
5. Do not shrink the list of actions that still wait when a chat runs without asking.

## Ranked changes

Impact is 1–5. Hours are agent time, an estimate. Rank is impact divided by hours.

### Quick

| Change | Impact | Hours | Risk |
|---|---:|---:|---|
| Welcome lists every installed coding tool | 5 | 2 | low |
| Phone starts the same tools as the Mac | 5 | 3 | low |
| Web links open in the Mac browser | 4 | 1 | low |
| Past-chat search names the tools the app runs | 4 | 2 | low |
| Usage is its own settings section | 4 | 3 | low |
| One sentence when a chat is waiting (Needs you on the phone too) | 4 | 2 | low |
| Empty chats tidy themselves | 3 | 1 | low |
| A found tool appears in New chat | 3 | 2 | low |
| One setting for which app opens a file | 3 | 2 | low |
| Colour spelled one way | 3 | 2 | med |
| Welcome install lines say they are copied only | 3 | 2 | low |
| Antigravity sits under Gemini | 3 | 3 | low |
| Settings search knows the new tools | 3 | 2 | low |
| Idle sandboxes archive after 14 days | 2 | 2 | low |
| Finished-chat notices sit next to needs-you notices | 3 | 2 | low |
| Hide a mode the tool cannot do; do not silently swap Gemini Auto | 3 | 3 | med |
| New-chat suggestions stay on | 2 | 1 | low |
| A quiet terminal says Not sure, and does not guess | 3 | 3 | low |
| Header and sidebar share one status word | 2 | 2 | low |

### Structural

| Change | Impact | Hours | Risk |
|---|---:|---:|---|
| One Activity page | 5 | 8 | med |
| One Tell me page | 5 | 8 | med |
| Plain name for the mode that runs without asking (keep the stored id) | 5 | 6 | med |
| Settings in eight sections | 4 | 8 | med |
| One queue sentence: sends when this turn ends, or interrupts now | 4 | 6 | med |
| Usage says reported, estimated, or not reported. Never zero | 4 | 10 | med |
| Grok, Cursor, Kimi and OpenCode say one sign-in, or gain a second folder | 4 | 8 | med |
| Phone gets a read-only file list. Diff already exists | 3 | 6 | low |
| No phone terminal this round | 3 | 12 | high |
| Chat menu leads with model and mode | 4 | 6 | med |
| Ask once to continue after a restart | 3 | 8 | med |
| A button to name a chat, using that chat’s own tool. Not automatic | 3 | 6 | low |
| A missed approval survives a closed app | 3 | 8 | med |
| Side panel opens on files changed, not a second browser | 2 | 6 | low |
| After skipping welcome, one button: Open a folder | 3 | 4 | low |

### Delete

| Change | Impact | Hours | Risk |
|---|---:|---:|---|
| Watch section (Needs you already includes those flags) | 4 | 3 | low |
| Millisecond knobs on General | 4 | 4 | low |
| Don’t ask on tools that lack it | 3 | 2 | low |
| The extra Open files rows | 3 | 2 | low |
| Labs rows for switches that are always on | 2 | 2 | low |
| Way back to the old settings layout | 2 | 2 | low |
| A second search box (one palette; find-in-chat stays in the transcript) | 2 | 2 | med |
| Any design that prints a cost of zero | 2 | 1 | low |

The 25 highest impact-per-hour rows sum to about 54 agent hours. Tickets `IDX-1003` through `IDX-1027` cover the first twenty-five that are build work (the “no phone terminal” and “never print zero” rows were left as decisions, not tickets).

## Rejected

- Driving the installed app, or any real conversation folder. Defaults above are the defaults in source.
- A second Codex ticket.
- Loosening the stop list (publish, spend, force-push to main, deletes outside the project).
- A phone terminal in this round.
- Treating the 4 Nov peer notes as live. Codex was in those notes. Not rechecked today.
- A changelog fragment. Nothing the person sees in the app changed.

## Unverified

- Whether a live window still shows an older status word beside Needs you.
- Which tab the side panel opens on first.
- Peer apps after 4 Nov.
- Whether Gemini Auto’s silent swap is visible as a sentence in the current menu (the map in source still substitutes).

## How to read it in the morning

Open `PRODUCT-AUDIT.html` from the overnight research folder for 7 Nov 2026. Theme keys and the word list are in the page. Dev mode for the app itself is `IDX_DATA_DIR` set to an empty folder, then `pnpm dev` from this worktree. Do not point that at the installed app’s data.
