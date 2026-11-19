# Vision

What IDX is, who it is for, and what it is not. Sources: README, [KT.md](KT.md), [IA.md](IA.md). Dated 20 Nov 2026.

## One line

A Mac cockpit for people who run agent CLIs all day.

## What it is

| Piece | Meaning |
|---|---|
| Product | A single-user Mac app (Apple Silicon) that starts the CLIs you already pay for and shows the work as a calm chat, with a real terminal one click away. |
| Shape of a day | Several projects, many chats in parallel, a few waiting on you. One window (or tab) per project. Chats come back after a restart. |
| Surfaces | Desktop window; phone web; native iPhone. The phone watches, approves, replies and starts chats. It is not a second desktop. See [IA.md](IA.md). |
| Who owns the session | The host (`apps/host`), not a window. Words and limits live in `packages/protocol`. |

## Who it is for

Developers and technical operators who already live in Claude Code, and increasingly Gemini CLI, Grok and Cursor. They run several sessions across several projects and want one place that shows what every agent is doing without giving up the CLI.

## What it is not

| Not this | Why |
|---|---|
| A hosted service | Your CLIs, your accounts, your Mac. IDX does not hold your keys and does not sign in for you. |
| A team product | Single user. No shared workspace. |
| A Windows or Linux app | Mac only, Apple Silicon. |
| A replacement for the CLI | Chat is the default. The same session is still a real terminal. |
| Account rotation | Every account change is a click of yours. |
| A finished name | "IDX" is a working name. Private beta. |
| Antigravity as a chat | `agy` is a terminal you type into. |
| One word for every idea, yet | Landing place, Bypass, hiding a chat, and the empty-chat line still have more than one name. See [UX-WRITING.md](UX-WRITING.md). |
