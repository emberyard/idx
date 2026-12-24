/** Append-only. Index i upgrades user_version i -> i+1. Never edit a shipped entry. */
export const migrations: readonly string[] = [
  `
  CREATE TABLE profiles (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','gemini')),
    env TEXT NOT NULL DEFAULT '{}'
  );
  INSERT INTO profiles (id, label, provider, env) VALUES ('personal', 'Personal', 'claude', '{}');

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('repo','sandbox')),
    created_at INTEGER NOT NULL,
    last_opened_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','gemini','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','plan','auto')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    parts TEXT NOT NULL,
    ts INTEGER NOT NULL,
    checkpoint_id TEXT
  );
  CREATE INDEX messages_session_ts ON messages(session_id, ts);

  CREATE TABLE permissions (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    tool TEXT NOT NULL,
    input TEXT NOT NULL,
    suggestions TEXT,
    resolved_as TEXT CHECK (resolved_as IS NULL OR resolved_as IN ('allow','deny','always','cancelled')),
    ts INTEGER NOT NULL,
    meta TEXT
  );
  CREATE INDEX permissions_session ON permissions(session_id, resolved_as);

  CREATE TABLE windows (
    id TEXT PRIMARY KEY,
    bounds TEXT NOT NULL,
    project_ids TEXT NOT NULL,
    active_project_id TEXT,
    layout TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE attention (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('permission','question','done','error')),
    since INTEGER NOT NULL
  );
  `,
  // v2 (subsystem E): optional per-profile model alias; seed the Gemini profile (agy sign-in, or GEMINI_API_KEY in env).
  `
  ALTER TABLE profiles ADD COLUMN model TEXT;
  INSERT OR IGNORE INTO profiles (id, label, provider, env) VALUES ('gemini', 'Gemini', 'gemini', '{}');
  `,
  // v3 (IDX-9 quick chats): sandboxes still carrying a generated name get titled by their first prompt;
  // host-applied settings (sandbox cleanup) live in a key/value table.
  `
  ALTER TABLE projects ADD COLUMN auto_named INTEGER NOT NULL DEFAULT 0;
  UPDATE projects SET auto_named = 1 WHERE kind = 'sandbox' AND name GLOB 'sandbox-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]*';
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // v4 (IDX-12 permission modes): widen the permission_mode CHECK to every SDK mode. SQLite cannot alter a
  // CHECK, so the table is rebuilt (sqlite.org/lang_altertable.html "making other kinds of table schema
  // changes"; `migrate` runs it with foreign keys off and verifies them before commit). Values keep their meaning.
  `
  CREATE TABLE sessions_v4 (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','gemini','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','accept-edits','plan','auto','dont-ask','bypass')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO sessions_v4 (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode,
    last_error, created_at, updated_at, last_event_at, pinned, archived)
  SELECT id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode,
    last_error, created_at, updated_at, last_event_at, pinned, archived FROM sessions;
  DROP TABLE sessions;
  ALTER TABLE sessions_v4 RENAME TO sessions;
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);
  `,
  // v5 (IDX-34): profile env values move out of profiles.env into AES-256-GCM ciphertext. The rows are written by
  // the host once the desktop hands it the keychain-protected key (SQL cannot encrypt); `hint` is the masked copy the
  // wire already shows. `secret_meta.check` proves a later key is the same one before it is used.
  `
  CREATE TABLE secrets (
    id TEXT PRIMARY KEY,
    iv BLOB NOT NULL,
    tag BLOB NOT NULL,
    ciphertext BLOB NOT NULL,
    hint TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE secret_meta (key TEXT PRIMARY KEY, value BLOB NOT NULL);
  `,
  // v6 (IDX-7 detachable views): a window is a project window or a view window; popped-out views are rows keyed by
  // their target (UNIQUE: a view is never in two windows at once).
  `
  ALTER TABLE windows ADD COLUMN kind TEXT NOT NULL DEFAULT 'project' CHECK (kind IN ('project','view'));
  CREATE TABLE views (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('session','terminal','diff','file')),
    project_id TEXT NOT NULL,
    ref TEXT NOT NULL,
    target_key TEXT NOT NULL UNIQUE,
    window_id TEXT NOT NULL,
    home_window_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX views_window ON views(window_id);
  `,
  // v7 (IDX-62): a subagent's own steps name the Agent tool call they run under, so the transcript nests them.
  `
  ALTER TABLE messages ADD COLUMN parent_tool_use_id TEXT;
  `,
  // v8 (IDX-63): per-chat phone access (NULL = follow the default) and where the chat's Claude transcript stood when
  // IDX last wrote to it (JSON {lastModified, fileSize, leaf}); a moved leaf means a terminal added turns.
  `
  ALTER TABLE sessions ADD COLUMN phone_access INTEGER;
  ALTER TABLE sessions ADD COLUMN transcript_mark TEXT;
  `,
  // v9 (IDX-68 Accounts): a profile is an account with a kind and its own config (secret fields are secret-store refs,
  // like env). Every existing profile becomes its provider's "your setup" kind and keeps its extra env. A Gemini
  // profile's saved GEMINI_API_KEY becomes a metered "Gemini API key" account (the built-in one moves to its own row,
  // so `gemini` stays the zero-setup default); projects that already ran chats on that key keep using it without a
  // new confirm. Metered accounts need one confirm per project (account_consents).
  `
  ALTER TABLE profiles ADD COLUMN kind TEXT NOT NULL DEFAULT 'claude-default';
  ALTER TABLE profiles ADD COLUMN config TEXT NOT NULL DEFAULT '{}';
  UPDATE profiles SET kind = 'gemini-default' WHERE provider = 'gemini';
  CREATE TABLE account_consents (
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (profile_id, project_id)
  );
  INSERT INTO profiles (id, label, provider, env, model, kind, config)
    SELECT 'gemini-key', 'Gemini API key', 'gemini', '{}', model, 'gemini-api-key', json_object('apiKey', json(env -> '$.GEMINI_API_KEY'))
    FROM profiles WHERE id = 'gemini' AND (env -> '$.GEMINI_API_KEY') IS NOT NULL;
  UPDATE sessions SET profile_id = 'gemini-key' WHERE profile_id = 'gemini' AND EXISTS (SELECT 1 FROM profiles WHERE id = 'gemini-key');
  UPDATE profiles SET env = json_remove(env, '$.GEMINI_API_KEY') WHERE id = 'gemini';
  UPDATE profiles SET kind = 'gemini-api-key', config = json_object('apiKey', json(env -> '$.GEMINI_API_KEY')), env = json_remove(env, '$.GEMINI_API_KEY')
    WHERE provider = 'gemini' AND id NOT IN ('gemini', 'gemini-key') AND (env -> '$.GEMINI_API_KEY') IS NOT NULL;
  INSERT OR IGNORE INTO account_consents (profile_id, project_id, created_at)
    SELECT DISTINCT s.profile_id, s.project_id, CAST(strftime('%s', 'now') AS INTEGER) * 1000
    FROM sessions s JOIN profiles p ON p.id = s.profile_id WHERE p.kind = 'gemini-api-key';
  -- Profiles whose extra env carries a metered credential (ACCOUNTS.meteredEnv) count as metered from now on; projects
  -- that already ran chats on them keep working without a new confirm.
  INSERT OR IGNORE INTO account_consents (profile_id, project_id, created_at)
    SELECT DISTINCT s.profile_id, s.project_id, CAST(strftime('%s', 'now') AS INTEGER) * 1000
    FROM sessions s JOIN profiles p ON p.id = s.profile_id
    WHERE EXISTS (SELECT 1 FROM json_each(p.env) WHERE json_each.key IN ('ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN',
      'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_MANTLE',
      'AWS_BEARER_TOKEN_BEDROCK', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI'));
  `,
  // v10 (IDX-65): a browser tab can be popped out too. SQLite cannot widen a CHECK in place: rebuild the table.
  `
  CREATE TABLE views_v10 (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('session','terminal','diff','file','browser')),
    project_id TEXT NOT NULL,
    ref TEXT NOT NULL,
    target_key TEXT NOT NULL UNIQUE,
    window_id TEXT NOT NULL,
    home_window_id TEXT,
    created_at INTEGER NOT NULL
  );
  INSERT INTO views_v10 SELECT id, kind, project_id, ref, target_key, window_id, home_window_id, created_at FROM views;
  DROP TABLE views;
  ALTER TABLE views_v10 RENAME TO views;
  CREATE INDEX views_window ON views(window_id);
  `,
  // v11 (IDX-76): a chat's preview (its first user message, whitespace-collapsed and cut to LISTS.previewChars) so lists
  // can tell apart many chats with the same title. Written with the first prompt; older rows are backfilled on list.
  `
  ALTER TABLE sessions ADD COLUMN preview TEXT;
  `,
  // v12 (IDX-77): a chat handed to a terminal stays locked until Return to chat (JSON {terminalId?, since}; NULL = none).
  `
  ALTER TABLE sessions ADD COLUMN handoff TEXT;
  `,
  // v13 (IDX-108/110 sandbox = project): a sandbox is a full project whose folder IDX owns. `quick` = it is still listed
  // under Quick chats (one chat, never pinned); it shows under Projects once it has a second chat or is pinned (one-way).
  // Every pre-v13 sandbox with at most one chat is a quick chat; the TS startup sweep (normalizeSandboxes) turns quick
  // chats "saved as a project in place" (kind 'repo' inside the sandboxes folder) back into sandbox projects.
  `
  ALTER TABLE projects ADD COLUMN quick INTEGER NOT NULL DEFAULT 0;
  UPDATE projects SET quick = 1 WHERE kind = 'sandbox' AND pinned = 0
    AND (SELECT COUNT(*) FROM sessions s WHERE s.project_id = projects.id AND s.archived = 0 AND s.kind != 'shell') <= 1;
  `,
  // v14 (IDX-174): when and why something was archived ('you' | 'idle'), so the Archive page can say. NULL = before this.
  `
  ALTER TABLE projects ADD COLUMN archived_at INTEGER;
  ALTER TABLE projects ADD COLUMN archived_reason TEXT;
  ALTER TABLE sessions ADD COLUMN archived_at INTEGER;
  ALTER TABLE sessions ADD COLUMN archived_reason TEXT;
  `,
  // v15 (IDX-180): who set a chat's title (user | cli | auto-local; NULL = not yet classified by the startup sweep) and the
  // uncut text behind a shortened auto title. Additive: no title is rewritten here.
  `
  ALTER TABLE sessions ADD COLUMN title_source TEXT;
  ALTER TABLE sessions ADD COLUMN title_full TEXT;
  `,
  // v16 (IDX-191): sandbox clean-up is Never by default. Before this the default was 14 days. The default was never written
  // to this table (SettingsService.set stores only keys the person changed), so a stored 14 can only be a leftover from
  // changing the number and back. It is cleared once, so the person reads the new default (Never); any other number was an
  // explicit choice and stays. A person who really wants 14 days picks it again from the list (a later pick is kept).
  `
  DELETE FROM settings WHERE key = 'sandboxCleanupDays' AND value = '14';
  `,
  // v17 (IDX-199): a message typed while a turn runs is written here the moment it is accepted and removed the moment the agent
  // has read it, so a crash or quit can never lose it. 'queued' = waiting (held_by: 'cli' = inside the agent's own queue, 'host' =
  // IDX holds it because the agent cannot take a message mid-turn); 'returned' = it never arrived: handed back to the message box once.
  `
  CREATE TABLE outbox (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    images TEXT NOT NULL DEFAULT '[]',
    delivery TEXT NOT NULL,
    held_by TEXT NOT NULL CHECK (held_by IN ('cli','host')),
    state TEXT NOT NULL CHECK (state IN ('queued','returned')),
    reason TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX outbox_session ON outbox(session_id, created_at);
  `,
  // v18 (IDX-277): the folder of an added account is recorded, not only derived (path, who made it, when it was recorded, last Check),
  // and a removed account's folder is remembered on a quiet list so nothing left on disk is forgotten. Additive: no folder moves.
  `
  ALTER TABLE profiles ADD COLUMN folder TEXT;
  ALTER TABLE profiles ADD COLUMN folder_origin TEXT;
  ALTER TABLE profiles ADD COLUMN folder_created_at INTEGER;
  ALTER TABLE profiles ADD COLUMN last_checked_at INTEGER;
  CREATE TABLE retired_folders (
    path TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL,
    origin TEXT NOT NULL,
    removed_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  `,
  // v19 (ticket 279): how an added account uses the user's own setup (share | clean | selected) and, for 'selected', which items.
  // NULL = an account from before this: chat history only, until the user picks (nothing is linked or changed by the migration).
  `
  ALTER TABLE profiles ADD COLUMN sharing_mode TEXT;
  ALTER TABLE profiles ADD COLUMN sharing_items TEXT;
  `,
  // v20 (ticket 282): the user's own one-line note on an account ("work, 20x"). Never sent anywhere.
  `
  ALTER TABLE profiles ADD COLUMN note TEXT;
  `,
  // v21 (ticket 202): a Claude chat's effort / fast mode / output style, as JSON (NULL = the CLI's own defaults).
  `
  ALTER TABLE sessions ADD COLUMN chat_options TEXT;
  `,
  // v22 (IDX-422): a chat that was working or waiting when IDX restarted is marked (JSON {at, was: 'working' | 'waiting'}; NULL = not interrupted).
  `
  ALTER TABLE sessions ADD COLUMN restart_interrupt TEXT;
  `,
  // v23 (IDX-458 Grok): a profile's provider and a chat's kind may now be 'grok'. SQLite cannot widen a CHECK in place: rebuild
  // both tables (foreign keys are off while `migrate` runs this; it verifies them before commit). Every value keeps its meaning.
  `
  CREATE TABLE profiles_v23 (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','gemini','grok')),
    env TEXT NOT NULL DEFAULT '{}',
    model TEXT, kind TEXT NOT NULL DEFAULT 'claude-default', config TEXT NOT NULL DEFAULT '{}', folder TEXT, folder_origin TEXT,
    folder_created_at INTEGER, last_checked_at INTEGER, sharing_mode TEXT, sharing_items TEXT, note TEXT
  );
  INSERT INTO profiles_v23 (id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note)
  SELECT id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note FROM profiles;
  DROP TABLE profiles;
  ALTER TABLE profiles_v23 RENAME TO profiles;

  CREATE TABLE sessions_v23 (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','gemini','grok','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','accept-edits','plan','auto','dont-ask','bypass')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    phone_access INTEGER, transcript_mark TEXT, preview TEXT, handoff TEXT, archived_at INTEGER, archived_reason TEXT,
    title_source TEXT, title_full TEXT, chat_options TEXT, restart_interrupt TEXT
  );
  INSERT INTO sessions_v23 (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt)
  SELECT id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt FROM sessions;
  DROP TABLE sessions;
  ALTER TABLE sessions_v23 RENAME TO sessions;
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);
  `,
  // v24 (IDX-459 Cursor adapter): a profile's provider and a chat's kind may now be 'cursor' (after Grok's v23). SQLite cannot widen a CHECK in place: rebuild
  // both tables (foreign keys are off while `migrate` runs this; it verifies them before commit). Every value keeps its meaning.
  `
  CREATE TABLE profiles_v24 (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','gemini','grok','cursor')),
    env TEXT NOT NULL DEFAULT '{}',
    model TEXT, kind TEXT NOT NULL DEFAULT 'claude-default', config TEXT NOT NULL DEFAULT '{}', folder TEXT, folder_origin TEXT,
    folder_created_at INTEGER, last_checked_at INTEGER, sharing_mode TEXT, sharing_items TEXT, note TEXT
  );
  INSERT INTO profiles_v24 (id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note)
  SELECT id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note FROM profiles;
  DROP TABLE profiles;
  ALTER TABLE profiles_v24 RENAME TO profiles;

  CREATE TABLE sessions_v24 (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','gemini','grok','cursor','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','accept-edits','plan','auto','dont-ask','bypass')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    phone_access INTEGER, transcript_mark TEXT, preview TEXT, handoff TEXT, archived_at INTEGER, archived_reason TEXT,
    title_source TEXT, title_full TEXT, chat_options TEXT, restart_interrupt TEXT
  );
  INSERT INTO sessions_v24 (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt)
  SELECT id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt FROM sessions;
  DROP TABLE sessions;
  ALTER TABLE sessions_v24 RENAME TO sessions;
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);
  `,
  // v25 (IDX-496 usage ledger): one append-only row per turn and per feature event. Counts, ids and names only; no content.
  // No foreign keys: a row outlives the chat and project it names (deleting a chat must not delete its usage). Ids are stable
  // (`turn:<message id>` for a turn) so a re-read or a later sync never double-counts. NULL = the CLI did not report it
  // (never 0). `kind` + `feature_id` carry the open / switch / terminal / search events frecency and the usage timeline will read.
  // The backfill copies the usage already stored on past messages; cache splits, pool and ticket were never kept, so they stay NULL.
  `
  CREATE TABLE usage_events (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'turn',
    feature_id TEXT,
    ts INTEGER NOT NULL,
    day TEXT NOT NULL,
    cli TEXT,
    origin TEXT NOT NULL DEFAULT 'chat',
    model TEXT,
    requested_model TEXT,
    account_id TEXT,
    pool TEXT,
    metered INTEGER,
    in_total INTEGER,
    cache_read INTEGER,
    cache_write INTEGER,
    out INTEGER,
    reasoning INTEGER,
    calls INTEGER,
    cost_usd REAL,
    cost_source TEXT NOT NULL DEFAULT 'none',
    fast INTEGER,
    effort TEXT,
    duration_ms INTEGER,
    session_id TEXT,
    project_id TEXT,
    ticket_key TEXT
  ) WITHOUT ROWID;
  CREATE INDEX usage_events_day ON usage_events(day, kind, cli, pool);
  CREATE INDEX usage_events_feature ON usage_events(feature_id, ts) WHERE feature_id IS NOT NULL;
  CREATE INDEX usage_events_ticket ON usage_events(ticket_key) WHERE ticket_key IS NOT NULL;

  INSERT OR IGNORE INTO usage_events (id, kind, ts, day, cli, origin, model, requested_model, account_id, in_total, out, calls, cost_usd, cost_source, fast, effort, duration_ms, session_id, project_id)
  SELECT 'turn:' || m.id, 'turn', m.ts, strftime('%Y-%m-%d', m.ts / 1000, 'unixepoch', 'localtime'), s.kind, 'chat',
    json_extract(j.value, '$.model'), json_extract(j.value, '$.requestedModel'), json_extract(j.value, '$.profileId'),
    json_extract(j.value, '$.inputTokens'), json_extract(j.value, '$.outputTokens'), json_extract(j.value, '$.calls'),
    CASE WHEN json_extract(j.value, '$.costUsd') > 0 THEN json_extract(j.value, '$.costUsd') END,
    CASE WHEN json_extract(j.value, '$.costUsd') > 0 THEN 'cli' ELSE 'none' END,
    json_extract(j.value, '$.fastMode'), json_extract(j.value, '$.effort'), json_extract(j.value, '$.durationMs'), m.session_id, s.project_id
  FROM (SELECT id, session_id, parts, ts FROM messages WHERE json_valid(parts)) m
  JOIN sessions s ON s.id = m.session_id AND s.kind != 'shell', json_each(m.parts) j
  WHERE json_extract(j.value, '$.type') = 'usage';

  CREATE VIEW usage_daily AS
  SELECT day, cli, pool, account_id, model, fast,
    COUNT(*) AS turns,
    SUM(in_total) AS in_total, SUM(cache_read) AS cache_read, SUM(cache_write) AS cache_write, SUM(out) AS out, SUM(reasoning) AS reasoning,
    SUM(CASE WHEN cost_source = 'cli' THEN cost_usd END) AS cost_cli,
    SUM(CASE WHEN cost_source = 'estimated' THEN cost_usd END) AS cost_estimated,
    SUM(cost_source = 'none') AS unpriced_turns
  FROM usage_events WHERE kind = 'turn'
  GROUP BY day, cli, pool, account_id, model, fast;
  `,
  // v26 (IDX-412, audit S6): the safety prefs move from the renderer's localStorage into the host database, so clearing site data
  // cannot wipe a Trust level or a Bypass confirmation and every window reads one answer. Additive: one new table, nothing
  // existing is touched. No foreign keys (a project id may outlive its project row; a stale row is harmless and a missing one
  // only means "ask again"). `kind` is one of: trust (subject = project id, value = level), bypassConfirmed (subject = project id),
  // alwaysBypass / alwaysBypassIntroduced ('1' | '0'), defaultMode (a permission mode id), imported (the one-time localStorage import is done).
  `
  CREATE TABLE safety_prefs (
    kind TEXT NOT NULL CHECK (kind IN ('trust', 'bypassConfirmed', 'alwaysBypass', 'alwaysBypassIntroduced', 'defaultMode', 'imported')),
    subject TEXT NOT NULL DEFAULT '',
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (kind, subject)
  ) WITHOUT ROWID;
  `,
  // v27 (IDX-655, Rahul 27 Oct: "we never delete chats"): deleting an archived project keeps its chats. The project row stays as a
  // tombstone (`deleted_at`, hidden from every list; it keeps the folder path so a restored chat resumes where it ran), and each of
  // its chats stays archived with the project's name recorded (`origin_project_name`) so the Archive says where it came from.
  // Additive: two nullable columns, nothing existing is touched.
  `
  ALTER TABLE projects ADD COLUMN deleted_at INTEGER;
  ALTER TABLE sessions ADD COLUMN origin_project_name TEXT;
  `,
  // v28 (IDX-653): when a chat last had real activity: a message you sent or a reply with text (never a status change, a click, a read or a
  // tool step). The sidebar's Activity order reads it, so a chat moves only when something was said in it. Additive; backfilled from the newest
  // stored user / assistant message with text, else the chat's creation time.
  `
  ALTER TABLE sessions ADD COLUMN last_activity_at INTEGER;
  UPDATE sessions SET last_activity_at = COALESCE(
    (SELECT MAX(m.ts) FROM messages m WHERE m.session_id = sessions.id AND m.role IN ('user', 'assistant') AND m.parts LIKE '%"type":"text"%'),
    created_at);
  `,
  // v29 (IDX-698): snoozed chats. One row per chat: `wake_at` is the time it comes back (ms), NULL = "Until it replies" (comes back when its turn
  // ends). Additive: one new table, nothing existing is touched. No foreign keys (a row of a chat that is gone is harmless; the host drops it
  // when the chat is archived and ignores it on wake).
  `
  CREATE TABLE chat_snoozes (
    session_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    wake_at INTEGER,
    since INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX chat_snoozes_due ON chat_snoozes(wake_at) WHERE wake_at IS NOT NULL;
  `,
  // v30 (IDX-700): search over everything said in any chat. SQLite FTS5 in this database (never leaves the Mac): `chat_fts` holds the text of
  // user and assistant messages (not tool output, not sub-agent rows), `chat_fts_map` maps a message id to its index row so an update or a
  // delete finds it without a scan. Triggers on `messages` keep both current for every write path (insert, upsert-update, delete, cascade);
  // they do nothing while `search_state.enabled` is 0. The migration creates structure only: past messages are filled by the host in the
  // background, in chunks (`search_state.cursor` / `backfilled`), so a big database never makes the first start slow. Additive.
  `
  CREATE TABLE search_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 1,
    backfilled INTEGER NOT NULL DEFAULT 0,
    cursor INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO search_state (id) VALUES (1);

  CREATE VIRTUAL TABLE chat_fts USING fts5(
    text, message_id UNINDEXED, session_id UNINDEXED, role UNINDEXED, ts UNINDEXED,
    tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
  );
  CREATE TABLE chat_fts_map (message_id TEXT PRIMARY KEY, doc INTEGER NOT NULL) WITHOUT ROWID;

  CREATE TRIGGER chat_fts_ai AFTER INSERT ON messages
  WHEN (SELECT enabled FROM search_state WHERE id = 1) = 1 AND NEW.role IN ('user', 'assistant') AND NEW.parent_tool_use_id IS NULL
  BEGIN
    INSERT INTO chat_fts (text, message_id, session_id, role, ts)
      SELECT t, NEW.id, NEW.session_id, NEW.role, NEW.ts FROM (SELECT CASE WHEN json_valid(NEW.parts) THEN (SELECT group_concat(j.value ->> '$.text', char(10)) FROM json_each(NEW.parts) j WHERE j.value ->> '$.type' = 'text') END AS t) WHERE t IS NOT NULL AND t <> '';
    INSERT OR REPLACE INTO chat_fts_map (message_id, doc) SELECT message_id, rowid FROM chat_fts WHERE rowid = last_insert_rowid() AND message_id = NEW.id;
  END;

  CREATE TRIGGER chat_fts_au AFTER UPDATE OF parts, role, parent_tool_use_id ON messages
  WHEN (SELECT enabled FROM search_state WHERE id = 1) = 1
  BEGIN
    DELETE FROM chat_fts WHERE rowid IN (SELECT doc FROM chat_fts_map WHERE message_id = OLD.id);
    DELETE FROM chat_fts_map WHERE message_id = OLD.id;
    INSERT INTO chat_fts (text, message_id, session_id, role, ts)
      SELECT t, NEW.id, NEW.session_id, NEW.role, NEW.ts FROM (SELECT CASE WHEN json_valid(NEW.parts) THEN (SELECT group_concat(j.value ->> '$.text', char(10)) FROM json_each(NEW.parts) j WHERE j.value ->> '$.type' = 'text') END AS t)
      WHERE NEW.role IN ('user', 'assistant') AND NEW.parent_tool_use_id IS NULL AND t IS NOT NULL AND t <> '';
    INSERT OR REPLACE INTO chat_fts_map (message_id, doc) SELECT message_id, rowid FROM chat_fts WHERE rowid = last_insert_rowid() AND message_id = NEW.id;
  END;

  CREATE TRIGGER chat_fts_ad AFTER DELETE ON messages
  WHEN (SELECT enabled FROM search_state WHERE id = 1) = 1
  BEGIN
    DELETE FROM chat_fts WHERE rowid IN (SELECT doc FROM chat_fts_map WHERE message_id = OLD.id);
    DELETE FROM chat_fts_map WHERE message_id = OLD.id;
  END;
  `,
  // v31 (IDX-706): the "what is this" card cache. Facts read from files and git (JSON), keyed by project; no foreign key (a card is only a cache and is dropped with its project).
  `
  CREATE TABLE project_cards (
    project_id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    facts TEXT NOT NULL,
    computed_at INTEGER NOT NULL
  );
  `,
  // v32 (IDX-702): rule-derived chat labels (ticket, branch, areas, PR, files/lines changed) cached on the chat as JSON. Additive: one nullable column.
  // NULL = not read yet or nothing found; the host rewrites it only when a fact changed, and a failed read leaves it as it was.
  `
  ALTER TABLE sessions ADD COLUMN labels TEXT;
  `,
  // v33 (IDX-732): the time ledger. One row per span of your focus, an agent working, a wait on you, review time, or a gap IDX could not
  // measure (idle / locked / asleep / closed / off), so a hole is a row with a reason, never zero. Ids and times only, no content; no foreign
  // keys (a span outlives the chat and project it names, like `usage_events`). `end_ts` NULL = still open; `hb_ts` is its last heartbeat, so a
  // crash closes it there on the next start (`closed_by_restart` = 1). `time_state` holds the host's own heartbeat (start of an "IDX closed" gap).
  // Additive: two new tables, nothing existing is touched.
  `
  CREATE TABLE time_spans (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('focus', 'agent', 'wait', 'review', 'gap')),
    start_ts INTEGER NOT NULL,
    end_ts INTEGER,
    hb_ts INTEGER,
    day TEXT NOT NULL,
    project_id TEXT,
    session_id TEXT,
    cli TEXT,
    ticket_key TEXT,
    window_id TEXT,
    basis TEXT NOT NULL DEFAULT 'exact' CHECK (basis IN ('exact', 'output', 'derived')),
    cause TEXT,
    end_cause TEXT,
    closed_by_restart INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID;
  CREATE INDEX time_spans_start ON time_spans(start_ts);
  CREATE INDEX time_spans_session ON time_spans(session_id) WHERE session_id IS NOT NULL;
  CREATE INDEX time_spans_open ON time_spans(kind) WHERE end_ts IS NULL;
  CREATE TABLE time_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    heartbeat_ts INTEGER
  );
  INSERT INTO time_state (id, heartbeat_ts) VALUES (1, NULL);
  `,
  // v34 (IDX-732 P5): history the Diagnostics cards keep across restarts. `job_history` = one row per background job IDX saw start (ids, kind, times, outcome;
  // never the command text); `release_events` = versions this Mac ran and each update step (found / downloaded / restart asked / failed). Additive: two new tables.
  `
  CREATE TABLE job_history (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    project_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('sdk', 'detached')),
    task_type TEXT,
    start_ts INTEGER NOT NULL,
    end_ts INTEGER,
    outcome TEXT,
    stuck TEXT,
    closed_by_restart INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID;
  CREATE INDEX job_history_start ON job_history(start_ts);
  CREATE TABLE release_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('started', 'installed', 'found', 'ready', 'restart', 'failed')),
    version TEXT NOT NULL,
    from_version TEXT,
    detail TEXT
  );
  CREATE INDEX release_events_ts ON release_events(ts);
  `,
  // v35 (IDX-739): a message sent while the agent worked and then received by it carries `delivered = 1` (the chat's "Delivered" chip survives a
  // reload). Additive: one nullable column; NULL = not a mid-run message (or not known).
  `
  ALTER TABLE messages ADD COLUMN delivered INTEGER;
  `,
  // v36 (IDX-725): Found folders (Labs). `found_folders` caches what the last pass saw (path, kind, the worktree's main repo, the card facts as JSON, the CLIs that touched it
  // and a cheap signature of the folder so an unchanged one is not read again). `found_ignores` holds the folders (or whole parents) the person chose to hide.
  // Additive: two new tables, nothing existing is touched; a pass never writes anywhere else.
  `
  CREATE TABLE found_folders (
    path TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('repo', 'worktree', 'folder')),
    main_path TEXT,
    branch TEXT,
    facts TEXT,
    sig TEXT,
    clis TEXT NOT NULL DEFAULT '[]',
    read_at INTEGER,
    seen_at INTEGER NOT NULL
  );
  CREATE TABLE found_ignores (
    path TEXT PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('folder', 'parent')),
    created_at INTEGER NOT NULL
  );
  `,
  // v37 (IDX-460): the chat memory record ("What IDX knows"). One row per line: what it says, its source (a message, tool call, approval
  // or label, with the message to jump to) and when that was written. `key` makes a rebuild idempotent (one row per fact per chat).
  // `origin` observed / user / edited: an edited or deleted (`deleted` = 1, a tombstone) line is never rewritten or brought back by IDX.
  // Additive: one new table. No foreign key (rows of a chat that is gone are harmless and are read only through a live chat).
  `
  CREATE TABLE context_entries (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    key TEXT NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    detail TEXT,
    source_kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    source_message_id TEXT,
    source_role TEXT,
    source_ts INTEGER NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('observed','user','edited')),
    pinned INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0,
    written_at INTEGER NOT NULL,
    UNIQUE (session_id, key)
  );
  CREATE INDEX context_entries_project ON context_entries(project_id, deleted);
  `,
  // v38 (IDX-460 A3): Fork to another CLI. One row per fork: the new chat and the chat it was handed off from. Additive: one new table.
  // No foreign keys (a link to a chat that is gone is skipped when read).
  `
  CREATE TABLE chat_forks (
    child_id TEXT PRIMARY KEY,
    parent_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX chat_forks_parent ON chat_forks(parent_id);
  `,
  // v39 (IDX-747 P1): usage readings. One row per window per report (a chat's rate_limit_event, the SDK usage call), with where it came from
  // and whether the provider said it (`measured`) or IDX worked it out (`estimated`). `percent` NULL = the report carried none (never 0).
  // Additive: one new table. No foreign key (a removed account's rows are harmless and are pruned by age).
  `
  CREATE TABLE usage_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    window_id TEXT NOT NULL,
    percent REAL,
    resets_at INTEGER,
    source TEXT NOT NULL,
    basis TEXT NOT NULL CHECK (basis IN ('measured','estimated')),
    measured_at INTEGER NOT NULL
  );
  CREATE INDEX usage_samples_account ON usage_samples(account_id, window_id, measured_at);
  CREATE INDEX usage_samples_time ON usage_samples(measured_at);
  `,
  // v40 (IDX-597): Try it N ways. One row per run and one per lane (a lane is an ordinary chat plus, in code mode, its git worktree and
  // branch). Additive: two new tables. No foreign keys (a lane whose chat is gone is skipped when read). Renumbered from v39 so it stays after usage_samples.
  `
  CREATE TABLE compare_runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('code','research')),
    task TEXT NOT NULL,
    base_sha TEXT,
    test_command TEXT,
    kept_lane INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX compare_runs_project ON compare_runs(project_id, created_at);
  CREATE TABLE compare_lanes (
    run_id TEXT NOT NULL,
    n INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    worktree TEXT,
    branch TEXT,
    port INTEGER,
    state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','kept','discarded','archived')),
    test_state TEXT NOT NULL DEFAULT 'none',
    test_exit INTEGER,
    test_tail TEXT NOT NULL DEFAULT '',
    test_ms INTEGER,
    install_error TEXT,
    PRIMARY KEY (run_id, n)
  ) WITHOUT ROWID;
  CREATE INDEX compare_lanes_session ON compare_lanes(session_id);
  `,
  // v41 (IDX-522): the lessons ledger. One row per lesson; never deleted (status active / disputed / superseded / false). `evidence` is a JSON
  // array of {kind,label,ref}. `by_id` = the newer lesson that disputes or replaces this one. Additive: one new table, no foreign keys (a
  // chat or project that is gone leaves the lesson readable). An older build ignores the table. Renumbered from v39 so it stays after compare tables.
  `
  CREATE TABLE lessons (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    symptom TEXT NOT NULL,
    fix TEXT NOT NULL,
    project_id TEXT,
    cli TEXT,
    status TEXT NOT NULL CHECK (status IN ('active','disputed','superseded','false')),
    evidence TEXT NOT NULL DEFAULT '[]',
    session_id TEXT,
    by_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX lessons_project ON lessons(project_id, created_at);
  CREATE INDEX lessons_status ON lessons(status, created_at);
  `,
  // v42 (IDX-729): Orchestration (Labs). One row per delegated child: the main chat it belongs to, the task, the CLI / account it was asked to run on,
  // its place in the queue (no chat yet while queued) and, once it ended, the stored result as JSON. Additive: one new table, no foreign keys
  // (a link to a chat that is gone is skipped when read). An older build ignores the table. Renumbered from v39 so it stays after lessons.
  `
  CREATE TABLE orch_children (
    child_id TEXT PRIMARY KEY,
    main_id TEXT NOT NULL,
    session_id TEXT,
    task TEXT NOT NULL,
    cli TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    model TEXT,
    note TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER,
    stopped INTEGER NOT NULL DEFAULT 0,
    result_json TEXT
  ) WITHOUT ROWID;
  CREATE INDEX orch_children_main ON orch_children(main_id, created_at);
  CREATE INDEX orch_children_session ON orch_children(session_id);
  `,
  // v43 (IDX-539): frecency (Labs ▸ Frecency, ships Off). One row per thing opened (kind: project / chat / file / url; key: its id, path or
  // page address without query). `score` was true at `last_ts` and halves every FRECENCY.halfLifeDays; `hits` is the plain count. No foreign
  // keys (a row outlives the chat it names; a missing one is skipped when read). Additive: one new table, an older build ignores it.
  // Renumbered from v42 so it stays after orch_children.
  `
  CREATE TABLE frecency (
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    score REAL NOT NULL,
    hits INTEGER NOT NULL,
    first_ts INTEGER NOT NULL,
    last_ts INTEGER NOT NULL,
    PRIMARY KEY (kind, key)
  ) WITHOUT ROWID;
  CREATE INDEX frecency_kind_last ON frecency(kind, last_ts);
  `,
  // v44 (IDX-516): comments left on pages of the Browser panel (Labs > Annotate). Additive: one new table, no foreign keys (a comment outlives its project's row until the project is removed by the host).
  // Renumbered from v43 so it stays after frecency.
  `
  CREATE TABLE page_annotations (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    page_key TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('ask','comment','change')),
    note TEXT NOT NULL,
    target TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open','resolved')),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  ) WITHOUT ROWID;
  CREATE INDEX page_annotations_page ON page_annotations(project_id, page_key, created_at);
  `,
  // v45 (IDX-566): background jobs that survive a restart. One row per detached job IDX watches: its process id, command,
  // folder, start, owning chat, the process start time read from ps (to tell the same process from a reused pid) and, once finished, how and the last
  // output. Additive: one new table, no foreign keys (a row outlives its chat until pruned). An older build ignores it.
  `
  CREATE TABLE background_jobs (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    pid INTEGER NOT NULL,
    command TEXT NOT NULL,
    cwd TEXT,
    log_path TEXT,
    started_at INTEGER NOT NULL,
    proc_started_at INTEGER,
    status TEXT NOT NULL CHECK (status IN ('running','ended','stopped')),
    ended_at INTEGER,
    end_reason TEXT,
    last_output TEXT
  ) WITHOUT ROWID;
  CREATE INDEX background_jobs_status ON background_jobs(status, started_at);
  CREATE INDEX background_jobs_session ON background_jobs(session_id);
  `,
  // v46 (ticket 757): context snapshots, two per chat (current and previous). JSON is a ContextSnapshot. Additive: an older build ignores the table.
  `
  CREATE TABLE context_snapshots (
    session_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (session_id, seq)
  ) WITHOUT ROWID;
  `,
  // v47 (IDX-522): tags on a lesson, a JSON array of short words searched like the title. Additive: one defaulted column; an older build ignores it.
  `
  ALTER TABLE lessons ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
  `,
  // v48 (ticket 625): a copy per chat. One row per chat that got a worktree; `removed_at` set when the copy is removed (the branch stays; undo clears it within 10 minutes).
  // The project's one setup command, and the paths a setup command already ran in. Additive: an older build ignores the tables.
  // Renumbered from v47 after IDX-522 took that number on main.
  `
  CREATE TABLE chat_copies (
    session_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    path TEXT NOT NULL,
    branch TEXT NOT NULL,
    removed_at INTEGER
  );
  CREATE TABLE project_setup (
    project_id TEXT PRIMARY KEY,
    command TEXT NOT NULL
  );
  CREATE TABLE worktree_setup_ran (
    path TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    ok INTEGER NOT NULL
  );
  `,  // v49 (IDX-566): the process group of a detached job, read from ps when it was recorded. Stop signals the whole group only when it equals the pid.
  // Additive: one nullable column; an older build ignores it.
  `
  ALTER TABLE background_jobs ADD COLUMN pgid INTEGER;
  `,
  // v50 (IDX-969 Kimi Code): a profile's provider and a chat's kind may now be 'kimi' (after Cursor's v24). SQLite cannot widen a CHECK in place:
  // rebuild both tables with the columns they have now (sessions gained origin_project_name, last_activity_at and labels since v24). Every value keeps its meaning.
  `
  CREATE TABLE profiles_v50 (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','gemini','grok','cursor','kimi')),
    env TEXT NOT NULL DEFAULT '{}',
    model TEXT, kind TEXT NOT NULL DEFAULT 'claude-default', config TEXT NOT NULL DEFAULT '{}', folder TEXT, folder_origin TEXT,
    folder_created_at INTEGER, last_checked_at INTEGER, sharing_mode TEXT, sharing_items TEXT, note TEXT
  );
  INSERT INTO profiles_v50 (id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note)
  SELECT id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note FROM profiles;
  DROP TABLE profiles;
  ALTER TABLE profiles_v50 RENAME TO profiles;

  CREATE TABLE sessions_v50 (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','gemini','grok','cursor','kimi','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','accept-edits','plan','auto','dont-ask','bypass')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    phone_access INTEGER, transcript_mark TEXT, preview TEXT, handoff TEXT, archived_at INTEGER, archived_reason TEXT,
    title_source TEXT, title_full TEXT, chat_options TEXT, restart_interrupt TEXT, origin_project_name TEXT, last_activity_at INTEGER, labels TEXT
  );
  INSERT INTO sessions_v50 (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt,
    origin_project_name, last_activity_at, labels)
  SELECT id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt,
    origin_project_name, last_activity_at, labels FROM sessions;
  DROP TABLE sessions;
  ALTER TABLE sessions_v50 RENAME TO sessions;
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);
  `,
  // v51 (IDX-970 OpenCode): a profile's provider and a chat's kind may now be 'opencode' (after Cursor's v24). SQLite cannot widen a CHECK in place:
  // rebuild both tables with the columns they have now (sessions gained origin_project_name, last_activity_at and labels since v24). Every value keeps its meaning.
  `
  CREATE TABLE profiles_v51 (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','gemini','grok','cursor','kimi','opencode')),
    env TEXT NOT NULL DEFAULT '{}',
    model TEXT, kind TEXT NOT NULL DEFAULT 'claude-default', config TEXT NOT NULL DEFAULT '{}', folder TEXT, folder_origin TEXT,
    folder_created_at INTEGER, last_checked_at INTEGER, sharing_mode TEXT, sharing_items TEXT, note TEXT
  );
  INSERT INTO profiles_v51 (id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note)
  SELECT id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note FROM profiles;
  DROP TABLE profiles;
  ALTER TABLE profiles_v51 RENAME TO profiles;

  CREATE TABLE sessions_v51 (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','gemini','grok','cursor','kimi','opencode','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','accept-edits','plan','auto','dont-ask','bypass')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    phone_access INTEGER, transcript_mark TEXT, preview TEXT, handoff TEXT, archived_at INTEGER, archived_reason TEXT,
    title_source TEXT, title_full TEXT, chat_options TEXT, restart_interrupt TEXT, origin_project_name TEXT, last_activity_at INTEGER, labels TEXT
  );
  INSERT INTO sessions_v51 (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt,
    origin_project_name, last_activity_at, labels)
  SELECT id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt,
    origin_project_name, last_activity_at, labels FROM sessions;
  DROP TABLE sessions;
  ALTER TABLE sessions_v51 RENAME TO sessions;
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);
  `,
  // v52 (IDX-971 DeepSeek Harness): a profile's provider and a chat's kind may now be 'dsh' (after Cursor's v24). Same rebuild as v24 (foreign keys are off
  // while `migrate` runs this); every value keeps its meaning and every column added since v24 is carried over.
  `
  CREATE TABLE profiles_v52 (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','gemini','grok','cursor','kimi','opencode','dsh')),
    env TEXT NOT NULL DEFAULT '{}',
    model TEXT, kind TEXT NOT NULL DEFAULT 'claude-default', config TEXT NOT NULL DEFAULT '{}', folder TEXT, folder_origin TEXT,
    folder_created_at INTEGER, last_checked_at INTEGER, sharing_mode TEXT, sharing_items TEXT, note TEXT
  );
  INSERT INTO profiles_v52 (id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note)
  SELECT id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note FROM profiles;
  DROP TABLE profiles;
  ALTER TABLE profiles_v52 RENAME TO profiles;

  CREATE TABLE sessions_v52 (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','gemini','grok','cursor','kimi','opencode','dsh','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','accept-edits','plan','auto','dont-ask','bypass')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    phone_access INTEGER, transcript_mark TEXT, preview TEXT, handoff TEXT, archived_at INTEGER, archived_reason TEXT,
    title_source TEXT, title_full TEXT, chat_options TEXT, restart_interrupt TEXT, origin_project_name TEXT, last_activity_at INTEGER, labels TEXT
  );
  INSERT INTO sessions_v52 (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt, origin_project_name, last_activity_at, labels)
  SELECT id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt, origin_project_name, last_activity_at, labels FROM sessions;
  DROP TABLE sessions;
  ALTER TABLE sessions_v52 RENAME TO sessions;
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);
  `,
  // v53 (IDX-1132): smart title, description, tags and a short history, as one JSON object. Null until a chat is summarised.
  `
  ALTER TABLE sessions ADD COLUMN smart TEXT;
  `,
  // v54 (IDX-1166, wave 5 lane B): the owner's review of a chat, kept by the host so it survives a reload and shows in every window and on the phone.
  // review_marks = "accepted" files and hunks (hunk_hash '' = the whole file), review_comments = line comments (drafts until sent), review_notes = the
  // one-paragraph note put in front of the owner's next message after a revert (files_json = its entries, so two reverts merge and an undo removes its own).
  // All three go with the chat (ON DELETE CASCADE); they are kept while it is archived.
  `
  CREATE TABLE review_marks (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    hunk_hash TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL,
    PRIMARY KEY (session_id, path, hunk_hash)
  );
  CREATE TABLE review_comments (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('old','new')),
    line INTEGER NOT NULL,
    end_line INTEGER NOT NULL,
    line_text TEXT NOT NULL DEFAULT '[]',
    text TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('draft','sent','resolved')),
    message_id TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX review_comments_session ON review_comments(session_id, at);
  CREATE INDEX review_comments_message ON review_comments(message_id);
  CREATE TABLE review_notes (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    files_json TEXT NOT NULL DEFAULT '[]',
    at INTEGER NOT NULL
  );
  `,
  // v55 (IDX-1166, wave 5 lane C): what shipping a chat has done and the guard on its agent. One row per chat, made on the first commit, push, pull request or hold.
  // commits_json = the shas this chat committed (newest last): "Undo commit" is only for the newest of them while it is not pushed. pushed_at = the last push IDX made.
  // fix_sends = failures sent to the agent for pr_number (back to 0 for a new PR or when its checks pass), ship_hold = the agent's own push and PR writes are held (also in Bypass)
  // until the owner pushes from IDX or turns it off, fix_sent_at = when the last fix was sent. last_checks_json = the PR and checks as last polled. Goes with the chat.
  `
  CREATE TABLE ship_state (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    branch TEXT,
    last_sha TEXT,
    commits_json TEXT NOT NULL DEFAULT '[]',
    pushed_at INTEGER,
    pr_number INTEGER,
    pr_url TEXT,
    base TEXT,
    fix_sends INTEGER NOT NULL DEFAULT 0,
    fix_sent_at INTEGER,
    ship_hold INTEGER NOT NULL DEFAULT 0,
    last_checks_json TEXT,
    notified_sha TEXT
  );
  `,
  // v56 (IDX-1167 Codex): a profile's provider and a chat's kind may now be 'codex' (after DeepSeek Harness's v52). Same rebuild as v52 (foreign keys are off
  // while `migrate` runs this); every value keeps its meaning and every column added since v52 (`smart`) is carried over.
  `
  CREATE TABLE profiles_v56 (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','codex','gemini','grok','cursor','kimi','opencode','dsh')),
    env TEXT NOT NULL DEFAULT '{}',
    model TEXT, kind TEXT NOT NULL DEFAULT 'claude-default', config TEXT NOT NULL DEFAULT '{}', folder TEXT, folder_origin TEXT,
    folder_created_at INTEGER, last_checked_at INTEGER, sharing_mode TEXT, sharing_items TEXT, note TEXT
  );
  INSERT INTO profiles_v56 (id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note)
  SELECT id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note FROM profiles;
  DROP TABLE profiles;
  ALTER TABLE profiles_v56 RENAME TO profiles;

  CREATE TABLE sessions_v56 (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','codex','gemini','grok','cursor','kimi','opencode','dsh','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','accept-edits','plan','auto','dont-ask','bypass')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    phone_access INTEGER, transcript_mark TEXT, preview TEXT, handoff TEXT, archived_at INTEGER, archived_reason TEXT,
    title_source TEXT, title_full TEXT, chat_options TEXT, restart_interrupt TEXT, origin_project_name TEXT, last_activity_at INTEGER, labels TEXT, smart TEXT
  );
  INSERT INTO sessions_v56 (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt, origin_project_name, last_activity_at, labels, smart)
  SELECT id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt, origin_project_name, last_activity_at, labels, smart FROM sessions;
  DROP TABLE sessions;
  ALTER TABLE sessions_v56 RENAME TO sessions;
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);
  `,
  // v57 (IDX-1271): every agent call to the app (the audit Settings shows), and memory items the app owns (agents suggest, the person keeps).
  `
  CREATE TABLE mcp_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    tool TEXT NOT NULL,
    grp TEXT NOT NULL,
    caller TEXT,
    verified INTEGER NOT NULL DEFAULT 0,
    outcome TEXT NOT NULL,
    ms INTEGER NOT NULL DEFAULT 0,
    target TEXT,
    count INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX mcp_audit_at ON mcp_audit(at DESC);
  CREATE TABLE memory_items (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('user','project')),
    project_id TEXT,
    text TEXT NOT NULL,
    why TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending','kept','dismissed')),
    caller TEXT,
    cli TEXT,
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    expires_at INTEGER
  );
  CREATE INDEX memory_items_state ON memory_items(state, created_at DESC);
  `,
  // v58 (IDX-897): continue at the limit reset, kept across a restart. One row per chat: the reset time, the account and agent it waits for,
  // the line it will send, and its state (waiting / sent / stopped with a reason). Additive: one new table, nothing existing is touched. No
  // foreign keys (a row of a chat that is gone is harmless; the host drops it when the chat is archived and skips it when due).
  `
  CREATE TABLE limit_resumes (
    session_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    reset_at INTEGER NOT NULL,
    text TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting','sent','stopped')),
    source TEXT NOT NULL CHECK (source IN ('auto','you')),
    tries INTEGER NOT NULL DEFAULT 0,
    reason TEXT,
    since INTEGER NOT NULL,
    sent_at INTEGER
  ) WITHOUT ROWID;
  CREATE INDEX limit_resumes_due ON limit_resumes(reset_at) WHERE state = 'waiting';
  `,
  // v59 (IDX-1113): the update centre's agent updates. One row per step IDX took on an agent (`updated` with both versions, or `failed` with the plain reason).
  // Additive: one new table, nothing existing is touched. Local only; the command's own output is never kept.
  `
  CREATE TABLE agent_updates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    agent TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('updated', 'failed')),
    from_version TEXT,
    to_version TEXT,
    detail TEXT
  );
  CREATE INDEX agent_updates_ts ON agent_updates(ts);
  `,
  // v60 and v61 are written so that running either twice changes nothing (IF NOT EXISTS): a Nightly build of 21 Nov 2026 shipped the
  // schedules tables as v60 before the outputs table took that number, so some files reached v60 with the schedules tables
  // and without chat_outputs. v63 below brings both histories to the same tables.
  // v60: a copy of each report, picture, page or document a chat wrote. No foreign keys: the copy stays when the chat
  // or its working tree is removed. `source_path` is the file the chat wrote; `copy_path` is the copy in the app data folder.
  `
  CREATE TABLE IF NOT EXISTS chat_outputs (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    chat_title TEXT NOT NULL DEFAULT '',
    source_path TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    copy_path TEXT NOT NULL,
    excerpt TEXT,
    source_mtime REAL,
    created_at INTEGER NOT NULL,
    UNIQUE (session_id, source_path)
  );
  CREATE INDEX IF NOT EXISTS chat_outputs_project ON chat_outputs(project_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS chat_outputs_session ON chat_outputs(session_id);
  `,
  // v61: schedules the host starts while it is open. One row per schedule, one row per run. Additive: two new tables, no foreign keys
  // (a chat that is gone is skipped when read). An older build ignores the tables.
  `
  CREATE TABLE IF NOT EXISTS work_schedules (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    prompt TEXT NOT NULL,
    kind TEXT NOT NULL,
    profile_id TEXT,
    permission_mode TEXT NOT NULL,
    allow_without_asking INTEGER NOT NULL DEFAULT 0,
    cadence_json TEXT NOT NULL,
    where_chat TEXT NOT NULL CHECK (where_chat IN ('new','same')),
    session_id TEXT,
    skip_if_running INTEGER NOT NULL DEFAULT 1,
    stop_after_min INTEGER,
    pause_near_limit INTEGER NOT NULL DEFAULT 1,
    catch_up INTEGER NOT NULL DEFAULT 1,
    shape TEXT NOT NULL CHECK (shape IN ('one','try','lead')),
    try_count INTEGER,
    worker_count INTEGER,
    paused INTEGER NOT NULL DEFAULT 0,
    pause_reason TEXT,
    paused_by TEXT CHECK (paused_by IS NULL OR paused_by IN ('you','limit')),
    next_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS work_schedule_runs (
    id TEXT PRIMARY KEY,
    schedule_id TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    state TEXT NOT NULL,
    reason TEXT,
    session_ids TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX IF NOT EXISTS work_schedule_runs_sched ON work_schedule_runs(schedule_id, started_at DESC);
  `,
  // v62: a profile's provider and a chat's kind may now be 'acp'. Same rebuild as v56 (foreign keys are off while migrate runs).
  // acp_agents holds an agent added by command: the command, its arguments, its environment, and the mark shown in the picker.
  `
  CREATE TABLE profiles_v62 (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('claude','codex','gemini','grok','cursor','kimi','opencode','dsh','acp')),
    env TEXT NOT NULL DEFAULT '{}',
    model TEXT, kind TEXT NOT NULL DEFAULT 'claude-default', config TEXT NOT NULL DEFAULT '{}', folder TEXT, folder_origin TEXT,
    folder_created_at INTEGER, last_checked_at INTEGER, sharing_mode TEXT, sharing_items TEXT, note TEXT
  );
  INSERT INTO profiles_v62 (id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note)
  SELECT id, label, provider, env, model, kind, config, folder, folder_origin, folder_created_at, last_checked_at, sharing_mode, sharing_items, note FROM profiles;
  DROP TABLE profiles;
  ALTER TABLE profiles_v62 RENAME TO profiles;

  CREATE TABLE sessions_v62 (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('claude','codex','gemini','grok','cursor','kimi','opencode','dsh','acp','shell')),
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('idle','working','needs_you','done','error')),
    provider_session_id TEXT,
    model TEXT,
    permission_mode TEXT CHECK (permission_mode IS NULL OR permission_mode IN ('ask','accept-edits','plan','auto','dont-ask','bypass')),
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_event_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    phone_access INTEGER, transcript_mark TEXT, preview TEXT, handoff TEXT, archived_at INTEGER, archived_reason TEXT,
    title_source TEXT, title_full TEXT, chat_options TEXT, restart_interrupt TEXT, origin_project_name TEXT, last_activity_at INTEGER, labels TEXT, smart TEXT
  );
  INSERT INTO sessions_v62 (id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt, origin_project_name, last_activity_at, labels, smart)
  SELECT id, project_id, profile_id, kind, title, status, provider_session_id, model, permission_mode, last_error, created_at, updated_at,
    last_event_at, pinned, archived, phone_access, transcript_mark, preview, handoff, archived_at, archived_reason, title_source, title_full, chat_options, restart_interrupt, origin_project_name, last_activity_at, labels, smart FROM sessions;
  DROP TABLE sessions;
  ALTER TABLE sessions_v62 RENAME TO sessions;
  CREATE INDEX sessions_project ON sessions(project_id, last_event_at DESC);
  CREATE INDEX sessions_recent ON sessions(kind, archived, last_event_at DESC);

  CREATE TABLE acp_agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    alt_command TEXT,
    args_json TEXT NOT NULL DEFAULT '[]',
    env_json TEXT NOT NULL DEFAULT '{}',
    mark TEXT NOT NULL,
    catalog_id TEXT,
    home_env TEXT,
    version TEXT,
    note TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  // v63: repair for the number collision described at v60. Creates whichever of the outputs and schedules tables a file is missing;
  // a file that already has them is unchanged.
  `
  CREATE TABLE IF NOT EXISTS chat_outputs (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    chat_title TEXT NOT NULL DEFAULT '',
    source_path TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    copy_path TEXT NOT NULL,
    excerpt TEXT,
    source_mtime REAL,
    created_at INTEGER NOT NULL,
    UNIQUE (session_id, source_path)
  );
  CREATE INDEX IF NOT EXISTS chat_outputs_project ON chat_outputs(project_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS chat_outputs_session ON chat_outputs(session_id);
  CREATE TABLE IF NOT EXISTS work_schedules (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    prompt TEXT NOT NULL,
    kind TEXT NOT NULL,
    profile_id TEXT,
    permission_mode TEXT NOT NULL,
    allow_without_asking INTEGER NOT NULL DEFAULT 0,
    cadence_json TEXT NOT NULL,
    where_chat TEXT NOT NULL CHECK (where_chat IN ('new','same')),
    session_id TEXT,
    skip_if_running INTEGER NOT NULL DEFAULT 1,
    stop_after_min INTEGER,
    pause_near_limit INTEGER NOT NULL DEFAULT 1,
    catch_up INTEGER NOT NULL DEFAULT 1,
    shape TEXT NOT NULL CHECK (shape IN ('one','try','lead')),
    try_count INTEGER,
    worker_count INTEGER,
    paused INTEGER NOT NULL DEFAULT 0,
    pause_reason TEXT,
    paused_by TEXT CHECK (paused_by IS NULL OR paused_by IN ('you','limit')),
    next_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS work_schedule_runs (
    id TEXT PRIMARY KEY,
    schedule_id TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    state TEXT NOT NULL,
    reason TEXT,
    session_ids TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX IF NOT EXISTS work_schedule_runs_sched ON work_schedule_runs(schedule_id, started_at DESC);
  `,
  // Ticket 1526 (whole-Mac Activity): one row per saved chat FILE the agents wrote outside the app, and one row per file, day and model. Ids,
  // folders, counts and times only: never message text or a title. NULL = the agent's own store does not record it (never 0). A new table;
  // an older build ignores it (the pre-migration backup still covers a rollback).
  `
  CREATE TABLE IF NOT EXISTS mac_files (
    path TEXT PRIMARY KEY,
    key TEXT NOT NULL,
    cli TEXT NOT NULL,
    native_id TEXT NOT NULL,
    folder TEXT,
    first_ts INTEGER,
    last_ts INTEGER NOT NULL,
    agent INTEGER NOT NULL DEFAULT 0,
    held INTEGER NOT NULL DEFAULT 0,
    mtime REAL NOT NULL,
    size INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS mac_files_key ON mac_files(key);
  CREATE INDEX IF NOT EXISTS mac_files_cli ON mac_files(cli, last_ts);
  CREATE TABLE IF NOT EXISTS mac_days (
    path TEXT NOT NULL,
    day TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    turns INTEGER,
    replies INTEGER,
    in_total INTEGER,
    cache_read INTEGER,
    cache_write INTEGER,
    out INTEGER,
    reasoning INTEGER,
    PRIMARY KEY (path, day, model)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS mac_days_day ON mac_days(day);
  `,
  // IDX-1587 (work list): threads of work kept outside any chat's memory, the chats linked to them, and the short feed of updates
  // (an item needed the person, ended in error or was closed). No foreign keys on purpose: deleting a chat or a project never blocks, and
  // a link to a chat that is gone is tolerated (shown as missing). Additive only: an older build ignores the tables.
  `
  CREATE TABLE IF NOT EXISTS work_items (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    title TEXT NOT NULL,
    closed INTEGER NOT NULL DEFAULT 0,
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high','normal','low')),
    priority_by TEXT NOT NULL DEFAULT 'person' CHECK (priority_by IN ('person','master')),
    ticket TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER,
    created_by TEXT NOT NULL DEFAULT 'person' CHECK (created_by IN ('person','master'))
  );
  CREATE INDEX IF NOT EXISTS work_items_project ON work_items(project_id, closed);
  CREATE TABLE IF NOT EXISTS work_item_chats (
    work_item_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','helper')),
    added_at INTEGER NOT NULL,
    PRIMARY KEY (work_item_id, session_id)
  ) WITHOUT ROWID;
  CREATE UNIQUE INDEX IF NOT EXISTS work_item_chats_owner ON work_item_chats(work_item_id) WHERE role = 'owner';
  CREATE INDEX IF NOT EXISTS work_item_chats_session ON work_item_chats(session_id);
  CREATE TABLE IF NOT EXISTS work_updates (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('needs_you','failed','done')),
    at INTEGER NOT NULL,
    project_id TEXT,
    session_id TEXT,
    title TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS work_updates_at ON work_updates(at);
  `,
  // IDX-1587 (master chat): the one master chat of a project. The link is a row of its own (no column on `sessions`, so no table rebuild and an
  // older build simply ignores the table). No foreign keys: a deleted chat or project never blocks; a link to a chat that is gone reads as none.
  `
  CREATE TABLE IF NOT EXISTS master_chats (
    project_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );
  `,  // IDX-1587 (master chat, finish): a thread name on a work item (`grp`), the item a worker was asked to join (its own small table: the 0.1.86 tables keep every column; read when its
  // chat starts, which may be later than the ask), and a fifth update kind `review` (an owner chat finished its turn; it does not close the item).
  // SQLite cannot change a CHECK, so the update feed (a short, capped list) is copied into a table that allows the new kind. Additive otherwise.
  `
  ALTER TABLE work_items ADD COLUMN grp TEXT;
  CREATE TABLE IF NOT EXISTS orch_child_items (
    child_id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL
  ) WITHOUT ROWID;
  CREATE TABLE work_updates_v2 (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('needs_you','failed','review','done')),
    at INTEGER NOT NULL,
    project_id TEXT,
    session_id TEXT,
    title TEXT NOT NULL
  );
  INSERT INTO work_updates_v2 (id, item_id, kind, at, project_id, session_id, title) SELECT id, item_id, kind, at, project_id, session_id, title FROM work_updates;
  DROP TABLE work_updates;
  ALTER TABLE work_updates_v2 RENAME TO work_updates;
  CREATE INDEX IF NOT EXISTS work_updates_at ON work_updates(at);
  `,
  // IDX-1519 (cost repair): the figures a ledger row's cost was first stored with, kept beside the corrected ones (a table of its own: no column is added to
  // a shipped table, which the upgrade guard forbids), and one row per chat whose stored costs
  // the one-time repair (`apps/host/src/usage/cost-repair.ts`) has rewritten. The rewrite itself runs after start in short chunks, never in this
  // migration (a large database must not hold the host's start); this step only adds the tables it writes to, so the backup before a pending
  // migration is taken first. A chat with no row is still read through the corrected view. Additive only: an older build ignores both.
  `
  CREATE TABLE IF NOT EXISTS cost_repair_events (
    event_id TEXT PRIMARY KEY,
    cost_usd_first REAL
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS cost_repair (
    session_id TEXT PRIMARY KEY,
    done_at INTEGER NOT NULL,
    replies INTEGER NOT NULL,
    changed INTEGER NOT NULL,
    rule INTEGER NOT NULL
  ) WITHOUT ROWID;
  `,
  // IDX-1587 (rename): the person's own name for a coordinator chat (CEO or Team Lead), beside its link (null = the default name). Additive: an older
  // build ignores the column. The default titles the app wrote before the rename ("Master", "Master · <project>", "Master · all projects") are
  // rewritten to the new role words, but only where the title is still exactly such a default (a name the person typed is never touched).
  `
  ALTER TABLE master_chats ADD COLUMN name TEXT;
  UPDATE sessions SET title = 'CEO' WHERE id IN (SELECT session_id FROM master_chats WHERE project_id = '*') AND title = 'Master · all projects';
  UPDATE sessions SET title = 'Team Lead' || substr(title, 7) WHERE id IN (SELECT session_id FROM master_chats WHERE project_id != '*') AND (title = 'Master' OR title LIKE 'Master · %');
  `,
  // IDX-1595 (lasting usage record): one row per model reply (`usage_messages`, tokens by kind, model as reported, list-price estimate, where it came from, helper or
  // main thread, a stable dedupe key), where the background reader has got to in each agent's chat file (`usage_file_cursor`, keyed by a hash of the path: no paths
  // are stored), the checksum list of the append-only archive of those files (`usage_archive`), and one row per limit window at every reset (`usage_resets`).
  // Four new tables, no column added to a shipped table (the upgrade guard forbids it), no foreign keys: deleting a chat or project keeps its usage. The rows
  // are filled after start in short slices (`apps/host/src/usage/file-scan.ts`), never in this migration, so a large database does not hold the host's start.
  `
  CREATE TABLE IF NOT EXISTS usage_messages (
    id INTEGER PRIMARY KEY,
    dedupe_key TEXT NOT NULL UNIQUE,
    ts INTEGER NOT NULL,
    day TEXT NOT NULL,
    agent TEXT NOT NULL,
    account_id TEXT,
    plan TEXT,
    model TEXT,
    in_tokens INTEGER,
    out_tokens INTEGER,
    cache_write_tokens INTEGER,
    cache_write_1h_tokens INTEGER,
    cache_read_tokens INTEGER,
    source TEXT NOT NULL CHECK (source IN ('app','file')),
    chat_id TEXT,
    outside_key TEXT,
    project_id TEXT,
    work_item_id TEXT,
    role TEXT NOT NULL DEFAULT 'main' CHECK (role IN ('main','helper')),
    helper_id TEXT,
    includes_helpers INTEGER NOT NULL DEFAULT 0,
    est_micros INTEGER,
    price_version TEXT,
    price_flag TEXT,
    first_seen_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS usage_messages_ts ON usage_messages(ts);
  CREATE INDEX IF NOT EXISTS usage_messages_agent_ts ON usage_messages(agent, ts);
  CREATE INDEX IF NOT EXISTS usage_messages_chat ON usage_messages(chat_id) WHERE chat_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS usage_messages_source ON usage_messages(source, first_seen_at);
  CREATE TABLE IF NOT EXISTS usage_file_cursor (
    file_key TEXT PRIMARY KEY,
    agent TEXT NOT NULL,
    ino INTEGER,
    size INTEGER NOT NULL,
    mtime_ms REAL NOT NULL,
    read_offset INTEGER NOT NULL,
    head_sum TEXT,
    lines_too_long INTEGER NOT NULL DEFAULT 0,
    seen_at INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS usage_archive (
    source_key TEXT NOT NULL,
    version INTEGER NOT NULL,
    agent TEXT NOT NULL,
    rel_name TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    first_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (source_key, version)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS usage_resets (
    account_id TEXT NOT NULL,
    window_id TEXT NOT NULL,
    reset_at INTEGER NOT NULL,
    window_start INTEGER,
    last_percent REAL,
    last_read_at INTEGER,
    readings INTEGER NOT NULL,
    at_least INTEGER NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('live','backfill')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, window_id, reset_at)
  ) WITHOUT ROWID;
  `,
  // IDX-1591 / IDX-1608 (coordinator memory): the asks list (what the person asked a CEO or Team Lead, whether it was handed over or answered), the decisions note
  // (short lines, per project or for all projects) and one row per fresh start of a coordinator chat (the brief is handed with the next message, then marked delivered).
  // Three new tables, no column added to a shipped table, no foreign keys: a deleted chat or project never blocks, and an older build simply ignores them.
  `
  CREATE TABLE IF NOT EXISTS asks (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    project_id TEXT,
    message_id TEXT,
    text TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open','handed','answered','dropped')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_asked_at INTEGER NOT NULL,
    repeat_count INTEGER NOT NULL DEFAULT 1,
    item_id TEXT,
    handed_chat_id TEXT,
    answered_chat_id TEXT,
    answered_message_id TEXT
  );
  CREATE INDEX IF NOT EXISTS asks_by_session ON asks(session_id, state, created_at);
  CREATE TABLE IF NOT EXISTS decision_notes (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    text TEXT NOT NULL,
    who TEXT NOT NULL CHECK (who IN ('person_said','inferred')),
    message_id TEXT,
    session_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS decision_notes_by_scope ON decision_notes(scope, created_at);
  CREATE TABLE IF NOT EXISTS master_fresh (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('share','idle','manual')),
    created_at INTEGER NOT NULL,
    notice_id TEXT NOT NULL,
    delivered_at INTEGER,
    delivered_message_id TEXT
  );
  CREATE INDEX IF NOT EXISTS master_fresh_by_session ON master_fresh(session_id, created_at);
  `,
  // IDX-1622 (usage rollup): two small tables kept in step with `usage_messages` by triggers (per chat x agent x account x model x project x work item, and per day x agent x
  // account x model x project), so the Activity page's Lifetime question reads thousands of rows, not every reply. Three new tables and four triggers on the ledger; no column
  // added to a shipped table. An empty ledger starts complete; one that holds replies starts at 0 and is filled after start in short chunks (`usage-rollup.ts`), and Lifetime
  // reads the replies directly until then. A build that does not know the tables still reads and writes `usage_messages`; a rolled-back install uses the backup taken before this step.
  `
  CREATE TABLE IF NOT EXISTS usage_rollup_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    upto INTEGER NOT NULL,
    built_at INTEGER
  );
  INSERT OR IGNORE INTO usage_rollup_state (id, upto, built_at) VALUES (1, CASE WHEN EXISTS (SELECT 1 FROM usage_messages) THEN 0 ELSE 9007199254740991 END, NULL);
  CREATE TABLE IF NOT EXISTS usage_rollup_chat (
    chat_key TEXT NOT NULL,
    agent TEXT NOT NULL,
    account_id TEXT NOT NULL,
    model TEXT NOT NULL,
    project_id TEXT NOT NULL,
    work_item_id TEXT NOT NULL,
    app INTEGER NOT NULL,
    replies INTEGER NOT NULL,
    tracked INTEGER NOT NULL,
    n_in INTEGER NOT NULL, s_in INTEGER NOT NULL,
    n_out INTEGER NOT NULL, s_out INTEGER NOT NULL,
    n_cw INTEGER NOT NULL, s_cw INTEGER NOT NULL,
    n_cr INTEGER NOT NULL, s_cr INTEGER NOT NULL,
    n_est INTEGER NOT NULL, s_est INTEGER NOT NULL,
    unpriced INTEGER NOT NULL,
    last_ts INTEGER NOT NULL,
    PRIMARY KEY (chat_key, agent, account_id, model, project_id, work_item_id)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS usage_rollup_day (
    day TEXT NOT NULL,
    agent TEXT NOT NULL,
    app INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    model TEXT NOT NULL,
    project_id TEXT NOT NULL,
    replies INTEGER NOT NULL,
    n_out INTEGER NOT NULL, s_out INTEGER NOT NULL,
    n_est INTEGER NOT NULL, s_est INTEGER NOT NULL,
    PRIMARY KEY (day, agent, app, account_id, model, project_id)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS usage_rollup_ai AFTER INSERT ON usage_messages WHEN NEW.id <= (SELECT upto FROM usage_rollup_state) BEGIN
  INSERT INTO usage_rollup_chat (chat_key, agent, account_id, model, project_id, work_item_id, app, replies, tracked, n_in, s_in, n_out, s_out, n_cw, s_cw, n_cr, s_cr, n_est, s_est, unpriced, last_ts) VALUES (COALESCE(NEW.chat_id, CASE WHEN NEW.outside_key IS NULL THEN NULL ELSE 'outside:' || NEW.outside_key END, ''), NEW.agent, COALESCE(NEW.account_id, ''), COALESCE(NEW.model, ''), COALESCE(NEW.project_id, ''), COALESCE(NEW.work_item_id, ''), (CASE WHEN NEW.chat_id IS NULL THEN 0 ELSE 1 END), 1, (CASE WHEN NEW.in_tokens IS NOT NULL OR NEW.out_tokens IS NOT NULL OR NEW.cache_write_tokens IS NOT NULL OR NEW.cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END), (CASE WHEN NEW.in_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.in_tokens, 0), (CASE WHEN NEW.out_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.out_tokens, 0), (CASE WHEN NEW.cache_write_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.cache_write_tokens, 0), (CASE WHEN NEW.cache_read_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.cache_read_tokens, 0), (CASE WHEN NEW.est_micros IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.est_micros, 0), (CASE WHEN NEW.est_micros IS NULL THEN 1 ELSE 0 END), NEW.ts) ON CONFLICT(chat_key, agent, account_id, model, project_id, work_item_id) DO UPDATE SET replies = replies + excluded.replies, tracked = tracked + excluded.tracked, n_in = n_in + excluded.n_in, s_in = s_in + excluded.s_in, n_out = n_out + excluded.n_out, s_out = s_out + excluded.s_out, n_cw = n_cw + excluded.n_cw, s_cw = s_cw + excluded.s_cw, n_cr = n_cr + excluded.n_cr, s_cr = s_cr + excluded.s_cr, n_est = n_est + excluded.n_est, s_est = s_est + excluded.s_est, unpriced = unpriced + excluded.unpriced, last_ts = MAX(last_ts, excluded.last_ts);
  INSERT INTO usage_rollup_day (day, agent, app, account_id, model, project_id, replies, n_out, s_out, n_est, s_est) VALUES (NEW.day, NEW.agent, (CASE WHEN NEW.chat_id IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.account_id, ''), COALESCE(NEW.model, ''), COALESCE(NEW.project_id, ''), 1, (CASE WHEN NEW.out_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.out_tokens, 0), (CASE WHEN NEW.est_micros IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.est_micros, 0)) ON CONFLICT(day, agent, app, account_id, model, project_id) DO UPDATE SET replies = replies + excluded.replies, n_out = n_out + excluded.n_out, s_out = s_out + excluded.s_out, n_est = n_est + excluded.n_est, s_est = s_est + excluded.s_est;
  END;
  CREATE TRIGGER IF NOT EXISTS usage_rollup_ad AFTER DELETE ON usage_messages WHEN OLD.id <= (SELECT upto FROM usage_rollup_state) BEGIN
  UPDATE usage_rollup_chat SET replies = replies - 1, tracked = tracked - (CASE WHEN OLD.in_tokens IS NOT NULL OR OLD.out_tokens IS NOT NULL OR OLD.cache_write_tokens IS NOT NULL OR OLD.cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END), n_in = n_in - (CASE WHEN OLD.in_tokens IS NULL THEN 0 ELSE 1 END), s_in = s_in - COALESCE(OLD.in_tokens, 0), n_out = n_out - (CASE WHEN OLD.out_tokens IS NULL THEN 0 ELSE 1 END), s_out = s_out - COALESCE(OLD.out_tokens, 0), n_cw = n_cw - (CASE WHEN OLD.cache_write_tokens IS NULL THEN 0 ELSE 1 END), s_cw = s_cw - COALESCE(OLD.cache_write_tokens, 0), n_cr = n_cr - (CASE WHEN OLD.cache_read_tokens IS NULL THEN 0 ELSE 1 END), s_cr = s_cr - COALESCE(OLD.cache_read_tokens, 0), n_est = n_est - (CASE WHEN OLD.est_micros IS NULL THEN 0 ELSE 1 END), s_est = s_est - COALESCE(OLD.est_micros, 0), unpriced = unpriced - (CASE WHEN OLD.est_micros IS NULL THEN 1 ELSE 0 END) WHERE chat_key = COALESCE(OLD.chat_id, CASE WHEN OLD.outside_key IS NULL THEN NULL ELSE 'outside:' || OLD.outside_key END, '') AND agent = OLD.agent AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND work_item_id = COALESCE(OLD.work_item_id, '');
  DELETE FROM usage_rollup_chat WHERE chat_key = COALESCE(OLD.chat_id, CASE WHEN OLD.outside_key IS NULL THEN NULL ELSE 'outside:' || OLD.outside_key END, '') AND agent = OLD.agent AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND work_item_id = COALESCE(OLD.work_item_id, '') AND replies <= 0;
  UPDATE usage_rollup_chat SET last_ts = COALESCE((SELECT MAX(ts) FROM usage_messages WHERE chat_id = OLD.chat_id AND agent = OLD.agent AND COALESCE(account_id, '') = COALESCE(OLD.account_id, '') AND COALESCE(model, '') = COALESCE(OLD.model, '') AND COALESCE(project_id, '') = COALESCE(OLD.project_id, '') AND COALESCE(work_item_id, '') = COALESCE(OLD.work_item_id, '')), last_ts) WHERE OLD.chat_id IS NOT NULL AND chat_key = COALESCE(OLD.chat_id, CASE WHEN OLD.outside_key IS NULL THEN NULL ELSE 'outside:' || OLD.outside_key END, '') AND agent = OLD.agent AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND work_item_id = COALESCE(OLD.work_item_id, '') AND last_ts = OLD.ts;
  UPDATE usage_rollup_day SET replies = replies - 1, n_out = n_out - (CASE WHEN OLD.out_tokens IS NULL THEN 0 ELSE 1 END), s_out = s_out - COALESCE(OLD.out_tokens, 0), n_est = n_est - (CASE WHEN OLD.est_micros IS NULL THEN 0 ELSE 1 END), s_est = s_est - COALESCE(OLD.est_micros, 0) WHERE day = OLD.day AND agent = OLD.agent AND app = (CASE WHEN OLD.chat_id IS NULL THEN 0 ELSE 1 END) AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '');
  DELETE FROM usage_rollup_day WHERE day = OLD.day AND agent = OLD.agent AND app = (CASE WHEN OLD.chat_id IS NULL THEN 0 ELSE 1 END) AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND replies <= 0;
  END;
  CREATE TRIGGER IF NOT EXISTS usage_rollup_au_same AFTER UPDATE ON usage_messages WHEN OLD.id <= (SELECT upto FROM usage_rollup_state) AND OLD.agent IS NEW.agent AND OLD.account_id IS NEW.account_id AND OLD.model IS NEW.model AND OLD.project_id IS NEW.project_id AND OLD.chat_id IS NEW.chat_id AND OLD.outside_key IS NEW.outside_key AND OLD.work_item_id IS NEW.work_item_id AND OLD.day IS NEW.day AND OLD.ts IS NEW.ts BEGIN
  UPDATE usage_rollup_chat SET tracked = tracked + ((CASE WHEN NEW.in_tokens IS NOT NULL OR NEW.out_tokens IS NOT NULL OR NEW.cache_write_tokens IS NOT NULL OR NEW.cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END) - (CASE WHEN OLD.in_tokens IS NOT NULL OR OLD.out_tokens IS NOT NULL OR OLD.cache_write_tokens IS NOT NULL OR OLD.cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END)), n_in = n_in + ((CASE WHEN NEW.in_tokens IS NULL THEN 0 ELSE 1 END) - (CASE WHEN OLD.in_tokens IS NULL THEN 0 ELSE 1 END)), s_in = s_in + (COALESCE(NEW.in_tokens, 0) - COALESCE(OLD.in_tokens, 0)), n_out = n_out + ((CASE WHEN NEW.out_tokens IS NULL THEN 0 ELSE 1 END) - (CASE WHEN OLD.out_tokens IS NULL THEN 0 ELSE 1 END)), s_out = s_out + (COALESCE(NEW.out_tokens, 0) - COALESCE(OLD.out_tokens, 0)), n_cw = n_cw + ((CASE WHEN NEW.cache_write_tokens IS NULL THEN 0 ELSE 1 END) - (CASE WHEN OLD.cache_write_tokens IS NULL THEN 0 ELSE 1 END)), s_cw = s_cw + (COALESCE(NEW.cache_write_tokens, 0) - COALESCE(OLD.cache_write_tokens, 0)), n_cr = n_cr + ((CASE WHEN NEW.cache_read_tokens IS NULL THEN 0 ELSE 1 END) - (CASE WHEN OLD.cache_read_tokens IS NULL THEN 0 ELSE 1 END)), s_cr = s_cr + (COALESCE(NEW.cache_read_tokens, 0) - COALESCE(OLD.cache_read_tokens, 0)), n_est = n_est + ((CASE WHEN NEW.est_micros IS NULL THEN 0 ELSE 1 END) - (CASE WHEN OLD.est_micros IS NULL THEN 0 ELSE 1 END)), s_est = s_est + (COALESCE(NEW.est_micros, 0) - COALESCE(OLD.est_micros, 0)), unpriced = unpriced + ((CASE WHEN NEW.est_micros IS NULL THEN 1 ELSE 0 END) - (CASE WHEN OLD.est_micros IS NULL THEN 1 ELSE 0 END)) WHERE chat_key = COALESCE(OLD.chat_id, CASE WHEN OLD.outside_key IS NULL THEN NULL ELSE 'outside:' || OLD.outside_key END, '') AND agent = OLD.agent AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND work_item_id = COALESCE(OLD.work_item_id, '');
  UPDATE usage_rollup_day SET n_out = n_out + ((CASE WHEN NEW.out_tokens IS NULL THEN 0 ELSE 1 END) - (CASE WHEN OLD.out_tokens IS NULL THEN 0 ELSE 1 END)), s_out = s_out + (COALESCE(NEW.out_tokens, 0) - COALESCE(OLD.out_tokens, 0)), n_est = n_est + ((CASE WHEN NEW.est_micros IS NULL THEN 0 ELSE 1 END) - (CASE WHEN OLD.est_micros IS NULL THEN 0 ELSE 1 END)), s_est = s_est + (COALESCE(NEW.est_micros, 0) - COALESCE(OLD.est_micros, 0)) WHERE day = OLD.day AND agent = OLD.agent AND app = (CASE WHEN OLD.chat_id IS NULL THEN 0 ELSE 1 END) AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '');
  END;
  CREATE TRIGGER IF NOT EXISTS usage_rollup_au_move AFTER UPDATE ON usage_messages WHEN OLD.id <= (SELECT upto FROM usage_rollup_state) AND NOT (OLD.agent IS NEW.agent AND OLD.account_id IS NEW.account_id AND OLD.model IS NEW.model AND OLD.project_id IS NEW.project_id AND OLD.chat_id IS NEW.chat_id AND OLD.outside_key IS NEW.outside_key AND OLD.work_item_id IS NEW.work_item_id AND OLD.day IS NEW.day AND OLD.ts IS NEW.ts) BEGIN
  UPDATE usage_rollup_chat SET replies = replies - 1, tracked = tracked - (CASE WHEN OLD.in_tokens IS NOT NULL OR OLD.out_tokens IS NOT NULL OR OLD.cache_write_tokens IS NOT NULL OR OLD.cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END), n_in = n_in - (CASE WHEN OLD.in_tokens IS NULL THEN 0 ELSE 1 END), s_in = s_in - COALESCE(OLD.in_tokens, 0), n_out = n_out - (CASE WHEN OLD.out_tokens IS NULL THEN 0 ELSE 1 END), s_out = s_out - COALESCE(OLD.out_tokens, 0), n_cw = n_cw - (CASE WHEN OLD.cache_write_tokens IS NULL THEN 0 ELSE 1 END), s_cw = s_cw - COALESCE(OLD.cache_write_tokens, 0), n_cr = n_cr - (CASE WHEN OLD.cache_read_tokens IS NULL THEN 0 ELSE 1 END), s_cr = s_cr - COALESCE(OLD.cache_read_tokens, 0), n_est = n_est - (CASE WHEN OLD.est_micros IS NULL THEN 0 ELSE 1 END), s_est = s_est - COALESCE(OLD.est_micros, 0), unpriced = unpriced - (CASE WHEN OLD.est_micros IS NULL THEN 1 ELSE 0 END) WHERE chat_key = COALESCE(OLD.chat_id, CASE WHEN OLD.outside_key IS NULL THEN NULL ELSE 'outside:' || OLD.outside_key END, '') AND agent = OLD.agent AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND work_item_id = COALESCE(OLD.work_item_id, '');
  DELETE FROM usage_rollup_chat WHERE chat_key = COALESCE(OLD.chat_id, CASE WHEN OLD.outside_key IS NULL THEN NULL ELSE 'outside:' || OLD.outside_key END, '') AND agent = OLD.agent AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND work_item_id = COALESCE(OLD.work_item_id, '') AND replies <= 0;
  UPDATE usage_rollup_chat SET last_ts = COALESCE((SELECT MAX(ts) FROM usage_messages WHERE chat_id = OLD.chat_id AND agent = OLD.agent AND COALESCE(account_id, '') = COALESCE(OLD.account_id, '') AND COALESCE(model, '') = COALESCE(OLD.model, '') AND COALESCE(project_id, '') = COALESCE(OLD.project_id, '') AND COALESCE(work_item_id, '') = COALESCE(OLD.work_item_id, '')), last_ts) WHERE OLD.chat_id IS NOT NULL AND chat_key = COALESCE(OLD.chat_id, CASE WHEN OLD.outside_key IS NULL THEN NULL ELSE 'outside:' || OLD.outside_key END, '') AND agent = OLD.agent AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND work_item_id = COALESCE(OLD.work_item_id, '') AND last_ts = OLD.ts;
  UPDATE usage_rollup_day SET replies = replies - 1, n_out = n_out - (CASE WHEN OLD.out_tokens IS NULL THEN 0 ELSE 1 END), s_out = s_out - COALESCE(OLD.out_tokens, 0), n_est = n_est - (CASE WHEN OLD.est_micros IS NULL THEN 0 ELSE 1 END), s_est = s_est - COALESCE(OLD.est_micros, 0) WHERE day = OLD.day AND agent = OLD.agent AND app = (CASE WHEN OLD.chat_id IS NULL THEN 0 ELSE 1 END) AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '');
  DELETE FROM usage_rollup_day WHERE day = OLD.day AND agent = OLD.agent AND app = (CASE WHEN OLD.chat_id IS NULL THEN 0 ELSE 1 END) AND account_id = COALESCE(OLD.account_id, '') AND model = COALESCE(OLD.model, '') AND project_id = COALESCE(OLD.project_id, '') AND replies <= 0;
  INSERT INTO usage_rollup_chat (chat_key, agent, account_id, model, project_id, work_item_id, app, replies, tracked, n_in, s_in, n_out, s_out, n_cw, s_cw, n_cr, s_cr, n_est, s_est, unpriced, last_ts) VALUES (COALESCE(NEW.chat_id, CASE WHEN NEW.outside_key IS NULL THEN NULL ELSE 'outside:' || NEW.outside_key END, ''), NEW.agent, COALESCE(NEW.account_id, ''), COALESCE(NEW.model, ''), COALESCE(NEW.project_id, ''), COALESCE(NEW.work_item_id, ''), (CASE WHEN NEW.chat_id IS NULL THEN 0 ELSE 1 END), 1, (CASE WHEN NEW.in_tokens IS NOT NULL OR NEW.out_tokens IS NOT NULL OR NEW.cache_write_tokens IS NOT NULL OR NEW.cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END), (CASE WHEN NEW.in_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.in_tokens, 0), (CASE WHEN NEW.out_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.out_tokens, 0), (CASE WHEN NEW.cache_write_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.cache_write_tokens, 0), (CASE WHEN NEW.cache_read_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.cache_read_tokens, 0), (CASE WHEN NEW.est_micros IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.est_micros, 0), (CASE WHEN NEW.est_micros IS NULL THEN 1 ELSE 0 END), NEW.ts) ON CONFLICT(chat_key, agent, account_id, model, project_id, work_item_id) DO UPDATE SET replies = replies + excluded.replies, tracked = tracked + excluded.tracked, n_in = n_in + excluded.n_in, s_in = s_in + excluded.s_in, n_out = n_out + excluded.n_out, s_out = s_out + excluded.s_out, n_cw = n_cw + excluded.n_cw, s_cw = s_cw + excluded.s_cw, n_cr = n_cr + excluded.n_cr, s_cr = s_cr + excluded.s_cr, n_est = n_est + excluded.n_est, s_est = s_est + excluded.s_est, unpriced = unpriced + excluded.unpriced, last_ts = MAX(last_ts, excluded.last_ts);
  INSERT INTO usage_rollup_day (day, agent, app, account_id, model, project_id, replies, n_out, s_out, n_est, s_est) VALUES (NEW.day, NEW.agent, (CASE WHEN NEW.chat_id IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.account_id, ''), COALESCE(NEW.model, ''), COALESCE(NEW.project_id, ''), 1, (CASE WHEN NEW.out_tokens IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.out_tokens, 0), (CASE WHEN NEW.est_micros IS NULL THEN 0 ELSE 1 END), COALESCE(NEW.est_micros, 0)) ON CONFLICT(day, agent, app, account_id, model, project_id) DO UPDATE SET replies = replies + excluded.replies, n_out = n_out + excluded.n_out, s_out = s_out + excluded.s_out, n_est = n_est + excluded.n_est, s_est = s_est + excluded.s_est;
  END;
`,
  // IDX-1846: the incident record. One row per kind + code + chat inside the dedupe window, with a count. A short checked code, ids and
  // times only (never message text, a prompt, a path or tool output); no foreign keys, a row outlives the chat and project it names.
  `
  CREATE TABLE incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    code TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 1,
    first_ts INTEGER NOT NULL,
    last_ts INTEGER NOT NULL,
    app_version TEXT,
    session_id TEXT,
    project_id TEXT
  );
  CREATE INDEX incidents_last ON incidents(last_ts);
  CREATE INDEX incidents_kind ON incidents(kind, code, session_id, last_ts);
`,
  // ticket 1874: one record per message on its way. `outbox` gains the states `accepted` and `handed` (a CHECK cannot be altered, so the table
  // is rebuilt, in the migration's one transaction) and the sender's id; `sent_ids` remembers, bounded, which message each id became, also for
  // ids whose message is never a chat row (withdrawn, typed into a terminal, returned), which a column on `messages` could not.
  `
  CREATE TABLE outbox_new (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    images TEXT NOT NULL DEFAULT '[]',
    delivery TEXT NOT NULL,
    held_by TEXT NOT NULL CHECK (held_by IN ('cli','host')),
    state TEXT NOT NULL CHECK (state IN ('accepted','queued','handed','returned')),
    reason TEXT,
    created_at INTEGER NOT NULL,
    client_id TEXT
  );
  INSERT INTO outbox_new (id, session_id, text, images, delivery, held_by, state, reason, created_at)
    SELECT id, session_id, text, images, delivery, held_by, state, reason, created_at FROM outbox ORDER BY rowid;
  DROP TABLE outbox;
  ALTER TABLE outbox_new RENAME TO outbox;
  CREATE INDEX outbox_session ON outbox(session_id, created_at);
  CREATE INDEX outbox_client ON outbox(session_id, client_id);
  CREATE TABLE sent_ids (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    client_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, client_id)
  );
  CREATE INDEX sent_ids_message ON sent_ids(message_id);
`,
  // IDX-1900: a chat's messages of one kind (the person's, the app's) without reading the rest of the chat. The recap, the turn totals and the
  // review ask for a few hundred of a long chat's rows and read all of them. Measured on 484,000 messages: about 1 s to build with the file in memory (7 s when it is not), 28 MB.
  `
  CREATE INDEX messages_session_role_ts ON messages(session_id, role, ts);
`,
];
