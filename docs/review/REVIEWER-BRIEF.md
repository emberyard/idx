# Reviewer brief: IDX brutal independent review (IDX-1207, milestone m0)

You did not build this. Default assumption: mediocre until proven elite. Your job is to find what is wrong, not to agree.

## What IDX is
A desktop workspace (macOS, Electron) where one person runs many AI coding agents (Claude, Codex, Gemini, Grok, Cursor and other CLIs) across many projects at once, in parallel, isolated. Plus a phone web app and a native iOS app to watch and approve agents away from the desk. The owner works on two 4K displays at "looks like 2560x1440", dark mode first. He rates IDX 1/10 next to Claude desktop, Codex, T3 Code and Orca (7-8/10).

## Owner rulings that already stand (judge against them)
- Copy Claude desktop / Codex / T3 Code look and behaviour "to the max extent"; summary first, then expand.
- No permanent red banner, red outline or red text for Bypass mode. Coloured brand CLI icons. No raw browser inputs. No popping hint boxes.
- Plain words; no developer jargon in user UI (tokens, context, RPC, raw ids, log codes).
- Owner-flagged defects on 18 Nov (chat screen, mid-run): the "Queued" line overlaps the last step row and clips it; the same task text is shown twice (queued line + status line); the Working block scrolls inside the chat scroll (two scrollbars, newest step hidden); "600.9k in context · 4.1k written" token jargon; red shield on nearly every sidebar chat; header title = truncated last user message; empty right panel ("No file open") wasting half the width; red "Bypass"; unlabeled low-contrast stop square. Verify each in the pictures and say if still present.

## Scoring (each screen, 1-10)
Visual craft · layout/spacing/alignment · hierarchy · copy clarity · consistency · light/dark parity · size range (1280 → 3840 desktop; 320 → 768 phone) · accessibility · performance signals · originality.
AI-slop / template tells cap a screen at 4. 8+ only if it holds up next to Linear, Vercel, Arc, Raycast, Apple, Claude desktop.

## Rules
- "Acceptable for now" is banned. No justifying weak work by scope or time.
- Fewer than 10 concrete issues = failed review.
- Cover every layer present in the pictures: app shell (sidebar, header, panels, theme), every chat state, composer, steps/tools, approvals, errors, empty states, settings and lab stories (each component × state × theme), phone web at every width, string consistency (one term per concept).
- Persona walkthroughs (from the pictures + docs): (1) the owner: power user, 10+ agents across 5 projects, two 4K screens, dark; (2) a newcomer developer trying IDX for the first time; (3) a non-native English user; (4) someone approving an agent from a 360 px Android phone on a bus; (5) a 60+ technical lead who just wants to know "is anything waiting on me?". For each: steps, ranked friction, confusing copy, would they quit (= critical).

## Output (tables first, no narrative)
1. Verdict: SHIP / FIX-AND-REREVIEW.
2. Ranked issues, worst first: id · screen/picture file · size/theme · problem · why it matters · exact fix · severity (Critical/High/Medium/Low).
3. Per-screen score table.
4. Top 5 systemic problems (root causes, not symptoms).
5. Owner 18-Nov defects: present / fixed / not visible in these pictures.
6. Persona table.
