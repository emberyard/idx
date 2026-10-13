import { type FormEvent, useState } from 'react';
import type { Profile } from '../host/rpc';
import { useClient } from '../store/context';
import { Button, Input, toast } from '../ui';

/** A shell-style variable name (what the profile's Claude process can read). */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const PROFILE_ENV_HELP = "Added to this profile's Claude process and the MCP servers it starts. Applies to chats started after you save.";
/** The same help for a Gemini account: its variables go to that account's Gemini CLI, not to a Claude process. */
export const PROFILE_ENV_HELP_GEMINI = "Added to this profile's Gemini CLI and the MCP servers it starts. Applies to chats started after you save.";

/**
 * Settings ▸ Profiles: a Claude profile's own environment variables (e.g. an MCP server's API key). Values go to the
 * host's secret store and are never shown back; Remove clears one.
 */
export function ProfileEnvEditor({ profile, onSaved }: { profile: Profile; onSaved(): void }) {
  const client = useClient();
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const badName = trimmed !== '' && !ENV_NAME.test(trimmed);
  const save = async (key: string, v: string | null, what: string) => {
    setBusy(true);
    try {
      await client.call('profile.setEnv', { profileId: profile.id, name: key, value: v });
      onSaved();
      return true;
    } catch (e) {
      toast({ title: what, description: e instanceof Error ? e.message : String(e), tone: 'error' });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!trimmed || badName || !value) return;
    if (await save(trimmed, value, "Variable wasn't saved")) { setName(''); setValue(''); }
  };
  const keys = Object.keys(profile.env);
  return (
    <div className="flex flex-col gap-2">
      {keys.length > 0 ? (
        <ul aria-label={`${profile.label} variables`} className="flex flex-col gap-1">
          {keys.map((k) => (
            <li key={k} className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">{`${k}=••••`}</code>
              <Button size="xs" variant="ghost-muted" disabled={busy} aria-label={`Remove ${k}`}
                onClick={() => void save(k, null, "Variable wasn't removed")}>Remove</Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form aria-label={`Add variable to ${profile.label}`} onSubmit={(e) => void submit(e)} className="flex flex-wrap items-center gap-2">
        <Input aria-label="Variable name" placeholder="NAME" value={name} autoComplete="off" spellCheck={false}
          aria-invalid={badName || undefined} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 font-mono" />
        <Input aria-label="Variable value" type="password" placeholder="Value" value={value} autoComplete="off"
          onChange={(e) => setValue(e.target.value)} className="min-w-0 flex-1" />
        <Button type="submit" size="sm" variant="outline" aria-label="Save variable" disabled={busy || !trimmed || badName || !value}>Save</Button>
      </form>
      {badName ? <p role="alert" className="text-xs text-error-foreground">Use letters, digits and _ only, not starting with a digit.</p> : null}
      <p className="text-xs text-muted-foreground">{profile.provider === 'gemini' ? PROFILE_ENV_HELP_GEMINI : PROFILE_ENV_HELP}</p>
    </div>
  );
}
