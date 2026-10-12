# IDX performance pass 1 (IDX-19)

Branch `perf/pass-1`, measured 2026-10-11. **Before** = `e4278e8` (main when the pass started).
**After** = this branch with main `15227ed` merged in. Every session ran on the host's fake Claude driver
(`IDX_FAKE_DRIVER=1`, or a host with a FakeDriver subclass). No model was called.

## TL;DR

- **Streaming was the worst problem.** At 200 deltas/s the renderer used a full core (112 % CPU), drew 16 fps
  (73 % of frames dropped) and finished drawing 7 s after the stream ended. After: 60 fps, 0 dropped frames,
  54 % CPU, the last delta is on screen 0.15 s after the stream ends.
- **Long chats were the second problem.** When 2000 messages arrived live, the renderer took **135 s** to show
  them all (it was O(n²)). After: 4.2 s. With 2000 messages on screen, keystroke-to-paint p95 went from
  63 ms to 17 ms.
- **History now loads newest first.** Opening a session loads the newest 60 messages and starts at the bottom.
  Scrolling up loads the next 60 in about 20 ms and the view does not jump (0 px). A 2000-message session now
  mounts 46 rows instead of 151, and its last message is on screen in 25 ms instead of 57 ms.
- **The endless "Working…" pulse is fixed at the source.** A session left `working` by a previous host is
  set back to idle when the host starts.
- **Cold start and restore did not change.** Both builds were run in alternation to cancel out machine load,
  and both took about 0.73 s from spawn to an interactive UI.

## Environment and method

- Apple Silicon Mac, 60 Hz display (the idle median rAF interval measured 16.7 ms). Other agents were
  building on the same machine, with a load average of 30–40. The sequential cold-start runs were noisy as a
  result, so cold start and restore come from an **interleaved A/B** (base and after alternated, 5 rounds).
- App: unsigned `pnpm --filter @idx/desktop package:dir` build (`IDX.app`), launched with
  `--remote-debugging-port` and a fresh scratch `IDX_DATA_DIR` for each run. Data was seeded with the host's
  own services and schema (projects, sessions, `messages` rows).
- Driver: the CDP harness (scratchpad `builder-M/h/`, not committed; it lives in the session's scratch
  directory). `perf-host.mjs` is the real `apps/host/dist` host. Its FakeDriver subclass handles two
  prompts: `perfstream <rate> <s>` emits `delta` events, and `perfburst <n>` emits complete messages. The app
  adopts that host through the lockfile.
- Frames were measured with an in-page rAF interval recorder. Dropped frames = expected frames at the
  calibrated vsync − frames drawn. The `longtask` PerformanceObserver reported nothing during streaming,
  because each delta was its own short task, so frame intervals are the primary signal.
- Other sources: CPU from `ps` cputime deltas over the window; RSS from `ps`; JS heap from CDP
  `Performance.getMetrics`; keystroke latency = keydown `timeStamp` → input → rAF → MessageChannel (about the
  next paint), plus the Event Timing API.
- Medians: 3 runs (cold start / restore / open) and 2 runs (stream / idle / keys).

## Before / after

