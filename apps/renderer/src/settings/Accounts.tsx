import { CLAUDE_SIGNINS, CLI_READINESS, ACCOUNT_DIAGNOSE, ACCOUNT_KINDS, ACCOUNT_KIND_INFO, ACCOUNT_WIZARD, GOOGLE_ROUTES, googleRoute, ACCOUNTS, AGENT_CHOICE_LABEL, AGY_CHAT, agyChatDeclared, ANTIGRAVITY, CURSOR_CLI, CAPABILITY_COPY, DEFAULT_PROFILE_ID, LIST_CAPS, PRODUCT_NAME, type AccountKindId, type AgentChoice } from '#config';
import { forPeople, plainError, plainText } from '../lib/plainError';
import { usageWhy } from '@idx/protocol/config-acp-agents';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { USAGE_ACTIVITY, USAGE_STRIP } from '#config';
import { limitTextTone } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { Check, Circle, Ellipsis, TriangleAlert, CircleAlert } from 'lucide-react';
import { createContext, Fragment, type FormEvent, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { AccountConfig, AccountDiagnosis, AccountStatus, Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import { isMetered, kindInfo } from '../store/profiles';
import { usePrefs } from '../theme/prefs';
import { Badge, Button, Check as CheckField, Dialog, DropdownMenu, Fold, IconButton, InlineCode, Input, Segmented, Switch, TextLink, toast, Tooltip, type MenuEntry, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { openLink } from '../links/openLink';
import { LocalBadge, MeteredBadge, StatusLine, UsageMeter, accountKind, clockText, stateLabel } from '../accounts/parts';
import { limitColumns } from '../usage/barModel';
import { CREDIT_ROLES, stripAccounts, type StripWindow } from '../usage/stripModel';
import { useRecheck } from '../usage/UsageBar';
import { limitAgeText, limitWindowShort } from '@idx/protocol/limit-view';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import { windowBar } from '../activity/limitsModel';
import { useNow } from '../lib/useNow';
import { StackContext } from './row/context';
import { autoLabel, rememberStatus, useAccountMeta, useAccountMetaFeed } from '../accounts/meta';
import type { AccountDetails } from '../host/rpc';
import { SignInPanel } from '../accounts/SignInPanel';
import { AccountInfoPanel } from '../accounts/AccountInfoPanel';
import { glanceEntries, glanceText } from '../accounts/info';
import { WizardChoices, WizardNotes, choiceOfKind, kindOptionLabel, kindsOf } from '../accounts/AddAccountWizard';
import { ExistingFolder } from '../accounts/ExistingFolder';
import { ClaudeSignInsOnMac, type PickedSignIn } from '../accounts/ClaudeSignInsOnMac';
import { ShareSetup } from '../accounts/ShareSetup';
import { isolationOf, ACP_OWN_FOLDER_KINDS } from '@idx/protocol/config-acp-agents';
import { UsageArea, capabilitiesOf } from '../accounts/capabilities';
import { AccountFolder, RetiredFolders } from '../accounts/AccountFolder';
import { dropSignInsExcept, startSignIn, useSignIn } from '../accounts/signin';
import { ProfileEnvEditor } from './ProfileEnv';
import { AgyPersonalChatToggle } from '../antigravity/AgyChatSwitch';
import { useOptimisticFlag } from './useOptimisticFlag';
import { SecretsNote, canSaveIn, useSecretsStatus } from './GeminiSignIn';
import { useCliReadiness } from '../home/cliReadinessStore';
import { ListFilter, NoMatches, ShowAllButton, useCappedList } from '../ui/ListControls';
import { useCatchUp } from '../store/resync';
import { RetryIcon } from '../ui/icons';

const GW = ACCOUNTS.gateway.copy;
type Field = { key: keyof AccountConfig; label: string; placeholder?: string; secret?: boolean; advanced?: boolean; hint?: string; existingOnly?: boolean };
/** What each account type asks for (ticket 68; env names in ACCOUNTS / account-env.ts). Model ids are typed by the user. */
const FIELDS: Record<AccountKindId, Field[]> = {
  'claude-default': [],
  'dsh-default': [],
  'gemini-default': [],
  'grok-default': [],
  'cursor-default': [],
  'kimi-default': [],
  'codex-default': [],
  'opencode-default': [],
  'antigravity-default': [],
  // ticket 275: only reminders (nothing here changes how agy runs); its own folder is made by the host.
  'antigravity-google': [{ key: 'googleEmail', label: 'Google account (a reminder)', placeholder: 'you@example.com', hint: 'Typed by you, never checked. Shown in the account list so two logins are easy to tell apart.' }],
  'claude-subscription': [
    { key: 'secureStorageDir', label: 'Keychain slot (older setting)', placeholder: '~/.claude-o4v', advanced: true, existingOnly: true, hint: 'CLAUDE_SECURESTORAGE_CONFIG_DIR. Claude Code already ties the saved login to the folder, so a new account does not need this. Kept only for an account that has it set.' },
    { key: 'gatewayUrl', label: GW.label, placeholder: GW.placeholder, advanced: true, hint: GW.hint },
  ],
  // ticket 1340: a sign-in already on this Mac that shares the default Claude folder; only its Keychain slot is its own.
  'claude-keychain': [
    { key: 'secureStorageDir', label: 'Keychain slot folder', placeholder: '~/.claude-work', hint: 'CLAUDE_SECURESTORAGE_CONFIG_DIR. It shares your Claude folder, so chats, memory files and settings are the same for both accounts.' },
    { key: 'gatewayUrl', label: GW.label, placeholder: GW.placeholder, advanced: true, hint: GW.hint },
  ],
  'claude-api-key': [{ key: 'apiKey', label: 'Console API key', placeholder: 'sk-ant-…', secret: true }],
  'claude-bedrock': [
    { key: 'awsProfile', label: 'AWS profile', placeholder: 'default', hint: 'From ~/.aws (SSO or keys). Or fill in access keys below.' },
    { key: 'region', label: 'Region', placeholder: 'us-east-1', hint: 'AWS_REGION. Optional when the profile sets one.' },
    { key: 'awsAccessKeyId', label: 'Access key ID', secret: true, advanced: true },
    { key: 'awsSecretAccessKey', label: 'Secret access key', secret: true, advanced: true },
    { key: 'awsSessionToken', label: 'Sign-in token', secret: true, advanced: true },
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
  ],
  // ticket 78: baseUrl / authToken / models here; the preset, Local-vs-Gateway and header type are CustomEndpointFields.
  'claude-custom': [
    { key: 'baseUrl', label: 'Base URL', placeholder: ACCOUNTS.custom.copy.baseUrlPlaceholder, hint: ACCOUNTS.custom.copy.baseUrlHint },
    { key: 'authToken', label: 'Token', secret: true, placeholder: 'optional', hint: 'Sent as the header chosen below. Saved encrypted like other keys.' },
    { key: 'models', label: 'Models', placeholder: ACCOUNTS.custom.copy.modelsPlaceholder, hint: 'Model ids the endpoint serves, comma separated. The first is the default (ANTHROPIC_MODEL).' },
    { key: 'opusModel', label: 'Opus alias model id', advanced: true, hint: 'ANTHROPIC_DEFAULT_OPUS_MODEL. Empty = the first model.' },
    { key: 'sonnetModel', label: 'Sonnet alias model id', advanced: true, hint: 'ANTHROPIC_DEFAULT_SONNET_MODEL. Empty = the first model.' },
    { key: 'haikuModel', label: 'Haiku alias / background model id', advanced: true, hint: 'ANTHROPIC_DEFAULT_HAIKU_MODEL (also background tasks). Empty = the first model.' },
  ],
  'gemini-vertex': [
    { key: 'gcpProject', label: 'Google Cloud project', placeholder: 'my-project' },
    { key: 'region', label: 'Location', placeholder: 'us-central1' },
    { key: 'googleApiKey', label: 'Vertex API key (express mode)', secret: true, advanced: true },
    { key: 'gcpCredentialsFile', label: 'Credentials file', advanced: true },
  ],
  'codex-home': [],
  'kimi-home': [],
  'grok-home': [],
  'cursor-home': [],
  'opencode-config': [],
  'acp': [],
  'acp-home': [],
};

/** ticket 1350: never raw error text on screen (a stack, a code, JSON). */
const errText = (e: unknown): string => plainError(e);
const CHECKED = (at: string): string => `checked ${at}`;

/** Gemini accounts that sign in with Google (not a key or Vertex): agy can use the same login (ticket 70). */
const AGY_KINDS: readonly AccountKindId[] = ['gemini-default', 'gemini-google', 'antigravity-default', 'antigravity-google'];

/**
 * Ticket 70 in Accounts: whether this account's Antigravity sign-in is a business one. Stored as host-visible profile env
 * (not a secret); the host runs agy in the chat view only when it is set, else agy stays in the terminal.
 */
export function AgyBusinessToggle({ account, onChanged }: { account: Profile; onChanged(): void }) {
  const client = useClient();
  const saved = AGY_CHAT.accountEnv in account.env;
  const [on, set] = useOptimisticFlag(saved, (want) => client.call('profile.setEnv', { profileId: account.id, name: AGY_CHAT.accountEnv, value: want ? AGY_CHAT.businessValue : null }), onChanged, "The account type wasn't saved");
  return (
    <div data-testid="agy-business-toggle" className="flex items-start gap-3 text-xs">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-foreground">{AGY_CHAT.copy.businessToggle}</span>
        <span className="text-muted-foreground">{AGY_CHAT.copy.businessToggleHint}</span>
      </span>
      {/* ticket 638: one On/Off switch for every boolean setting, at the row's end. */}
      <Switch checked={on} onChange={(e) => void set(e.target.checked)} aria-label={AGY_CHAT.copy.businessToggle} />
    </div>
  );
}

/** Ticket 830: the personal chat view switch lives with the Antigravity start card (ticket 1259); Settings shows the same one. */
export { AgyPersonalChatToggle };

/** Ticket 830: the account's type (business or personal) and, for a personal one, the chat view opt-in. */
function AgyAccountSwitches({ account, onChanged }: { account: Profile; onChanged(): void }) {
  const business = AGY_CHAT.accountEnv in account.env || AGY_CHAT.adcEnv in account.env;
  const chat = business || agyChatDeclared(Object.keys(account.env));
  return (
    <>
      <p data-testid="agy-account-kind" className="text-xs text-muted-foreground">
        {AGY_CHAT.copy.kindHint} <span className="text-foreground">{business ? AGY_CHAT.copy.kindBusiness : AGY_CHAT.copy.kindPersonal}: {chat ? AGY_CHAT.copy.whereChat : AGY_CHAT.copy.whereTerminal}</span>
      </p>
      <AgyBusinessToggle account={account} onChanged={onChanged} />
      {business ? null : <AgyPersonalChatToggle account={account} onChanged={onChanged} />}
    </>
  );
}

/** The fields of one account type, as a form. Secret fields never show a value; typing one replaces it. */
function ConfigFields({ kind, values, saved, onChange, accountId }: {
  kind: AccountKindId; values: Record<string, string>; saved?: AccountConfig | undefined; onChange(key: string, v: string): void; accountId?: string | undefined;
}) {
  const [advanced, setAdvanced] = useState(false);
  const fields = FIELDS[kind];
  const visible = fields.filter((f) => (!f.existingOnly || (saved?.[f.key] ?? '') !== '') && (!f.advanced || advanced || (saved?.[f.key] ?? '') !== ''));
  const hasAdvanced = fields.some((f) => f.advanced && (!f.existingOnly || (saved?.[f.key] ?? '') !== ''));
  if (fields.length === 0 && !GOOGLE_ROUTES.licenceKinds.includes(kind)) return null;
  return (
    <div className="flex flex-col gap-2">
      {kind === 'claude-custom' ? <CustomEndpointPresets onChange={onChange} /> : null}
      {visible.map((f) => (
        <Fragment key={f.key}>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span className="text-foreground">{f.label}</span>
          <Input aria-label={f.label} type={f.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false}
            placeholder={f.secret && saved?.[f.key] ? `Saved ${saved[f.key]} · type to replace` : f.placeholder}
            value={values[f.key] ?? (f.secret ? '' : (saved?.[f.key] ?? ''))} onChange={(e) => onChange(f.key, e.target.value)} />
          {f.hint ? <span><InlineCode text={f.hint} /></span> : null}
        </label>
        {f.key === ACCOUNTS.gateway.key ? <GatewayCheck url={values[f.key] ?? saved?.[f.key] ?? ''} /> : null}
        </Fragment>
      ))}
      {kind === 'claude-custom' ? <CustomEndpointFields values={values} saved={saved} onChange={onChange} accountId={accountId} /> : null}
      {GOOGLE_ROUTES.licenceKinds.includes(kind) ? <LicenceField values={values} saved={saved} onChange={onChange} /> : null}
      {hasAdvanced && !advanced ? (
        <TextLink className="my-0 inline-flex h-control-xs items-center self-start py-0" onClick={() => setAdvanced(true)}>
          Advanced…
        </TextLink>
      ) : null}
    </div>
  );
}

/** ticket 1688: "Check" for a gateway address: one request with nothing sent along; says Reachable or Not reachable. */
function GatewayCheck({ url }: { url: string }) {
  const client = useClient();
  const [state, setState] = useState<{ busy: boolean; ok?: boolean; text?: string }>({ busy: false });
  const run = () => {
    setState({ busy: true });
    client.call('account.checkGateway', { url: url.trim() }).then(
      (r) => setState({ busy: false, ok: r.ok, text: r.detail }),
      (e: unknown) => setState({ busy: false, ok: false, text: errText(e) }),
    );
  };
  return (
    <div data-testid="gateway-check" className="flex flex-wrap items-center gap-2 text-xs">
      <Button size="sm" variant="secondary" disabled={state.busy} onClick={run}>{state.busy ? GW.checking : GW.check}</Button>
      {state.text ? <span data-testid="gateway-check-result" data-ok={state.ok ? 'true' : 'false'} role="status" className={state.ok ? 'text-muted-foreground' : 'text-danger-text'}>{state.text}</span> : null}
    </div>
  );
}

/** ticket 285: the person's own note that this Google account has a Code Assist licence (never checked); the Route line follows it. */
function LicenceField({ values, saved, onChange }: { values: Record<string, string>; saved?: AccountConfig | undefined; onChange(key: string, v: string): void }) {
  const on = (values[GOOGLE_ROUTES.licenceKey] ?? saved?.[GOOGLE_ROUTES.licenceKey as keyof AccountConfig] ?? '') === GOOGLE_ROUTES.licenceValue;
  return (
    <label data-testid="licence-field" className="flex cursor-pointer items-start gap-2 text-xs">
      <CheckField className="mt-0.5" checked={on} aria-label={GOOGLE_ROUTES.copy.licenceLabel}
        onChange={(e) => onChange(GOOGLE_ROUTES.licenceKey, e.target.checked ? GOOGLE_ROUTES.licenceValue : '')} />
      <span className="flex flex-col gap-0.5"><span className="text-foreground">{GOOGLE_ROUTES.copy.licenceLabel}</span><span className="text-muted-foreground">{GOOGLE_ROUTES.copy.licenceHint}</span></span>
    </label>
  );
}

const CUSTOM = ACCOUNTS.custom;

const choice = (values: Record<string, string>, saved: AccountConfig | undefined, k: 'endpointMode' | 'authHeader', dflt: string): string =>
  values[k] ?? saved?.[k] ?? dflt;

/**
 * ticket 78: the custom endpoint's preset (Ollama / LiteLLM), Local-vs-Gateway, which header carries the token, and
 * "Check" (GETs only this base URL's model list / health; never the vendor's own API).
 */
/** ticket 78: Ollama / LiteLLM presets fill the base URL, token, billing and header (the user can still edit each). */
function CustomEndpointPresets({ onChange }: { onChange(key: string, v: string): void }) {
  const [preset, setPreset] = useState<string | null>(null);
  const help = CUSTOM.presets.find((p) => p.id === preset)?.help;
  const apply = (id: string) => {
    const p = CUSTOM.presets.find((x) => x.id === id);
    if (!p) return;
    setPreset(id);
    onChange('baseUrl', p.baseUrl);
    if (p.authToken) onChange('authToken', p.authToken);
    onChange('endpointMode', p.mode);
    onChange('authHeader', p.authHeader);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span className="text-foreground">Preset</span>
        <Segmented label="Preset" value={preset} onValueChange={apply} options={CUSTOM.presets.map((p) => ({ value: p.id, label: p.label }))} />
      </div>
      {help ? <p className="text-xs text-muted-foreground"><InlineCode text={help} /></p> : null}
    </div>
  );
}

function CustomEndpointFields({ values, saved, onChange, accountId }: {
  values: Record<string, string>; saved?: AccountConfig | undefined; onChange(key: string, v: string): void; accountId?: string | undefined;
}) {
  const client = useClient();
  const [check, setCheck] = useState<{ busy: boolean; text?: string; ok?: boolean; models?: string[] }>({ busy: false });
  const mode = choice(values, saved, 'endpointMode', 'gateway');
  const header = choice(values, saved, 'authHeader', 'bearer');
  const run = () => {
    setCheck({ busy: true });
    const typed = (k: string): string => (values[k] ?? '').trim();
    const params: { id?: string; baseUrl?: string; authToken?: string; authHeader?: string } = { authHeader: header };
    if (accountId) params.id = accountId;
    if (typed('baseUrl') !== '' || !accountId) params.baseUrl = typed('baseUrl');
    if (typed('authToken') !== '') params.authToken = typed('authToken');
    client.call('account.checkEndpoint', params).then(
      (r) => setCheck({ busy: false, ok: r.ok, text: r.detail, models: r.models }),
      (e: unknown) => setCheck({ busy: false, ok: false, text: errText(e) }),
    );
  };
  const listed = check.models ?? [];
  return (
    <div data-testid="custom-endpoint" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-foreground">Billing</span>
        <Segmented label="Billing" value={mode} onValueChange={(v) => onChange('endpointMode', v)}
          options={CUSTOM.copy.modes.map(([value, label, hint]) => ({ value, label, hint }))} />
      </div>
      <p className="text-xs text-muted-foreground">{CUSTOM.copy.localRule}</p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-foreground">Token header</span>
        <Segmented label="Token header" value={header} onValueChange={(v) => onChange('authHeader', v)}
          options={CUSTOM.copy.headers.map(([value, label, hint]) => ({ value, label, hint }))} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={check.busy} onClick={run}>{check.busy ? 'Checking…' : 'Check'}</Button>
        {check.text ? (
          <span role="status" data-testid="endpoint-check" data-ok={check.ok || undefined} className={cn('text-xs', check.ok ? 'text-ok-text' : 'text-muted-foreground')}>{check.text}</span>
        ) : null}
      </div>
      {listed.length > 0 ? (
        <p className="text-xs wrap-anywhere text-muted-foreground">
          {/* ticket 1370: long local names wrap whole; the count says how many the server listed. */}
          Served ({listed.length}): {listed.slice(0, 8).join(', ')}{listed.length > 8 ? '…' : ''}
          {' · '}
          <TextLink onClick={() => onChange('models', listed.join(', '))}>Use these</TextLink>
        </p>
      ) : null}
    </div>
  );
}

/** Ticket 274: the name offered for a new account: "Claude account 2", then 3… (never a second "Personal"). */
export function defaultAccountName(kind: AccountKindId, existing: readonly Pick<Profile, 'label'>[]): string {
  const info = ACCOUNT_KIND_INFO[kind];
  const taken = new Set(existing.map((a) => a.label.trim().toLowerCase()));
  for (let n = 2; ; n++) {
    const name = info.signIn && info.provider !== 'acp' ? ACCOUNTS.copy.newAccountName(info.provider, n) : n === 2 ? info.label : `${info.label} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** ticket 1165: the "Add an account" wizard, opened by the page head's button or by a card's foot (which starts on that CLI's usual kind). Same fields, same `account.create`. */
function AddAccountDialog({ open, onOpenChange, initialKind, onAdded, existing }: { open: boolean; onOpenChange(o: boolean): void; initialKind: AccountKindId; onAdded(p: Profile): void; existing: readonly Profile[] }) {
  const client = useClient();
  const [kind, setKind] = useState<AccountKindId>(initialKind);
  const [typedLabel, setTypedLabel] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState(true);
  /** Ticket 281: a new sign-in with its own folder (recommended), or a folder the user already has. */
  const [source, setSource] = useState<'new' | 'existing' | 'onMac'>('new');
  const [folderOk, setFolderOk] = useState(false);
  /** ticket 1340: a Claude sign-in already on this Mac (a Keychain slot, or a Claude folder of its own). */
  const [onMac, setOnMac] = useState<PickedSignIn | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) setKind(initialKind); }, [open, initialKind]);
  const info = ACCOUNT_KIND_INFO[kind];
  const secrets = useSecretsStatus();
  // Fail closed (ticket 34 rule): with no usable secret store a key cannot be saved.
  const needsStore = FIELDS[kind].some((f) => f.secret && (values[f.key] ?? '').trim() !== '');
  const blocked = needsStore && !canSaveIn(secrets);
  const session = useRef(0);
  const reset = () => { setTypedLabel(null); setValues({}); setSource('new'); setFolderOk(false); setOnMac(null); setShare(true); };
  /** Cancel, Escape and a finished add all leave through here, so a later open cannot keep the previous kind's secret or be closed by the previous add. */
  const close = () => { session.current += 1; setBusy(false); reset(); onOpenChange(false); };
  const canExist = ACCOUNTS.share.kinds.includes(kind);
  const folderKey = info.provider === 'claude' ? 'configDir' : 'geminiHome';
  const useExisting = canExist && source === 'existing';
  // ticket 1340: offered by the choice that lists the Keychain slot kind (Claude subscription), never by a kind check here.
  const onMacOffered = canExist && (choiceOfKind(kind).via ?? []).includes('claude-keychain');
  const fromMac = onMacOffered && source === 'onMac';
  // The name is asked for with a free default filled in; the same name twice is refused before it reaches the host.
  // ticket 1340: a sign-in found on this Mac suggests its folder's name ("work" for ~/.claude-work).
  const label = typedLabel ?? (fromMac && onMac ? onMac.name : defaultAccountName(kind, existing));
  const clash = existing.find((a) => a.label.trim().toLowerCase() === label.trim().toLowerCase());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || clash) return;
    const name = label.trim() || info.label;
    const mine = session.current;
    const config = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''));
    const sharing = ACCOUNTS.share.kinds.includes(kind) && !useExisting ? { sharing: share ? 'share' as const : 'clean' as const } : {};
    setBusy(true);
    try {
      // ticket 1340: a found Keychain slot is its own kind (shared folder, own slot); a found Claude folder is "Use an existing folder".
      const p = fromMac && onMac
        ? await client.call('account.create', onMac.kind === 'slot' ? { kind: 'claude-keychain', label: name, config: { secureStorageDir: onMac.path } } : { kind: 'claude-subscription', label: name, config: { configDir: onMac.path } })
        : await client.call('account.create', { kind, label: name, config, ...sharing });
      // The account exists either way. A dialog opened since this click must keep what the person is typing now.
      onAdded(p);
      if (mine !== session.current) return;
      toast({ title: `${name} added`, ...(fromMac ? { description: CLAUDE_SIGNINS.copy.afterAdd } : info.signIn ? { description: 'Use Sign in to log in with its own agent login.' } : {}) });
      close();
    } catch (err) {
      if (mine === session.current) toast({ title: "The account wasn't added", description: errText(err), tone: 'error' });
    } finally {
      if (mine === session.current) setBusy(false);
    }
  };
  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (o) onOpenChange(true); else close(); }} title="Add an account" size="wide" initialFocusRef={first}>
        <form aria-label="Add an account" onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 p-4">
          <p className="text-xs text-foreground">{ACCOUNT_WIZARD.copy.chooseHeading}</p>
          <WizardChoices kind={kind} onPick={(c) => { setKind(c.kinds[0]!); setValues({}); setSource('new'); setFolderOk(false); }} />
          {kindsOf(kind).length > 0 ? (
            <Segmented<AccountKindId> label={ACCOUNT_WIZARD.copy.whichOne} value={kind} options={kindsOf(kind).map((k) => ({ value: k, label: kindOptionLabel(k) }))}
              onValueChange={(k) => { setKind(k); setValues({}); setSource('new'); setFolderOk(false); }} />
          ) : null}
          <WizardNotes kind={kind} />
          <p className="pt-1 text-xs text-foreground">{ACCOUNT_WIZARD.copy.detailsHeading}</p>
          <p data-testid="add-account-details" className="text-xs text-muted-foreground">{fromMac ? (onMac?.kind === 'slot' ? CLAUDE_SIGNINS.copy.detailsSlot : onMac?.kind === 'config' ? CLAUDE_SIGNINS.copy.detailsConfig : CLAUDE_SIGNINS.copy.detailsNone) : <InlineCode text={info.description} />}</p>
          {kind === 'claude-custom' && values.endpointMode === 'local'
            ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><LocalBadge />{CUSTOM.copy.localNote}</p>
            : info.metered ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><MeteredBadge />Never picked on its own; asks once per project.</p> : null}
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span className="text-foreground">Name</span>
            <Input ref={first} aria-label="Account name" placeholder={info.label} value={label} maxLength={ACCOUNTS.labelMax} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setTypedLabel(e.target.value)} />
            {clash ? <span role="alert" data-testid="add-account-clash" className="text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{ACCOUNTS.copy.duplicateName(clash.label)}</span> : null}
          </label>
          {canExist ? (
            <Segmented<'new' | 'existing' | 'onMac'> label="Where its sign-in lives" value={source}
              options={onMacOffered
                ? [{ value: 'new', label: CLAUDE_SIGNINS.copy.sources.new, hint: 'Recommended. Its own folder.' }, { value: 'onMac', label: CLAUDE_SIGNINS.copy.sources.onMac, hint: CLAUDE_SIGNINS.copy.heading }, { value: 'existing', label: CLAUDE_SIGNINS.copy.sources.existing, hint: ACCOUNTS.validate.copy.heading }]
                : [{ value: 'new', label: 'New sign-in, its own folder', hint: 'Recommended' }, { value: 'existing', label: ACCOUNTS.validate.copy.heading }]}
              onValueChange={(v) => { setSource(v); setValues((cur) => { const { configDir: _c, geminiHome: _g, ...rest } = cur; return rest; }); setFolderOk(false); setOnMac(null); setTypedLabel(null); }} />
          ) : null}
          {fromMac ? <ClaudeSignInsOnMac picked={onMac} onPick={(p) => { setOnMac(p); setTypedLabel(null); }} /> : null}
          {useExisting ? <ExistingFolder provider={info.provider === 'gemini' ? 'gemini' : 'claude'} value={values[folderKey] ?? ''} onChange={(p) => setValues((cur) => ({ ...cur, [folderKey]: p }))} onValid={setFolderOk} /> : null}
          {fromMac ? null : <ConfigFields kind={kind} values={values} onChange={(k, v) => setValues((cur) => ({ ...cur, [k]: v }))} />}
          {canExist && source === 'new' ? (
            <label className="flex cursor-pointer items-start gap-2 text-xs">
              <CheckField className="mt-0.5" checked={share} onChange={(e) => setShare(e.target.checked)} aria-label={ACCOUNTS.share.copy.modes.share} />
              <span className="flex flex-col gap-0.5"><span className="text-foreground">{ACCOUNTS.share.copy.modes.share}</span><span className="text-muted-foreground">{ACCOUNTS.share.copy.modeHint.share}</span></span>
            </label>
          ) : null}
          {kind === 'antigravity-google' ? <AntigravityTypeField values={values} onChange={(k, v) => setValues((cur) => ({ ...cur, [k]: v }))} /> : null}
          {FIELDS[kind].some((f) => f.secret) ? <SecretsNote status={secrets} /> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={busy || blocked || clash !== undefined || label.trim() === '' || (useExisting && !folderOk) || (fromMac && !onMac)}>Add</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/** The one grid of the table: account, what is left on its plan, the row's action. */
export const ACCOUNT_GRID = 'grid grid-cols-[minmax(0,1fr)_calc(var(--spacing)*75)_calc(var(--spacing)*20)] items-center gap-x-4';

/** ticket 2036: one line of what the plan has left ("5-hour 54% left · Week 60% left"). Bars and reset times are on Usage. Nothing read = said so, never 0. */
function HealthLine({ account }: { account: Profile }) {
  const usage = useAccountMeta((s) => s.usage[account.id]);
  const details = useAccountMeta((s) => s.details[account.id]);
  const now = useNow(USAGE_STRIP.tickMs);
  const a = stripAccounts([account], { [account.id]: usage }, { [account.id]: details }, now)[0];
  const { session, weekly } = limitColumns(a);
  const pair = [session, weekly].filter((w): w is StripWindow => w !== null);
  // Any other window that is low or reached is said too, under its own name; with neither of the two, every window is.
  const rest = (a?.windows ?? []).filter((w) => !pair.includes(w) && !CREDIT_ROLES.has(w.role) && (w.percent !== undefined || w.reached));
  const shown = [...pair, ...rest.filter((w) => pair.length === 0 || windowBar(w).state !== 'ok')];
  const failed = usage?.check?.ok === false ? usage.check.failure?.message : undefined;
  if (shown.length === 0 || !usage) {
    return <p data-testid={failed ? 'usage-failure' : 'account-health'} className="type-meta text-subtle-foreground">{failed ?? USAGE_ACTIVITY.copy.notReported}</p>;
  }
  const bars = shown.map((w) => ({ w, bar: windowBar(w) }));
  const worst = bars.find((x) => x.bar.state === 'reached') ?? bars.find((x) => x.bar.state === 'near');
  // An old figure says its age, so a fresh "Checked" above never vouches for it.
  const readAt = Math.min(...shown.map((w) => usage.windows.find((x) => x.id === w.id)?.at ?? usage.updatedAt));
  const age = now - readAt >= ACCOUNTS.usage.staleAfterMs ? LIMIT_VIEW.copy.asOf(limitAgeText(now - readAt)) : undefined;
  return (
    <>
      <Tooltip label={ACCOUNTS.copy.healthTip}>
        <p data-testid="account-health" data-state={worst?.bar.state ?? 'ok'} className={cn('type-meta', worst ? cn('font-medium', limitTextTone(worst.bar.state)) : 'text-muted-foreground')}>
          {[...bars.map(({ w, bar }) => LIMIT_VIEW.copy.named(limitWindowShort(w.id, w.resetsAt), bar.figure, bar.state === 'reached')), ...(worst?.bar.word ? [worst.bar.word] : []), ...(age ? [age] : [])].join(' · ')}
        </p>
      </Tooltip>
      {failed ? <p data-testid="usage-failure" className="type-meta text-muted-foreground">{failed}</p> : null}
    </>
  );
}

/** How much of each address is shown: masked as everywhere, but long enough to tell the accounts here apart. */
function toldApart(email: string, all: readonly string[]): string {
  const [user = '', domain] = email.split('@');
  const twins = all.filter((e) => e !== email && e.endsWith(`@${domain}`)).map((e) => e.split('@')[0]!);
  let n = 3;
  while (n < user.length && twins.some((o) => o.slice(0, n) === user.slice(0, n) && (n < o.length || o.length > 3))) n += 1;
  return domain && user ? `${n < user.length ? `${user.slice(0, n)}…` : user}@${domain}` : email;
}

/** ticket 2036: under the name, the plan and who is signed in; the agent is the row above. */
function identityLine(account: Profile, d: AccountDetails | undefined, emails: readonly string[]): string {
  if (!d) return kindInfo(account).label;
  const who = d.email ? toldApart(d.email, emails) : d.endpoint ?? d.project ?? d.organization;
  return [d.plan, who, d.endpoint && d.project ? d.project : undefined].filter(Boolean).join(' · ') || kindInfo(account).label;
}

function AccountRow({ account, status, checking, onCheck, onChanged, onDiagnose, sameEmailAs, sameNameAs }: {
  account: Profile; status: AccountStatus | undefined; checking: boolean; onCheck(patient?: boolean): void; onChanged(): void; onDiagnose(): void; sameEmailAs?: string | undefined; sameNameAs?: string | undefined;
}) {
  const client = useClient();
  const info = kindInfo(account);
  const kind = accountKind(account);
  const route = googleRoute(kind, account.config);
  const signIn = useSignIn((s) => s.byAccount[account.id]);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [name, setName] = useState(account.label);
  const editGen = useRef(0);
  const closeEdit = () => { editGen.current += 1; setEditing(false); setValues({}); };
  const [removing, setRemoving] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const cancelRemove = useRef<HTMLButtonElement>(null);
  const builtIn = !info.addable && !(ACP_OWN_FOLDER_KINDS as readonly string[]).includes(kind);
  const details = useAccountMeta((s) => s.details[account.id]);
  const usage = useAccountMeta((s) => s.usage[account.id]);
  const stack = useContext(StackContext);
  const signedIn = status?.state === 'signed-in' || (status?.state === 'configured' && info.signIn);
  useEffect(() => { if (editing) setName(account.label); }, [editing, account.label]);
  const rename = async (next: string | null) => {
    setRenaming(false);
    if (next === null) return;
    try {
      await client.call('account.update', { id: account.id, label: next });
      setName(next);
      onChanged();
    } catch (e) {
      toast({ title: "The name wasn't saved", description: errText(e), tone: 'error' });
    }
  };
  const save = async () => {
    const mine = editGen.current;
    try {
      const config: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(values)) config[k] = v.trim() === '' ? null : v.trim();
      await client.call('account.update', { id: account.id, ...(name.trim() && name.trim() !== account.label ? { label: name.trim() } : {}), config });
      onChanged();
      if (mine !== editGen.current) return;
      setValues({});
      setEditing(false);
      onCheck();
    } catch (e) {
      if (mine === editGen.current) toast({ title: "Changes weren't saved", description: errText(e), tone: 'error' });
    }
  };
  const remove = async () => {
    setRemoving(false);
    try {
      await client.call('account.delete', { id: account.id });
      onChanged();
      toast({ title: ACCOUNTS.folder.copy.removed(account.label), description: ACCOUNTS.folder.copy.removedBody });
    } catch (e) {
      toast({ title: "The account wasn't removed", description: errText(e), tone: 'error' });
    }
  };
  const problem = !checking && status?.problem ? (
    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="account-problem">
      {problemReason(status, info.agent) ? <span><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{problemReason(status, info.agent)}</span> : null}
      <Button size="sm" variant="secondary" aria-label={`Retry check ${account.label}`} onClick={() => onCheck(true)}>Retry</Button>
      {info.signIn ? null : <Button size="sm" variant="ghost" aria-label={`Diagnose ${account.label}`} onClick={onDiagnose}>Diagnose</Button>}
    </span>
  ) : null;
  // ticket 1165: the row's actions sit in one ⋯ menu; a signed-out account keeps its "Sign in" button in plain sight.
  const entries: MenuEntry[] = [
    ...(info.signIn && signedIn ? [
      { kind: 'item' as const, id: 'switch', label: ACCOUNTS.copy.switchAccount, description: 'Runs the agent\'s own sign-in again', onSelect: () => startSignIn(client, account) },
      ...(info.provider === 'claude'
        ? [{ kind: 'item' as const, id: 'out', label: ACCOUNTS.copy.signOut, description: 'Runs the agent\'s own sign-out for this account', onSelect: () => startSignIn(client, account, 'logout') }]
        : []),
      { kind: 'separator' as const, id: 'sep-sign-in' },
    ] : []),
    { kind: 'item', id: 'rename', label: 'Rename', onSelect: () => setRenaming(true) },
    { kind: 'item', id: 'check', label: 'Check', disabled: checking, onSelect: () => onCheck() },
    { kind: 'item', id: 'diagnose', label: 'Diagnose…', onSelect: onDiagnose },
    { kind: 'item', id: 'info', label: 'Info', onSelect: () => setShowInfo(true) },
    { kind: 'item', id: 'edit', label: 'Edit…', onSelect: () => setEditing(true) },
    ...(builtIn ? [] : [
      { kind: 'separator' as const, id: 'sep-remove' },
      { kind: 'item' as const, id: 'remove', label: 'Remove…', destructive: true, onSelect: () => setRemoving(true) },
    ]),
  ];
  // A signed-out account has no limits to show; a signed-in one says nothing about being signed in (that is what its plan line means).
  const signedOut = status?.state === 'not-signed-in' || status?.state === 'expired';
  // An old build is a warning, not who is signed in: it stays on the row.
  const quiet = !checking && status?.state === 'signed-in' && !status.detail?.includes(CURSOR_CLI.updateCommand);
  const needsSignIn = info.signIn && !signedIn;
  const allDetails = useAccountMeta((s) => s.details);
  const emails = Object.values(allDetails).flatMap((d) => (d?.email ? [d.email] : []));
  const identity = identityLine(account, details, emails);
  const planWindows = capabilitiesOf(account).usageStyle === 'plan-windows';
  const alone = useAccountsCtx().accounts.filter((a) => kindInfo(a).agent === info.agent).length === 1;
  // ticket 2036: a signed-out account is one line. Why, how to sign in and when it was checked are its hover text and its Info.
  // Whether Antigravity is signed in cannot be asked without starting it: its only account is one line too, and says that it is not known.
  const notKnown = status?.detail === ANTIGRAVITY.copy.unknownCheck && builtIn && alone;
  const outLine = (signedOut || notKnown) && !checking && !status?.problem && !signIn;
  const why = outLine && status ? [notKnown ? '' : forPeople(status.detail ?? ''), planWindows ? '' : usageWhy(account.kind ?? account.provider) ?? '', CHECKED(clockText(status.checkedAt))].filter(Boolean).join(' · ') : '';
  return (
    <div data-account={account.id} data-account-kind={kind} data-reveal-group="" className="mx-4 flex flex-col gap-2 border-t border-separator py-2">
      <div className={cn('min-h-12', stack ? 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1' : ACCOUNT_GRID)}>
        <div className="flex min-w-0 flex-col">
          {/* ticket 82: the row keeps one height, so starting a rename never shifts it. */}
          <p className="flex min-w-0 items-center gap-2 type-verb">
            {renaming
              ? <InlineEdit value={account.label} label={`Rename ${account.label}`} onDone={(n) => void rename(n)} />
              : outLine && status && builtIn && alone ? null : <Truncate data-testid="account-name" text={account.label} />}
            {outLine && status ? (
              <>
                {builtIn && alone ? null : <span aria-hidden>·</span>}
                <Tooltip label={why}><span data-testid="account-state" className="shrink-0">{notKnown ? ACCOUNTS.copy.signInNotKnown : stateLabel(status, info.agent)}</span></Tooltip>
              </>
            ) : null}
            {isMetered(account) ? <MeteredBadge /> : kind === 'claude-custom' ? <LocalBadge /> : null}
            {route?.badge ? <Tooltip label={route.why}><span data-testid="route-badge"><Badge tone="neutral">{route.label}</Badge></span></Tooltip> : null}
          </p>
          {/* ticket 78: what the CLI reports (plan, email, project); the user's name above always wins. */}
          {outLine || (!details && builtIn && alone) || identity === account.label || identity === AGENT_CHOICE_LABEL[info.agent] ? null : (
            <Tooltip bare label={info.label ?? ''}>
              <p data-testid="account-auto-label" className="type-meta text-subtle-foreground [overflow-wrap:anywhere]">{identity}</p>
            </Tooltip>
          )}
          {/* ticket 2036: a plain "Signed in" is not drawn (the line above says who), nor an unknown the limits column says; Info shows both with their time. */}
          <div className={quiet || outLine || status?.detail === ANTIGRAVITY.copy.unknownCheck ? 'sr-only' : 'flex min-w-0'}><StatusLine wrap status={status} agent={info.agent} pending={checking} hideDetail={Boolean(status?.problem)} omit={[autoLabel(account, details), details?.email, details?.plan].filter(Boolean).join(' ')} /></div>
          {problem}
          <AccountFolder account={account} facts={false} hideSameIdentity={Boolean(sameEmailAs)} />
          {/* ticket 290: accounts from before the name guard can share a name; say so once, with the way out. */}
          {sameNameAs && !renaming ? (
            <span data-testid="account-duplicate-name" className="flex flex-wrap items-center gap-2 type-meta text-muted-foreground">
              <span><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{ACCOUNTS.copy.duplicateNameExisting(sameNameAs)}</span>
              <Button size="sm" variant="secondary" aria-label={`Rename ${account.label} (same name)`} onClick={() => setRenaming(true)}>Rename</Button>
            </span>
          ) : null}
          {sameEmailAs ? <span data-testid="account-same-email" className="type-meta text-muted-foreground">Same email as {sameEmailAs}. Each account keeps its own login, so this one still needs its own sign-in.</span> : null}
        </div>
        <div className={cn('min-w-0', stack && 'col-start-1')}>
          {signedOut
            ? <p className="type-meta text-subtle-foreground">{planWindows ? ACCOUNTS.copy.healthAfterSignIn : USAGE_ACTIVITY.copy.notReported}</p>
            : <UsageArea account={account} meter={<HealthLine account={account} />} />}
        </div>
        <div className={cn('flex shrink-0 items-center justify-end gap-1', stack && 'col-start-2 row-start-1')}>
          {needsSignIn ? (
            <Button size="sm" variant="secondary" aria-label={`Sign in ${account.label}`} onClick={() => startSignIn(client, account)}>{ACCOUNTS.copy.signIn}</Button>
          ) : null}
          {!info.signIn && signedOut ? (
            <Button size="sm" variant="secondary" aria-label={`${ACCOUNTS.copy.howToSignIn}: ${account.label}`} onClick={() => setShowInfo(true)}>{ACCOUNTS.copy.howToSignIn}</Button>
          ) : null}
          <DropdownMenu label={`${account.label} menu`} align="end" entries={entries}
            trigger={(p) => <IconButton {...p} {...(needsSignIn || (!info.signIn && signedOut) ? { 'data-reveal': '' } : {})} label={`${account.label}: more`} size="xs" variant="quiet"><Ellipsis aria-hidden /></IconButton>} />
        </div>
      </div>
      {/* ticket 2036: what the row no longer spells out: the check, the folder, the bars with their reset times. */}
      <AccountInfoPanel account={account} status={status} open={showInfo} onClose={() => setShowInfo(false)}>
        <StatusLine status={status} agent={info.agent} pending={checking} hideDetail={Boolean(status?.problem)} omit={[autoLabel(account, details), details?.email, details?.plan].filter(Boolean).join(' ')} />
        <AccountFolder account={account} hideSameIdentity={Boolean(sameEmailAs)} />
        {isolationOf(kind) ? <p data-testid="account-isolation" className="text-xs text-muted-foreground">{isolationOf(kind)}</p> : null}
        {/* ticket 82: no usage bars for an account that is signed out or expired (they describe a login it no longer has). */}
        {signedOut ? null : <UsageArea account={account} meter={<UsageMeter usage={usage} asOf />} />}
      </AccountInfoPanel>
      {signIn ? <SignInPanel account={account} state={signIn} onDiagnose={onDiagnose} /> : null}
      <Dialog open={editing} onOpenChange={(o) => { if (o) setEditing(true); else closeEdit(); }} title={`Edit ${account.label}`}>
        <div className="flex flex-col gap-3 p-4">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span className="text-foreground">Name</span>
            <Input aria-label="Account name" value={name} maxLength={ACCOUNTS.labelMax} onChange={(e) => setName(e.target.value)} />
          </label>
          <ConfigFields kind={kind} values={values} saved={account.config} accountId={account.id} onChange={(k, v) => setValues((cur) => ({ ...cur, [k]: v }))} />
          {kind === 'antigravity-google' ? <AntigravityTypeField values={values} saved={account.config} onChange={(k, v) => setValues((cur) => ({ ...cur, [k]: v }))} /> : null}
          {AGY_KINDS.includes(kind) ? <AgyAccountSwitches account={account} onChanged={onChanged} /> : null}
          <Fold label="Advanced" data-testid="account-edit-advanced">
            <div className="flex flex-col gap-1 pb-1 pl-6">
              <p className="text-xs font-medium">Extra variables</p>
              <ProfileEnvEditor profile={account} onSaved={onChanged} />
            </div>
          </Fold>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={closeEdit}>Cancel</Button>
            <Button variant="primary" onClick={() => void save()}>Save</Button>
          </div>
        </div>
      </Dialog>
      <Dialog open={removing} onOpenChange={setRemoving} severity="danger" title={ACCOUNTS.folder.copy.removeTitle(account.label)} initialFocusRef={cancelRemove}
        description={ACCOUNTS.folder.copy.removeBody}>
        <div className="flex justify-end gap-2 p-4">
          <Button ref={cancelRemove} variant="secondary" onClick={() => setRemoving(false)}>Cancel</Button>
          <Button variant="danger" solid onClick={() => void remove()}>Remove from {PRODUCT_NAME}</Button>
        </div>
      </Dialog>
    </div>
  );
}

/** ticket 275: what Antigravity is here and where the line is, said once, with Google's own words behind the link. */
export function AntigravityNote() {
  return (
    <div data-testid="antigravity-note" className="flex flex-col gap-1 text-xs text-muted-foreground">
      <p className="text-foreground">{ANTIGRAVITY.copy.explain}</p>
      <Fold id="antigravity-details" label="Details">
        <div className="flex flex-col gap-1 pt-1">
          <p>{ANTIGRAVITY.copy.boundary} <TextLink onClick={() => void openLink(ANTIGRAVITY.faqUrl)}>{ANTIGRAVITY.copy.faqLink}</TextLink></p>
          <p>{ANTIGRAVITY.copy.noRotation}</p>
        </div>
      </Fold>
    </div>
  );
}

/** ticket 275: which kind of Google account this is (a label; nothing changes in how agy runs). */
function AntigravityTypeField({ values, saved, onChange }: { values: Record<string, string>; saved?: AccountConfig | undefined; onChange(key: string, v: string): void }) {
  const value = values.googleAccountType ?? saved?.googleAccountType ?? '';
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-foreground">Google account type</span>
      <Segmented label="Google account type" value={value || null} onValueChange={(v) => onChange('googleAccountType', v)}
        options={[{ value: 'personal', label: 'Personal' }, { value: 'workspace', label: 'Workspace' }]} />
    </div>
  );
}

const accountText = (a: Profile): string => `${a.label} ${a.kind}`;

/** The status line already says the short label. The failure line keeps only the rest. */
function problemReason(status: AccountStatus, agent?: AgentChoice): string {
  const detail = status.detail ?? '';
  const label = stateLabel(status, agent);
  if (detail.toLowerCase().startsWith(label.toLowerCase())) return plainText(detail.slice(label.length).replace(/^[\s:·—-]+/, ''), '');
  return plainText(detail, ''); // ticket 1350: raw detail says nothing more than the label beside it; Retry and Diagnose are the next steps
}

interface AccountsCtx { accounts: Profile[]; statuses: Record<string, AccountStatus>; checking: Record<string, boolean>; check(id: string): void; row(a: Profile): ReactNode; openAdd(kind?: AccountKindId): void; refresh(): void }
const AccountsContext = createContext<AccountsCtx | null>(null);
function useAccountsCtx(): AccountsCtx {
  const c = useContext(AccountsContext);
  if (!c) throw new Error('AccountsController is missing');
  return c;
}

/** For a row outside the account list (Reset saved keys) that must reload the accounts afterwards. */
export function useAccountsRefresh(): { refresh(): void } {
  return { refresh: useAccountsCtx().refresh };
}

/** The accounts of every CLI card, capped with "Show all N" and a filter once there are many (ticket 76). */
export function AccountList({ provider, match, title }: { provider: AgentChoice; match?: (a: Profile) => boolean; title?: string }) {
  const { accounts, row } = useAccountsCtx();
  const mine = accounts.filter((a) => kindInfo(a).agent === provider && (match ? match(a) : true));
  const name = title ?? AGENT_CHOICE_LABEL[provider];
  const list = useCappedList(mine, { cap: LIST_CAPS.accounts, text: accountText });
  if (mine.length === 0) return null;
  return (
    <div data-agent={provider} className="flex flex-col">
      {list.filterable ? <div className="border-b border-border/70 px-4 py-2"><ListFilter label={`Filter ${name} accounts`} value={list.query} onChange={list.setQuery} /></div> : null}
      <NoMatches list={list} noun={`${name} accounts`} />
      {list.shown.map(row)}
      <div className="px-4 empty:hidden"><ShowAllButton list={list} noun="accounts" /></div>
    </div>
  );
}

/** Opens the one "Add an account" wizard (the page's Add menu). */
export function useOpenAddAccount(): () => void {
  const { openAdd } = useAccountsCtx();
  return () => openAdd();
}

/** The accounts' state shared by the page: their statuses and checks, the "Add account" wizard and the Diagnose dialog (both open from anywhere on the page). */
export function AccountsController({ children }: { children: ReactNode }) {
  const actions = useActions();
  const client = useClient();
  const accounts = useIdx((s) => s.profiles);
  useAccountMetaFeed(client);
  const [statuses, setStatuses] = useState<Record<string, AccountStatus>>({});
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const [diagnose, setDiagnose] = useState<{ id: string; label: string } | null>(null);
  const [add, setAdd] = useState<{ open: boolean; kind: AccountKindId }>({ open: false, kind: 'claude-subscription' });
  const checkTicket = useRef<Record<string, number>>({});
  // Ticket 274: Check always answers. A host error becomes a line on the row, never silence.
  // A slower earlier check must not paint over a later one, or clear "Checking…" while that later one is still out.
  const check = useCallback((id: string, patient = false) => {
    const mine = (checkTicket.current[id] ?? 0) + 1;
    checkTicket.current[id] = mine;
    setChecking((c) => ({ ...c, [id]: true }));
    client.call('account.status', { id, ...(patient ? { patient: true } : {}) }).then(
      // Ticket 308: the host records the check time on the account; the folder facts line reads it from the account list.
      (st) => {
        if (checkTicket.current[id] !== mine) return;
        rememberStatus(st);
        setStatuses((cur) => (cur[id] && cur[id].checkedAt > st.checkedAt ? cur : { ...cur, [id]: st }));
        void actions.refreshProfiles();
      },
      (e: unknown) => {
        if (checkTicket.current[id] !== mine) return;
        setStatuses((cur) => ({ ...cur, [id]: { id, state: 'unknown', problem: 'error', detail: plainError(e, ''), checkedAt: Date.now() } })); // ticket 1350: the label and Retry say it; no repeated fallback line
      },
    ).finally(() => { if (checkTicket.current[id] === mine) setChecking((c) => ({ ...c, [id]: false })); });
  }, [client, actions]);
  const ids = accounts.map((a) => a.id).join(',');
  useEffect(() => { void actions.refreshProfiles(); }, [actions]);
  // The last check of each account is remembered by the host: the rows say when they were last checked straight away.
  useEffect(() => {
    let live = true;
    client.call('account.lastStatus', {}).then((list) => { if (live && Array.isArray(list)) setStatuses((cur) => ({ ...Object.fromEntries(list.map((st) => [st.id, st])), ...cur })); }, () => undefined);
    return () => { live = false; };
  }, [client]);
  useCatchUp('account-status', async () => {
    const list = await client.call('account.lastStatus', {});
    if (Array.isArray(list)) setStatuses((cur) => ({ ...cur, ...Object.fromEntries(list.map((st) => [st.id, st])) }));
  });
  useEffect(() => { for (const id of ids.split(',').filter(Boolean)) check(id); }, [ids, check]);
  // The check that follows a finished sign-in is the newest word on the account: the row shows it at once.
  const signIns = useSignIn((s) => s.byAccount);
  useEffect(() => {
    setStatuses((cur) => {
      let next = cur;
      for (const [id, st] of Object.entries(signIns)) {
        if (st.status && st.status.checkedAt >= (cur[id]?.checkedAt ?? 0) && cur[id] !== st.status) next = { ...next, [id]: st.status };
      }
      return next;
    });
  }, [signIns]);
  // A removed account takes its sign-in terminal with it.
  useEffect(() => { dropSignInsExcept(client, new Set(ids.split(',').filter(Boolean))); }, [client, ids]);
  const details = useAccountMeta((s) => s.details);
  const refresh = useCallback(() => { void actions.refreshProfiles(); }, [actions]);
  const value: AccountsCtx = {
    accounts, statuses, checking, check: (id) => check(id), refresh, openAdd: (kind) => setAdd({ open: true, kind: kind ?? 'claude-subscription' }),
    row: (a) => {
      const mail = details[a.id]?.email?.toLowerCase();
      const other = mail ? accounts.find((o) => o.id !== a.id && kindInfo(o).agent === kindInfo(a).agent && details[o.id]?.email?.toLowerCase() === mail) : undefined;
      return <AccountRow key={a.id} account={a} status={statuses[a.id]} checking={checking[a.id] === true} onCheck={(patient) => check(a.id, patient)} onChanged={refresh}
        onDiagnose={() => setDiagnose({ id: a.id, label: a.label })} sameEmailAs={other?.label}
        sameNameAs={accounts.find((o) => o.id !== a.id && o.label.trim().toLowerCase() === a.label.trim().toLowerCase())?.label} />;
    },
  };
  return (
    <AccountsContext.Provider value={value}>
      {children}
      <AddAccountDialog open={add.open} onOpenChange={(o) => setAdd((cur) => ({ ...cur, open: o }))} initialKind={add.kind} existing={accounts} onAdded={(p) => { refresh(); check(p.id); }} />
      <DiagnoseDialog target={diagnose} onClose={() => setDiagnose(null)} />
    </AccountsContext.Provider>
  );
}

/** ticket 2036: the head's "Checked 14:46" (what chats use by default is its tooltip) and "Re-check all" over every account. */
export function RecheckAll() {
  const { accounts, statuses, checking, check } = useAccountsCtx();
  const at = Math.max(0, ...accounts.map((a) => statuses[a.id]?.checkedAt ?? 0));
  // The head stands over the Limits column too, so it reads the plan limits again, not only who is signed in.
  const limits = useRecheck();
  const busy = limits.busy !== null || accounts.some((a) => checking[a.id]);
  return (
    <>
      {at > 0 ? (
        <Tooltip label={`Chats use your own Claude and Gemini setup unless you pick another account in the composer. ${ACCOUNTS.signIn.honestNote}`}>
          <span data-testid="accounts-checked" className="type-meta text-subtle-foreground">{ACCOUNTS.copy.checkedAt(clockText(at))}</span>
        </Tooltip>
      ) : null}
      <Button size="sm" variant="secondary" disabled={busy || accounts.length === 0} onClick={() => { void limits.run(); accounts.forEach((a) => check(a.id)); }}><RetryIcon aria-hidden />{ACCOUNTS.copy.recheckAll}</Button>
    </>
  );
}

/** What sits above the table: the secret store's state, only when there is something to say about it. */
export function AccountsIntro() {
  const secrets = useSecretsStatus();
  // ticket 1183 r2: the test-key note names an env variable (developer text), so it sits behind Details; a real problem keeps its line.
  if (!secrets || secrets.state === 'keychain' || secrets.state === 'locked' || secrets.state === 'secret-service') return null;
  return secrets.state === 'insecure' || secrets.state === 'keyfile' ? <Fold id="accounts-secrets-note" label="Saved keys"><div className="pt-1"><SecretsNote status={secrets} /></div></Fold> : <SecretsNote status={secrets} />;
}

/** Advanced › Share setup: each account that can share your own CLI setup (ticket 279), with its mode and what it inherits. */
export function ShareSetupList() {
  const { accounts, refresh } = useAccountsCtx();
  const shareable = accounts.filter((a) => a.sharingMode !== undefined);
  if (shareable.length === 0) return <p className="px-4 py-3 type-meta text-muted-foreground">No account shares your setup yet.</p>;
  return (
    <>
      {shareable.map((a) => (
        <div key={a.id} data-share-account={a.id} className="flex flex-col gap-1 border-b border-border/70 px-4 py-3 last:border-b-0">
          <span className="type-ui text-foreground">{a.label}</span>
          <ShareSetup account={a} onChanged={refresh} />
        </div>
      ))}
    </>
  );
}

/** Retired account folders, kept where they were (ticket 281 / 308). */
export function RetiredAccountFolders() {
  const { accounts } = useAccountsCtx();
  return <RetiredFolders refreshKey={accounts.map((a) => a.id).join(',')} />;
}

/**
 * Ticket 274 / 289: Diagnose. It only reads (no token, key or login file is opened). Each problem has ONE next step in plain words;
 * a Repair, where there is one, shows exactly what it will do and asks first. Copy puts the same text on the clipboard.
 */
function DiagnoseDialog({ target, onClose }: { target: { id: string; label: string } | null; onClose(): void }) {
  const client = useClient();
  const profiles = useIdx((s) => s.profiles);
  const C = ACCOUNT_DIAGNOSE.copy;
  const [report, setReport] = useState<{ d?: AccountDiagnosis; error?: string; busy: boolean; note?: string }>({ busy: false });
  const [asking, setAsking] = useState<string | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  const diagGen = useRef(0);
  const run = useCallback((id: string) => {
    const mine = ++diagGen.current;
    setReport({ busy: true });
    setAsking(null);
    client.call('account.diagnose', { id }).then(
      (d: AccountDiagnosis) => { if (mine === diagGen.current) setReport({ busy: false, d }); },
      (e: unknown) => { if (mine === diagGen.current) setReport({ busy: false, error: errText(e) }); },
    );
  }, [client]);
  const repair = useCallback((id: string, repairId: string) => {
    const mine = ++diagGen.current;
    setAsking(null);
    setReport((r) => ({ ...r, busy: true }));
    client.call('account.repair', { id, repair: repairId }).then(
      (d: AccountDiagnosis) => { if (mine === diagGen.current) setReport({ busy: false, d, note: C.repairDone }); },
      (e: unknown) => { if (mine === diagGen.current) setReport((r) => ({ ...r, busy: false, error: errText(e) })); },
    );
  }, [client, C.repairDone]);
  useEffect(() => { if (target) run(target.id); else setReport({ busy: false }); }, [target, run]);
  const d = report.d;
  const text = d?.text;
  const rows: Array<[string, string]> = d ? [
    [C.folderLabel, d.folder ? `${d.folder} · ${d.folderState === 'ok' ? 'exists, readable' : d.folderState === 'unreadable' ? 'cannot be read' : d.folderState === 'not-a-folder' ? 'is a file' : 'missing'}` : 'The agent\'s own default'],
    [C.linksLabel, !d.links || d.links.length === 0 ? C.noLinks : d.links.map((l) => `${l.label}: ${l.ok ? (l.state === 'linked' ? C.linkOk : C.linkOwn) : l.state === 'broken' ? C.linkBroken : C.linkMissing}`).join(' · ')],
    ...(d.credentialPresent !== undefined ? [['Key or token', d.credentialPresent ? C.credentialPresent : C.credentialMissing] as [string, string]] : []),
    [C.identityLabel, (d.findings ?? []).some((f) => f.id === 'cli-missing') ? C.unknownCli : (d.identity ?? C.notReported)],
    [C.usageLabel, d.usageLine ?? C.notReported],
    [C.checkedLabel, d.lastCheckedAt !== undefined ? C.checkedAt(d.lastCheckedAt) : C.neverChecked],
  ] : [];
  return (
    <Dialog open={target !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={C.title(target?.label ?? '')} initialFocusRef={close}
      description={(d?.findings ?? []).some((f) => f.repair) ? `${C.intro(PRODUCT_NAME)} ${C.repairNote}` : C.intro(PRODUCT_NAME)}>
      <div className="flex flex-col gap-3 p-4">
        {report.busy ? <p role="status" className="text-xs text-muted-foreground">Checking…</p> : null}
        {report.error ? <p role="alert" className="text-xs text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{report.error}</p> : null}
        {report.note ? <p role="status" className="text-xs text-muted-foreground">{report.note}</p> : null}
        {d ? (
          <>
            {(() => { const mark = brandIconForAccountKind(profiles.find((p) => p.id === d.id)?.kind ?? profiles.find((p) => p.id === d.id)?.provider); return mark ? <p className="flex items-center gap-1.5 text-sm font-medium"><BrandIcon id={mark} size="icon" />{target?.label}</p> : null; })()}
            <dl data-testid="diagnose-summary" className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs">
              {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>))}
            </dl>
            {(d.findings ?? []).length === 0 ? <p data-testid="diagnose-ok" className="text-xs">{C.allGood}</p> : (
              <ol data-testid="diagnose-findings" className="flex flex-col gap-2">
                {(d.findings ?? []).map((f) => (
                  <li key={f.id} data-finding={f.id} className="rounded-md border border-border p-2 text-xs">
                    <p className="font-medium">{f.title}</p>
                    <p className="mt-0.5"><span className="text-muted-foreground">{C.nextStep}: </span>{f.next}</p>
                    {f.repair ? (asking === f.repair.id ? (
                      <div data-testid="repair-ask" className="mt-2 flex flex-col gap-2 rounded-md bg-muted p-2">
                        <p>{C.repairAsk(f.repair.willDo)}</p>
                        <div className="flex gap-2">
                          <Button variant="primary" size="sm" onClick={() => { if (target && d.id === target.id) repair(target.id, f.repair!.id); }}>{C.repairConfirm}</Button>
                          <Button size="sm" variant="secondary" onClick={() => setAsking(null)}>{C.repairCancel}</Button>
                        </div>
                      </div>
                    ) : <Button size="sm" variant="secondary" className="mt-2" disabled={report.busy} onClick={() => setAsking(f.repair!.id)}>{f.repair.label}</Button>) : null}
                  </li>
                ))}
              </ol>
            )}
            {text ? (
              <Fold label={C.details} data-testid="diagnose-details">
                <pre data-testid="diagnose-text" className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs">{text}</pre>
              </Fold>
            ) : null}
          </>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={!text} onClick={() => { void navigator.clipboard?.writeText(text ?? '').then(() => toast({ title: 'Copied' }), () => toast({ title: "Couldn't copy", tone: 'error' })); }}>Copy</Button>
          <Button variant="secondary" disabled={report.busy || !target} onClick={() => target && run(target.id)}>Run again</Button>
          <Button variant="primary" ref={close} onClick={onClose}>Close</Button>
        </div>
      </div>
    </Dialog>
  );
}
