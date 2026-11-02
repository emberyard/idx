# Claude background sessions (agent view)

Captured 2026-11-02 on this Mac. `claude --version` printed `2.1.295 (Claude Code)`.

Commands that exist (from `claude --help`, then each command's own `--help` or usage line):

| Command | What it does |
|---|---|
| `claude --bg` / `--background` | Starts a session in the background and prints the id that `attach`, `logs`, `stop` and `rm` take. `claude agents` lists them. |
| `claude agents --json` | Prints active sessions (interactive and background) as a JSON array and exits. Does not need a TTY. `--all` also includes completed ones. `--cwd <path>` filters by start folder. |
| `claude attach <id\|name>` | Opens the session in this terminal. The session keeps running if you leave. |
| `claude logs <id\|name>` | Prints the session's recent terminal output. No line-count flag. A partial name works. |
| `claude stop` / `kill <id>` | Stops the session. The conversation is kept. |
| `claude rm <id>` | Deletes the session and its worktree when that is safe. |
| `claude respawn [id]` | Restarts a background session on the current Claude Code version. |

There is no `reply`, `message` or `send` subcommand. `claude reply --help` and `claude message --help` fall through to the top-level help. IDX does not invent a send by running `claude -p --resume <id>`, because that starts or copies a session and can spend. Peek is `claude logs <id>` and the last N lines are cut in IDX. Reply stays unimplemented until the CLI grows a command for it.