| Area | Metric | Before | After |
|---|---|---|---|
| 1 Cold start, A/B interleaved ×5 | spawn → host ready (lockfile) ms | 449 | 466 |
|  | spawn → window JS start ms | 556 | 557 |
|  | spawn → UI hydrated ms | 743 | 730 |
| 2 Restore, A/B ×5 | 8 projects × 3 sessions, spawn → every project chip + sessions ms | 728 | 734 |
| 2 Restore, sequential (before only) | 1 / 4 / 8 projects ms | 708 / 729 / 713 | flat: only the active project's transcript renders |
| 3 Open 50-msg session | click → last message in DOM / painted ms | 11 / 25 | 14 / 31 |
|  | rows mounted · DOM nodes | 40 · 1656 | 40 · 1306 |
| 3 Open 500-msg session | click → in DOM / painted ms | 33 / 50 | 17 / 26 |
|  | rows mounted · DOM nodes | 151 · 6058 | 46 · 3922 |
| 3 Open 2000-msg session | click → in DOM / painted ms (**time to first paint**) | 39 / 57 | 16 / 25 |
|  | rows mounted (**DOM row count**) · DOM nodes | 151 · 8551 | 46 · 6538 |
|  | scroll FPS bottom→top at 3000 px/s (dropped) | 59.9 (1) | 60 (0) |
|  | JS heap MB · renderer RSS MB | 10.6 · 247.7 | 14.0 · 230.2 |
| 3b Scroll-up paging, 2000 msgs | per older page ms · viewport jump px | n/a (200 msgs at once, no paging) | 20 · 0 (6 pages, +45 rows each) |
| 4 Streaming 200 deltas/s × 30 s | FPS | 15.9 | 60 |
|  | dropped frames (% of 60 Hz) | 1630 (73.4 %) | 0 (0 %) |
|  | p95 / worst frame ms | 117 / 119 | 18 / 19 |
|  | last delta on screen after stream end ms | 7041 | 153 |
|  | renderer CPU % · host CPU % | 111.9 · 4.4 | 53.7 · 3.3 |
|  | JS heap MB · renderer RSS MB | 62 · 360 | 15 · 295 |
| 5 Idle 60 s (8 resumed, 200-msg session open, 2 zsh terminals) | renderer · host · main CPU % | 3.2 · 0.0 · 0.3 | 1.0 · 0.0 · 0.2 |
|  | RSS MB renderer · host · main · gpu | 302 · 78 · 204 · 109 | 218 · 78 · 205 · 107 |
| 6 Keystroke → paint | 50-msg transcript p50 / p95 ms | 14.0 / 18.4 | 8.3 / 17.1 |
|  | 2000 msgs mounted p50 / p95 / max ms | 15.5 / 62.8 / 89 | 12.1 / 17.2 / 17.7 |
|  | Event Timing worst (2000 mounted) ms | 112 | 48 |
|  | live burst of 2000 messages → all on screen ms | 135 403 | 4 191 |
|  | renderer RSS with 2000 mounted MB | 482 | 410 |
| 7 Bundle | renderer `index` chunk raw / gzip | 464.9 KB / 140.0 KB | 484.4 KB / 146.3 KB ¹ |
|  | `Markdown` chunk (lazy) raw / gzip | 137.5 KB / 40.4 KB | 137.5 KB / 40.4 KB |
|  | renderer dist total (316 files, Shiki grammars lazy) | 11.6 MB | 11.6 MB |
|  | host dist | 560 KB | 584 KB |
|  | app.asar · app.asar.unpacked · IDX.app | 1.92 MB · 318 MB · 631 MB | 1.93 MB · 314 MB · 623 MB |

¹ Most of the +19.5 KB comes from main's IDX-11/15/16 merge (colour system, placement, icon). This pass
adds about 3 KB (event queue, paging hook, row component). The split was not isolated.

How the sizes break down: `app.asar.unpacked` is dominated by `@anthropic-ai/claude-agent-sdk-darwin-arm64`
at 235 MB (the CLI binary, required) and `better-sqlite3` at 27 MB. Shiki's 300 grammar and theme chunks are
on disk only and load per language on first use.

## What was hot, and the fix (one commit each)

