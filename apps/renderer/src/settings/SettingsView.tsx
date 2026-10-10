import { LAYOUT, PERMISSION_MODES, PRODUCT_NAME, SANDBOX_CLEANUP_MAX_DAYS, SHORTCUTS, SHORTCUT_SCOPE_LABELS, type ShortcutScope, permissionModeInfo } from '#config';
import { BypassConfirm } from '../composer/BypassConfirm';
import { ChevronDown, Monitor, Moon, Sun, UserRound } from 'lucide-react';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useReadingWidth } from '../lib/readingWidth';
import { preload, type UpdateStatus } from '../host/preload';
import { cn } from '../lib/cn';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { type ThemePreference, useTheme } from '../theme/theme';
import { AsyncBoundary, Badge, Button, DropdownMenu, EmptyState, Input, Kbd, SkeletonList, Tabs, toast } from '../ui';

/** true when the page is narrower than `LAYOUT.settingsSplitMinWidth` — rows stack (one column). */
const StackContext = createContext(false);

/** Two columns (label · control) on a roomy page; one column (control under its label) on a narrow one. */
function Row({ label, description, compact = false, children }: { label: string; description?: string | undefined; compact?: boolean; children: ReactNode }) {
  const stack = useContext(StackContext);
  return (
    <div data-row-layout={stack ? 'stack' : 'split'}
      className={cn('flex gap-4 border-b border-border px-4 last:border-b-0', compact ? 'min-h-row-slim py-1.5' : 'min-h-session-card py-3',
        stack ? 'flex-col items-start gap-2' : 'items-center')}>
      <div className={cn('min-w-0', stack ? 'w-full' : 'flex-1')}>
        <p className="text-sm font-medium">{label}</p>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}
const Card = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-border bg-card">{children}</div>;

/** Host setting: the host archives (never deletes) sandboxes idle this long when it starts. */
function SandboxCleanup() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const [draft, setDraft] = useState<string | null>(null);
  const saved = settings.data?.sandboxCleanupDays;
  const value = draft ?? (saved === undefined ? '' : String(saved));
  const commit = async () => {
    if (draft === null) return;
    const days = Number(draft);
    if (!Number.isInteger(days) || days < 0 || days > SANDBOX_CLEANUP_MAX_DAYS) {
      toast({ title: `Enter a whole number of days from 0 to ${SANDBOX_CLEANUP_MAX_DAYS}`, tone: 'warning' });
      setDraft(null);
      return;
    }
    if (days !== saved) {
      await client.call('settings.set', { sandboxCleanupDays: days }).then(settings.retry, (e: unknown) => {
        toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' });
      });
    }
    setDraft(null);
  };
  return (
    <Row label="Sandbox cleanup" description="At startup, archive sandboxes idle for this many days. 0 = never. Folders are kept.">
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <Input type="number" inputMode="numeric" min={0} max={SANDBOX_CLEANUP_MAX_DAYS} aria-label="Archive sandboxes idle for (days)"
          className="w-20 text-right tabular-nums" disabled={settings.status !== 'ready'} value={value}
          onChange={(e) => setDraft(e.target.value)} onBlur={() => void commit()}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        days
      </label>
    </Row>
  );
}

/** Every SDK mode; projects remember their own last mode, this is the fallback. Bypass confirms first. */
function DefaultMode() {
  const prefs = usePrefs();
  const [confirming, setConfirming] = useState(false);
  const current = permissionModeInfo(prefs.defaultMode);
  return (
    <Row label="Default permission mode" description="Used for new sessions in projects without a mode of their own.">
      <DropdownMenu label="Default permission mode" align="end"
        entries={PERMISSION_MODES.map((m) => ({
          kind: 'item', id: m.id, label: m.label, description: m.description, checked: m.id === prefs.defaultMode, destructive: m.dangerous,
          onSelect: () => { if (m.dangerous && m.id !== prefs.defaultMode) setConfirming(true); else prefs.update({ defaultMode: m.id }); },
        }))}
        trigger={(p) => (
          <Button {...p} variant="outline" size="sm" aria-label={`Default permission mode: ${current.label}`}
            className={cn(current.dangerous && 'text-error-foreground [&_svg]:text-error-foreground')}>{current.label}<ChevronDown /></Button>
        )} />
      <BypassConfirm open={confirming} scope="by default" onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); prefs.update({ defaultMode: 'bypass' }); }} />
    </Row>
  );
}

function General() {
  const prefs = usePrefs();
  return (
    <Card>
      <DefaultMode />
      <Row label="Chat width" description="How wide the transcript can grow.">
        <Tabs label="Chat width" value={prefs.chatWidth} onValueChange={(v) => prefs.update({ chatWidth: v })}
          items={[{ value: 'normal', label: 'Normal' }, { value: 'wide', label: 'Wide' }, { value: 'full', label: 'Full' }]} />
      </Row>
      <Row label="Session header" description="The row above the transcript with the title, model, mode and session menu.">
        <Tabs label="Session header" value={prefs.sessionHeader ? 'show' : 'hide'} onValueChange={(v) => prefs.update({ sessionHeader: v === 'show' })}
          items={[{ value: 'show', label: 'Show' }, { value: 'hide', label: 'Hide' }]} />
      </Row>
      <SandboxCleanup />
    </Card>
  );
}

