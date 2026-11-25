# Antigravity usage (IDX-747)

Ticket 795: the footer was empty because these accounts were not plan-window accounts and the usage monitor only refreshed Claude. `agy --version` must be at least 1.1.11 (Orca's floor) before `agy -p /usage`, so an older CLI cannot spend a prompt. The check runs when a chat on that account replies and when the person presses Re-check. Settings ▸ Agents and accounts ▸ Antigravity ▸ **Read plan usage** is on until turned off.

Checked 31 Oct 2026 on this Mac, `agy` 1.4.12, read-only. `agy --help` names `-p` / `--print` and `--output-format` (`text`, `json`, `stream-json`). There is no `usage` subcommand. The official print prompt is:

`agy -p "/usage" --output-format json`

`--print-timeout 10s` caps the wait. IDX uses that plus a 10 second process timeout.

## Shape (measured)

The JSON has `command.name` = `usage` and `command.data.groups[]`. Each group has `name` and `buckets[]` with `id`, `window` (`weekly` or `5h`), `remaining_fraction` (0–1, remaining), and `reset_time` (ISO). The capture also has a tab-separated `response` string. No email or account id was in this capture.

Seen groups: "Gemini Models" and "Claude and GPT models", each with a weekly bucket and a 5-hour bucket. The reader turns `remaining_fraction` into used percent (`1 - remaining`) and `reset_time` into epoch milliseconds. Quality is `measured`. Source is `agy /usage`.

Fixture: `apps/host/src/usage-readers/fixtures/agy-1.4.12-usage.json`. A body that is not this shape is rejected ("not the expected shape"), never treated as 0%.

Settings ▸ **Read Antigravity usage** is off until turned on. The reader does not open sign-in files.
