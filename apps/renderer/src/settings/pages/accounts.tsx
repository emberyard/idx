import { ACCOUNTS, AGENT_CHOICE_LABEL, AGENT_FEATURES, type AccountKindId } from '#config';
import { ACP_ISOLATION } from '@idx/protocol/config-acp-agents';
import { heldAgentLab } from '@idx/protocol/config-default-on';
import { useLabsStore } from '../../store/labs';
import { cloneElement, useContext, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { Button, Card as KitCard, DropdownMenu, Fold, toast, Tooltip } from '../../ui';
import { cn } from '../../lib/cn';
import { Loader } from '../../ui/Loader';
import { StackContext } from '../row/context';
import { useActions, useClient, useIdx } from '../../store/context';
import { ACCOUNT_GRID, AccountList, AntigravityNote, AccountsController, AccountsIntro, RecheckAll, RetiredAccountFolders, ShareSetupList, useAccountsRefresh, useOpenAddAccount } from '../Accounts';
import { AddAgentButton, AddedAgentCard, AgentUpdateButton, AgentVersionLine, useAddedAgents, useAgentInventory } from '../AddedAgents';
import { AnotherAccount } from '../AnotherAccount';
import { CapabilityTable } from '../CapabilityTable';
import { CliCard } from '../CliCard';
import { CLAUDE_SPEC } from '../ClaudeCodePath';
import { type AnyCliPath, type AnyCliSpec, CliPathLine, CliRefreshContext, detectAllClis, useCliPath } from '../CliPathField';
import { CURSOR_SPEC } from '../CursorSettings';
import { DSH_SPEC } from '../DshSettings';
import { GEMINI_SPEC } from '../GeminiCliPath';
import { ResetSavedKeys, useSecretsStatus } from '../GeminiSignIn';
import { GROK_SPEC, GrokClaudeSetupRow } from '../GrokCliPath';
import { KIMI_SPEC } from '../KimiSettings';
import { OPENCODE_SPEC, OpenCodeCustomForm } from '../OpenCodeSettings';
import { PhoneAccessDefault } from '../PhoneAccessDefault';
import { PickerScopeSettings } from '../PickerScopeSettings';
import { AgentSwitchesProvider } from '../AgentSwitches';
import { PlacedLabs } from '../LabsSettings';
import { AdvancedFold, Section, Sections, SwitchRow, useHostSettings } from '../row';
import { PageActions } from './headSlot';

/** Every CLI "Detect all" looks for: the six that had a Detect button, and Cursor. */
const ALL: readonly AnyCliSpec[] = [CLAUDE_SPEC, GEMINI_SPEC, GROK_SPEC, CURSOR_SPEC, KIMI_SPEC, OPENCODE_SPEC, DSH_SPEC];
const nameOf = (id: string): string => (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[id] ?? id;

/** The head: when the accounts were last checked, "Re-check all", and "Add" (an account, an agent, or a look for every agent). */
function HeadActions({ onDetected, onAdded }: { onDetected(): void; onAdded(): void }) {
  const client = useClient();
  const host = useHostSettings();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const run = async () => {
    if (busyRef.current || !host.ready) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await detectAllClis(client, host, ALL);
      onDetected();
      toast({
        title: r.found.length > 0 ? `Found ${r.found.map(nameOf).join(', ')}` : 'No agent found',
        ...(r.missing.length > 0 || r.failed.length > 0 ? { description: `Not found: ${[...r.missing, ...r.failed].map(nameOf).join(', ')}.` } : {}),
        ...(r.found.length === 0 ? { tone: 'warning' as const } : {}),
      });
    } catch (e) {
      toast({ title: "Detect all didn't finish", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const openAccount = useOpenAddAccount();
  return (
    <PageActions>
      <RecheckAll />
      <AddAgentButton onAdded={onAdded} trigger={(openAgent) => (
        <DropdownMenu label={ACCOUNTS.copy.add} align="end"
          entries={[
            { kind: 'item', id: 'account', label: ACCOUNTS.copy.addAccount, onSelect: openAccount },
            { kind: 'item', id: 'agent', label: ACCOUNTS.copy.addAgent, onSelect: openAgent },
            { kind: 'item', id: 'detect', label: ACCOUNTS.copy.detectAll, disabled: busy || !host.ready, onSelect: () => void run() },
          ]}
          trigger={(p) => (
            <Tooltip label={ACCOUNTS.copy.addTip}>
              <Button {...p} size="sm" variant="primary" aria-busy={busy || undefined} data-testid="accounts-add" data-setting-action="action:detectAll" data-setting-key="action:detectAll">{busy ? <Loader className="size-icon-status! text-current!" /> : <Plus aria-hidden />}{ACCOUNTS.copy.add}<ChevronDown aria-hidden /></Button>
            </Tooltip>
          )} />
      )} />
    </PageActions>
  );
}

/** The path line of a CLI that has no card of its own (DeepSeek Harness, in Advanced). */
function PathOnlyCard({ spec, title, version }: { spec: AnyCliSpec; title: string; version: ReactNode }) {
  const cli = useCliPath(spec);
  return (
    <KitCard padded={false}>
      <CliCard id={spec.id} title={title} brand="dsh" cli={cli}>
        <CliPathLine cli={cli} />
        {version}
        <p className="px-4 py-2 text-xs text-muted-foreground">{ACP_ISOLATION.dsh}</p>
      </CliCard>
    </KitCard>
  );
}

/**
 * Advanced › Reset saved keys: only when the secret store is sealed or unusable (the way out of a lost Keychain key). The status is read by the page
 * (`Body`), which is mounted before the fold opens: a section that fetched its own status only after the fold opened would show nothing for a moment
 * and the button would appear late (the cause of the flaky "Reset saved keys…" test).
 */
function ResetKeysSection({ status }: { status: ReturnType<typeof useSecretsStatus> }) {
  const { refresh } = useAccountsRefresh();
  if (status === null || (!status.sealed && status.state !== 'unavailable')) return null;
  return <Section name="Reset saved keys"><ResetSavedKeys onReset={refresh} status={status} /></Section>;
}

function homeFoot(kind: AccountKindId): ReactNode {
  return <AnotherAccount kind={kind} />;
}

function Body({ tick, onChanged }: { tick: number; onChanged(): void }) {
  const inventory = useAgentInventory(tick);
  const added = useAddedAgents(tick);
  const row = (id: string) => inventory.rows.find((r) => r.id === id);
  const ver = (id: string): ReactNode => <AgentVersionLine row={row(id)} />;
  const actions = useActions();
  const stack = useContext(StackContext);
  const claude = useCliPath(CLAUDE_SPEC);
  const gemini = useCliPath(GEMINI_SPEC);
  const grok = useCliPath(GROK_SPEC);
  const cursor = useCliPath(CURSOR_SPEC);
  const kimi = useCliPath(KIMI_SPEC);
  const opencode = useCliPath(OPENCODE_SPEC);
  const secrets = useSecretsStatus();
  // A saved path that does not run stays on the page, so the reason is visible. Only a CLI with no path and no install is folded away.
  const gone = (c: { value: string; check?: { found: boolean } | null }): boolean => Boolean(c.check && !c.check.found && c.value.trim() === '');
  // Ticket 1384: Codex and Antigravity have no path card here; the host's own look says whether they can run on this Mac.
  const profiles = useIdx((s) => s.profiles);
  const notHere = (agent: 'codex' | 'antigravity'): boolean => {
    const mine = profiles.filter((p) => (agent === 'antigravity' ? String(p.kind ?? '').startsWith('antigravity') : p.provider === agent));
    return mine.length > 0 && mine.every((p) => p.available === false && p.off !== true);
  };
  // ticket 1928: each agent's own settings sit behind its card's More.
  const usage = (k: string) => <SwitchRow key={k} k={k} label="Read plan usage" />;
  const path = (c: AnyCliPath) => <CliPathLine key="path" cli={c} />;
  const main = [
    { id: 'claude', gone: gone(claude), node: <CliCard id="claude" title="Claude" brand="claude" cli={claude} forget="claude" rows={ver('claude')} more={<>{path(claude)}<PhoneAccessDefault /><SwitchRow k="showLocalModels" /></>} moreKeys={['claudePath', 'phoneAccessDefault', 'showLocalModels']}><AccountList provider="claude" /></CliCard> },
    { id: 'codex', gone: notHere('codex'), node: <CliCard id="codex" title="Codex" brand="codex" rows={ver('codex')} foot={homeFoot('codex-home')}><AccountList provider="codex" /></CliCard> },
    { id: 'gemini', gone: gone(gemini), node: <CliCard id="gemini" title="Gemini" brand="gemini" cli={gemini} forget="gemini" rows={ver('gemini')} more={path(gemini)} moreKeys={['geminiPath']}><AccountList provider="gemini" /></CliCard> },
    { id: 'grok', gone: gone(grok), node: <CliCard id="grok" title="Grok" brand="grok" cli={grok} forget="grok" rows={ver('grok')} foot={homeFoot('grok-home')} more={<>{path(grok)}{usage('readGrokUsage')}<GrokClaudeSetupRow /></>} moreKeys={['grokPath', 'readGrokUsage', 'grokUseClaudeSetup']}><AccountList provider="grok" /></CliCard> },
    { id: 'cursor', gone: gone(cursor), node: <CliCard id="cursor" title="Cursor" brand="cursor" cli={cursor} forget="cursor" rows={ver('cursor')} foot={homeFoot('cursor-home')} more={<>{path(cursor)}{usage('readCursorUsage')}</>} moreKeys={['cursorPath', 'readCursorUsage']}><AccountList provider="cursor" /></CliCard> },
    { id: 'antigravity', gone: notHere('antigravity'), node: <CliCard id="antigravity" title="Antigravity" brand="antigravity" rows={ver('antigravity')} more={<><div className="px-4 py-3"><AntigravityNote /></div>{usage('readAgyUsage')}</>} moreKeys={['readAgyUsage']}><AccountList provider="antigravity" /></CliCard> },
    { id: 'kimi', gone: gone(kimi), node: <CliCard id="kimi" title="Kimi" brand="kimi" cli={kimi} rows={ver('kimi')} foot={homeFoot('kimi-home')} more={<>{path(kimi)}{usage('readKimiUsage')}</>} moreKeys={['kimiPath', 'readKimiUsage']}><AccountList provider="kimi" /></CliCard> },
    { id: 'opencode', gone: gone(opencode), node: <CliCard id="opencode" title="OpenCode" brand="opencode" cli={opencode} rows={ver('opencode')} foot={homeFoot('opencode-config')} more={<>{path(opencode)}<div className="px-4 pb-3"><OpenCodeCustomForm /></div></>} moreKeys={['opencodePath']}><AccountList provider="opencode" /></CliCard> },
  ];
  // ticket 1327: an agent the app does not offer yet (HELD_AGENTS) has no card until its switch on the capabilities page is turned on.
  const labsSnapshot = useLabsStore((s) => s.snapshot);
  const offered = main.filter((c) => { const lab = heldAgentLab(c.id); return lab === null || (labsSnapshot?.features ?? []).some((f) => f.id === lab && f.state !== 'off'); });
  // With no agent here at all, the cards to set one up are the page; otherwise those not installed wait behind More settings.
  // A card the person was sent to is never folded away under them when its check comes back "not here".
  const asked = new Set<string>([claude, gemini, grok, cursor, kimi, opencode].filter((c) => c.asked).map((c) => c.spec.id));
  const present = offered.some((c) => !c.gone) ? offered.filter((c) => !c.gone || asked.has(c.id)) : offered;
  const missing = offered.filter((c) => !present.includes(c));
  // ticket 2036: every agent is in the one table; one that is not installed here is a single line with how to install it.
  const draw = (c: (typeof main)[number], isMissing: boolean): ReactNode => cloneElement(c.node, {
    key: c.id, missing: isMissing, action: <AgentUpdateButton agent={c.id} row={row(c.id)} onDone={onChanged} />,
  });
  return (
    <Sections>
      <AccountsIntro />
      <KitCard padded={false} data-settings-group className="flex flex-col">
        <div className={cn('mx-4 min-h-10', stack ? 'flex items-center justify-between gap-2' : ACCOUNT_GRID)}>
          <span className="type-meta font-medium text-subtle-foreground">{ACCOUNTS.copy.tableAccount}</span>
          <span className="flex items-center gap-2 type-meta font-medium text-subtle-foreground">
            {ACCOUNTS.copy.tableLimits}
            <Button size="sm" variant="quiet" onClick={() => actions.openActivity()}>{ACCOUNTS.copy.allLimits}</Button>
          </span>
        </div>
        <div className="flex flex-col border-t border-separator">
          {present.map((c) => draw(c, false))}
          {added.map((agent) => <AddedAgentCard key={agent.id} agent={agent} onChanged={onChanged} />)}
          {missing.map((c) => draw(c, true))}
        </div>
      </KitCard>
      <AdvancedFold>
        {/* ticket 2006: a nine by eight table is for looking something up, so it stands closed under its name. */}
        <Section name={AGENT_FEATURES.title} bare><Fold id="agent-capabilities" label="Compare agents"><CapabilityTable /></Fold></Section>
        <RetiredAccountFolders />
        <PickerScopeSettings />
        <PlacedLabs home="profiles" name="OpenCode models" />
        <PathOnlyCard spec={DSH_SPEC} title="DeepSeek Harness" version={ver('dsh')} />
        <Section name="Share setup"><ShareSetupList /></Section>
        <ResetKeysSection status={secrets} />
      </AdvancedFold>
    </Sections>
  );
}

/**
 * Agents: one card per agent with its switch and accounts inside; its path and own settings behind the card's More. The head has "Detect all",
 * "Add account" and "Add agent". Behind More settings: agents not installed, what works with each, the model picker, shared setup.
 */
export function Accounts() {
  const [nonce, setNonce] = useState(0);
  return (
    <AccountsController>
      <CliRefreshContext.Provider value={nonce}>
        <HeadActions onDetected={() => setNonce((n) => n + 1)} onAdded={() => setNonce((n) => n + 1)} />
        <AgentSwitchesProvider><Body tick={nonce} onChanged={() => setNonce((n) => n + 1)} /></AgentSwitchesProvider>
      </CliRefreshContext.Provider>
    </AccountsController>
  );
}
