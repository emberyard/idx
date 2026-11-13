import { compareVersions, isVersionString } from '@idx/protocol/config-compat';

/**
 * IDX-1189: a phone built for 0.1.81 decodes enums strictly. Codex landed in #913 after that
 * phone was built, so a 0.1.82 host must not put a Codex token on the wire to an older phone.
 * One table. The gateway is the only caller. A phone that reports 0.1.82 or newer is unchanged.
 * A phone that has not reported a version is treated as older.
 */
export const CODEX_ON_THE_PHONE_SINCE = '0.1.82';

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
  /** What the 0.1.81 phone then shows. */
  shows: string;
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
];

/** True when this phone reported a build that already understands Codex. Missing or unreadable versions do not. */
export function phoneKnowsCodex(appVersion: string | undefined): boolean {
  return isVersionString(appVersion) && compareVersions(appVersion, CODEX_ON_THE_PHONE_SINCE) >= 0;
}

function outsideCli(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object' || !('cli' in value)) return undefined;
  const cli = (value as { cli?: unknown }).cli;
  return typeof cli === 'string' ? cli : undefined;
}

function matches(entry: OldPhoneWireEntry, obj: Record<string, unknown>): boolean {
  if (entry.field === 'outside.cli') return outsideCli(obj.outside) === entry.from;
  return obj[entry.field] === entry.from;
}

/** List rows the old phone must not see at all, decided before nested fields are relabelled. */
function omitFromList(obj: Record<string, unknown>): boolean {
  return OLD_PHONE_WIRE.some((entry) => entry.omitFromList && matches(entry, obj));
}

function applyEntry(entry: OldPhoneWireEntry, obj: Record<string, unknown>): Record<string, unknown> {
  // Listed rows are already removed. A lone object still has to be readable, so it is relabelled.
  if (!matches(entry, obj)) return obj;
  if (entry.field === 'outside.cli') return { ...obj, outside: { ...(obj.outside as object), cli: entry.to } };
  return { ...obj, [entry.field]: entry.to };
}

function rewrite(value: unknown, inList: boolean): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const next: unknown[] = [];
    for (const item of value) {
      const rewritten = rewrite(item, true);
      if (rewritten === DROP) { changed = true; continue; }
      if (rewritten !== item) changed = true;
      next.push(rewritten);
    }
    return changed ? next : value;
  }
  if (value === null || typeof value !== 'object') return value;
  const src = value as Record<string, unknown>;
  if (inList && omitFromList(src)) return DROP;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(src)) {
    const rewritten = rewrite(child, false);
    if (rewritten !== child) changed = true;
    out[key] = rewritten;
  }
  let current: Record<string, unknown> = changed ? out : src;
  for (const entry of OLD_PHONE_WIRE) {
    const mapped = applyEntry(entry, current);
    if (mapped !== current) changed = true;
    current = mapped;
  }
  return changed ? current : value;
}

/**
 * Copy of `value` a phone of `appVersion` can decode. A phone that knows Codex gets `value` itself.
 * Inbound phone requests are never passed through here, so the mapping grants no new call.
 */
export function shapeWireForPhone(value: unknown, appVersion: string | undefined): unknown {
  if (phoneKnowsCodex(appVersion)) return value;
  const shaped = rewrite(value, false);
  return shaped === DROP ? value : shaped;
}
