import { GEMINI_CLI, GEMINI_SIGN_IN, HEADLESS, SECRETS, SETTING_HOMES, type GeminiSignIn as Method } from '#config';
import { KeyRound, TriangleAlert, CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { preload } from '../host/preload';
import type { Profile, SecretsStatus } from '../host/rpc';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog, DialogFooter, Input, toast } from '../ui';
import { GEMINI_FREE_KEY_NOTE, GEMINI_FREE_PLANS_NOTE } from '../gemini/GeminiSetupNotice';
import { SettingRow } from './row';
import { useResync } from '../store/resync';

/** Where saved keys live, kept live from `secrets.changed`; null until the host answers. */
export function useSecretsStatus(): SecretsStatus | null {
  const client = useClient();
  const [status, setStatus] = useState<SecretsStatus | null>(null);
  const sync = useResync('gemini-key');
  useEffect(() => {
    let live = true;
    const off = client.on('secrets.changed', (s) => { if (live) setStatus(s); });
    client.call('secrets.status', {}).then((s) => { if (live) setStatus((cur) => (sync === 0 ? cur ?? s : s)); }, () => undefined);
    return () => { live = false; off(); };
  }, [client, sync]);
  return status;
}

/** Saving is possible (the key may still have to be loaded from the Keychain on the first save). */
export const canSaveIn = (s: SecretsStatus | null): boolean => s !== null && s.state !== 'unavailable';

/** The line under the key field: where the key is kept, or why it cannot be saved. */
export function SecretsNote({ status }: { status: SecretsStatus | null }) {
  if (status === null) return null;
  if (status.state === 'keychain' || status.state === 'locked' || status.state === 'secret-service') {
    return (
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <KeyRound aria-hidden className="size-icon-status" />{status.state === 'secret-service' ? HEADLESS.copy.secretService : SECRETS.copy.keychain}
      </p>
    );
  }
  // Ticket 701: `keyfile` (a headless host with no keyring) is a warning like the test key, not an error.
  const warning = status.state === 'insecure' || status.state === 'keyfile';
  return <p role={warning ? undefined : 'alert'} className={cn('text-xs', warning ? 'text-muted-foreground' : 'text-danger-text')}>{warning ? <TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" /> : <CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />}{status.message}</p>;
}

/**
 * Settings ▸ Profiles ▸ Reset saved keys…: the way out of a lost or foreign Keychain key. Main (which alone holds the
 * provider token) wipes every saved key on the host and deletes the wrapped key file; the next save makes a new key.
 */
export function ResetSavedKeys({ onReset, status }: { onReset(): void; status: SecretsStatus | null }) {
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  if (status === null || (!status.sealed && status.state !== 'unavailable')) return null;
  const confirm = async () => {
    setOpen(false);
    const r = await preload().resetSavedKeys().catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
    if (r.ok) { toast({ title: SECRETS.copy.resetDone }); onReset(); }
    else toast({ title: "Saved keys weren't reset", description: r.message, tone: 'error' });
  };
  const home = SETTING_HOMES['action:resetSavedKeys'];
  const words = home?.kind === 'setting' ? { label: home.label, help: home.help } : { label: 'Reset saved keys', help: undefined };
  return (
    <SettingRow label={words.label} help={words.help}>
      <Button size="sm" variant="secondary" className="text-danger-text" data-setting-action="action:resetSavedKeys" data-setting-key="action:resetSavedKeys" onClick={() => setOpen(true)}>{SECRETS.copy.resetLabel}</Button>
      <Dialog open={open} onOpenChange={setOpen} severity="danger" title={SECRETS.copy.resetTitle} description={SECRETS.copy.resetBody} initialFocusRef={cancel}>
        <DialogFooter>
          <Button ref={cancel} variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="danger" solid onClick={() => void confirm()}>{SECRETS.copy.resetConfirm}</Button>
        </DialogFooter>
      </Dialog>
    </SettingRow>
  );
}
