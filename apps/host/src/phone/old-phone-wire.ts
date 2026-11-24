import { compareVersions, isVersionString } from '@idx/protocol/config-compat';

/**
 * IDX-1189: a phone built for 0.1.81 decodes enums strictly. One table. Each row applies until
 * the phone reports `since` or newer. Codex rows stop at 0.1.82. Added-agent rows stay until
 * 0.1.90 (IDX-1390): every phone that reports 0.1.85 to 0.1.89 lacks them too (0.1.85-0.1.87 were built from main before
 * the added agents; the stable 0.1.89 build is dev 271af0b55, before #1266). The gateway is the only caller.
 * A phone that has not reported a version is treated as older.
 */
export const CODEX_ON_THE_PHONE_SINCE = '0.1.82';
/** First release that can read an added agent (and the per-agent home kinds of #1266). No phone that reports 0.1.89 or older can. */
export const ACP_ON_THE_PHONE_SINCE = '0.1.90';
/** IDX-1340: first release whose phone can read the Keychain-slot Claude account kind (main is at 0.1.88; this ships after it). */
export const CLAUDE_KEYCHAIN_ON_THE_PHONE_SINCE = '0.1.89';

const DROP = Symbol('drop-from-list');

export interface OldPhoneWireEntry {
  /** Stable name the tests use. */
  id: string;
  /** First host release that sends the new value. */
  since: string;
  /** Pull request that introduced the value. */
  introducedBy: string;
  /** What the new value is. */
  what: string;
  /** Object field. `outside.cli` is the nested search field. */
  field: 'provider' | 'kind' | 'cli' | 'agent' | 'outside.cli';
  /** Value the 0.1.81 decoder rejects. */
  from: string;
  /** Value the old phone can read, when the object stays on the wire. */
  to: string;
  /** Take the whole object out of a list instead of relabelling it. */
  omitFromList: boolean;
  /** What the older phone then shows. */
  shows: string;
  /**
   * `account` matches a profile (it has `provider`). `session` matches a chat (it does not).
   * Kind `acp` is both an account kind and a chat kind, and those decoders accept different words.
   */
  scope?: 'account' | 'session';
}

