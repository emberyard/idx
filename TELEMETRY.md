# Anonymous usage counts

IDX sends one small JSON document a day with anonymous counts. It never contains your chats, files or names. This page lists every field. The list is in one place in the code (`packages/protocol/src/config-signals.ts`) and one schema builds the document (`packages/protocol/src/signals.ts`, `SIGNALS_DOC`). A test fails when this page and the schema disagree.

## Where it goes

One HTTPS POST a day to `https://idx.irahulsoni.com/s` (the address is `SIGNALS.endpoint`). No cookies, no login, no redirects followed, 8 second limit. If a send fails, the counts are kept and tried again the next day. A day that is still unsent after 7 days is dropped. The host sends it in the background, 90 seconds after start at the earliest, never while a chat is being sent.

## The fields

<!-- fields:start -->
| Key | Type | What it is |
| --- | --- | --- |
| `v` | number | Document version (1). |
| `install` | text | A random id made once on this Mac and kept in `signals.json` in the IDX data folder. Not derived from anything on the machine. Turning the counts off deletes it. |
| `day` | text | The UTC date the counts are for. |
| `app` | text | IDX version, like `0.1.86`. |
| `channel` | text | `stable` or `nightly`. |
| `os` | text | macOS major and minor, like `15.4`. |
| `chip` | text | `arm64` or `x64`. |
| `locale` | text | Language code only, like `en`. |
| `agents` | list | Built-in agents installed on this Mac. A custom or added agent is never named: it is not listed. |
| `chats` | counts | Chats started that day, per agent. |
| `replies` | counts | Replies finished that day, per agent. |
| `features` | counts | Times a feature was opened that day. |
| `errors` | counts | Times an error kind happened that day. |
| `minutes` | number | Whole minutes an app window was in front. Left out when it was not measured. |
<!-- fields:end -->

### Agent ids

<!-- agents:start -->
`claude`, `codex`, `gemini`, `antigravity`, `grok`, `cursor`, `kimi`, `opencode`, `dsh`, `custom`
<!-- agents:end -->

`custom` counts any added or ACP agent in `chats` and `replies` without naming it.

### Feature ids

<!-- features:start -->
`settings`, `activity`, `details`, `browser`, `terminal`, `files`, `diff`, `agents-panel`, `search`, `phone`, `voice`, `rewind`, `snapshots`, `labs`
<!-- features:end -->

### Error kinds

<!-- errors:start -->
`start-failure`, `db-problem`, `host-restart`, `update-failed`
<!-- errors:end -->

## Example

```json
{
  "v": 1,
  "install": "3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b",
  "day": "2026-12-01",
  "app": "0.1.86",
  "channel": "stable",
  "os": "15.4",
  "chip": "arm64",
  "locale": "en",
  "agents": ["claude", "gemini"],
  "chats": { "claude": 4, "gemini": 1 },
  "replies": { "claude": 31, "gemini": 6 },
  "features": { "settings": 2, "browser": 3, "terminal": 5 },
  "errors": { "start-failure": 1 },
  "minutes": 212
}
```

## Never sent

Prompts, replies, chat titles, file names, project names, paths, account names or labels, emails, model names, host names, the Mac's serial number or any hardware id, and the network address of your Mac. There is no field that could hold them: every id above comes from a fixed list, and the schema is strict (an extra key is refused). The receiving server sees the usual network address of any web request; the app sends nothing that identifies you beyond the random `install` id.

## See exactly what is sent

Settings > Data and privacy > Anonymous usage counts > "See exactly what is sent" shows today's document as it would be sent.

## Turn it off

Any one of these is enough, and each is checked every time something is counted or sent:

- Settings > Data and privacy > Anonymous usage counts: switch off. Counts held on this Mac and the install id are deleted at once.
- The switch on the "What IDX can do" page: Anonymous usage counts.
- Environment `DO_NOT_TRACK=1` or `IDX_SIGNALS=0` (always off).

It is also always off in tests, in the live checks, under `IDX_FAKE_DRIVER=1`, on anything but macOS, and in an unpackaged development run unless `IDX_SIGNALS=1`.

The usage ledger and the time ledger (Settings > Data and privacy > Recorded activity) are separate: they stay on this Mac and have their own switch.
