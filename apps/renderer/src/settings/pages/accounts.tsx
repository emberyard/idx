import { AGENT_CHOICE_LABEL, AGENT_FEATURES, type AccountKindId } from '#config';
import { ACP_ISOLATION } from '@idx/protocol/config-acp-agents';
import { heldAgentLab } from '@idx/protocol/config-default-on';
import { useLabsStore } from '../../store/labs';
import { useRef, useState, type ReactNode } from 'react';
import { useClient, useIdx } from '../../store/context';
import { Button, Fold, toast } from '../../ui';
import { AccountList, AccountsController, AccountsIntro, AddAccountButton, RetiredAccountFolders, ShareSetupList, useAccountsRefresh } from '../Accounts';
import { AddAgentButton, AddedAgentCard, AgentVersionLine, useAddedAgents, useAgentInventory } from '../AddedAgents';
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

/** The head's buttons: "Detect all", "Add account", and "Add agent". */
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
  return (
    <PageActions>
      <Button size="sm" variant="secondary" loading={busy} disabled={busy || !host.ready} data-setting-action="action:detectAll" data-setting-key="action:detectAll" onClick={() => void run()}>Detect all</Button>
      <AddAccountButton />
      <AddAgentButton onAdded={onAdded} />
    </PageActions>
  );
}

/** The path line of a CLI that has no card of its own (DeepSeek Harness, in Advanced). */
function PathOnlyCard({ spec, title, version }: { spec: AnyCliSpec; title: string; version: ReactNode }) {
  const cli = useCliPath(spec);
  return (
    <CliCard id={spec.id} title={title} brand="dsh" cli={cli} rows={(
      <>
        <CliPathLine cli={cli} />
        {version}
        <p className="border-b border-border/70 px-4 py-2 text-xs text-muted-foreground">{ACP_ISOLATION.dsh}</p>
      </>
    )} />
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
  const ver = (id: string): ReactNode => <AgentVersionLine row={inventory.rows.find((r) => r.id === id)} onDone={onChanged} />;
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
    { id: 'antigravity', gone: notHere('antigravity'), node: <CliCard id="antigravity" title="Antigravity" brand="antigravity" rows={ver('antigravity')} more={usage('readAgyUsage')} moreKeys={['readAgyUsage']}><AccountList provider="antigravity" /></CliCard> },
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
  const missingKeys = missing.map((c) => `${c.id}Path`);
  return (
    <Sections>
      <AccountsIntro />
      <div className="flex flex-col gap-4">
        {present.map((c) => <div key={c.id}>{c.node}</div>)}
        {added.map((agent) => <AddedAgentCard key={agent.id} agent={agent} onChanged={onChanged} />)}
      </div>
      <AdvancedFold keys={missingKeys}>
        {missing.length > 0 ? (
          <Section name={`Not installed (${missing.length})`} bare>{missing.map((c) => <div key={c.id}>{c.node}</div>)}</Section>
        ) : null}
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
