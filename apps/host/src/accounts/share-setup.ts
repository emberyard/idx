import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readlink, realpath, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { ACCOUNTS, DATA_PERMISSIONS } from '@idx/protocol/config';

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
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (v === null || typeof v !== 'object') return;
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      if (S.riskyKeys.includes(k) || S.riskyKeyPattern.test(k)) risky.add(k);
      walk(child);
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
    const risky = S.riskyKeys.includes(k) || S.riskyKeyPattern.test(k) || scanSettings(JSON.stringify(v)).risky.length > 0;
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

interface Marker { copied: string[]; geminiSettings?: { hash: string; authType?: string } | undefined }
async function readMarker(folder: string): Promise<Marker> {
  try {
    const j = JSON.parse(await readFile(join(folder, MARKER), 'utf8')) as { copied?: unknown; geminiSettings?: { hash?: unknown; authType?: unknown } };
    const g = j.geminiSettings;
    return {
      copied: Array.isArray(j.copied) ? j.copied.filter((x): x is string => typeof x === 'string') : [],
      geminiSettings: g && typeof g.hash === 'string' ? { hash: g.hash, ...(typeof g.authType === 'string' ? { authType: g.authType } : {}) } : undefined,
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
    const tgt = await lst(target);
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
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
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

/** What the account's settings are right now, without changing anything (the "inherits" row). */
export async function inspectGeminiSettings(i: GeminiSettingsInput): Promise<SettingsRow> {
  const item = S.geminiSettingsItem;
  const source = join(i.sourceRoot, item.rel);
  const row = { id: item.id, label: item.label, source };
  if (!settingsWanted(i)) return { ...row, state: 'not-shared' };
  const src = await readText(source);
  if (src === undefined) return { ...row, state: 'missing' };
  const sh = geminiShareable(src);
  if (!sh.ok) return { ...row, state: 'not-shared', detail: S.copy.settingsUnreadable };
  const marker = await readMarker(i.folder);
  const cur = await readText(join(i.folder, ACCOUNTS.geminiSettingsRelative));
  if (cur === undefined || marker.geminiSettings === undefined) return { ...row, state: 'not-shared', detail: S.copy.geminiSettingsPending };
  if (sha(cur) !== marker.geminiSettings.hash) return { ...row, state: 'own', detail: S.copy.geminiSettingsEdited };
  return { ...row, state: 'refreshed', detail: sh.left.length > 0 ? `${S.copy.geminiSettingsOn} ${S.copy.geminiSettingsLeft(sh.left.slice(0, 5).join(', '))}` : S.copy.geminiSettingsOn };
}

/**
 * Writes the account's settings file for its mode. Idempotent; run at every start. Only the account's own file is written (never the
 * user's), mode 0600, and a file someone edited is kept as a backup first.
 */
export async function applyGeminiSettings(i: GeminiSettingsInput, now: number): Promise<SettingsRow> {
  const file = join(i.folder, ACCOUNTS.geminiSettingsRelative);
  const marker = await readMarker(i.folder);
  const cur = await readText(file);
  let shared: Json = {};
  if (settingsWanted(i)) {
    const src = await readText(join(i.sourceRoot, S.geminiSettingsItem.rel));
    const sh = src === undefined ? undefined : geminiShareable(src);
    if (sh?.ok) shared = sh.settings;
  }
  let own: Json = {};
  const authType = i.authType ?? marker.geminiSettings?.authType;
  if (authType !== undefined) own = { security: { auth: { selectedType: authType } } };
  else if (cur !== undefined) { try { const j = JSON.parse(cur) as Json; if (isObj(j) && isObj(j.security) && isObj(j.security.auth)) own = { security: { auth: j.security.auth } }; } catch { /* unreadable: starts fresh */ } }
  const next = `${JSON.stringify(mergeSettings(shared, own), null, 2)}\n`;
  const ours = marker.geminiSettings !== undefined && cur !== undefined && sha(cur) === marker.geminiSettings.hash;
  if (cur !== undefined && cur !== next) {
    // Not ours and not just the sign-in choice the app wrote before: someone edited it. Keep that copy.
    let onlyChoice = false;
    try { const j = JSON.parse(cur) as Json; onlyChoice = isObj(j) && Object.keys(j).length === 1 && isObj(j.security) && Object.keys(j.security).length === 1 && isObj(j.security.auth) && Object.keys(j.security.auth).length === 1; } catch { /* edited into non-JSON: back it up */ }
    if (!ours && !onlyChoice) await rename(file, `${file}.idx-backup-${now}`).catch(() => undefined);
  }
  if (cur !== next) {
    await mkdir(dirname(file), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    await writeFile(file, next, { mode: DATA_PERMISSIONS.fileMode });
  }
  const m2 = await readMarker(i.folder);
  await writeMarker(i.folder, m2.copied, { hash: sha(next), ...(authType !== undefined ? { authType } : {}) });
  return inspectGeminiSettings(i);
}
