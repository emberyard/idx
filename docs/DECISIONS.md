# Decisions

Dated owner rulings. Later rows win when they disagree with earlier ones. Open questions stay open until the owner answers.

## Rulings

| Date | Source | Ruling | Status |
|---|---|---|---|
| 11 Nov 2026 | Design direction note, 11 Nov 2026 (ticket 1168). Evidence commit `7ebc7f0f3` on `origin/dev`. The note is not in this repo. | Quiet native Mac tool. Warm charcoal in four steps, ink in three tiers, Inter, Lucide at one stroke. Space over borders. Shadows only on things that float. Amber means it waits on you. Red means stop (High risk, Failed, Bypass, a full meter). CLI marks monochrome. Summary of a resting screen: one font size in the sidebar, no row borders, no ages on idle rows, one status pill. | Superseded 18 Nov (no red Bypass). The red-for-Bypass sentence in this row is not in force. Read the 18 Nov row before painting Bypass. |
| 12 Nov 2026 | Owner handoff, 12 Nov 2026, restated 13 Nov 2026. The handoff files are not in this repo. | Copy Claude desktop, Codex and T3 Code "to the max extent". No permanent red banner or red outline. Bypass is one quiet red chip plus a one-time notice you can close. Coloured, aligned brand CLI marks. No raw browser inputs. Summary first, expand for detail. No popping hint boxes. Design-first: pictures before production visual code. | Superseded 18 Nov (no red Bypass). The "quiet red chip" sentence is not in force. The rest of this row still stands. |
| 12 Nov 2026 | Same 12 Nov handoff, section "Decisions waiting" | Seven older items still unanswered: Bypass hold defaults; hold-plain push to `main`; fresh installs start in Ask first; one-press Allow for medium risk; remove the sidebar Needs-you group; answer text 15 vs 16 px; opt-in for low-risk when away. Also: live-suite retry rule (pull request 986) yes/no; paid design tools; Storybook lab ahead of phone and remote access. | Open. |
| 12 Nov 2026 | Owner feedback shipped in v0.1.84 | Shipped from that feedback: quiet Bypass (no full-width red banner, no red composer outline), coloured CLI marks, calmer hints (once per shortcut, once per session), Activity range picker, compact usage popover. | Shipped in v0.1.84. Chip colour follows the 18 Nov row, not a red chip. |
| 13 Nov 2026 | Owner handoff, 13 Nov 2026. The handoff file is not in this repo. | No waivers in releases. Never touch the installed app or the app support data folder. Do not restart the dev app without a "go". PRs squash into `dev`; `dev` to `main` by merge commit; releases only from `main`. Ticket key in every branch, commit and PR title. Sidebar tone: follow measured Claude (sidebar slightly lighter than the window, 1 px line) unless the owner says otherwise. | Process rules stand. Sidebar tone still waiting on a spoken override. |
| 13 Nov 2026 | Same 13 Nov handoff, section "Decisions waiting" | Remote access: passkey for owner-browser Allow; where the Apple push key is entered; first Mac key pinning; timeout for unsigned relay sockets; approvals across a Mac restart; whether iPhone Face ID "Deny" sends a deny to the Mac. Round 5: remove sidebar Needs-you group; answer text size; keep chat-settings descriptions hidden. Delete unpublished v0.1.82 only with his OK. | Open. |
| 18 Nov 2026 | Owner defects, recorded in [review/REVIEWER-BRIEF.md](review/REVIEWER-BRIEF.md) and [review/FIX-PLAN.md](review/FIX-PLAN.md) | No red for Bypass and no red shield on each chat. Plain words; no token, context, RPC or log-code jargon in the UI. Header title is the chat name. Stop control must be readable. Queued line must not overlap the last step. | In force. Replaces the 11 Nov "red means Bypass" sentence and the 12 Nov "quiet red chip". |
| 20 Nov 2026 | This programme (IDX-1228 brief) | Use the existing component kit and `packages/tokens`. Never hardcode colours. Reference apps: Claude desktop, Codex, T3 Code, Orca, Linear, Raycast. Art direction: quiet, warm neutral, Claude-desktop-like. | In force. See [DESIGN-REFERENCES.md](DESIGN-REFERENCES.md) and [DESIGN-QA.md](DESIGN-QA.md). |
| 20 Nov 2026 | Owner, 20 Nov: the four names | Landing place is **Inbox**. In user words **"Run without asking"** replaces Bypass. **Archive** is the one word for taking a chat out of view (replaces Park, Put away, Snooze-as-hide). The empty chat says **"What should we work on?"**. | In force. Replaces the earlier open-naming table. Glossary: [UX-WRITING.md](UX-WRITING.md). |
| 20 Nov 2026 | Owner, 20 Nov: wide layout | Wide layout A: a reading column that grows with the window, not a fixed column in empty space. | In force. |
| 20 Nov 2026 | Owner, 20 Nov: New chat | New chat follows where you are, with a visible "In:" chip naming the project. | In force. The "In:" row is not mounted yet; see [FEATURES.md](FEATURES.md). |
| 20 Nov 2026 | Owner, 20 Nov: Antigravity | An Antigravity chat sits behind a switch that starts off. | In force. |
| 20 Nov 2026 | Owner, 20 Nov: iOS | iOS moves to native controls. | In force. Source: owner, spoken in the 20 Nov review session (no written message or link exists; the owner confirms or corrects this row in review). |
| 20 Nov 2026 | Owner, 20 Nov: risk (safety rule) | High risk shows Review, never Allow. | In force. Safety rule; no screen may offer one-press Allow for high risk. |
| 20 Nov 2026 | Owner, 20 Nov: risk (safety rule) | The Mac's risk rating is a floor: nothing (phone, rule, learning, away mode) may lower it. | In force. Safety rule. |
| 20 Nov 2026 | Owner, 20 Nov: Bypass colour | "Run without asking" is never red: not the chip, banner, outline or shield. Same as the 18 Nov row, restated. | In force. |

