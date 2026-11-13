import { AGENT_CHOICE_LABEL } from '#config';
import { useRef, useState } from 'react';
import { useClient } from '../../store/context';
import { Button, Fold, toast } from '../../ui';
import { AccountList, AccountsController, AccountsIntro, AddAccountButton, RetiredAccountFolders, ShareSetupList, useAccountsRefresh } from '../Accounts';
import { CliCard } from '../CliCard';
import { CLAUDE_SPEC } from '../ClaudeCodePath';
import { type AnyCliSpec, CliRefreshContext, detectAllClis, useCliPath } from '../CliPathField';
import { CURSOR_SPEC } from '../CursorSettings';
import { DSH_SPEC } from '../DshSettings';
import { GEMINI_SPEC } from '../GeminiCliPath';
import { ResetSavedKeys, useSecretsStatus } from '../GeminiSignIn';
import { GROK_SPEC, GrokClaudeSetupRow, GrokStartRows } from '../GrokCliPath';
import { KIMI_SPEC, KimiSettingsRows } from '../KimiSettings';
import { OPENCODE_SPEC, OpenCodeCustomForm, OpenCodeSettingsRows } from '../OpenCodeSettings';
import { AdvancedFold, Section, Sections, SwitchRow, useHostSettings } from '../row';
import { advancedCount } from './count';
import { PageActions } from './headSlot';

/** Every CLI "Detect all" looks for: the six that had a Detect button, and Cursor. */
const ALL: readonly AnyCliSpec[] = [CLAUDE_SPEC, GEMINI_SPEC, GROK_SPEC, CURSOR_SPEC, KIMI_SPEC, OPENCODE_SPEC, DSH_SPEC];
const nameOf = (id: string): string => (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[id] ?? id;

/** The head's buttons: "Detect all" (each CLI's check, as the old Detect buttons ran it) and "Add account". */
function HeadActions({ onDetected }: { onDetected(): void }) {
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
        title: r.found.length > 0 ? `Found ${r.found.map(nameOf).join(', ')}` : 'No CLI found',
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
    </PageActions>
  );
}

/** The path line of a CLI that has no card of its own (DeepSeek Harness, in Advanced). */
function PathOnlyCard({ spec, title }: { spec: AnyCliSpec; title: string }) {
  const cli = useCliPath(spec);
  return <CliCard id={spec.id} title={title} brand="dsh" cli={cli} />;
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

function Body() {
  const claude = useCliPath(CLAUDE_SPEC);
  const gemini = useCliPath(GEMINI_SPEC);
  const grok = useCliPath(GROK_SPEC);
  const cursor = useCliPath(CURSOR_SPEC);
  const kimi = useCliPath(KIMI_SPEC);
  const opencode = useCliPath(OPENCODE_SPEC);
  const secrets = useSecretsStatus();
  const grokGone = grok.check ? !grok.check.found : false;
  // A saved path that does not run stays on the page, so the reason is visible. Only a CLI with no path and no install is folded away.
  const gone = (c: { value: string; check?: { found: boolean } | null }): boolean => Boolean(c.check && !c.check.found && c.value.trim() === '');
  const main = [
    { id: 'claude', gone: gone(claude), node: <CliCard id="claude" title="Claude" brand="claude" cli={claude} forget="claude"><AccountList provider="claude" /></CliCard> },
    { id: 'gemini', gone: gone(gemini), node: <CliCard id="gemini" title="Gemini" brand="gemini" cli={gemini} forget="gemini"><AccountList provider="gemini" /></CliCard> },
    { id: 'grok', gone: gone(grok), node: <CliCard id="grok" title="Grok" brand="grok" cli={grok} forget="grok" rows={<SwitchRow k="readGrokUsage" />} {...(grokGone ? {} : { more: <><GrokClaudeSetupRow /><GrokStartRows /></>, moreKeys: ['grokUseClaudeSetup', 'grokStart.model', 'grokStart.effort', 'grokContextWindow'] })} /> },
    { id: 'cursor', gone: gone(cursor), node: <CliCard id="cursor" title="Cursor" brand="cursor" cli={cursor} forget="cursor" rows={<SwitchRow k="readCursorUsage" />} /> },
    { id: 'antigravity', gone: false, node: <CliCard id="antigravity" title="Antigravity" brand="antigravity" rows={<SwitchRow k="readAgyUsage" />}><AccountList provider="antigravity" /></CliCard> },
    { id: 'kimi', gone: gone(kimi), node: <CliCard id="kimi" title="Kimi" brand="kimi" cli={kimi} rows={<KimiSettingsRows />} /> },
    { id: 'opencode', gone: gone(opencode), node: <CliCard id="opencode" title="OpenCode" brand="opencode" cli={opencode} rows={<OpenCodeSettingsRows />} more={<div className="px-4 pb-3"><OpenCodeCustomForm /></div>} /> },
  ];
  const missing = main.filter((c) => c.gone);
  const present = main.filter((c) => !c.gone);
  return (
    <Sections>
      <AccountsIntro />
      <div className="flex flex-col gap-4">
        {present.map((c) => <div key={c.id}>{c.node}</div>)}
        {missing.length > 0 ? (
          <Fold id="clis-not-installed" label={`Not installed (${missing.length})`}>
            <div className="flex flex-col gap-4 pt-2">{missing.map((c) => <div key={c.id}>{c.node}</div>)}</div>
          </Fold>
        ) : null}
      </div>
      <RetiredAccountFolders />
      <AdvancedFold count={advancedCount('profiles')}>
        <PathOnlyCard spec={DSH_SPEC} title="DeepSeek Harness" />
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
        <HeadActions onDetected={() => setNonce((n) => n + 1)} />
        <Body />
      </CliRefreshContext.Provider>
    </AccountsController>
  );
}
