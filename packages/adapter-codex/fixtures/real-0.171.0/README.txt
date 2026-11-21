Real captures of codex-cli 0.171.0 (`codex app-server --listen stdio://`), 21 Nov 2026, driven by the app's own CodexDriver in a scratch git
repo, signed in with ChatGPT, Ask first. `>` = sent by the app, `<` = received. Account ids, e-mail addresses and the home folder are replaced.
- reply-resume-fork.jsonl: effort low; "Reply with the single word ok." (ok), a read and a write the model declined at Low effort (no tool),
  a count it declined in one line, then thread/resume (same id, "ok") and thread/fork (new id, "ok").
- ask-read-write-stop.jsonl: default effort; README.md read through a command, "Create a file hello.txt containing the word hi." arrived as
  item/commandExecution/requestApproval (a command, not a file change), allowed, the file held "hi"; then turn/interrupt mid-reply
  (turn/completed status interrupted).
Seen as well (not stored): at effort low the model twice refused to write ("this workspace is read-only") instead of asking; at medium and high
it asked and wrote. So the composer leaves Low out for Codex.
