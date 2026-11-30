import { stat } from 'node:fs/promises';
import { lstat, mkdir, readFile, readlink, realpath, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { ACCOUNTS, DATA_PERMISSIONS } from '@idx/protocol/config';
import { isRetentionOnly } from './retention.js';

/**
 * ticket 279 "Share my setup": the account's own folder LINKS to the user's own files and folders (by reference, nothing copied
 * except a settings file stripped of risky keys). Rules, all tested:
 *  - the user's own folder is only ever read; every write is inside the account's folder;
 *  - an existing file or folder in the account's folder is never overwritten (it shows as "Own copy");
 *  - every link is reversible (Start clean removes exactly the links this module made, nothing else);
 *  - a settings file is linked only when no key, at any depth, could carry or run a credential (checked by key NAME only).
 */

export type ShareMode = 'share' | 'clean' | 'selected';
export type ShareState = 'linked' | 'own' | 'not-shared' | 'missing' | 'copy-clean' | 'refreshed' | 'broken';
export interface ShareRow { id: string; label: string; state: ShareState; source: string; target: string; detail?: string | undefined }
export type ShareProvider = 'claude' | 'gemini';

const S = ACCOUNTS.share;
type Item = { id: string; rel: string; type: 'file' | 'dir'; label: string; guarded?: boolean };

/** Marker file in an app-made account folder: which settings file is a stripped copy (so it reads "Own copy, risky keys left out"). */
const MARKER = '.idx-share.json';

export const itemsOf = (p: ShareProvider): readonly Item[] => (p === 'claude' ? S.claude : S.gemini);

/** Names (not values) of the keys that could carry or run a credential, at any depth. Invalid JSON is `{ ok: false }`. */
export function scanSettings(text: string): { ok: boolean; risky: string[] } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { ok: false, risky: [] }; }
  const risky = new Set<string>();
  // `ids`: the children of this object are names of things (IDX-1418 `idMaps`: plugin ids, marketplace names), so only their values are scanned.
  const walk = (v: unknown, ids = false): void => {
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (v === null || typeof v !== 'object') return;
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      if (!ids && (S.riskyKeys.includes(k) || S.riskyKeyPattern.test(k))) risky.add(k);
      walk(child, !ids && S.idMaps.includes(k));
    }
  };
  walk(json);
  return { ok: true, risky: [...risky] };
}

