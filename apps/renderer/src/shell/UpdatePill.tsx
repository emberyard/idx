import { NIGHTLY_CHANNEL, RENDERER, UPDATE_PILL } from '#config';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { preload, type UpdateStatus } from '../host/preload';
import { cn } from '../lib/cn';
import { Button, IconButton, Tooltip } from '../ui';
import { requestRestart, useRestartSheet } from './restartSheetState';
import { RetryIcon } from '../ui/icons';

const KEY = RENDERER.storage.updateDismissed;
const readDismissed = (): string | null => {
  try { return localStorage.getItem(KEY); } catch { return null; }
};

/** The live update status: the real one first (an update may already be downloaded), then every change. */
export function useUpdateStatus(): UpdateStatus {
  const [status, setStatus] = useState<UpdateStatus>({ state: 'idle' });
  useEffect(() => {
    let live = false;
    const off = preload().update.onStatus((s) => { live = true; setStatus(s); });
    void preload().update.getStatus().then((s) => { if (!live) setStatus(s); }).catch(() => {});
    return off;
  }, []);
  return status;
}

/**
 * A downloaded update shows here, in the top bar of every window, not only in Settings ▸ About. Calm: no
 * colour alarm; it only fades in (ticket 61 `base`). "Not now" hides it for that version (in every window); a newer download shows it again.
 * Restart goes through main, which asks first when chats are running (the ⌘Q guard).
 */
export function UpdatePill({ compact = false }: { compact?: boolean }) {
  const status = useUpdateStatus();
  const [dismissed, setDismissed] = useState<string | null>(readDismissed);
  const installing = useRestartSheet().stage === 'installing';
  const busy = installing || (status.state === 'ready' && status.installing === true);
  useEffect(() => {
    // another window dismissed it
    const on = (e: StorageEvent) => { if (e.key === KEY) setDismissed(e.newValue); };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, []);
  if (status.state !== 'ready' || status.skipped || dismissed === status.version) return null;
  const { version } = status;
  // ticket 1558: the click opens the in-app sheet at once (it asks which chats are running); the sheet installs.
  const dismiss = () => {
    try { localStorage.setItem(KEY, version); } catch { /* still hidden in this window */ }
    setDismissed(version);
  };
  // ticket 1363 (Nightly): Restart was clicked but the update did not install. Say why in plain words and offer "Try again".
  const failed = status.applyError;
  const label = status.restartOnly ? NIGHTLY_CHANNEL.words.olderBuild : failed ? UPDATE_PILL.notApplied(version) : UPDATE_PILL.label(version);
  // ticket 1191: the hover text is the kit tooltip (the notes are also the pill's description).
  const hint = [compact || failed ? label : '', failed ?? '', ...(status.notes ?? [])].filter(Boolean).join('\n');
  return (
    <Tooltip bare label={hint}>
    <div role="status" aria-label={failed ? `${label}. ${failed}` : label} aria-description={hint || undefined} data-testid="update-pill" data-state={failed ? 'not-applied' : 'ready'}
      className={cn('app-no-drag inline-flex h-control-sm animate-popup-in items-center gap-1 rounded-full border border-border bg-popover pr-1 text-sm text-muted-foreground', compact ? 'pl-1' : 'pl-3', failed ? 'min-w-0 shrink' : 'shrink-0')}>
      {compact ? null : <span className={failed ? 'shrink-0' : 'truncate'}>{label}</span>}
      {compact || !failed ? null : <span data-testid="update-pill-reason" className="min-w-0 max-w-96 truncate text-foreground">{failed}</span>}
      <Button size="sm" variant="secondary" disabled={busy} onClick={(e) => requestRestart(e.currentTarget)}>
        <RetryIcon aria-hidden />{busy ? UPDATE_PILL.restarting : failed ? UPDATE_PILL.tryAgain : UPDATE_PILL.restart}
      </Button>
      <IconButton label={UPDATE_PILL.dismiss} size="xs" shape="round" variant="quiet" onClick={dismiss}>
        <X />
      </IconButton>
    </div>
    </Tooltip>
  );
}
