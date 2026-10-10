# Subsystem E — Gemini CLI verification (2026-10-11)

Recovered verbatim from the subsystem-E planner (it could not write files). Builder observations are appended at the end.

## Planner summary

1. **Gemini login answer (verified live on 2026-10-11): Google AI Pro/Ultra login works in Antigravity `agy`, not in `gemini`.** Google's post says: "On June 18, 2026, Gemini CLI and Gemini Code Assist IDE extensions will stop serving requests for Google AI Pro and Ultra, as well as those using it free of charge". `gemini` keeps working only with paid Gemini API keys, Vertex or enterprise licences. Sources: https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/ and https://github.com/google-gemini/gemini-cli/discussions/27274. The geminicli.com auth page still has an old "Pro/Ultra use your Google account" line under a banner that says it was replaced.
2. **`agy` (not installed here).** It signs in with Google OAuth or an API key (https://antigravity.google/docs/cli/install/). It resumes with `agy --conversation <id>` or `agy -c`. It records each folder's latest conversation id in `~/.gemini/antigravity-cli/cache/last_conversations.json` (https://antigravity.google/docs/cli/commands/resume/).
3. **`gemini` 0.62.0 (installed).** I confirmed from `--help` and the installed source that `--session-id <uuid>` starts a session with an id we choose and `--resume <uuid>` reopens it by full id. Your `~/.gemini/settings.json` is already set to `gemini-api-key`.
4. **How the Gemini driver picks a CLI.** If the profile has `GEMINI_API_KEY`, it uses `gemini`. Otherwise it uses `agy` if installed. If neither works, it shows an error saying to install `agy` or add a key. Stored session ids carry a prefix (`agy:<uuid>` or `gemini:<uuid>`) so a resume always goes back to the same CLI.

## Verified external facts (2026-10-11)

| Fact | Evidence |
|---|---|
| Gemini CLI stopped serving Google AI Pro/Ultra + free users on 2026-06-18; remains for paid Gemini API keys, Vertex, Code Assist Standard/Enterprise | https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/ ; https://github.com/google-gemini/gemini-cli/discussions/27274 ; banner on https://geminicli.com/docs/get-started/authentication/ |
| Antigravity CLI binary `agy`; login = Google OAuth or Gemini API key; install `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | https://antigravity.google/docs/cli/install/ |
| `agy --conversation <id>` resumes by id; `agy -c` resumes latest; cache `~/.gemini/antigravity-cli/cache/last_conversations.json` = `{ "<abs cwd>": "<uuid>" }` | https://antigravity.google/docs/cli/commands/resume/ |
| Installed `gemini` = 0.62.0; flags `--session-id <uuid>`, `-r/--resume <latest\|index\|uuid>` (UUID lookup confirmed in bundle `SessionSelector.findSession`) | `gemini --version`, `gemini --help`, `bundle/chunk-3VMO3WD7.js` |
| gemini 0.62 TUI strings present in the bundle: `esc to cancel`, `Type your message`, `Waiting for user confirmation`, `Allow execution`, `Apply this change`, `Do you want to proceed` | grep of the installed bundle |
| Claude Code 2.1.295 has `--resume <id>`, `--remote-control [name]`, `--session-id <uuid>`; `~/.claude/sessions/<pid>.json` has `sessionId`, `cwd`, `startedAt` (ms), `pid` | `claude --help`, inspected a session file |
| `~/.gemini/settings.json` currently has `auth.selectedType = "gemini-api-key"` | local file |

