# Milestones (elite programme)

## m0 — baseline, 20 Nov 2026 01:46–01:52 IST

Built from `origin/dev` 38d07fb53, installed app v0.1.85. The 60 pull requests open that day are not in the pictures.

Pictures sit in the local research folder for this programme (milestone m0, 20 Nov 2026), under `real-app/`, `lab/` and `phone/`. That folder is not part of the repo. Do not paste a machine path into docs.

| Set | Count | How |
|---|---|---|
| Desktop real app: 7 scenes × dark/light × 1280/1440/2560/3840 | 56 | Captured outside this tree. `scripts/capture/real-app.mjs` is in the repo; the size-matrix wrapper used that night is not. This set is not re-runnable from the repo alone. |
| Component lab: 51 stories × dark/light | 102 | Re-runnable: `pnpm --dir apps/renderer lab:build`, then `LAB_SHOTS_DIR=<out> node apps/renderer/scripts/lab-shots.mjs`. |
| Phone web: 15 states × dark/light × 320/360/390/414/768 | 150 | Not re-runnable from the repo. The one-off shooter used that night was never committed. The phone app itself is `apps/phone`. |

Automated checks on m0: phone web had 0 sideways overflow and 0 page errors at those widths.

Gaps to add when a capture script lands in the repo: a running chat with many steps, a queued message and the status line (the 18 Nov case); settings, inbox, activity, projects and the command palette in the real app; native iOS; window widths under 1280.

Scored reviews: [docs/review](review/).
