# Report kit: how to ask any CLI for a report

The report kit turns one JSON file into one self-contained HTML report (answer first, KPI tiles, sortable tables, inline charts, Light / Balanced / Dark). Spec shape and rules: [DEVELOPING.md "Report kit"](DEVELOPING.md). This page is for the person who asks a CLI to write a report, and for the text that tells the CLI how.

## The four tools

| Tool | What it does |
|---|---|
| `node scripts/report-kit/build.mjs spec.json out.html` | Builds the report and refuses a spec with a table or chart that has no source and confidence. |
| `node scripts/report-kit/gate.mjs out.html [--shots dir]` | Delivery gate: draws it at 3840x2160, 1440 and 390 wide in headless Chrome (needs Chrome; `CHROME_BIN` or `--chrome` names it; 390 is an iframe). Saves a screenshot of each size next to the file (`<name>-shots/`, or `--shots`). Fails on sideways scroll, clipped text, an empty first screen, an empty main area, a console error, a missing Sources or Unknowns section and a script that fails `node --check`. Prints a PASS / FAIL table and one `VERDICT` line, exit 1 on any FAIL. |
| `node scripts/report-kit/catalogue.mjs folder [--checkpoint out.html] [--at ISO]` | Writes `folder/index.html`: every report in the folder newest first (time, title, what changed, link), the newest marked LATEST. `--checkpoint` copies a report in as a frozen, time-stamped file and never overwrites. The page has no script, no refresh and no "seen" marks. |
| `node scripts/report-kit/publish-confluence.mjs out.html pageId [--send]` | Appends a summary section to the end of a Confluence page. Dry run unless `--send`. Reads `~/.atlassian-token` and never prints it. Run by hand only. |

## Text to give a CLI

The instruction text is [docs/skills/report-kit/SKILL.md](skills/report-kit/SKILL.md). It names no CLI and holds no secret, so the same words work everywhere. IDX does not write it into your projects (no `AGENTS.md`, `GEMINI.md` or `.claude/` file is created for you); you place it yourself:

- **Claude:** copy the `report-kit` folder to `~/.claude/skills/` (a skill by that name), or paste the body into the chat.
- **Gemini, Grok, Cursor, Antigravity:** paste the body into the chat, or into that CLI's own instruction file for the project if you keep one.

Whichever CLI builds the report, the checks are the same commands above, so a report that has not passed the gate is not finished.

## Publishing to Confluence

`publish-confluence.mjs` is deliberately a separate step. Nothing in IDX, no script and no test calls it. The token file holds JSON `{"site": "https://your-team.atlassian.net", "email": "you@example.com", "token": "..."}`, or only the token (then pass `--site` and `--email`). Without `--send` it prints the section it would add and does not touch the network. With `--send` it reads the page, appends the section at the end (the heading carries the report title and time, so the same report is not added twice) and saves a new page version.
