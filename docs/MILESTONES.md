# IDX milestones (elite programme, IDX-1207 onward)

## m0 — baseline, 20 Nov 2026 01:46–01:52 IST
Built from `origin/dev` 38d07fb53 (worktree `~/idx-wt/elite-m0`), installed app v0.1.85, 60 open PRs not included.

| Set | Count | Where | How (re-runnable) |
|---|---|---|---|
| Desktop real app: 7 scenes × dark/light × 1280/1440/2560/3840 | 56 | `~/Library/Caches/rahul-reset/idx/research/ui-overhaul-library/elite-m0-2026-11-20/real-app/` | `node scripts/capture/real-app-m0.mjs <out>` (copy of `real-app.mjs` with the size matrix; also finds chats in the "Needs you" group) |
| Component lab: 51 stories × dark/light | 102 | `~/Library/Caches/rahul-reset/idx/research/ui-overhaul-library/elite-m0-2026-11-20/lab/` | `pnpm --dir apps/renderer lab:build` then `LAB_SHOTS_DIR=<out> node apps/renderer/scripts/lab-shots.mjs` |
| Phone web: 15 states × dark/light × 320/360/390/414/768 | 150 | `~/Library/Caches/rahul-reset/idx/research/ui-overhaul-library/elite-m0-2026-11-20/phone/` | vite `--host 127.0.0.1 --port 5791` in `apps/phone`, then `phone-shots.mjs` (scratch; to be moved into the repo) |

Automated checks on m0: phone web had 0 sideways overflow, 0 page errors at all widths.
Gaps in m0 coverage (to add to the capture scripts): a running chat with many steps + a queued message + the status line (the owner's 18-Nov case); settings, inbox, activity, projects and command palette screens in the real app; native iOS (Maestro); window widths under 1280.

Review scores: see [docs/review](review/).
