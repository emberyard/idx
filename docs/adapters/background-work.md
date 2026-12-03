# What survives a chat stop or an app restart (IDX-566)

Background work started inside a chat: what lives on when the chat's CLI process stops or IDX quits. "Verified" means read from this repo's
code or tests; "unknown" means IDX has no capture and nothing is promised. IDX never signals a job because of a restart.

| CLI | Shell/monitor the CLI tracks itself (`run_in_background`, SDK tasks) | A command the agent detached with `&` / `nohup` | Notes |
|---|---|---|---|
| Claude Code | Dies with the CLI process: IDX marks those tasks stopped at the next host start ("IDX restarted", `stopStaleTasks`, IDX-62). Verified. | Outlives the CLI and IDX (own process, not a child IDX waits on). Watched by pid (IDX-398); with Labs "Background work survives restart" On it is recorded and checked again after a restart (IDX-566). | The CLI's own Monitor tool output files are not read after a restart. |
| Gemini CLI | Unknown: no task events are mapped. | Same as Claude: found in the shell call (`run_shell_command`), watched by pid. The detached process is not a child IDX waits on. | A shell the CLI runs itself in the foreground ends with the chat. Unknown for the CLI's own background mode. |
| Grok Build | Unknown: the adapter maps no worker or task events. | Found in the shell call, watched by pid; same survival as above. | Verified only through the fake; no real run. |
| Cursor | Unknown: no capture of its background shells. | Found in the shell call (`shell`), watched by pid. | Same caveat. |
| Antigravity | Terminal only; IDX sees no tool calls, so nothing is recorded. | Not seen. | Unknown by design. |

## What each CLI does with its own background work when the CLI exits (checked 1 Nov 2026)

Sources are the vendors' own pages and the installed CLI's `--help`. A host that cannot reach a page says so below; nothing is guessed.

