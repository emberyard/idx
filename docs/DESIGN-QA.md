# Design QA

The lab and phone sweeps run in CI (`scripts/ci/ui-sweep.mjs`, `pnpm ui:sweep`). They open Storybook and the phone shots page and run the same DOM checks: overflow, clipped text, ellipsis on a primary label, overlap, gaps under 4 px, tap targets, content under a fixed bar, AA contrast, and a letter-per-line wrap.

## Desktop app (local)

The same checks on the real desktop window are a local gate. Launching the app once per scene at 1280×800, 1440×900, 2560×1400, and 3840×2160, in dark and light, is too slow and too heavy for CI.

```
pnpm ui:sweep:real
```

That is `node scripts/ui-sweep/sweep.mjs --only real --check`. It reuses the capture harness (`scripts/capture/real-app.mjs`): hidden scratch app, fake driver, isolated data. It walks every scene in `scripts/capture/scene-names.mjs` (chats including a running turn, every Settings page, Inbox, Activity, Projects, the command palette, chat options, the right panel, needs-you, a long sidebar, a long title, a long message, and host down).

Write the report somewhere else with `--out <dir>`. The report is `index.html`, `ui-sweep.json`, and `crops/`. `--check` exits 1 when a hit is not listed in `scripts/ui-sweep/allow.json`.

`REAL_APP_SHOTS=0` is set by the sweep so it does not also write full-window captures. Full-window pictures stay `node scripts/capture/real-app.mjs <dir>`.

Build first: `pnpm -r --if-present build`.
