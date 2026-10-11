import { GEMINI_SIGN_IN, SECRETS, type GeminiSignIn as Method } from '#config';
import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Profile, SecretsStatus } from '../host/rpc';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Button, Input, toast } from '../ui';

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

/** The line under the key field: where the key is kept, or why it cannot be saved. */
function SecretsNote({ status }: { status: SecretsStatus | null }) {
  if (status === null) return null;
  if (status.state === 'keychain') {
    return (
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <KeyRound aria-hidden className="size-icon-status" />{SECRETS.copy.keychain}
      </p>
    );
  }
  return <p role={status.state === 'insecure' ? undefined : 'alert'} className={cn('text-xs', status.state === 'insecure' ? 'text-warning-foreground' : 'text-error-foreground')}>{status.message}</p>;
}

/** The API key is the default; the Antigravity login only once the user picks it for this profile. */
export function geminiSignIn(picked: Method | undefined): Method {
  return picked ?? GEMINI_SIGN_IN.defaultMethod;
}

/**
 * Settings ▸ Profiles for a Gemini profile: API key first (recommended by Google; setting it switches the driver
 * to `gemini`), the `agy` login second with Google's caveat. The key is write-only here: the host masks it.
 */
export function GeminiSignInPicker({ profile, onSaved }: { profile: Profile; onSaved(p: Profile): void }) {
  const client = useClient();
  const prefs = usePrefs();
  const method = geminiSignIn(prefs.geminiSignIn[profile.id]);
  const saved = profile.env[GEMINI_SIGN_IN.envKey];
  const [draft, setDraft] = useState('');
  const secrets = useSecretsStatus();
  // Fail closed: with no secure store (or before the app unlocks the host) a key cannot be saved.
  const canSave = secrets !== null && (secrets.state === 'keychain' || secrets.state === 'insecure');
  const pick = (m: Method) => prefs.update({ geminiSignIn: { ...prefs.geminiSignIn, [profile.id]: m } });
  const setKey = (value: string | null) =>
    client.call('profile.setEnv', { profileId: profile.id, name: GEMINI_SIGN_IN.envKey, value }).then((p) => {
      setDraft('');
      onSaved(p);
      toast(value === null ? { title: 'API key removed' } : { title: 'API key saved', description: 'New Gemini sessions use the gemini CLI.' });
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
          <span className={cn('pl-5 text-xs', m.id === 'agy' ? 'text-warning-foreground' : 'text-muted-foreground')}>{m.description}</span>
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
