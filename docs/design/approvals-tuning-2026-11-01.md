# Approvals tuning (2026-11-01)

Source: the on-disk approvals log in the IDX data directory. 54 lines, 28 requests, 0 unreadable lines. The host compacts this file, so this is the history it still holds, not every ask since install. The answer reuses the ask timestamp, so time-to-answer is not stored: 28 of 28 deltas are 0 ms. Median time to answer: not measurable.

An ask is a request that was recorded as waiting (`asked` or `held`). Allow / deny / always are the person's answers. Always is `you-allowed` with the always flag. Later always is an always answer on a rule that already had an earlier ask. Timeout, away and bypass are automatic.

## Per rule and level

| Rule | Level | Asks | Allowed | Denied | Always | Timed out | Away | Bypass | Median ms | Later always |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bash.unknown | caution | 11 | 11 | 0 | 0 | 0 | 0 | 0 | n/a | 0 |
| read.safe | safe | 5 | 4 | 0 | 0 | 0 | 1 | 0 | n/a | 0 |
| bash.script | caution | 2 | 2 | 0 | 0 | 0 | 0 | 1 | n/a | 0 |
| net.fetch | caution | 2 | 2 | 0 | 0 | 0 | 0 | 0 | n/a | 0 |
| system.settings | serious | 2 | 0 | 0 | 2 | 0 | 0 | 0 | n/a | 1 |
| tool.unknown | caution | 1 | 1 | 0 | 0 | 0 | 0 | 0 | n/a | 0 |
| content.needs-you | serious | 1 | 0 | 0 | 0 | 0 | 0 | 0 | n/a | 0 |
| git.local | safe | 1 | 1 | 0 | 0 | 0 | 0 | 0 | n/a | 0 |
| net.post | serious | 1 | 1 | 0 | 0 | 0 | 0 | 0 | n/a | 0 |
| write.cli-scratch | caution | 1 | 1 | 0 | 0 | 0 | 0 | 0 | n/a | 0 |

Final outcomes across the 28 requests: you-allowed 25, allowed-away 1, held 1, allowed-bypass 1. Denies: 0. Timeouts: 0.

## Ten noisiest shapes

Grouped by rule and command shape. Arguments, paths and quoted text are dropped.

| Asks | Rule | Shape |
| --- | --- | --- |
| 3 | bash.unknown | docker ps |
| 2 | system.settings | system command (always allowed) |
| 2 | net.fetch | curl (fetch) |
| 1 | bash.unknown | git status (after a value flag) |
| 1 | bash.unknown | git remote (after a value flag) |
| 1 | bash.unknown | docker exec |
| 1 | bash.unknown | docker restart |
| 1 | bash.unknown | ls (inside a line the judge could not classify) |
| 1 | bash.script | node version |
| 1 | tool.unknown | mcp tool whose name starts with get |

## What changed, and what stays

Implemented. These were allowed every time and only read:

- `git -C`, `-c`, `--git-dir` and the other value flags are skipped before the subcommand, so `git -C <dir> status` is `git.local` (safe) again. `git -C <dir> push --force` to main stays `force-push` (serious).
- `docker` / `podman` `ps`, `images`, `inspect`, `logs`, `version`, `info`, `top`, `stats`, `port`, `history`, `ls`, `list`, `diff` (including `compose` / `image` / `container` groups) are `docker.read` (safe). `exec`, `restart`, `rm`, `run` stay `docker.mutate` (caution, still ask). `docker push` stays `publish` (serious).
- `node`, `python`, `python3`, `ruby`, `deno`, `perl` with only `-v` / `-V` / `--version` are `dev.run` (safe). A script argument stays `bash.script` (caution).
- A tool whose name starts with `mcp_` uses the existing MCP read and spend verb lists. `get` is safe. `delete` / `pay` / `publish` stay serious.

Kept on purpose. The log does not support loosening these:

- Timeout default stays 30 seconds. The log has 0 timeouts, so a shorter default would not have removed a card the person never saw, and serious requests must not start counting down.
- "Allow cautious requests when away" stays off.
- Safe requests still show a card while the chat is focused. Several safe reads were allowed by hand; the card is the chance to deny.
- `system.settings` stays serious. Both asks were always-allowed. That is admin, osascript, or system settings.
- `net.fetch` and `net.post` stay caution and serious. A fetch can leave the machine; a post already did once and was allowed by hand.
- `docker exec` and `docker restart` stay caution.
- The Bypass held list is unchanged: publish, spend, secret, force-push, delete-outside, remote-delete, write-outside, system, guardrail, pipe-to-shell, always-ask.

Of the 11 `bash.unknown` asks, the git and `docker ps` shapes (5) become safe. The other 6 still ask.