| CLI | Stated by the vendor | Checked on this Mac / sandbox |
|---|---|---|
| Claude Code | "Background tasks are automatically cleaned up when Claude Code exits." On macOS and Linux a task stopped from `/tasks` or at exit also stops processes that detached from its shell (`setsid`, `timeout`). A background command a subagent started ends with that subagent. Source: [Interactive mode](https://code.claude.com/docs/en/interactive-mode) (background bash commands). The exception is a whole session started with `claude --bg`: "A separate supervisor process runs them", so closing the terminal or `/exit` leaves it running; a machine restart stops it (shown as failed within 48 h, else stopped). Source: [Agent view](https://code.claude.com/docs/en/agent-view). | `claude --version` 2.1.316; `claude --help` lists `--bg, --background` ("Start the session in the background and return immediately"), `claude agents`, `attach`, `logs`, `stop`, `rm`. |
| Gemini CLI | `run_shell_command` has `is_background` ("move the process to the background immediately after starting"); a command ending in `&` returns at once with `Background PIDs`. The page does not say what happens to them when the CLI exits. Source: [Shell tool](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/shell.md). | Not installed here. Unknown: IDX promises nothing. |
| Grok Build | Background tasks (commands, subagents, monitors) exist; a task is killed by selecting it and pressing `x`. Search results for [docs.x.ai background tasks](https://docs.x.ai/build/features/background-tasks) say nothing on exit; the page itself could not be opened from this sandbox (host not allowed). | Not installed here. Unknown. |
| Cursor | No official page on background shell commands or exit was found; only user reports on the forum that agent shell children can outlive the agent. Treated as unknown. cursor.com could not be opened from this sandbox. | Not installed here. Unknown. |
| Antigravity | Terminal only; IDX sees no tool calls. | Not applicable. |

What this means for IDX:

- A job the CLI tracks itself (Claude `run_in_background`, monitors) goes with the CLI. IDX does not try to keep it; it marks those tasks stopped at the next host start (`stopStaleTasks`).
- A job the agent detached with `&` / `nohup` in a normal shell call is outside the CLI's task list. IDX records it itself and keeps watching it after a restart, whichever CLI started it. Whether the CLI kills it at its own exit is not promised by any vendor page above, so IDX reads the process list instead of assuming.
- `claude --bg` sessions belong to Claude's own supervisor and `claude agents`; IDX does not adopt them (no pid it could own).

## The job record (always on)

Table `background_jobs` (migrations v45 and v49). When IDX starts to watch a detached job it records: pid, process group, the process's own start time read from `ps`, command, folder, owning chat, log path, and once it ends the reason and last output lines.

- Host start: for each job still marked running, the record is compared with the process list. Same start time (within `BACKGROUND_JOBS.survive.startToleranceMs`) means the same process: watched again. A pid now used by another program means the job is gone; that program is left alone. A dead pid means gone. Gone jobs are marked ended with the last lines of their log (read only in the chat's folder or a scratch folder).
- If the process list cannot be read at start, the job is watched again (a job is never ended on a guess).
- The exit status of a detached job is not known (it is not IDX's child), so it reads Ended, never Done or Failed.
- Stop (asks first, in the window): the process is looked up again; if it is not the recorded process nothing is signalled and the job is only marked stopped; if the process list cannot be read nothing is signalled and Stop reports it. The signal (SIGTERM) goes to the whole process group only when the job leads its own group (pgid equals pid) and that group is not IDX's own; otherwise to that one pid. Never by name, never to a group the job merely shares with the chat's shell.

Not covered: SDK tasks cannot be re-adopted; jobs started by `!` shell mode (IDX-357) stop with IDX by design.

## When a failed job asks for the person (IDX-1627)

Needs you means the person must act. `judgeJobFailure` (`packages/protocol/src/job-failure.ts`) decides in one place; the host raises Needs you only when the owning chat is idle (no turn, no helper running) and the agent did not take the result. Everything else is a quiet "Failed" mark on the job row (not amber, no bell, no Home card, no OS or phone alert, counted nowhere).

| CLI / kind of job | How the agent learns the job ended | Failed job asks for the person? |
|---|---|---|
| Claude Code `run_in_background` shell, monitor, workflow | The CLI queues a `<task-notification>` for the model itself: read at the next tool boundary mid-turn, or the CLI wakes an idle chat with a turn of its own. IDX sees the SDK `task_notification` and waits `JOB_FAILURE.deliveryWaitMs` (20 s) for that turn. | Only on an idle chat with no helper running, when no turn began after the end. |
| A job a helper (sub-agent or worker chat) started | Same, in the helper's chat; a running helper counts as "somebody else handles it". | Quiet while the helper runs. |
| Detached `&` / `nohup` job (any CLI) | The agent is not told; IDX watches the pid. The exit code is never known. | Never: it reads Ended, not Failed. |
| Gemini, Grok, Cursor, Antigravity | No task events are mapped, so only detached jobs exist. | Never. |
| A job the app's restart or shutdown ended (`stopping`, an interrupted chat, a CLI that is not up, "IDX restarted", "Claude Code restarted") | Not applicable. | Never: the row reads "Stopped by restart". A job with a recorded end before the restart keeps its real result. |

When it does ask: one calm line (`JOB_FAILURE.line`) and Tell the agent / View log / Dismiss (Home and the Work list). The job's name is the plain name the step rows use, never a word of its output.

## Run watch (IDX-1604)

One host list, `running.list`, shows everything the app started that runs now, built only from what is live (see docs/DEVELOPING.md "Run watch"). What each agent lets IDX observe:

| Thing | Alive proof | Activity |
|---|---|---|
| Chat program (any CLI) | the tracked process, checked | last stored row of the chat |
| Helper / SDK background task (Claude) | its chat's CLI is up and the task was seen within `MASTER_CHAT.unconfirmedJobMs`; else only a record (Leftover) | the last time a row for it was stored |
| Worker chat | its chat is live or working (a claim is trusted for 2 min) | its chat's last row |
| Detached job IDX watches (`&`, `nohup`, any CLI) | its pid exists now | not observed (never Silent) |
| Program a chat started on its own (found by the chat id in its environment) | the pid exists now | its `STATUS.log` time when it has one, else not observed |

Gemini, Grok, Cursor and Antigravity report no helpers and no per-helper tokens, so for them only the chat, its Workers and detached jobs are listed. Tokens come from the per-reply usage record (`usage_messages`); a reply that reported none is "not reported", never 0.