const SCHEMES: { value: ThemePreference; label: string; icon: typeof Sun; preview: 'light' | 'dark' | null }[] = [
  { value: 'system', label: 'System', icon: Monitor, preview: null },
  { value: 'light', label: 'Light', icon: Sun, preview: 'light' },
  { value: 'dark', label: 'Dark', icon: Moon, preview: 'dark' },
];
function Appearance() {
  const pref = useTheme((t) => t.preference);
  const set = useTheme((t) => t.setPreference);
  return (
    <div role="radiogroup" aria-label="Color scheme" className="grid grid-cols-3 gap-3">
      {SCHEMES.map((s) => (
        <label key={s.value} className={cn('flex cursor-pointer flex-col gap-2 rounded-xl border p-2', pref === s.value ? 'border-ring' : 'border-border')}>
          <div data-theme={s.preview ?? undefined} className="flex h-session-card overflow-hidden rounded-lg border border-border bg-background">
            <div className="w-1/3 bg-sidebar" />
            <div className="flex flex-1 flex-col justify-end gap-1 p-2">
              <div className="h-2 w-2/3 self-end rounded-sm bg-message" />
              <div className="h-2 w-1/2 rounded-sm bg-muted-foreground/30" />
              <div className="h-2 w-6 self-end rounded-full bg-primary" />
            </div>
          </div>
          <span className="flex items-center gap-2 text-sm">
            <input type="radio" name="scheme" className="accent-primary" checked={pref === s.value} onChange={() => set(s.value)} aria-label={s.label} />
            <s.icon aria-hidden className="size-icon-sm text-muted-foreground" />{s.label}
          </span>
        </label>
      ))}
    </div>
  );
}

function Profiles() {
  const client = useClient();
  const profiles = useAsync(() => client.call('profile.list', {}), []);
  return (
    <AsyncBoundary status={profiles.status} error={profiles.error} isEmpty={!profiles.data || profiles.data.length === 0} onRetry={profiles.retry}
      errorTitle="Profiles didn't load" skeleton={<SkeletonList rows={2} label="Loading profiles" />}
      empty={<EmptyState compact icon={UserRound} title="No profiles configured" description="The personal profile uses your normal login." />}>
      <Card>
        {(profiles.data ?? []).map((p) => (
          <Row key={p.id} label={p.label} description={Object.keys(p.env).length ? undefined : 'No extra environment'}>
            <div className="flex flex-col items-end gap-1">
              <Badge>{p.provider}</Badge>
              {Object.keys(p.env).map((k) => <code key={k} className="font-mono text-2xs text-muted-foreground">{`${k}=••••`}</code>)}
            </div>
          </Row>
        ))}
      </Card>
    </AsyncBoundary>
  );
}

/** Every key in the app, from the one table in config.ts (the menu and the key handlers read the same rows). */
function Shortcuts() {
  const scopes = Object.keys(SHORTCUT_SCOPE_LABELS) as ShortcutScope[];
  return (
    <div className="flex flex-col gap-6">
      {scopes.map((scope) => (
        <section key={scope} className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">{SHORTCUT_SCOPE_LABELS[scope]}</h2>
          <Card>
            {SHORTCUTS.filter((s) => s.scope === scope).map((s) => (
              <Row key={s.id} label={s.label} compact>
                <div role="group" aria-label={s.label} className="flex shrink-0 items-center gap-1">
                  {s.keys.map((k) => <Kbd key={k} keys={k} />)}
                </div>
              </Row>
            ))}
          </Card>
        </section>
      ))}
    </div>
  );
}

function About() {
  const client = useClient();
  const host = useAsync(() => client.call('host.version', {}), []);
  const [status, setStatus] = useState<UpdateStatus>({ state: 'idle' });
  useEffect(() => preload().update.onStatus(setStatus), []);
  return (
    <Card>
      <Row label={PRODUCT_NAME}><span className="text-sm tabular-nums">{preload().appVersion}</span></Row>
      <Row label="Host"><span className="text-sm tabular-nums">{host.data?.version ?? '…'}</span></Row>
      <Row label="Updates" description={
        status.state === 'ready' ? `Version ${status.version} is ready.` :
        status.state === 'available' || status.state === 'downloading' ? `Downloading ${status.version || 'update'}…` :
        status.state === 'error' ? status.message : status.state === 'none' ? "You're up to date." : undefined}>
        {status.state === 'ready'
          ? <Button size="sm" onClick={() => preload().update.install()}>Restart to update</Button>
          : <Button size="sm" variant="outline" disabled={status.state === 'checking'} onClick={() => void preload().update.check()}>Check for updates</Button>}
      </Row>
    </Card>
  );
}

const TITLES = { general: 'General', appearance: 'Appearance', profiles: 'Profiles', shortcuts: 'Shortcuts', about: 'About' } as const;
const BODY = { general: General, appearance: Appearance, profiles: Profiles, shortcuts: Shortcuts, about: About } as const;

export function SettingsView() {
  const section = useIdx((s) => s.settingsSection);
  const Body = BODY[section];
  const page = useRef<HTMLDivElement>(null);
  const stack = useNarrowerThan(page, LAYOUT.settingsSplitMinWidth);
  const width = useReadingWidth();
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div ref={page} data-settings-layout={stack ? 'stack' : 'split'} className={cn('mx-auto flex w-full flex-col gap-4 px-gutter py-8', width)}>
        <h1 className="text-xl font-semibold">{TITLES[section]}</h1>
        <StackContext.Provider value={stack}><Body /></StackContext.Provider>
      </div>
    </div>
  );
}
