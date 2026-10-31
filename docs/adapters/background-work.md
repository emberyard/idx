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

What the Labs switch adds (`jobs.survive-restart`, ships Off; table `background_jobs`, migration v45):

- On, when a detached job starts: a row with pid, command, folder, start time, owning chat, the log path and the process's own start time read from `ps`.
- Host start: for each job still marked running, the record is compared with the process list. Same start time (within `BACKGROUND_JOBS.survive.startToleranceMs`) means the same process: watched again. A pid now used by another program means the job is gone; that program is left alone. A dead pid means gone. Gone jobs are marked ended with the last lines of their log (read only in the chat's folder or a scratch folder, like the Background work tail).
- If the process list cannot be read, the job is watched again (a job is never ended on a guess). Jobs started before the switch was On have no record and are watched by pid as before.
- Off: the earlier behaviour exactly (pid only); nothing saved is deleted.

Not covered: a job the CLI itself keeps (SDK tasks) cannot be re-adopted; jobs started by `!` shell mode (IDX-357) stop with IDX by design.