export const OLD_PHONE_WIRE: readonly OldPhoneWireEntry[] = [
  {
    // Account provider "codex" since 0.1.82 (#913), omitted from lists. The account list has no Codex row; every other account stays.
    id: 'profile-provider',
    since: CODEX_ON_THE_PHONE_SINCE,
    introducedBy: '#913',
    what: 'profile.list provider "codex"',
    field: 'provider',
    from: 'codex',
    to: 'opencode',
    omitFromList: true,
    shows: 'The Codex account is absent. The phone does not show a sign-in it cannot name.',
  },
  {
    // Account kind "codex-default" since 0.1.82 (#913), omitted from lists. Same account row as the provider, still absent.
    id: 'profile-kind',
    since: CODEX_ON_THE_PHONE_SINCE,
    introducedBy: '#913',
    what: 'profile.list kind "codex-default"',
    field: 'kind',
    from: 'codex-default',
    to: 'opencode-default',
    omitFromList: true,
    shows: 'The Codex account is absent. The phone does not offer it as another CLI\'s account.',
  },
  {
    // Session kind "codex" since 0.1.82 (#913), mapped to "opencode". The chat stays, including Needs you. The mark reads OpenCode.
    id: 'session-kind',
    since: CODEX_ON_THE_PHONE_SINCE,
    introducedBy: '#913',
    what: 'session kind "codex" (session.list, session.create, session.archive, session.setMode)',
    field: 'kind',
    from: 'codex',
    to: 'opencode',
    omitFromList: false,
    shows: 'The chat stays in the list with its title and status. Needs you still says Needs you. The mark reads OpenCode, not Codex.',
  },
  {
    // Search hit cli "codex" since 0.1.82 (#913), mapped to "opencode". The hit stays and still opens that session id. The mark reads OpenCode.
    id: 'search-cli',
    since: CODEX_ON_THE_PHONE_SINCE,
    introducedBy: '#913',
    what: 'session.search cli "codex"',
    field: 'cli',
    from: 'codex',
    to: 'opencode',
    omitFromList: false,
    shows: 'An IDX search hit keeps its session id, so opening it still opens that chat. The mark reads OpenCode.',
  },
  {
    // Search hit outside.cli "codex" since 0.1.82 (#913), omitted from lists. The phone cannot open that outside chat under a different CLI.
    id: 'search-outside-cli',
    since: CODEX_ON_THE_PHONE_SINCE,
    introducedBy: '#913',
    what: 'session.search outside.cli "codex"',
    field: 'outside.cli',
    from: 'codex',
    to: 'opencode',
    omitFromList: true,
    shows: 'A search hit for a Codex chat that lives outside IDX is left out. The phone cannot open it as if it were another CLI.',
  },
  {
    // Agent name "codex" since 0.1.82 (#913), mapped to "opencode". Account info that names the agent reads OpenCode.
    id: 'agent',
    since: CODEX_ON_THE_PHONE_SINCE,
    introducedBy: '#913',
    what: 'agent "codex"',
    field: 'agent',
    from: 'codex',
    to: 'opencode',
    omitFromList: false,
    shows: 'A row that names the agent reads OpenCode.',
  },
  {
    id: 'acp-profile-provider',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'profile.list provider "acp"',
    field: 'provider',
    from: 'acp',
    to: 'opencode',
    omitFromList: true,
    shows: 'The added-agent account is absent. The phone does not show a sign-in it cannot name.',
    scope: 'account',
  },
  {
    id: 'acp-profile-kind',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'profile.list kind "acp"',
    field: 'kind',
    from: 'acp',
    to: 'opencode-default',
    omitFromList: true,
    shows: 'The added-agent account is absent. The phone does not offer it as another agent\'s account.',
    scope: 'account',
  },
  {
    id: 'profile-kind-acp-home',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'profile.list kind "acp-home"',
    field: 'kind',
    from: 'acp-home',
    to: 'opencode-default',
    omitFromList: true,
    shows: 'Another account of an added agent is absent.',
    scope: 'account',
  },
  {
    id: 'profile-kind-codex-home',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'profile.list kind "codex-home"',
    field: 'kind',
    from: 'codex-home',
    to: 'opencode-default',
    omitFromList: true,
    shows: 'A Codex account in its own folder is absent.',
    scope: 'account',
  },
  {
    id: 'profile-kind-kimi-home',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'profile.list kind "kimi-home"',
    field: 'kind',
    from: 'kimi-home',
    to: 'opencode-default',
    omitFromList: true,
    shows: 'A Kimi account in its own folder is absent.',
    scope: 'account',
  },
  {
    id: 'profile-kind-grok-home',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'profile.list kind "grok-home"',
    field: 'kind',
    from: 'grok-home',
    to: 'opencode-default',
    omitFromList: true,
    shows: 'A Grok account in its own folder is absent.',
    scope: 'account',
  },
  {
    id: 'profile-kind-cursor-home',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'profile.list kind "cursor-home"',
    field: 'kind',
    from: 'cursor-home',
    to: 'opencode-default',
    omitFromList: true,
    shows: 'A Cursor account in its own folder is absent.',
    scope: 'account',
  },
  {
    id: 'profile-kind-opencode-config',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'profile.list kind "opencode-config"',
    field: 'kind',
    from: 'opencode-config',
    to: 'opencode-default',
    omitFromList: true,
    shows: 'An OpenCode account in its own folder is absent.',
    scope: 'account',
  },
  {
    // IDX-1340: a Claude sign-in that shares the Claude folder and has its own Keychain slot. It is a Claude subscription login, so an
    // older phone is sent that kind: the account stays, with its own id and label, and chats on it keep working.
    id: 'profile-kind-claude-keychain',
    since: CLAUDE_KEYCHAIN_ON_THE_PHONE_SINCE,
    introducedBy: '#1297',
    what: 'profile.list kind "claude-keychain"',
    field: 'kind',
    from: 'claude-keychain',
    to: 'claude-subscription',
    omitFromList: false,
    shows: 'The account stays in the list under its own name, as a Claude subscription login.',
    scope: 'account',
  },
  {
    id: 'session-kind-acp',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'session kind "acp" (session.list, session.create, session.archive, session.setMode)',
    field: 'kind',
    from: 'acp',
    to: 'opencode',
    omitFromList: false,
    shows: 'The chat stays in the list with its title and status. The mark reads OpenCode, not the added agent.',
    scope: 'session',
  },
  {
    id: 'search-cli-acp',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'session.search cli "acp"',
    field: 'cli',
    from: 'acp',
    to: 'opencode',
    omitFromList: false,
    shows: 'A search hit keeps its session id, so opening it still opens that chat. The mark reads OpenCode.',
  },
  {
    // IDX-1390: search hit cli "antigravity" since #1259 (21 Nov). No phone that reports 0.1.89 or older reads it.
    id: 'search-cli-antigravity',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1259',
    what: 'session.search cli "antigravity"',
    field: 'cli',
    from: 'antigravity',
    to: 'gemini',
    omitFromList: false,
    shows: 'A search hit keeps its session id, so opening it still opens that chat. The mark reads Gemini (Google), the nearest name that phone knows.',
  },
  {
    id: 'agent-acp',
    since: ACP_ON_THE_PHONE_SINCE,
    introducedBy: '#1266',
    what: 'agent "acp"',
    field: 'agent',
    from: 'acp',
    to: 'opencode',
    omitFromList: false,
    shows: 'A row that names the agent reads OpenCode.',
  },
];

