import { AGENT_CHOICE_LABEL, AGENT_FEATURES, NEW_CHAT_CLI, type AccountKindId } from '#config';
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
import { type AnyCliSpec, CliPathLine, CliRefreshContext, detectAllClis, useCliPath } from '../CliPathField';
import { CURSOR_SPEC } from '../CursorSettings';
import { DSH_SPEC } from '../DshSettings';
import { GEMINI_SPEC } from '../GeminiCliPath';
import { ResetSavedKeys, useSecretsStatus } from '../GeminiSignIn';
import { GROK_SPEC, GrokClaudeSetupRow } from '../GrokCliPath';
import { KIMI_SPEC } from '../KimiSettings';
import { OPENCODE_SPEC, OpenCodeCustomForm } from '../OpenCodeSettings';
import { PickerScopeSettings } from '../PickerScopeSettings';
import { AgentSwitchesProvider } from '../AgentSwitches';
import { PlacedLabs } from '../LabsSettings';
import { AdvancedFold, type Choice, Section, Sections, SelectRow, SwitchRow, useHostSettings } from '../row';
import { advancedCount } from './count';
import { PageActions } from './headSlot';

/** Every CLI "Detect all" looks for: the six that had a Detect button, and Cursor. */
const ALL: readonly AnyCliSpec[] = [CLAUDE_SPEC, GEMINI_SPEC, GROK_SPEC, CURSOR_SPEC, KIMI_SPEC, OPENCODE_SPEC, DSH_SPEC];
const CLIS: readonly Choice<(typeof NEW_CHAT_CLI.ids)[number]>[] = NEW_CHAT_CLI.ids.map((id) => ({ value: id, label: id === 'last' ? NEW_CHAT_CLI.lastLabel : AGENT_CHOICE_LABEL[id] }));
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
  const main = [
    { id: 'claude', gone: gone(claude), node: <CliCard id="claude" title="Claude" brand="claude" cli={claude} forget="claude" rows={ver('claude')}><AccountList provider="claude" /></CliCard> },
    { id: 'codex', gone: notHere('codex'), node: <CliCard id="codex" title="Codex" brand="codex" rows={ver('codex')} foot={homeFoot('codex-home')}><AccountList provider="codex" /></CliCard> },
    { id: 'gemini', gone: gone(gemini), node: <CliCard id="gemini" title="Gemini" brand="gemini" cli={gemini} forget="gemini" rows={ver('gemini')}><AccountList provider="gemini" /></CliCard> },
    { id: 'grok', gone: gone(grok), node: <CliCard id="grok" title="Grok" brand="grok" cli={grok} forget="grok" rows={ver('grok')} foot={homeFoot('grok-home')}><AccountList provider="grok" /></CliCard> },
    { id: 'cursor', gone: gone(cursor), node: <CliCard id="cursor" title="Cursor" brand="cursor" cli={cursor} forget="cursor" rows={ver('cursor')} foot={homeFoot('cursor-home')}><AccountList provider="cursor" /></CliCard> },
    { id: 'antigravity', gone: notHere('antigravity'), node: <CliCard id="antigravity" title="Antigravity" brand="antigravity" rows={ver('antigravity')}><AccountList provider="antigravity" /></CliCard> },
    { id: 'kimi', gone: gone(kimi), node: <CliCard id="kimi" title="Kimi" brand="kimi" cli={kimi} rows={ver('kimi')} foot={homeFoot('kimi-home')}><AccountList provider="kimi" /></CliCard> },
    { id: 'opencode', gone: gone(opencode), node: <CliCard id="opencode" title="OpenCode" brand="opencode" cli={opencode} rows={ver('opencode')} foot={homeFoot('opencode-config')} more={<div className="px-4 pb-3"><OpenCodeCustomForm /></div>}><AccountList provider="opencode" /></CliCard> },
  ];
  // ticket 1327: an agent the app does not offer yet (HELD_AGENTS) has no card until its switch on the capabilities page is turned on.
  const labsSnapshot = useLabsStore((s) => s.snapshot);
  const offered = main.filter((c) => { const lab = heldAgentLab(c.id); return lab === null || (labsSnapshot?.features ?? []).some((f) => f.id === lab && f.state !== 'off'); });
  const missing = offered.filter((c) => c.gone);
  const present = offered.filter((c) => !c.gone);
  return (
    <Sections>
      <AccountsIntro />
      <Section name="New chats" heading={false}><SelectRow k="newChatCli" options={CLIS} more={NEW_CHAT_CLI.hint} /></Section>
      <div className="flex flex-col gap-4">
        {present.map((c) => <div key={c.id}>{c.node}</div>)}
        {added.map((agent) => <AddedAgentCard key={agent.id} agent={agent} onChanged={onChanged} />)}
        {missing.length > 0 ? (
          <Fold id="clis-not-installed" label={`Not installed (${missing.length})`}>
            <div className="flex flex-col gap-4 pt-2">{missing.map((c) => <div key={c.id}>{c.node}</div>)}</div>
          </Fold>
        ) : null}
      </div>
      <Fold id="what-works-with-each-agent" label={AGENT_FEATURES.title}><div className="pt-2"><CapabilityTable /></div></Fold>
      <RetiredAccountFolders />
      <AdvancedFold count={advancedCount('profiles')}>
        <Section name="Paths">
          <CliPathLine cli={claude} /><CliPathLine cli={gemini} /><CliPathLine cli={grok} /><CliPathLine cli={cursor} /><CliPathLine cli={kimi} /><CliPathLine cli={opencode} />
        </Section>
        <Section name="Plan usage">
          <SwitchRow k="readGrokUsage" label="Read Grok plan usage" /><SwitchRow k="readCursorUsage" label="Read Cursor plan usage" />
          <SwitchRow k="readAgyUsage" label="Read Antigravity plan usage" /><SwitchRow k="readKimiUsage" label="Read Kimi plan usage" />
        </Section>
        <Section name="Models and setup">
          <SwitchRow k="showLocalModels" /><GrokClaudeSetupRow />
        </Section>
        <PickerScopeSettings />
        <PlacedLabs home="profiles" name="Codex" />
        <PathOnlyCard spec={DSH_SPEC} title="DeepSeek Harness" version={ver('dsh')} />
        <Section name="Share setup"><ShareSetupList /></Section>
        <ResetKeysSection status={secrets} />
      </AdvancedFold>
    </Sections>
  );
}

/**
 * Accounts & CLIs (ticket 1165, lane L2): one card per CLI with its accounts inside (Claude, Gemini, Grok, Cursor, Antigravity), then More CLIs (Kimi, OpenCode),
 * then one closed Advanced fold: DeepSeek Harness · Share setup · Reset saved keys. The head has "Detect all" and "Add account". Each card's ⋯ has Detect,
 * Set path… and Forget remembered choices…; usage reading is a switch in the card (Grok, Cursor, Antigravity). Usage numbers are on Activity.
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
