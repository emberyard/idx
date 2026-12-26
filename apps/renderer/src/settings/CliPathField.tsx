import { CLI_PATH, SETTING_HOMES } from '#config';
import { TriangleAlert } from 'lucide-react';
import { createContext, useContext, useRef, useState } from 'react';
import type { HostClient } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Fold, Input, toast, Tooltip } from '../ui';
import { useSettingReveal } from './reveal';
import { SettingRow, useHomeValue, useHostSettings } from './row';

/** The part of every CLI check the path line needs. */
export interface CheckLike { found: boolean; path?: string | undefined; tried: readonly string[] }

export type CliPathKey = 'claudePath' | 'geminiPath' | 'grokPath' | 'cursorPath' | 'kimiPath' | 'opencodePath' | 'dshPath';

/** What a CLI's path line, its Detect and "Detect all" need to know. Each CLI file exports one. */
export interface CliSpec<C extends CheckLike = CheckLike> {
  id: string;
  pathKey: CliPathKey;
  maxLength: number;
  statusTestId: string;
  /** `<cli>.check`, with `ignoreSetting` for Detect (exactly as the old Detect buttons ran it). */
  check(client: HostClient, p?: { ignoreSetting?: boolean }): Promise<C>;
  statusLine(c: C): string;
  /** The line is a warning (default: the CLI was not found). */
  warn?(c: C): boolean;
  /** Toast title when Detect finds nothing. */
  notFound: string;
  /** Toast title when the check itself fails. */
  detectFailed: string;
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- a card or "Detect all" holds specs of every CLI's own check type */
export type AnyCliSpec = CliSpec<any>;
/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above, for the handle */
export type AnyCliPath = CliPathHandle<any>;

/** Bumped by the page after "Detect all" so every card runs its own check again. */
export const CliRefreshContext = createContext<number>(0);

type Patch = ReturnType<typeof useHostSettings>['patch'];

/** Saves one path the way the old rows did: trimmed, only when it changed, one `settings.set { <key>: path }`. False when that write failed (the host already toasted why). */
export async function savePath(patch: Patch, spec: CliSpec, saved: string, path: string): Promise<boolean> {
  const next = path.trim();
  if (next === saved) return true;
  return patch({ [spec.pathKey]: next });
}

export interface CliPathHandle<C extends CheckLike = CheckLike> {
  spec: CliSpec<C>;
  value: string;
  ready: boolean;
  check: C | null;
  checking: boolean;
  checkError: string | null;
  detecting: boolean;
  /** A link or "Set path…" asked for this path: its card and field stay put for as long as the page is open. */
  asked: boolean;
  setDraft(v: string | null): void;
  draft: string | null;
  save(path: string): Promise<void>;
  detect(): Promise<void>;
}

/** One CLI's path: the saved value, the live check of it, Save (blur or Enter) and Detect. Same calls, same payloads as the rows it replaces. */
export function useCliPath<C extends CheckLike>(spec: CliSpec<C>): CliPathHandle<C> {
  const client = useClient();
  const host = useHostSettings();
  const m = useHomeValue<string>(spec.pathKey);
  const refresh = useContext(CliRefreshContext);
  const [nonce, setNonce] = useState(0);
  const check = useAsync(() => spec.check(client), [nonce, refresh]);
  const [draft, setDraft] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const wanted = useSettingReveal((s) => s.target?.key === spec.pathKey);
  const [asked, setAsked] = useState(wanted);
  if (wanted && !asked) setAsked(true);
  const saveSeq = useRef(0);
  const saved = typeof m.value === 'string' ? m.value : '';
  const value = draft ?? saved;
  const save = async (path: string) => {
    const mine = ++saveSeq.current;
    const next = path.trim();
    await savePath(host.patch, spec as CliSpec, saved, path);
    if (mine !== saveSeq.current) return;
    // A path typed while this save was in flight stays in the field.
    setDraft((d) => (d !== null && d.trim() === next ? null : d));
    setNonce((n) => n + 1);
  };
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await spec.check(client, { ignoreSetting: true });
      if (found.found && found.path) await save(found.path);
      else toast({ title: spec.notFound, description: `Looked in ${found.tried.length} places.`, tone: 'warning' });
    } catch (e) {
      toast({ title: spec.detectFailed, description: errorMessage(e), tone: 'error' });
    } finally {
      setDetecting(false);
    }
  };
  return { spec, value, ready: m.ready, check: check.data, checking: check.status === 'loading' && check.data === null, checkError: check.error, detecting, asked, setDraft, draft, save, detect };
}