/** True when this phone reported a build that already understands Codex. Missing or unreadable versions do not. */
export function phoneKnowsCodex(appVersion: string | undefined): boolean {
  return phoneKnowsSince(appVersion, CODEX_ON_THE_PHONE_SINCE);
}

function phoneKnowsSince(appVersion: string | undefined, since: string): boolean {
  return isVersionString(appVersion) && compareVersions(appVersion, since) >= 0;
}

function entriesFor(appVersion: string | undefined): readonly OldPhoneWireEntry[] {
  return OLD_PHONE_WIRE.filter((entry) => !phoneKnowsSince(appVersion, entry.since));
}

/** True when this phone still needs at least one row of the table. A current phone does not. */
export function phoneNeedsWireShape(appVersion: string | undefined): boolean {
  return entriesFor(appVersion).length > 0;
}

function outsideCli(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object' || !('cli' in value)) return undefined;
  const cli = (value as { cli?: unknown }).cli;
  return typeof cli === 'string' ? cli : undefined;
}

function inScope(entry: OldPhoneWireEntry, obj: Record<string, unknown>): boolean {
  if (entry.scope === 'account') return 'provider' in obj;
  if (entry.scope === 'session') return !('provider' in obj);
  return true;
}

function matches(entry: OldPhoneWireEntry, obj: Record<string, unknown>): boolean {
  if (!inScope(entry, obj)) return false;
  if (entry.field === 'outside.cli') return outsideCli(obj.outside) === entry.from;
  return obj[entry.field] === entry.from;
}

/** List rows the old phone must not see at all, decided before nested fields are relabelled. */
function omitFromList(obj: Record<string, unknown>, entries: readonly OldPhoneWireEntry[]): boolean {
  return entries.some((entry) => entry.omitFromList && matches(entry, obj));
}

function applyEntry(entry: OldPhoneWireEntry, obj: Record<string, unknown>): Record<string, unknown> {
  // Listed rows are already removed. A lone object still has to be readable, so it is relabelled.
  if (!matches(entry, obj)) return obj;
  if (entry.field === 'outside.cli') return { ...obj, outside: { ...(obj.outside as object), cli: entry.to } };
  return { ...obj, [entry.field]: entry.to };
}

function rewrite(value: unknown, inList: boolean, entries: readonly OldPhoneWireEntry[]): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const next: unknown[] = [];
    for (const item of value) {
      const rewritten = rewrite(item, true, entries);
      if (rewritten === DROP) { changed = true; continue; }
      if (rewritten !== item) changed = true;
      next.push(rewritten);
    }
    return changed ? next : value;
  }
  if (value === null || typeof value !== 'object') return value;
  const src = value as Record<string, unknown>;
  if (inList && omitFromList(src, entries)) return DROP;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(src)) {
    const rewritten = rewrite(child, false, entries);
    if (rewritten !== child) changed = true;
    out[key] = rewritten;
  }
  let current: Record<string, unknown> = changed ? out : src;
  for (const entry of entries) {
    const mapped = applyEntry(entry, current);
    if (mapped !== current) changed = true;
    current = mapped;
  }
  return changed ? current : value;
}

/**
 * Copy of `value` a phone of `appVersion` can decode. A phone that already knows every row gets `value` itself.
 * Inbound phone requests are never passed through here, so the mapping grants no new call.
 */
export function shapeWireForPhone(value: unknown, appVersion: string | undefined): unknown {
  const v = phoneKnowsSince(appVersion, APP_DATA_HELD_ON_THE_PHONE_SINCE) ? value : withoutNewHeldKinds(value);
  const entries = entriesFor(appVersion);
  if (entries.length === 0) return v;
  const shaped = rewrite(v, false, entries);
  return shaped === DROP ? v : shaped;
}

/**
 * IDX-1406: the held kind "app-data" (Touch IDX's own data) is new; an older phone decodes `bypassHeld` with a closed list and would
 * reject the whole answer. It is left out of the list for such a phone, which then simply does not name it. A phone never writes the list.
 */
export const APP_DATA_HELD_ON_THE_PHONE_SINCE = '0.1.90';
const NEW_HELD_KINDS: readonly string[] = ['app-data'];
function withoutNewHeldKinds(value: unknown): unknown {
  if (Array.isArray(value)) { let changed = false; const next = value.map((x) => { const y = withoutNewHeldKinds(x); if (y !== x) changed = true; return y; }); return changed ? next : value; }
  if (value === null || typeof value !== 'object') return value;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, child] of Object.entries(value as Record<string, unknown>)) {
    let next = child;
    if ((k === 'bypassHeld' || k === 'approvalBypassHeld') && Array.isArray(child) && child.some((x) => NEW_HELD_KINDS.includes(x as string))) next = child.filter((x) => !NEW_HELD_KINDS.includes(x as string));
    else next = withoutNewHeldKinds(child);
    if (next !== child) changed = true;
    out[k] = next;
  }
  return changed ? out : value;
}
