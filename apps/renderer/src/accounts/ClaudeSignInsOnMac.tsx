import { ACCOUNTS, CLAUDE_SIGNINS } from '#config';
import { Check, CircleAlert, FolderKey } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ClaudeSignInCandidate, FolderValidation } from '../host/rpc';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { Fold, Input, Listbox, Loader } from '../ui';
import { useResync } from '../store/resync';

const S = CLAUDE_SIGNINS.copy;
const MARK = { ok: '✓', warn: '!', block: '✕' } as const;
const TONE = { ok: 'text-muted-foreground', warn: 'text-foreground', block: 'text-danger-text' } as const;

/** What the person picked: a found folder or one typed by hand (after its checks pass). */
export interface PickedSignIn { path: string; name: string; kind: 'slot' | 'config' }

/** `~/.claude-work` for a path under the home folder (the home folder is the parent of the found folders). */
export const shortPath = (path: string, home: string | null): string => (home && path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path);

/** The suggested label for a typed path's last part (`.claude-work` → "work"), else the part itself. */
export const nameFromPath = (path: string): string => {
  const last = path.replace(/\/+$/, '').split('/').at(-1) ?? '';
  return /^\.claude-(.+)$/.exec(last)?.[1] ?? last;
};

/** ticket 1340: the found list. Asked once when this shows (the person chose it); names only, nothing is read or added. */
export function useClaudeSignIns(enabled: boolean): { list: ClaudeSignInCandidate[] | null; failed: boolean } {
  const client = useClient();
  const [list, setList] = useState<ClaudeSignInCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const sync = useResync('claude-sign-ins');
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    client.call('account.claudeSignIns', {}).then((r) => { if (live) setList(r); }, () => { if (live) { setList([]); setFailed(true); } });
    return () => { live = false; };
  }, [client, enabled, sync]);
  return { list, failed };
}

/**
 * ticket 1340 "Use a sign-in already on this Mac": the Keychain slot folders and Claude folders in the home folder, each shown by its path,
 * plus a field to type a slot folder. A pick only fills the form; the account is added by the form's own Add button.
 */
export function ClaudeSignInsOnMac({ picked, onPick }: { picked: PickedSignIn | null; onPick(p: PickedSignIn | null): void }) {
  const client = useClient();
  const { list } = useClaudeSignIns(true);
  const home = list?.[0] ? list[0].path.slice(0, list[0].path.lastIndexOf('/')) : null;
  const [typed, setTyped] = useState('');
  const [hover, setHover] = useState<string | null>(null);
  const [check, setCheck] = useState<FolderValidation | undefined>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const path = typed.trim();
    if (path === '') { setCheck(undefined); return; }
    let live = true;
    setBusy(true);
    const timer = setTimeout(() => {
      client.call('account.validateSlot', { path }).then(
        (r) => { if (!live) return; setCheck(r); if (r.ok) onPick({ path: r.path, name: nameFromPath(r.path), kind: 'slot' }); else if (picked && picked.path === r.path) onPick(null); },
        () => { if (live) setCheck(undefined); },
      ).finally(() => { if (live) setBusy(false); });
    }, ACCOUNTS.validate.debounceMs);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onPick is the parent's setter
  }, [client, typed]);
  return (
    <div data-testid="claude-signins" className="flex flex-col gap-2 text-xs">
      <p className="text-muted-foreground">{S.intro}</p>
      {list === null ? (
        <p role="status" className="flex items-center gap-2 text-muted-foreground"><span className="inline-flex size-icon-sm items-center justify-center"><Loader /></span>{S.looking}</p>
      ) : list.length === 0 ? (
        <p data-testid="claude-signins-none" className="text-muted-foreground">{S.none}</p>
      ) : (
        <div data-testid="claude-signins-list" className="rounded-md border border-border">
          <Listbox id="claude-signins-list" label={S.heading} activeId={hover ?? picked?.path ?? null} onActiveChange={setHover} emptyText={S.none}
            onSelect={(id) => { const c = list.find((x) => x.path === id); if (!c) return; setTyped(''); onPick({ path: c.path, name: c.name, kind: c.kind }); }}
            options={list.map((c) => ({
              id: c.path, label: shortPath(c.path, home), icon: <FolderKey aria-hidden />,
              description: c.usedBy ? S.added(c.usedBy) : c.kind === 'slot' ? S.slot : S.config,
              ...(c.usedBy ? { disabled: true } : {}),
              ...(picked?.path === c.path ? { trail: <Check aria-label={S.picked(shortPath(c.path, home))} className="shrink-0" /> } : {}),
            }))} />
        </div>
      )}
      <label className="flex flex-col gap-1 text-muted-foreground">
        <span className="text-foreground">{S.typeLabel}</span>
        <Input aria-label={S.typeLabel} placeholder="~/.claude-work" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="claude-slot-typed" />
        <span>{S.typeHint}</span>
      </label>
      <Fold label={S.curiousLabel} data-testid="claude-slot-curious"><p className="pt-1 text-muted-foreground">{S.curious}</p></Fold>
      {typed.trim() !== '' ? (
        <ul data-testid="claude-slot-checks" aria-busy={busy} className="flex flex-col gap-0.5">
          {busy && !check ? <li className="text-muted-foreground">{S.checking}</li> : null}
          {(check?.checks ?? []).map((c) => (
            <li key={c.id} data-check={c.id} data-state={c.state} className={cn('flex gap-1.5', TONE[c.state])}>
              <span aria-hidden className="w-3 shrink-0 text-center">{c.state === 'block' ? <CircleAlert className="size-3" /> : MARK[c.state]}</span><span>{c.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