## Libraries in use

Pinned strings are from each `package.json` on 20 Nov 2026. "Latest" is `npm view <package> version` the same day. A caret is a range, not a single install.

| Package | In repo | Where | Latest on npm |
|---|---|---|---|
| electron | 44.7.0 | `apps/desktop` | 45.4.1 |
| react | ^19.3.0 (renderer, phone); 19.3.0 (mobile) | `apps/renderer`, `apps/phone`, `apps/mobile` | 19.3.1 |
| typescript | 7.0.2 | root, desktop, host, renderer, phone, mobile | 7.0.2 |
| vite | 8.3.4 (desktop); ^8.3.4 (renderer, phone) | `apps/desktop`, `apps/renderer`, `apps/phone` | 8.3.8 |
| vitest | 5.0.3 | root, desktop, host, renderer, phone | 5.1.1 |
| zod | 4.6.5 | `apps/desktop`, `apps/host` | 4.6.7 |
| better-sqlite3 | 13.0.3 | `apps/host` | 13.2.0 |
| zustand | ^5.0.15 | renderer, phone, mobile | 5.1.0 |
| lucide-react | 1.54.0 | `apps/renderer` | 1.76.0 |
| tailwindcss | ^4.3.3 | `apps/renderer` | 4.3.5 |

## Settings is a page in the main area

Checked the installed Claude desktop app and the Codex app in /Applications.

Claude opens Settings as a full page in the main area. The chat list stays in the sidebar. The settings list sits on the left of that page and the chosen section fills the rest. It is not a small card floating over the chat.

Codex does the same. The gear opens Settings in the main area, with the sidebar still there, and the section list beside the settings themselves.

This app follows that. Settings fills the main column beside the sidebar. It is not a fixed-size modal, and it does not cover the sidebar. The section list stays on the left of the page. The section scrolls inside the page. A fade at the bottom shows when more content sits past the edge, and the scrollbar keeps a stable gutter so the cards do not jump sideways.

A modal scrim is for a real modal. The command palette is one, so the window behind it dims with the shared backdrop. A popover is not a modal. It hangs from the control that opened it and flips when it would leave the window. Chat options opens upward from its chip in the message box.

Inbox, Activity and Projects share one centred column. The column is the reading width on a normal window and wider on a large window. Each page puts its name in that column, at the same inset.
