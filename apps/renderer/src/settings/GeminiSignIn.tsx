import { AGY_CHAT, GEMINI_CLI, GEMINI_SIGN_IN, SECRETS, type GeminiSignIn as Method } from '#config';
import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { preload } from '../host/preload';
import type { Profile, SecretsStatus } from '../host/rpc';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog, Input, toast } from '../ui';
import { GEMINI_FREE_KEY_NOTE, GEMINI_FREE_PLANS_NOTE } from '../gemini/GeminiSetupNotice';

/** Where saved keys live, kept live from `secrets.changed`; null until the host answers. */
export function useSecretsStatus(): SecretsStatus | null {
  const client = useClient();
  const [status, setStatus] = useState<SecretsStatus | null>(null);
  useEffect(() => {
    let live = true;
    const off = client.on('secrets.changed', (s) => { if (live) setStatus(s); });
    client.call('secrets.status', {}).then((s) => { if (live) setStatus((cur) => cur ?? s); }, () => undefined);
    return () => { live = false; off(); };
  }, [client]);
  return status;
}

/** Saving is possible (the key may still have to be loaded from the Keychain on the first save). */
const canSaveIn = (s: SecretsStatus | null): boolean => s !== null && s.state !== 'unavailable';

/** The line under the key field: where the key is kept, or why it cannot be saved. */
function SecretsNote({ status }: { status: SecretsStatus | null }) {
  if (status === null) return null;
  if (status.state === 'keychain' || status.state === 'locked') {
    return (
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <KeyRound aria-hidden className="size-icon-status" />{SECRETS.copy.keychain}
      </p>
    );
  }
  return <p role={status.state === 'insecure' ? undefined : 'alert'} className={cn('text-xs', status.state === 'insecure' ? 'text-warning-foreground' : 'text-error-foreground')}>{status.message}</p>;
}

/**
 * Settings ▸ Profiles ▸ Reset saved keys…: the way out of a lost or foreign Keychain key. Main (which alone holds the
 * provider token) wipes every saved key on the host and deletes the wrapped key file; the next save makes a new key.
 */
export function ResetSavedKeys({ onReset }: { onReset(): void }) {
  const status = useSecretsStatus();
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  if (status === null || (!status.sealed && status.state !== 'unavailable')) return null;
  const confirm = async () => {
    setOpen(false);
    const r = await preload().resetSavedKeys().catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
    if (r.ok) { toast({ title: SECRETS.copy.resetDone }); onReset(); }
    else toast({ title: "Saved keys weren't reset", description: r.message, tone: 'error' });
  };
  return (
    <div className="flex justify-end px-4 py-3">
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{SECRETS.copy.resetLabel}</Button>
      <Dialog open={open} onOpenChange={setOpen} title={SECRETS.copy.resetTitle} description={SECRETS.copy.resetBody} initialFocusRef={cancel}>
        <div className="flex justify-end gap-2 p-4">
          <Button ref={cancel} variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="destructive" onClick={() => void confirm()}>{SECRETS.copy.resetConfirm}</Button>
        </div>
      </Dialog>
    </div>
  );
}

/**
 * The API key is the default; an Antigravity login only once the user picks it for this profile. A business
 * Antigravity sign-in lives in the profile env (the host gates the chat view on it, ticket 70), so it wins over prefs.
 */
export function geminiSignIn(picked: Method | undefined, env?: Readonly<Record<string, string>>): Method {
  // Env values are masked on the wire; the host only ever sets this one to `business`, so presence is enough here.
  if (env !== undefined && AGY_CHAT.accountEnv in env) return 'agy-business';
  if (picked === 'agy-business') return 'agy';
  return picked ?? GEMINI_SIGN_IN.defaultMethod;
}

/**
 * Settings ▸ Profiles for a Gemini profile: API key first (recommended by Google; setting it switches the driver
 * to `gemini`), the `agy` login second with Google's caveat. The key is write-only here: the host masks it.
 */
