import { ACCOUNT_KINDS, ACCOUNT_KIND_INFO, ACCOUNTS, AGY_CHAT, LIST_CAPS, PRODUCT_NAME, type AccountKindId } from '#config';
import { ChevronDown, Plus } from 'lucide-react';
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { AccountConfig, AccountStatus, Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import { isMetered, kindInfo } from '../store/profiles';
import { Button, Dialog, DropdownMenu, Input, toast } from '../ui';
import { AccountIcon, MeteredBadge, StatusLine, accountKind } from '../accounts/parts';
import { ProfileEnvEditor } from './ProfileEnv';
import { ResetSavedKeys, SecretsNote, canSaveIn, useSecretsStatus } from './GeminiSignIn';
import { Card } from './parts';
import { ListFilter, ShowAllButton, useCappedList } from '../ui/ListControls';

type Field = { key: keyof AccountConfig; label: string; placeholder?: string; secret?: boolean; advanced?: boolean; hint?: string };
/** What each account type asks for (ticket 68; env names in ACCOUNTS / account-env.ts). Model ids are typed by the user. */
const FIELDS: Record<AccountKindId, Field[]> = {
  'claude-default': [],
  'gemini-default': [],
  'claude-subscription': [
    { key: 'configDir', label: 'Use an existing Claude Code config folder', placeholder: '~/.claude-work', advanced: true, hint: `CLAUDE_CONFIG_DIR. Empty = ${PRODUCT_NAME} keeps one for this account.` },
    { key: 'secureStorageDir', label: 'Keychain slot folder', placeholder: '~/.claude-o4v', advanced: true, hint: 'CLAUDE_SECURESTORAGE_CONFIG_DIR: picks which saved login the Keychain hands Claude Code.' },
  ],
  'claude-api-key': [{ key: 'apiKey', label: 'Console API key', placeholder: 'sk-ant-…', secret: true }],
  'claude-bedrock': [
    { key: 'awsProfile', label: 'AWS profile', placeholder: 'default', hint: 'From ~/.aws (SSO or keys). Or fill in access keys below.' },
    { key: 'region', label: 'Region', placeholder: 'us-east-1', hint: 'AWS_REGION. Optional when the profile sets one.' },
    { key: 'awsAccessKeyId', label: 'Access key ID', secret: true, advanced: true },
    { key: 'awsSecretAccessKey', label: 'Secret access key', secret: true, advanced: true },
    { key: 'awsSessionToken', label: 'Session token', secret: true, advanced: true },
    { key: 'awsBearerToken', label: 'Bedrock API key', secret: true, advanced: true, hint: 'AWS_BEARER_TOKEN_BEDROCK; used instead of AWS credentials.' },
    { key: 'model', label: 'Model id', advanced: true, hint: 'ANTHROPIC_MODEL, e.g. an inference profile id.' },
    { key: 'opusModel', label: 'Opus model id', advanced: true },
    { key: 'sonnetModel', label: 'Sonnet model id', advanced: true },
    { key: 'haikuModel', label: 'Haiku model id', advanced: true },
  ],
  'claude-vertex': [
    { key: 'gcpProject', label: 'Google Cloud project', placeholder: 'my-project' },
    { key: 'region', label: 'Region', placeholder: 'global', hint: 'CLOUD_ML_REGION. Sign in with `gcloud auth application-default login`.' },
    { key: 'gcpCredentialsFile', label: 'Credentials file', advanced: true, hint: `GOOGLE_APPLICATION_CREDENTIALS (a path; ${PRODUCT_NAME} never opens it).` },
    { key: 'model', label: 'Model id', advanced: true },
    { key: 'opusModel', label: 'Opus model id', advanced: true },
    { key: 'sonnetModel', label: 'Sonnet model id', advanced: true },
    { key: 'haikuModel', label: 'Haiku model id', advanced: true },
  ],
  'gemini-api-key': [{ key: 'apiKey', label: 'Gemini API key', placeholder: 'AIza…', secret: true, hint: 'From Google AI Studio.' }],
  'gemini-google': [
    { key: 'gcpProject', label: 'Google Cloud project', hint: 'GOOGLE_CLOUD_PROJECT, for Code Assist Standard / Enterprise.' },
    { key: 'geminiHome', label: 'Use an existing Gemini home folder', advanced: true, hint: `GEMINI_CLI_HOME. Empty = ${PRODUCT_NAME} keeps one for this account.` },
  ],
  'gemini-vertex': [
    { key: 'gcpProject', label: 'Google Cloud project', placeholder: 'my-project' },
    { key: 'region', label: 'Location', placeholder: 'us-central1' },
    { key: 'googleApiKey', label: 'Vertex API key (express mode)', secret: true, advanced: true },
    { key: 'gcpCredentialsFile', label: 'Credentials file', advanced: true },
  ],
};

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Gemini accounts that sign in with Google (not a key or Vertex): agy can use the same login (ticket 70). */
const AGY_KINDS: readonly AccountKindId[] = ['gemini-default', 'gemini-google'];

/**
 * Ticket 70 in Accounts: whether this account's Antigravity sign-in is a business one. Stored as host-visible profile env
 * (not a secret); the host runs agy in the chat view only when it is set, else agy stays in the terminal.
 */
export function AgyBusinessToggle({ account, onChanged }: { account: Profile; onChanged(): void }) {
  const client = useClient();
  const saved = AGY_CHAT.accountEnv in account.env;
  // Optimistic: the box follows the click at once (a second click before the profile refresh lands must not resend the old value).
  const [on, setOn] = useState(saved);
  useEffect(() => setOn(saved), [saved]);
  const set = (want: boolean) => {
    setOn(want);
    client.call('profile.setEnv', { profileId: account.id, name: AGY_CHAT.accountEnv, value: want ? AGY_CHAT.businessValue : null }).then(onChanged,
      (e: unknown) => { setOn(saved); toast({ title: "The account type wasn't saved", description: errText(e), tone: 'error' }); });
  };
  return (
    <label data-testid="agy-business-toggle" className="flex cursor-pointer items-start gap-2 text-xs">
      <input type="checkbox" className="mt-0.5 accent-primary" checked={on} onChange={(e) => void set(e.target.checked)} aria-label={AGY_CHAT.copy.businessToggle} />
      <span className="flex flex-col gap-0.5">
        <span className="text-foreground">{AGY_CHAT.copy.businessToggle}</span>
        <span className="text-muted-foreground">{AGY_CHAT.copy.businessToggleHint}</span>
      </span>
    </label>
  );
}

/** The fields of one account type, as a form. Secret fields never show a value; typing one replaces it. */
function ConfigFields({ kind, values, saved, onChange }: {
  kind: AccountKindId; values: Record<string, string>; saved?: AccountConfig | undefined; onChange(key: string, v: string): void;
}) {
  const [advanced, setAdvanced] = useState(false);
  const fields = FIELDS[kind];
  const visible = fields.filter((f) => !f.advanced || advanced || (saved?.[f.key] ?? '') !== '');
  const hasAdvanced = fields.some((f) => f.advanced);
  if (fields.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {visible.map((f) => (
        <label key={f.key} className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span className="text-foreground">{f.label}</span>
          <Input aria-label={f.label} type={f.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false}
            placeholder={f.secret && saved?.[f.key] ? `Saved ${saved[f.key]} · type to replace` : f.placeholder}
            value={values[f.key] ?? (f.secret ? '' : (saved?.[f.key] ?? ''))} onChange={(e) => onChange(f.key, e.target.value)} />
          {f.hint ? <span>{f.hint}</span> : null}
        </label>
      ))}
      {hasAdvanced && !advanced ? (
        <button type="button" className="self-start text-xs text-muted-foreground underline decoration-muted-foreground/50 underline-offset-2" onClick={() => setAdvanced(true)}>
          Advanced…
        </button>
      ) : null}
    </div>
  );
}

function AddAccount({ onAdded }: { onAdded(p: Profile): void }) {
  const client = useClient();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<AccountKindId>('claude-subscription');
  const [label, setLabel] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const addable = ACCOUNT_KINDS.filter((k) => ACCOUNT_KIND_INFO[k].addable);
  const info = ACCOUNT_KIND_INFO[kind];
  const secrets = useSecretsStatus();
  // Fail closed (ticket 34 rule): with no usable secret store a key cannot be saved.
  const needsStore = FIELDS[kind].some((f) => f.secret && (values[f.key] ?? '').trim() !== '');
  const blocked = needsStore && !canSaveIn(secrets);
  const reset = () => { setLabel(''); setValues({}); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const name = label.trim() || info.label;
    setBusy(true);
    try {
      const config = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''));
      const p = await client.call('account.create', { kind, label: name, config });
      setOpen(false);
      reset();
      onAdded(p);
      toast({ title: `${name} added`, ...(info.signIn ? { description: 'Use Sign in to log in with its own CLI login.' } : {}) });
    } catch (err) {
      toast({ title: "The account wasn't added", description: errText(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus />Add account</Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }} title="Add an account" initialFocusRef={first}>
        <form aria-label="Add an account" onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 p-4">
          <DropdownMenu label="Account type" align="start"
            entries={addable.map((k) => ({
              kind: 'item', id: k, label: ACCOUNT_KIND_INFO[k].label, checked: k === kind,
              description: `${ACCOUNT_KIND_INFO[k].description}${ACCOUNT_KIND_INFO[k].metered ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}`,
              onSelect: () => { setKind(k); setValues({}); },
            }))}
            trigger={(p) => (
              <Button {...p} type="button" variant="outline" size="sm" aria-label={`Account type: ${info.label}`} className="justify-between">
                <span className="flex items-center gap-2"><AccountIcon account={{ kind, provider: info.provider }} />{info.label}</span><ChevronDown />
              </Button>
            )} />
          <p className="text-xs text-muted-foreground">{info.description}</p>
          {info.metered ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><MeteredBadge />Never picked on its own; asks once per project.</p> : null}
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span className="text-foreground">Name</span>
            <Input ref={first} aria-label="Account name" placeholder={info.label} value={label} maxLength={ACCOUNTS.labelMax} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <ConfigFields kind={kind} values={values} onChange={(k, v) => setValues((cur) => ({ ...cur, [k]: v }))} />
          {FIELDS[kind].some((f) => f.secret) ? <SecretsNote status={secrets} /> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy || blocked}>Add</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

function AccountRow({ account, status, checking, onCheck, onChanged }: {
  account: Profile; status: AccountStatus | undefined; checking: boolean; onCheck(): void; onChanged(): void;
}) {
  const client = useClient();
  const actions = useActions();
  const info = kindInfo(account);
  const kind = accountKind(account);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [name, setName] = useState(account.label);
  const [removing, setRemoving] = useState(false);
  const cancelRemove = useRef<HTMLButtonElement>(null);
  const builtIn = !info.addable;
  const save = async () => {
    try {
      const config: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(values)) config[k] = v.trim() === '' ? null : v.trim();
      await client.call('account.update', { id: account.id, ...(name.trim() && name.trim() !== account.label ? { label: name.trim() } : {}), config });
      setValues({});
      setEditing(false);
      onChanged();
      onCheck();
    } catch (e) {
      toast({ title: "Changes weren't saved", description: errText(e), tone: 'error' });
    }
  };
  const remove = async () => {
    setRemoving(false);
    try {
      await client.call('account.delete', { id: account.id });
      onChanged();
      toast({ title: `${account.label} removed`, description: 'Its chats now use your default account.' });
    } catch (e) {
      toast({ title: "The account wasn't removed", description: errText(e), tone: 'error' });
    }
  };
  return (
    <div data-account={account.id} data-account-kind={kind} className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex items-center gap-3">
        <AccountIcon account={account} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="flex items-center gap-2 text-sm font-medium"><span className="truncate">{account.label}</span>{isMetered(account) ? <MeteredBadge /> : null}</p>
          <p className="truncate text-xs text-muted-foreground">{info.label}{account.folder ? ` · ${account.folder}` : ''}</p>
          <StatusLine status={status} pending={checking} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {info.signIn ? <Button size="sm" variant="outline" aria-label={`Sign in ${account.label}`} onClick={() => void actions.signInAccount(account.id)}>Sign in</Button> : null}
          <Button size="sm" variant="ghost" disabled={checking} aria-label={`Check ${account.label}`} onClick={onCheck}>Check</Button>
          <Button size="sm" variant="ghost" aria-expanded={editing} aria-label={`${editing ? 'Close' : 'Edit'} ${account.label}`} onClick={() => setEditing((v) => !v)}>{editing ? 'Close' : 'Edit'}</Button>
        </div>
      </div>
      {editing ? (
        <div className="flex flex-col gap-3 pl-7">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span className="text-foreground">Name</span>
            <Input aria-label="Account name" value={name} maxLength={ACCOUNTS.labelMax} onChange={(e) => setName(e.target.value)} />
          </label>
          <ConfigFields kind={kind} values={values} saved={account.config} onChange={(k, v) => setValues((cur) => ({ ...cur, [k]: v }))} />
          {AGY_KINDS.includes(kind) ? <AgyBusinessToggle account={account} onChanged={onChanged} /> : null}
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => void save()}>Save</Button>
            {builtIn ? null : <Button size="sm" variant="ghost-muted" onClick={() => setRemoving(true)}>Remove…</Button>}
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium">Extra variables</p>
            <ProfileEnvEditor profile={account} onSaved={onChanged} />
          </div>
        </div>
      ) : null}
      <Dialog open={removing} onOpenChange={setRemoving} title={`Remove ${account.label}?`} initialFocusRef={cancelRemove}
        description={`Its saved keys are deleted. Its chats move to your default account. ${PRODUCT_NAME}'s folder for it stays on disk; sign out with the CLI first to revoke its login.`}>
        <div className="flex justify-end gap-2 p-4">
          <Button ref={cancelRemove} variant="outline" onClick={() => setRemoving(false)}>Cancel</Button>
          <Button variant="destructive" onClick={() => void remove()}>Remove</Button>
        </div>
      </Dialog>
    </div>
  );
}

const accountText = (a: Profile): string => `${a.label} ${a.kind}`;

/** ticket 76: one provider's accounts, capped with "Show all N" and a filter once there are many. */
function ProviderAccounts({ provider, accounts, row }: { provider: 'claude' | 'gemini'; accounts: Profile[]; row(a: Profile): ReactNode }) {
  const list = useCappedList(accounts, { cap: LIST_CAPS.accounts, text: accountText });
  if (accounts.length === 0) return null;
  const name = provider === 'claude' ? 'Claude' : 'Gemini';
  return (
    <section className="flex flex-col gap-2">
      <h2 className={cn('text-sm font-medium text-muted-foreground')}>{name}</h2>
      {list.filterable ? <ListFilter label={`Filter ${name} accounts`} value={list.query} onChange={list.setQuery} /> : null}
      <Card>{list.shown.map(row)}</Card>
      <ShowAllButton list={list} noun="accounts" />
    </section>
  );
}

/**
 * Settings ▸ Accounts (ticket 68). The two built-in accounts are your existing setup (zero setup). Added accounts sign in
 * through each CLI's own login in the terminal; the app never sees a login token. Metered ones are marked and confirmed.
 */
export function Accounts() {
  const actions = useActions();
  const client = useClient();
  const accounts = useIdx((s) => s.profiles);
  const [statuses, setStatuses] = useState<Record<string, AccountStatus>>({});
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const check = useCallback((id: string) => {
    setChecking((c) => ({ ...c, [id]: true }));
    client.call('account.status', { id }).then(
      (st) => setStatuses((cur) => ({ ...cur, [id]: st })),
      () => undefined,
    ).finally(() => setChecking((c) => ({ ...c, [id]: false })));
  }, [client]);
  const ids = accounts.map((a) => a.id).join(',');
  useEffect(() => { void actions.refreshProfiles(); }, [actions]);
  useEffect(() => { for (const id of ids.split(',').filter(Boolean)) check(id); }, [ids, check]);
  const refresh = () => { void actions.refreshProfiles(); };
  const secrets = useSecretsStatus();
  return (
    <div className="flex flex-col gap-4">
      {secrets && secrets.state !== 'keychain' && secrets.state !== 'locked' ? <SecretsNote status={secrets} /> : null}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Chats use your own Claude and Gemini setup unless you pick another account in the composer.</p>
        <AddAccount onAdded={(p) => { refresh(); check(p.id); }} />
      </div>
      {(['claude', 'gemini'] as const).map((provider) => (
        <ProviderAccounts key={provider} provider={provider} accounts={accounts.filter((a) => a.provider === provider)}
          row={(a) => <AccountRow key={a.id} account={a} status={statuses[a.id]} checking={checking[a.id] === true} onCheck={() => check(a.id)} onChanged={refresh} />} />
      ))}
      <ResetSavedKeys onReset={refresh} />
    </div>
  );
}