| Commit | Fix | Evidence |
|---|---|---|
| `b3f0f0f` | **Host delta batching.** `DeltaBatcher` merges consecutive deltas of one message part within `PERF.deltaBatchMs` (16 ms) into a single `delta` event. It is flushed before any other event of the session, so order is kept. The wire format is unchanged. | 200 frames/s became ≤ 60 events/s at the socket, the zod parse and the store |
| `6a51e1d` | **Eager-resume pool.** At most `PERF.eagerResumeConcurrency` (2) resumes run at once on host start, and results keep recency order. | Not measurable with the fake driver (its resumes are free). It caps 8 concurrent CLI spawns during first paint. |
| `9bee022` | **Renderer applies deltas once per animation frame.** It merges runs, falls back to a 100 ms timer for hidden windows, and applies every other event immediately after flushing. | Streaming went from 16 → 60 fps |
| `cec6507` | **Timeline reuse + memoised rows.** `buildTimeline` returns the same item objects for unchanged turns (WeakMap keyed by the turn's first message). `TranscriptRow` is `React.memo`. Only a live work row subscribes to the 1 s clock. | Before, every delta and every clock tick re-rendered and re-parsed the markdown of every row. Idle renderer CPU went 3.2 → 1.0 %. |
| `b079d64` | **Append without sort, reverse id lookup** in `upsertMessage` / `applyDelta`. | The 2000-message burst went 135 s → 4.2 s |
| `cfa5e9a` | **`session.messages` cursor `(beforeTs, beforeId)`.** It tie-breaks on rowid so equal timestamps never skip or repeat across pages. Prepared statements are cached. | Tests cover 3 pages, exact boundaries and equal-ts boundaries. The query plan uses `messages_session_ts`, and a 200-row page from 160k rows takes 0.17 ms. |
| `6359dfe` | **Stale Working pulse.** On start, the host settles `working` sessions that have no live driver to idle. The renderer derives the pulse only from the live status plus the last turn. | Tests: a resumed session with an unfinished work row does not pulse, and a running session pulses only its current turn |
| `546bb08` | **Bottom-first paged transcript.** The first page is the newest `HISTORY.pageSize` (60) messages, with the scroller at the bottom. Within `HISTORY.loadOlderPx` of the top it loads the previous page and keeps the row being read in place. A "Loading earlier…" chip overlays the top edge only during that fetch. A short page ends paging. The skeleton appears only after `HISTORY.skeletonDelayMs`. | 2000-msg open: 151 → 46 rows, 57 → 25 ms. Page-up: 20 ms, 0 px jump. |

All new limits are in `packages/protocol/src/config.ts` (`PERF`, `HISTORY`).

Accidental full loads were checked. `session.messages` is called only by the renderer (first page and older
pages). Window restore (`window.list`), attention and the sidebar (`session.list`) never load messages, and
the desktop main process never calls it.

## Deliberately not changed

- **Transcript virtualisation.** It is not needed now: the first page is 46 rows and scrolling stayed at
  60 fps with 0–1 dropped frames even with 151 rows. Virtualisation would also fight the IDX-22 follow/anchor
  behaviour. The only case that grows the DOM without bound is a single live session that accumulates
  thousands of messages (1542 rows after a 2000-message burst). Keystrokes stayed under 18 ms there. If that
  becomes real, unmounting old pages above the viewport, with the same cursor, is the next step.
- **Markdown re-parse of the streaming row.** After the fixes, 16 % of renderer samples during a 200/s stream
  are react-markdown parsing the growing reply, once per frame. The renderer is 70 % idle and holds 60 fps, so
  splitting that row into stable blocks was not worth the risk of changing rendering.
- **Deferring startup work.** The update check is already delayed (`UPDATE_CHECK_DELAY_MS`), and eager resume
  and model capture already run after the lockfile is written. Startup breaks down as: Electron main about
  190 ms, then host ready about 210 ms (about 100 ms of it ESM import of adapter-claude, adapter-gemini and
  zod), then window and renderer about 190 ms, then hydrate about 150 ms. The real win is creating the window
  **in parallel** with the host start: `startApp` awaits the host before `windows.restore()`, which would save
  about 200 ms. That is a startup architecture change, so it is left for a separate ticket.
- **SQLite.** WAL and `busy_timeout` are already on, and the message index `(session_id, ts)` exists. A
  200-message page from 160k rows took 0.21 ms before and 0.17 ms with a cached statement. Nothing else to
  gain.
- **Terminal scrollback.** It is already capped from config on both sides (`TERMINAL.scrollbackLines` in the
  renderer xterm and in the host `ScrollbackBuffer`).
- **`better-sqlite3` 27 MB unpacked.** Pruning its `deps/` and `src/` with a builder `files` filter is a
  packaging change with low runtime value.

## Found along the way

- **Packaged-app terminals were broken. Now fixed (`asar: false`).** node-pty builds `helperPath` with
  `.replace('app.asar', 'app.asar.unpacked')`. The host already loaded it from `app.asar.unpacked`, so the
  path became `app.asar.unpacked.unpacked/…/spawn-helper` and every PTY failed with `posix_spawnp failed`.
  The app now ships a plain `Resources/app` dir: all of node_modules was already unpacked, so asar bought
  nothing. `packaging.test.ts` pins the setting.
  - Proof: the packaged IDX.app (app-spawned host, `IDX_FAKE_DRIVER=1`) was opened on a project. In the
    Terminal tab, CDP typed `printf 'PTY_%s\n' OK; stty size` and Enter. The PTY echoed `PTY_OK` and
    `49 67` for a 503×735 px xterm.
  - Startup, A/B with an asar build interleaved ×6 on a busy machine: cold start to usable was 1004 ms with
    asar and 964 ms without; restore with 8 projects was 1047 ms with asar and 967 ms without. No regression.
    IDX.app is 622 MB without asar and 623 MB with it.
- **IDX-22 merge prep, done on this branch.** Text items carry IDX-22's `answer` field, which is compared in
  `sameRow`, so memoised rows re-render when the answer changes. `isPrependOnly(prev, next)`
  (`chat/useHistoryPaging.ts`) tells an older page apart from new output. When merging, `useFollowLatest`
  should skip setting "unseen" when it returns true, so the "↓ Latest" pill does not light on scroll-up paging.
  `Transcript.tsx`, `timeline.ts` and both `config.ts` files will still conflict with
  `feat/strip-sidebar-actions`: render `AnswerActions` through `TranscriptRow` and keep both config blocks.

## After merging main 48f1b3a (IDX-20/21/22)

The key numbers were measured again on the merged tree (packaged; 2 runs each; load average 38–42, compared
with about 30 for the table above).

| Metric | Pass 1 (pre-merge) | Merged | Merged + toolbar fix (`7acaa46`) |
|---|---|---|---|
| Streaming 200/s: FPS · dropped · p95 frame ms | 60 · 0 · 18 | 60 · 0 · 17.5 | 60 · 0 · 17.5 |
| Streaming renderer CPU % | 54 | 64 | 62 |
| 2000-msg open: in DOM / painted ms · rows | 16 / 25 · 46 | 18 / 31 · 46 | 20.5 / 29.5 · 46 |
| Typing with 2000 mounted p50 / p95 / max ms | 12.1 / 17.2 / 17.7 | 14.4 / 20.4 / 22.4 | 14.1 / 19.0 / 19.2 |
| Live 2000-message burst ms | 4191 | 7199 | 5426 |

The merge introduced one hot spot. IDX-15's `useHintFits` re-measured the composer toolbar after **every**
Composer render, and each measurement forces a synchronous layout of the window. During a burst that was
19 % of renderer time in `getBoundingClientRect`. It now re-measures only when the toolbar's labels change
(resizes still go through its ResizeObserver).

The remaining gap is within this run's noise (higher machine load) plus the new per-answer action rows.
Streaming stays at 60 fps with no dropped frames.

Merge behaviour notes:

- **Paging and the "↓ Latest" pill.** `useFollowLatest` takes `olderOnly` (from `usePrependOnly`), so a
  history page never lights the pill. The ResizeObserver re-pin is unchanged. Tests:
  `JumpToLatestPaging.test.tsx`.
- **Copy transcript** (header menu and ⌘⇧M) fetches the not-yet-loaded pages (`fullHistory`, 1000 per call)
  without mounting them, so it still copies the whole session.

## Verifier follow-up on a49f6b5 (forced layouts, long streams)

| Check (packaged app, `IDX_FAKE_DRIVER`) | Verifier on a49f6b5 | After `3faf92f`…`2f757ca` |
|---|---|---|
| Layouts during a 200-message live burst (`Performance.getMetrics` LayoutCount, send → last message on screen) | 232 (204 forced by `Truncate`) | **67**: 34 frames, ~2 per frame, 0 from `Truncate` |
| …including the next 1.5 s of settling | — | 93 |
| Script time during the burst | — | 247 → 89 ms |
| 200 deltas/s × 60 s in a 2000-msg session: JS ms per second | 102 → 687 (growing) | first 10 s median 47.5, last 10 s median 57.5, max 65: **flat** |
| …dropped frames · rAF fps · worst frame | 2.5 % after ~20 s | **0 %** · **60** · 34 ms |
| …end marker on screen after the last delta | — | **70 ms** |

What changed:

- **`Truncate`.** It measures when its text or classes change, and from one shared ResizeObserver whose
  entries arrive once per frame after layout. It is memoised. `SessionHeader` selects only the fields it shows.
- **Bursts.** `useFollowLatest` pins once per animation frame instead of once per commit. Message events join
  deltas in the per-frame queue; other events still apply at once, in order.
- **Streaming markdown.** Finished blocks (split at blank lines outside fences) are parsed once, and only the
  tail re-renders. An open fence shows as plain code. The whole reply renders once when the turn ends.
- **Host coalescing.** Deltas now merge per message within the 16 ms window, even when messages interleave.

The layout floor is about two layouts per frame that has a commit: the frame's own layout after the
pin-to-bottom, plus one for the sticky elements after the scroll. That makes the count a function of how many
frames a burst spans (34 here, at the perf host's delivery rate), no longer of how many messages it has.

**Truncate stress check.** The IDX-18 stress matrix (`verify-L/story`, MODE=stress, 176 shots) was run on this
tree and on main `c6abe9a` as a control. It found 0 "ellipsis without title" defects, and both trees produced
exactly the same 796 defects (0 only on this branch). On both trees today 792 of those are topbar
project-tab overlaps, so the harness or this run differs from the verifier's earlier clean run, and it is
not caused by this branch.

## Pass 2: Polish A (IDX-60): lifecycle, restore, layout shift

Branch `fix/lifecycle-perf`. Baseline = origin/main `f145d19`; "after" = `b2b2db4`. Both builds are the `package:dir`
"IDX Dev" app, run **hidden** (`IDX_HIDE_WINDOWS=1`) on a fresh scratch `IDX_DATA_DIR` with `IDX_FAKE_DRIVER=1`, driven
over CDP with **trusted** input (`Input.dispatchMouseEvent` / `dispatchKeyEvent`). Cold start is an interleaved A/B of
8 rounds after one warm-up launch each; other rows are medians of 3 (stream: 1 run of 30 s at 200 deltas/s). Layout
shift is reported two ways: **spec CLS** (Layout Instability API; shifts within 500 ms of input excluded) and **raw**
(all shifts, what the eye reads as drift). The harness (`run.mjs`) lives in the session scratch folder, not the repo.
Budgets: `PERF.budgets` in `packages/protocol/src/config.ts`.

| Metric | Budget | Before | After |
|---|---|---|---|
| Cold start → first paint | 800 ms | 472 ms | 461 ms |
| Cold start → interactive | 1200 ms | 766 ms | 730 ms |
| Launches stuck on "Starting…" (8 + 6 counted, no retry) | 0 | 0 (≈1 in 4 seen earlier, harness data dirs) | 0 |
| Chat switch → last row painted, median (p95) | 100 ms | 36.1 (49.1) | 34.7 (49.1) |
| First switch out of Home | 100 ms | 41.0 | 49.5 |
| Open a 2,000-message chat → painted | 150 ms | 37.4 | 37.2 (46 rows both) |
| Keystroke → next paint, 2,000 open, p50 / p95 | 20 ms p95 (one 60 Hz frame + slack) | 10.4 / 17.3 | 10.1 / 17.2 |
| New window → hydrated | 600 ms | 195 | 175 |
| Pop-out → transcript painted | 600 ms | 214 | 211 |
| Memory, 8 chats + 3 terminals, total RSS | — | 731 MB | 711 MB |
| Relaunch → first paint / the chat that was in front painted | — | chat **not restored** (Home) | 588 / 1284 ms |

Keystroke p95 is measured to the next vsync, so one 60 Hz frame (16.7 ms) is its floor; the earlier "< 16 ms" goal
is below what this method can show, hence the frame-plus-slack budget.

| Flow (spec CLS / raw) | Budget | Before | After |
|---|---|---|---|
| Relaunch until the restored chat is painted | 0.01 | n/a | 0.0001 / 0.0001 |
| First switch out of Home | 0.01 | 0 / 0.203 | 0 / 0.017 |
| Switches between chats | 0.01 | 0 / 0 | 0 / 0 |
| Open the 2,000-message chat | 0.01 | 0 / 0 | 0 / 0 |
| Streaming 30 s | 0.01 | **0.325 / 0.325** | **0.0099 / 0.0099** |
| Right panel (⌘J, Files) | 0.01 | 0 / 0.161 | 0 / 0.161 |
| Composer 1 → 6 lines | 0.01 | 0 / 0.006 | 0 / 0.009 |
| Sidebar drag-resize | 0.01 | 0 / 0.187 | 0 / 0.187 |

What is left above 0.01 raw, and why:

- **Right panel and sidebar resize (raw 0.16–0.19).** The centred reading column moves with the column's width.
  Every shift happens under the user's own key or drag (spec CLS 0) and is the intended layout. A reader who is
  scrolled up now keeps the row being read in place through the re-wrap (`useFollowLatest`).
- **First switch out of Home (raw 0.017).** `main` settles by 36 px as the composer docks. Under the click.
- **Streaming's remaining 0.0099** is the sidebar re-sorting the session as its status changes (Working ↔ Idle).

What was hot, and the fix:

- **Streaming (0.325).** The growing tail block and the block it became were keyed in different lists, so every
  finished paragraph remounted; an open code fence streamed as a bare `<pre>` and was then replaced by the framed
  block; the finished reply reshaped the streamed element in place. Fixed with one keyed list, a code-block frame for
  the open fence, the action row held while streaming, and a separately keyed finished row.
- **First switch out of Home (raw 0.203).** The composer dock animated `flex-grow` (a layout every frame) and rows
  rendered through the markdown chunk's plain-text fallback, then re-rendered. Now FLIP (transform); the chunk loads
  at idle after boot, or at once when a chat is restored.
- **Cold start.** An intermediate build was ~200 ms slower to interactive: hydrate awaited the restored chat's page and
  the markdown chunk loaded during hydrate. Neither blocks boot now.
- **Never-hydrating launch.** The early window could miss main's single `hostChanged`; the preload now listens from
  load and hands the latest endpoint to late subscribers.
- **One CLI per chat.** Concurrent `resume()` calls resumed the same driver again (unit-proven: 3 resumes on one
  driver before, 1 after), and the CLIs of a hard-killed host were left running; both fixed in the host.

Guards: `apps/renderer/src/app/perf-budgets.test.tsx` (one page of rows for a 2,000-message chat, typing never
changes the transcript DOM, streaming never re-creates finished rows) and `StreamingStable.test.tsx`.