export function GeminiSignInPicker({ profile, onSaved }: { profile: Profile; onSaved(p: Profile): void }) {
  const client = useClient();
  const prefs = usePrefs();
  const method = geminiSignIn(prefs.geminiSignIn[profile.id], profile.env);
  const saved = profile.env[GEMINI_SIGN_IN.envKey];
  const [draft, setDraft] = useState('');
  const secrets = useSecretsStatus();
  // Fail closed: with no usable store a key cannot be saved (the reason and Reset saved keys… are shown).
  const canSave = canSaveIn(secrets);
  const isBusiness = AGY_CHAT.accountEnv in profile.env;
  const pick = (m: Method) => {
    prefs.update({ geminiSignIn: { ...prefs.geminiSignIn, [profile.id]: m } });
    // The account type is host-visible profile env (not a secret): it decides chat view vs terminal for agy.
    const want = m === 'agy-business';
    if (want === isBusiness) return;
    client.call('profile.setEnv', { profileId: profile.id, name: AGY_CHAT.accountEnv, value: want ? AGY_CHAT.businessValue : null }).then(onSaved,
      (e: unknown) => toast({ title: "The account type wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  const setKey = (value: string | null) =>
    client.call('profile.setEnv', { profileId: profile.id, name: GEMINI_SIGN_IN.envKey, value }).then((p) => {
      setDraft('');
      onSaved(p);
      toast(value === null ? { title: 'API key removed' } : { title: 'API key saved', description: 'New Gemini chats use the gemini CLI.' });
    }, (e: unknown) => toast({ title: "The key wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  return (
    <div role="radiogroup" aria-label={`${profile.label} sign-in`} className="flex w-full flex-col gap-2">
      {GEMINI_SIGN_IN.methods.map((m) => (
        <label key={m.id} className={cn('flex cursor-pointer flex-col gap-1 rounded-lg border p-3', m.id === method ? 'border-ring' : 'border-border')}>
          <span className="flex items-center gap-2 text-sm font-medium">
            <input type="radio" name={`gemini-sign-in-${profile.id}`} className="accent-primary" checked={m.id === method}
              onChange={() => pick(m.id)} aria-label={m.label} />
            {m.label}
          </span>
          <span className={cn('pl-5 text-xs', m.id === 'agy' || m.id === 'agy-business' ? 'text-warning-foreground' : 'text-muted-foreground')}>{m.description}</span>
        </label>
      ))}
      {method === 'api-key' ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            {saved !== undefined ? <code aria-label="Saved API key" className="font-mono text-2xs text-muted-foreground">{`${GEMINI_SIGN_IN.envKey}=${saved}`}</code> : null}
            <Input type="password" autoComplete="off" spellCheck={false} aria-label="Gemini API key" className="flex-1" disabled={!canSave}
              placeholder={saved === undefined ? 'Paste your API key' : 'Replace the key'} value={draft} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && canSave && draft.trim()) void setKey(draft.trim()); }} />
            <Button size="sm" disabled={!canSave || !draft.trim()} onClick={() => void setKey(draft.trim())}>Save</Button>
            {saved !== undefined ? <Button size="sm" variant="outline" onClick={() => void setKey(null)}>Remove</Button> : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Get a key from{' '}
            <button type="button" className="text-foreground underline decoration-muted-foreground/50 underline-offset-2 transition-quick hover:decoration-foreground"
              onClick={() => void preload().openExternal(GEMINI_CLI.apiKeyUrl)}>Google AI Studio</button>. {GEMINI_FREE_KEY_NOTE}
          </p>
          <p className="text-xs text-muted-foreground">{GEMINI_FREE_PLANS_NOTE}</p>
          <SecretsNote status={secrets} />
        </div>
      ) : saved !== undefined ? (
        <div className="flex items-center gap-2">
          <p className="flex-1 text-xs text-muted-foreground">A saved API key takes precedence. Remove it to use the Antigravity login.</p>
          <Button size="sm" variant="outline" onClick={() => void setKey(null)}>Remove key</Button>
        </div>
      ) : null}
    </div>
  );
}
