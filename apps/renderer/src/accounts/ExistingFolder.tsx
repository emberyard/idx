import { ACCOUNTS } from '#config';
import { useEffect, useState } from 'react';
import type { FolderValidation } from '../host/rpc';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { Button, Input } from '../ui';

const V = ACCOUNTS.validate.copy;
const MARK = { ok: '✓', warn: '!', block: '✕' } as const;
const TONE = { ok: 'text-muted-foreground', warn: 'text-warning-foreground', block: 'text-error-foreground' } as const;

/**
 * Ticket 281 "Use an existing folder": pick (or paste) a folder you already keep a sign-in in, and see the checks as a table
 * before anything is saved. Used as it is: never moved, never deleted, nothing added to it by the app. Reports validity upward.
 */
export function ExistingFolder({ provider, value, onChange, onValid, selfId }: {
  provider: 'claude' | 'gemini'; value: string; onChange(path: string): void; onValid(ok: boolean): void; selfId?: string | undefined;
}) {
  const client = useClient();
  const [result, setResult] = useState<FolderValidation | undefined>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const path = value.trim();
    if (path === '') { setResult(undefined); onValid(false); return; }
    let live = true;
    setBusy(true);
    onValid(false);
    const timer = setTimeout(() => {
      client.call('account.validateFolder', { provider, path, ...(selfId ? { selfId } : {}) }).then(
        (r) => { if (live) { setResult(r); onValid(r.ok); } },
        () => { if (live) { setResult(undefined); onValid(false); } },
      ).finally(() => { if (live) setBusy(false); });
    }, ACCOUNTS.validate.debounceMs);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onValid is a setter from the parent
  }, [client, provider, value, selfId]);
  const choose = () => { void preload().pickFolder({ title: V.pickTitle, buttonLabel: 'Use this folder' }).then((p) => { if (p) onChange(p); }); };
  return (
    <div data-testid="existing-folder" className="flex flex-col gap-2 text-xs">
      <label className="flex flex-col gap-1 text-muted-foreground">
        <span className="text-foreground">{V.pasteLabel}</span>
        <span className="flex items-center gap-2">
          <Input aria-label={V.pasteLabel} placeholder="~/.claude-work" autoComplete="off" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
          <Button type="button" size="sm" variant="outline" onClick={choose}>{V.pick}</Button>
        </span>
      </label>
      <p className="text-muted-foreground">{V.hint}</p>
      {value.trim() !== '' ? (
        <ul data-testid="folder-checks" aria-busy={busy} className="flex flex-col gap-0.5">
          {busy && !result ? <li className="text-muted-foreground">{V.checking}</li> : null}
          {(result?.checks ?? []).map((c) => (
            <li key={c.id} data-check={c.id} data-state={c.state} className={cn('flex gap-1.5', TONE[c.state])}>
              <span aria-hidden className="w-3 shrink-0 text-center">{MARK[c.state]}</span><span>{c.text}</span>
            </li>
          ))}
          {result?.ok ? <li className="text-muted-foreground">{V.adopted}</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
