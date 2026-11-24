# Design QA

Every UI pull request passes this list before merge. An independent reviewer writes SHIP. FIX-AND-REREVIEW sends it back. "Acceptable for now" is not a result.

## Size and theme

| Surface | Widths | Themes |
|---|---|---|
| Desktop | 1280, 1440, 2560, 3840 | dark and light |
| Phone web | 320, 360, 390, 414, 768 | dark and light |

Attach the pictures. Desktop: `node scripts/capture/real-app.mjs <dir>`. Lab: `pnpm --dir apps/renderer lab:build`, then `LAB_SHOTS_DIR=<dir> node apps/renderer/scripts/lab-shots.mjs`. Phone: serve `apps/phone` and open `/shots/?s=<scene>&theme=dark|light`.

## Defect sweep (IDX-1232, IDX-1245)

`pnpm ui:sweep` opens the built lab (Storybook static) and, with `--phone <url>`, the phone shots page, at the sizes above in both themes, and runs the same DOM checks on every story and scene: overflow, clipped text, ellipsis on a primary label, overlap, gaps under 4 px, tap targets, content under a fixed bar, AA contrast, and a letter-per-line wrap. `node scripts/ci/ui-sweep.mjs` builds the lab when it is missing, serves the phone app on 127.0.0.1 and runs the sweep with `--check`. It is a local command; no workflow runs it.

`pnpm ui:sweep:real` (`--only real --check`) runs the checks on the real desktop window through the capture harness (`scripts/capture/real-app.mjs`: hidden scratch app, fake driver, isolated data, mock keychain) for every scene in `scripts/capture/scene-names.mjs`. Build first: `pnpm -r --if-present build`. The sweep sets `REAL_APP_SHOTS=0`, so it does not also write full-window pictures.

The report is `index.html`, `ui-sweep.json` and `crops/` under `--out <dir>` (default `tmp/ui-sweep`). `--check` exits 1 when a hit is not excused by `scripts/ui-sweep/allow.json`; every entry there carries its reason.

## Checklist

| # | Check | Fail when |
|---|---|---|
| 1 | Sizes above, both themes | A state is missing, or light and dark disagree in structure |
| 2 | Kit only | A raw `<input type=radio>`, checkbox, date or datetime, a raw `<details>`, or an ad-hoc button or card |
| 3 | Tokens only | A hardcoded colour. Use `packages/tokens` |
| 4 | No red Bypass | Bypass, or a per-chat shield, is red |
| 5 | Plain words | Token, context, RPC, a raw id, or a log code is visible. Hype words from [DESIGN-REFERENCES.md](DESIGN-REFERENCES.md) |
| 6 | Fit | Overflow, clipping, or cramped spacing at any width in the matrix |
| 7 | Pictures | Before and after are not attached for the states you touched |
| 8 | Reviewer | The independent reviewer has not written SHIP |
| 9 | Risk | High risk shows Review, never Allow, or anything shows a lower risk than the Mac rated |
| 10 | Wide | The reading column does not grow at 2560 and 3840 |
| 11 | Copy | A word other than the four in [UX-WRITING.md](UX-WRITING.md) names the same idea |