/** The same file with every top-level key whose subtree holds a risky key name left out. */
export function stripRisky(text: string): string {
  const obj = JSON.parse(text) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const risky = S.riskyKeys.includes(k) || S.riskyKeyPattern.test(k) || scanSettings(JSON.stringify({ [k]: v })).risky.length > 0;
    if (!risky) out[k] = v;
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

export interface ShareInput {
  provider: ShareProvider;
  /** The account's own folder (Claude config dir, or the Gemini home that holds `.gemini/`). */
  folder: string;
  /** The user's own folder to read from (never written). */
  sourceRoot: string;
  mode: ShareMode;
  selected?: readonly string[] | undefined;
}

const wantedIds = (i: ShareInput): ((id: string) => boolean) => (id) => i.mode === 'share' || (i.mode === 'selected' && (i.selected ?? []).includes(id));
const lst = (p: string) => lstat(p).catch(() => undefined);

interface Marker { copied: string[]; geminiSettings?: { copied: Json; authType?: string } | undefined }
async function readMarker(folder: string): Promise<Marker> {
  try {
    const j = JSON.parse(await readFile(join(folder, MARKER), 'utf8')) as { copied?: unknown; geminiSettings?: { copied?: unknown; authType?: unknown } };
    const g = j.geminiSettings;
    return {
      copied: Array.isArray(j.copied) ? j.copied.filter((x): x is string => typeof x === 'string') : [],
      geminiSettings: g && isObj(g.copied) ? { copied: g.copied, ...(typeof g.authType === 'string' ? { authType: g.authType } : {}) } : undefined,
    };
  } catch { return { copied: [] }; }
}
async function writeMarker(folder: string, copied: string[], geminiSettings?: Marker['geminiSettings']): Promise<void> {
  const keep = geminiSettings ?? (await readMarker(folder)).geminiSettings;
  await writeFile(join(folder, MARKER), JSON.stringify({ copied, ...(keep ? { geminiSettings: keep } : {}) }), { mode: DATA_PERMISSIONS.fileMode });
}

/** Whether `link` is a symlink whose target is `source` (spelled the same or resolving to the same place). */
async function linksTo(link: string, source: string): Promise<'yes' | 'elsewhere' | 'not-a-link'> {
  const st = await lst(link);
  if (!st?.isSymbolicLink()) return 'not-a-link';
  const raw = await readlink(link).catch(() => undefined);
  if (raw === undefined) return 'elsewhere';
  const abs = isAbsolute(raw) ? raw : resolve(dirname(link), raw);
  if (abs === source) return 'yes';
  const [a, b] = await Promise.all([realpath(abs).catch(() => undefined), realpath(source).catch(() => undefined)]);
  return a !== undefined && a === b ? 'yes' : 'elsewhere';
}

/** What each item is right now, without changing anything. */
export async function inspectShare(i: ShareInput): Promise<ShareRow[]> {
  const want = wantedIds(i);
  const marker = await readMarker(i.folder);
  const rows: ShareRow[] = [];
  for (const it of itemsOf(i.provider)) {
    const source = join(i.sourceRoot, it.rel);
    const target = join(i.folder, it.rel);
    const base = { id: it.id, label: it.label, source, target };
    const src = await lst(source);
    const rel = await linksTo(target, source);
    // IDX-1508: a settings file the app wrote only to carry chat retention is not "own": it is replaced when your settings are shared.
    const tgt = it.guarded && (await isRetentionOnly(i.folder)) ? undefined : await lst(target);
    if (rel === 'yes') {
      // A link we made. When the source is gone it dangles: say so (Re-link puts it back once the source is back).
      rows.push({ ...base, state: src ? 'linked' : 'broken' });
    } else if (tgt && rel === 'elsewhere' && !(await realpath(target).catch(() => undefined))) {
      rows.push({ ...base, state: 'broken' });
    } else if (tgt) {
      rows.push({ ...base, state: marker.copied.includes(it.id) ? 'copy-clean' : 'own' });
    } else {
      rows.push({ ...base, state: want(it.id) ? (src ? 'not-shared' : 'missing') : 'not-shared' });
    }
  }
  return rows;
}

/**
 * Brings the account's folder in line with its mode: makes missing links, removes links this module made that are no longer
 * wanted, and never touches anything else. Idempotent; safe to run at every launch (it is the "lstat re-check").
 */
export async function applyShare(i: ShareInput): Promise<ShareRow[]> {
  if (resolve(i.folder) === resolve(i.sourceRoot)) return [];
  await mkdir(i.folder, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  const want = wantedIds(i);
  let marker = await readMarker(i.folder);
  for (const it of itemsOf(i.provider)) {
    const source = join(i.sourceRoot, it.rel);
    const target = join(i.folder, it.rel);
    const rel = await linksTo(target, source);
    if (!want(it.id)) {
      if (rel === 'yes') await unlink(target).catch(() => undefined); // our own link only: reversible
      continue;
    }
    const src = await lst(source);
    if (!src) continue; // nothing at the source yet: nothing to share
    // IDX-1508: the app's own retention-only settings file gives way to your settings (link or copy); ensureRetention runs after.
    if (it.guarded && (await isRetentionOnly(i.folder))) await unlink(target).catch(() => undefined);
    const tgt = await lst(target);
    if (tgt) continue; // an existing file, folder or link is never replaced
    await mkdir(dirname(target), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    if (it.guarded) {
      const text = await readFile(source, 'utf8').catch(() => undefined);
      if (text === undefined) continue;
      const scan = scanSettings(text);
      if (!scan.ok) continue;
      if (scan.risky.length === 0) { await symlink(source, target).catch(() => undefined); continue; }
      await writeFile(target, stripRisky(text), { mode: DATA_PERMISSIONS.fileMode, flag: 'wx' }).then(async () => {
        marker = { copied: [...new Set([...marker.copied, it.id])] };
        await writeMarker(i.folder, marker.copied);
      }, () => undefined);
      continue;
    }
    await symlink(source, target, it.type === 'dir' ? 'dir' : 'file').catch(() => undefined);
  }
  return inspectShare(i);
}

/**
 * Re-link one item. A missing or dangling link is simply made again. A file the CLI (or the user) put there is only replaced when
 * `replace` is true, and then it is moved aside to `<name>.idx-backup-<time>` first: nothing is deleted.
 */
export async function relink(i: ShareInput, id: string, replace: boolean, now: number): Promise<ShareRow[]> {
  const it = itemsOf(i.provider).find((x) => x.id === id);
  if (!it || it.guarded) return inspectShare(i); // settings are decided by the scan, never forced
  const source = join(i.sourceRoot, it.rel);
  const target = join(i.folder, it.rel);
  if (!(await lst(source))) return inspectShare(i);
  const rel = await linksTo(target, source);
  const tgt = await lst(target);
  if (rel === 'yes' && (await lst(source))) return inspectShare(i);
  if (tgt && rel === 'elsewhere' && !(await realpath(target).catch(() => undefined))) await unlink(target).catch(() => undefined); // dangling
  else if (tgt) {
    if (!replace) return inspectShare(i);
    await rename(target, `${target}.idx-backup-${now}`);
  }
  await mkdir(dirname(target), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  await symlink(source, target, it.type === 'dir' ? 'dir' : 'file').catch(() => undefined);
  return inspectShare(i);
}

/**
 * Gemini settings, shared by a COPY that is rebuilt at every start (IDX-286). Why not a link or the documented system-defaults layer:
 * checked live 19 Oct 2026 with Gemini CLI 0.64.0 in a scratch home, `GEMINI_CLI_SYSTEM_DEFAULTS_PATH` is skipped unless the file's
 * folder is owned by root ("Security Warning: Skipping system defaults file ... is not owned by root"), so it cannot point at a
 * user's own `~/.gemini`. The same version does load `mcpServers` from the account home's own `.gemini/settings.json`. So the
 * account's file = your settings with every key that could carry a sign-in left out (a server holding `env` or a header token is left
 * out whole, by name), with the account's own sign-in choice (`security.auth.selectedType`) on top. It is rebuilt each time the
 * account starts, so later changes in your settings arrive; an edit made inside the account's own file is moved aside to
 * `settings.json.idx-backup-<time>` first, never deleted.
 */
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep merge of plain objects; `over` wins, arrays and scalars are replaced. */
export function mergeSettings(base: Json, over: Json): Json {
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(out[k]) ? mergeSettings(out[k] as Json, v) : v;
  return out;
}

/** Your Gemini settings without anything that could carry or run a sign-in; `left` names what was left out (key names only). */
export function geminiShareable(text: string): { ok: boolean; settings: Json; left: string[] } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { ok: false, settings: {}, left: [] }; }
  if (!isObj(json)) return { ok: false, settings: {}, left: [] };
  const risky = (v: unknown, name: string): boolean => S.riskyKeys.includes(name) || S.riskyKeyPattern.test(name) || scanSettings(JSON.stringify(v)).risky.length > 0;
  const settings: Json = {};
  const left: string[] = [];
  for (const [k, v] of Object.entries(json)) {
    if (k === 'mcpServers' && isObj(v)) {
      const kept: Json = {};
      for (const [name, def] of Object.entries(v)) { if (risky(def, name)) left.push(`mcpServers.${name}`); else kept[name] = def; }
      if (Object.keys(kept).length > 0) settings[k] = kept;
    } else if (risky(v, k)) left.push(k);
    else settings[k] = v;
  }
  return { ok: true, settings, left };
}

export interface GeminiSettingsInput { folder: string; sourceRoot: string; mode: ShareMode; selected?: readonly string[] | undefined; authType?: string | undefined }
type SettingsRow = Omit<ShareRow, 'target'>;

const settingsWanted = (i: Pick<GeminiSettingsInput, 'mode' | 'selected'>): boolean => i.mode === 'share' || (i.mode === 'selected' && (i.selected ?? []).includes(S.geminiSettingsItem.id));
const readText = (p: string): Promise<string | undefined> => readFile(p, 'utf8').then((t) => t, () => undefined);
const parseObj = (text: string | undefined): Json => { try { const j = text === undefined ? undefined : JSON.parse(text) as unknown; return isObj(j) ? j : {}; } catch { return {}; } };

/** A settings object without the sign-in choice the app writes (`security.auth.selectedType`), empty parents dropped. */
function withoutChoice(o: Json): Json {
  const sec = isObj(o.security) ? o.security : undefined;
  const auth = sec && isObj(sec.auth) ? sec.auth : undefined;
  if (!sec || !auth || !('selectedType' in auth)) return o;
  const { selectedType: _drop, ...restAuth } = auth;
  const { auth: _a, ...restSec } = sec;
  const security = { ...restSec, ...(Object.keys(restAuth).length > 0 ? { auth: restAuth } : {}) };
  const { security: _s, ...rest } = o;
  return Object.keys(security).length > 0 ? { ...rest, security } : rest;
}

/**
 * The top-level keys of the account's current file that are its own: written there by the CLI or the person, i.e. not the copy the app
 * made last time. A key still equal to what the app last copied is not "own", so it follows later changes in your settings.
 */
function ownKeys(current: Json, lastCopied: Json): Json {
  const cur = withoutChoice(current);
  const out: Json = {};
  for (const [k, v] of Object.entries(cur)) if (JSON.stringify(v) !== JSON.stringify(lastCopied[k])) out[k] = v;
  return out;
}

async function geminiShared(i: GeminiSettingsInput): Promise<{ shared: Json; left: string[]; state: 'ok' | 'off' | 'missing' | 'unreadable' }> {
  if (!settingsWanted(i)) return { shared: {}, left: [], state: 'off' };
  const src = await readText(join(i.sourceRoot, S.geminiSettingsItem.rel));
  if (src === undefined) return { shared: {}, left: [], state: 'missing' };
  const sh = geminiShareable(src);
  return sh.ok ? { shared: sh.settings, left: sh.left, state: 'ok' } : { shared: {}, left: [], state: 'unreadable' };
}

function settingsRow(i: GeminiSettingsInput, g: Awaited<ReturnType<typeof geminiShared>>, own: string[], written: boolean): SettingsRow {
  const item = S.geminiSettingsItem;
  const row = { id: item.id, label: item.label, source: join(i.sourceRoot, item.rel) };
  if (g.state === 'off') return { ...row, state: 'not-shared' };
  if (g.state === 'missing') return { ...row, state: 'missing' };
  if (g.state === 'unreadable') return { ...row, state: 'not-shared', detail: S.copy.settingsUnreadable };
  if (!written) return { ...row, state: 'not-shared', detail: S.copy.geminiSettingsPending };
  const parts: string[] = [S.copy.geminiSettingsOn];
  if (g.left.length > 0) parts.push(S.copy.geminiSettingsLeft(g.left.slice(0, 5).join(', ')));
  if (own.length > 0) parts.push(S.copy.geminiSettingsOwn(own.slice(0, 5).join(', ')));
  return { ...row, state: 'refreshed', detail: parts.join(' ') };
}

/** What the account's settings are right now, without changing anything (the "inherits" row). */
export async function inspectGeminiSettings(i: GeminiSettingsInput): Promise<SettingsRow> {
  const g = await geminiShared(i);
  const marker = await readMarker(i.folder);
  const cur = parseObj(await readText(join(i.folder, ACCOUNTS.geminiSettingsRelative)));
  return settingsRow(i, g, Object.keys(ownKeys(cur, marker.geminiSettings?.copied ?? {})), marker.geminiSettings !== undefined);
}

/**
 * Writes the account's settings file for its mode. Idempotent; run at every start. Only the account's own file is written (never the
 * user's), mode 0600. The file = what you share now, then the account's own keys on top (anything the CLI or the person put there
 * that is not the copy the app made before), then the account's sign-in choice. So nothing the account wrote is lost, and what you
 * share keeps following your settings.
 */
export async function applyGeminiSettings(i: GeminiSettingsInput): Promise<SettingsRow> {
  const file = join(i.folder, ACCOUNTS.geminiSettingsRelative);
  const marker = await readMarker(i.folder);
  const cur = parseObj(await readText(file));
  const g = await geminiShared(i);
  const own = ownKeys(cur, marker.geminiSettings?.copied ?? {});
  const authType = i.authType ?? marker.geminiSettings?.authType ?? ((): string | undefined => {
    const sec = isObj(cur.security) ? cur.security : undefined;
    const auth = sec && isObj(sec.auth) ? sec.auth : undefined;
    return auth && typeof auth.selectedType === 'string' ? auth.selectedType : undefined;
  })();
  let next = mergeSettings(g.shared, own);
  if (authType !== undefined) next = mergeSettings(next, { security: { auth: { selectedType: authType } } });
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if ((await readText(file)) !== text) {
    await mkdir(dirname(file), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    await writeFile(file, text, { mode: DATA_PERMISSIONS.fileMode });
  }
  const m2 = await readMarker(i.folder);
  await writeMarker(i.folder, m2.copied, { copied: g.shared, ...(authType !== undefined ? { authType } : {}) });
  return settingsRow(i, g, Object.keys(own), true);
}

// ---- IDX-287 plugins and MCP servers by reference (Claude) ----

const wantedItem = (i: { mode: ShareMode; selected?: readonly string[] | undefined }, id: string): boolean => i.mode === 'share' || (i.mode === 'selected' && (i.selected ?? []).includes(id));

/** Plugins: the user's own `plugins/` folder as a read-only seed. `path` is what `CLAUDE_CODE_PLUGIN_SEED_DIR` is set to. */
export async function pluginSeed(i: { sourceRoot: string; mode: ShareMode; selected?: readonly string[] | undefined }): Promise<{ path?: string; row: SettingsRow }> {
  const P = S.plugins;
  const source = join(i.sourceRoot, P.rel);
  const row = { id: P.id, label: P.label, source };
  if (!wantedItem(i, P.id)) return { row: { ...row, state: 'not-shared' } };
  const isDir = await stat(source).then((x) => x.isDirectory(), () => false);
  if (!isDir) return { row: { ...row, state: 'missing', detail: S.copy.pluginsMissing } };
  return { path: source, row: { ...row, state: 'linked', detail: `${S.copy.pluginsOn} ${S.copy.pluginsUnconfirmed}` } };
}

const riskyName = (k: string): boolean => S.riskyKeys.includes(k) || S.riskyKeyPattern.test(k);
/** A string that looks like it holds a credential (tested only, never read out): `S.secretValuePattern`, e.g. `--api-key`, `?token=`, `user:pass@`. */
const secretLooking = (v: unknown): boolean => (typeof v === 'string' ? S.secretValuePattern.test(v) : Array.isArray(v) ? v.some(secretLooking) : isObj(v) ? Object.values(v).some(secretLooking) : false);

/**
 * One server for the account (IDX-1418): `headers` and every key-like key go; inside `env` only entries whose name and value do not look
 * like a sign-in stay (so `PENCIL_HOME=/x` arrives, `FIGMA_TOKEN` does not). `undefined` = a value elsewhere (args, url) still looks like
 * a credential, so the server is left out whole, as before. `stripped` = something was left out.
 */
function shareServer(def: Json): { def?: Json; stripped: boolean } {
  let stripped = false;
  const out: Json = {};
  for (const [k, v] of Object.entries(def)) {
    if (k === 'env' && isObj(v)) {
      const kept = Object.fromEntries(Object.entries(v).filter(([n, x]) => !riskyName(n) && !secretLooking(x)));
      if (Object.keys(kept).length !== Object.keys(v).length) stripped = true;
      if (Object.keys(kept).length > 0) out.env = kept;
    } else if (riskyName(k) || scanSettings(JSON.stringify({ [k]: v })).risky.length > 0) stripped = true;
    else out[k] = v;
  }
  return secretLooking(out) ? { stripped: true } : { def: out, stripped };
}

/**
 * The `mcpServers` of the user's `.claude.json` for the account (IDX-1418): every server whose remaining values look safe, each without its
 * sign-in keys (see `shareServer`). A server name is a name, not a setting. `left` = shared without some keys; `out` = left out whole.
 */
export function shareableMcp(text: string): { ok: boolean; servers: Json; left: string[]; out: string[] } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { ok: false, servers: {}, left: [], out: [] }; }
  const all = isObj(json) && isObj(json.mcpServers) ? json.mcpServers : {};
  const servers: Json = {};
  const left: string[] = [];
  const out: string[] = [];
  for (const [name, def] of Object.entries(all)) {
    if (!isObj(def)) continue;
    const r = shareServer(def);
    if (!r.def) { out.push(name); continue; }
    if (r.stripped) left.push(name);
    servers[name] = r.def;
  }
  return { ok: isObj(json), servers, left, out };
}

export interface McpShareInput { folder: string; claudeJson: string; mode: ShareMode; selected?: readonly string[] | undefined }

/** Writes (or removes) the account's `idx-mcp.json` for its mode; idempotent, only that one file in the account's own folder. */
export async function applyMcp(i: McpShareInput, write = true): Promise<{ path?: string; row: SettingsRow }> {
  const M = S.mcp;
  const file = join(i.folder, M.file);
  const row = { id: M.id, label: M.label, source: i.claudeJson };
  if (!wantedItem(i, M.id)) {
    if (write) await unlink(file).catch(() => undefined); // our own file only
    return { row: { ...row, state: 'not-shared' } };
  }
  const src = await readText(i.claudeJson);
  const sh = src === undefined ? undefined : shareableMcp(src);
  if (!sh?.ok || Object.keys(sh.servers).length === 0) {
    if (write) await unlink(file).catch(() => undefined);
    return { row: { ...row, state: sh?.ok && sh.left.length > 0 ? 'refreshed' : 'missing', detail: sh?.ok && sh.left.length > 0 ? S.copy.mcpLeft(sh.left.slice(0, 5).join(', ')) : S.copy.mcpNone } };
  }
  const text = `${JSON.stringify({ mcpServers: sh.servers }, null, 2)}\n`;
  if (write && (await readText(file)) !== text) {
    await mkdir(i.folder, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    await writeFile(file, text, { mode: DATA_PERMISSIONS.fileMode });
  }
  return { path: file, row: { ...row, state: 'refreshed', detail: [S.copy.mcpOn, sh.left.length > 0 ? S.copy.mcpLeft(sh.left.slice(0, 5).join(', ')) : '', sh.out.length > 0 ? S.copy.mcpOut(sh.out.slice(0, 5).join(', ')) : ''].filter(Boolean).join(' ') } };
}

// ---- IDX-1418 enabled plugins and the gap Diagnose reports ----

interface PluginShareInput { folder: string; sourceRoot: string; mode: ShareMode; selected?: readonly string[] | undefined }

/** Your `enabledPlugins` and `extraKnownMarketplaces`, only when the plugins item is wanted and they hold nothing risky. */
async function yourPlugins(i: PluginShareInput): Promise<{ enabled: Json; markets: Json }> {
  if (!wantedItem(i, S.plugins.id)) return { enabled: {}, markets: {} };
  const text = await readText(join(i.sourceRoot, 'settings.json'));
  if (text === undefined) return { enabled: {}, markets: {} };
  const safe = parseObj((() => { try { return stripRisky(text); } catch { return undefined; } })());
  return { enabled: isObj(safe.enabledPlugins) ? safe.enabledPlugins : {}, markets: isObj(safe.extraKnownMarketplaces) ? safe.extraKnownMarketplaces : {} };
}

/**
 * Puts your plugin choices into the account's own settings file: every plugin id (and extra marketplace) you have that the account has
 * not set itself is added; what the account set itself wins. `copy` = only a copy this module made (`.idx-share.json`), the at-launch
 * case; `own` = also a file the account wrote itself, moved aside to `settings.json.idx-backup-<time>` first (Repair only). A settings
 * LINK already reads your own file and is left alone. Returns the ids added.
 */
export async function syncPlugins(i: PluginShareInput, scope: 'copy' | 'own', now: number): Promise<string[]> {
  if (resolve(i.folder) === resolve(i.sourceRoot)) return [];
  const mine = await yourPlugins(i);
  if (Object.keys(mine.enabled).length === 0 && Object.keys(mine.markets).length === 0) return [];
  const file = join(i.folder, 'settings.json');
  const st = await lst(file);
  if (st?.isSymbolicLink()) return [];
  const isCopy = (await readMarker(i.folder)).copied.includes('settings');
  if (scope === 'copy' && !(st && isCopy)) return []; // at launch: only the copy this module made; never a new file (it would block a later settings link)
  const text = st ? await readText(file) : undefined;
  if (st && text === undefined) return [];
  let cur: Json = {};
  if (text !== undefined) { try { const j = JSON.parse(text) as unknown; if (!isObj(j)) return []; cur = j; } catch { return []; } }
  const enabled = isObj(cur.enabledPlugins) ? cur.enabledPlugins : {};
  const markets = isObj(cur.extraKnownMarketplaces) ? cur.extraKnownMarketplaces : {};
  const added = Object.keys(mine.enabled).filter((id) => !(id in enabled));
  const addedMarkets = Object.keys(mine.markets).filter((id) => !(id in markets));
  if (added.length === 0 && addedMarkets.length === 0) return [];
  const next: Json = { ...cur };
  if (added.length > 0) next.enabledPlugins = { ...enabled, ...Object.fromEntries(added.map((id) => [id, mine.enabled[id]])) };
  if (addedMarkets.length > 0) next.extraKnownMarketplaces = { ...markets, ...Object.fromEntries(addedMarkets.map((id) => [id, mine.markets[id]])) };
  await mkdir(i.folder, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  // Written beside it, then renamed over it: a CLI reading the file never sees half of it, and a failed write leaves the old file in place.
  const tmp = `${file}.idx-tmp-${process.pid}-${now}`;
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: DATA_PERMISSIONS.fileMode });
  if (st && !isCopy) await rename(file, `${file}.idx-backup-${now}`).catch(async (e: unknown) => { await unlink(tmp).catch(() => undefined); throw e; });
  await rename(tmp, file);
  return added;
}

/**
 * What of your setup the account does not have, read only (Diagnose): the plugins you have ON that the account has not set at all, and
 * your MCP servers that are in neither the account's `idx-mcp.json` nor its own `.claude.json` (only the server NAMES are read there).
 */
export async function setupGap(i: PluginShareInput & { claudeJson: string }): Promise<{ plugins: string[]; mcp: string[]; withoutKeys: string[]; settingsFile: string; mcpFile: string }> {
  const settingsFile = join(i.folder, 'settings.json');
  const mcpFile = join(i.folder, S.mcp.file);
  const none = { plugins: [], mcp: [], withoutKeys: [], settingsFile, mcpFile };
  if (resolve(i.folder) === resolve(i.sourceRoot)) return none;
  let plugins: string[] = [];
  if (!(await lst(settingsFile))?.isSymbolicLink()) {
    const mine = await yourPlugins(i);
    const text = await readText(settingsFile);
    let cur: Json | undefined = {};
    if (text !== undefined) { try { const j = JSON.parse(text) as unknown; cur = isObj(j) ? j : undefined; } catch { cur = undefined; } }
    // An unreadable file is not fixable by Repair (syncPlugins leaves it alone), so it is no gap here either.
    if (cur) { const enabled = isObj(cur.enabledPlugins) ? cur.enabledPlugins : {}; plugins = Object.keys(mine.enabled).filter((id) => mine.enabled[id] === true && !(id in enabled)).sort(); }
  }
  let mcp: string[] = [];
  let withoutKeys: string[] = [];
  if (wantedItem(i, S.mcp.id)) {
    const src = await readText(i.claudeJson);
    const sh = src === undefined ? undefined : shareableMcp(src);
    if (sh?.ok) {
      const names = (o: Json): string[] => (isObj(o.mcpServers) ? Object.keys(o.mcpServers) : []);
      const have = new Set([...names(parseObj(await readText(mcpFile))), ...names(parseObj(await readText(join(i.folder, S.mcp.sourceFile))))]);
      mcp = Object.keys(sh.servers).filter((n) => !have.has(n)).sort();
      withoutKeys = [...sh.left].sort();
    }
  }
  return { plugins, mcp, withoutKeys, settingsFile, mcpFile };
}
