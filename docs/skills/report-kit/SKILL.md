---
name: report-kit
description: Build a finished, single-file HTML report (research, usage review, release readiness) with the IDX report kit. Use when asked for a report, a review or a write-up the person will read on a screen.
---

# Build a report with the report kit

Works in any CLI: it is a few commands and one JSON file. Run them from the IDX repo root.

## Steps

1. **Answer first.** Write the `tldr` (1 to 5 short sentences that answer the question) and 3 to 8 `kpis` (tiles) before anything else. A reader who stops after the first screen must still have the answer.
2. **Copy an example.** `scripts/report-kit/examples/weekly-usage.json` shows every block. Keep its shape.
3. **Tables and charts, not walls of text.** Anything with more than three comparable items is a `table` or a `chart`. Text blocks are short.
4. **Source and confidence on every table and chart.** `source` names where the numbers came from, in words (a URL anywhere in the spec is refused). `confidence` is `high`, `medium` or `low`. Say `low` when you estimated.
5. **Unknowns.** A number nobody measured is left out or written "Not reported", never 0. End with a section titled "Sources and unknowns" that lists what you used and what you could not find out. The gate fails without it.
6. **Cut pass.** Read it once more and delete: anything that repeats the TL;DR, any sentence that explains the method more than the result, any row nobody will act on, every adjective that is not a measurement.
7. Put the date in `generatedAt` (ISO, e.g. `2026-11-01T10:00:00Z`) and one line in `changed` (what is new since the last report). The catalogue page shows both.

## Commands

```bash
node scripts/report-kit/build.mjs report.json report.html
node scripts/report-kit/gate.mjs report.html
```

The gate draws the page at 3840x2160, 1440 and 390 wide in headless Chrome and prints a PASS / FAIL table. Fix every FAIL before you hand the report over; do not hand over a report that has not passed.

To keep a frozen copy and refresh the list of reports in a folder:

```bash
node scripts/report-kit/catalogue.mjs reports/ --checkpoint report.html
```

## Rules

- Never claim a number you did not read from a source; the report states time, steps and cost only as measured by the app, never from your own memory.
- Never put the report anywhere on your own. Publishing to Confluence is a separate command the person runs by hand (`scripts/report-kit/publish-confluence.mjs`, dry run unless `--send`); do not run it with `--send` unless they ask in this chat.
- Do not edit a frozen checkpoint. Make a new report instead.