/** The words under a path field: what will run, or why it cannot. */
export function pathStatus<C extends CheckLike>(h: CliPathHandle<C>): string {
  return h.checking ? 'Checking…' : h.check ? h.spec.statusLine(h.check) : h.checkError ? CLI_PATH.checkFailed : '';
}

/** One "Details" disclosure holding developer text. */
function Details({ id, children }: { id: string; children: React.ReactNode }) {
  return <Fold id={id} label="Details"><div className="pt-1">{children}</div></Fold>;
}

/**
 * ticket 792 (S13), ticket 1165: one path line for every CLI, the home row of its `<cli>Path` key. The status line is left-aligned under it. A CLI that is not
 * installed and has no path says so in one quiet line; "Set path…" in the card menu opens the field.
 */
export function CliPathLine<C extends CheckLike>({ cli }: { cli: CliPathHandle<C> }) {
  const { spec } = cli;
  const home = SETTING_HOMES[spec.pathKey];
  const label = home?.kind === 'setting' ? home.label : spec.pathKey;
  const status = pathStatus(cli);
  const found = cli.check ? cli.check.found : undefined;
  const warnLine = cli.check ? (spec.warn ? spec.warn(cli.check) : !cli.check.found) : false;
  // ticket 1183 r2: developer text (a path, where it came from, an env name) sits behind Details; only a problem or a quiet "not installed" line stays in view.
  const shown = found === true && !warnLine;
  const quiet = !cli.asked && !cli.value && found === false && status === CLI_PATH.missingHere;
  return (
    <SettingRow k={spec.pathKey} help=""
      below={shown ? (
        <Details id={`cli-path-${spec.id}`}>
          <p role="status" data-testid={spec.statusTestId} data-found={found === undefined ? undefined : String(found)}
            className="w-full break-all text-left type-meta text-muted-foreground">{status}</p>
        </Details>
      ) : (
        // A CLI that is not found says so in one quiet line; the full status (with the path and where it came from) is behind Details.
        <Tooltip bare label={status}>
        <p role="status" data-testid={spec.statusTestId} data-found={found === undefined ? undefined : String(found)}
          className="w-full truncate text-left type-meta text-muted-foreground">
          {warnLine && status !== CLI_PATH.missingHere ? <TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" /> : null}{status}
        </p>
        </Tooltip>
      )}>
      {quiet ? null : (
        <Input size="sm" aria-label={label} placeholder="Automatic" spellCheck={false} maxLength={spec.maxLength} className="w-100"
          disabled={!cli.ready} value={cli.value} onChange={(e) => cli.setDraft(e.target.value)}
          onBlur={() => { if (cli.draft !== null) void cli.save(cli.draft); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      )}
    </SettingRow>
  );
}

/**
 * "Detect all": every CLI's check with `ignoreSetting`, as the old Detect buttons ran it, in parallel; then the paths that were found are saved one after the
 * other (each `settings.set` returns the whole record, so two at once could put an old value back). Resolves with the names that were not found.
 */
export async function detectAllClis(client: HostClient, host: Pick<ReturnType<typeof useHostSettings>, 'patch' | 'data'>, specs: readonly AnyCliSpec[]): Promise<{ found: string[]; missing: string[]; failed: string[] }> {
  const runs = await Promise.all(specs.map((s) => s.check(client, { ignoreSetting: true }).then((r) => ({ s, r }), () => ({ s, r: null }))));
  const out = { found: [] as string[], missing: [] as string[], failed: [] as string[] };
  let current = host.data as Record<string, unknown> | null;
  for (const { s, r } of runs) {
    if (r === null) { out.failed.push(s.id); continue; }
    if (!r.found || !r.path) { out.missing.push(s.id); continue; }
    const saved = typeof current?.[s.pathKey] === 'string' ? (current[s.pathKey] as string) : '';
    // A failed write returns false (it does not throw). Continuing would save the next path on top of a failed one and then report every CLI as found.
    const ok = await savePath(host.patch, s as CliSpec, saved, r.path);
    if (!ok) throw new Error("A path wasn't saved");
    current = { ...current, [s.pathKey]: r.path };
    out.found.push(s.id);
  }
  return out;
}
