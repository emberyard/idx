import { ACCOUNT_CAPABILITIES, CAPABILITY_COPY, CAPABILITY_IDS, CAPABILITY_LABELS, USAGE_READERS, type AccountCapabilities, type CapabilityCell, type CapabilityId } from '#config';
import { usageWhy } from '@idx/protocol/config-acp-agents';
import { useState, type ReactNode } from 'react';
import type { Profile } from '../host/rpc';
import { formatTokens } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { accountKind } from './parts';
import { TextLink } from '../ui';

/**
 * ticket 278 the ONE way a component asks what an account can do. Everything reads ACCOUNT_CAPABILITIES (config.ts); no component
 * checks an account's kind for a feature. Controls that do not apply are greyed with a one-line reason, never hidden; a cell the
 * docs do not state stays enabled and says "Not confirmed for this account".
 */
export const capabilitiesOf = (p: Pick<Profile, 'kind' | 'provider'> & { config?: { endpointMode?: string | undefined } | null | undefined }): AccountCapabilities => {
  const caps = ACCOUNT_CAPABILITIES[accountKind(p)];
  // A local model is free. The tokens-cost line would show a pay-per-token meter that does not apply.
  if (accountKind(p) === 'claude-custom' && p.config?.endpointMode === 'local') return { ...caps, usageStyle: 'none' };
  return caps;
};

export interface CapabilityView { id: CapabilityId; label: string; hint: string; enabled: boolean; cell: CapabilityCell; note: string | undefined }

/** What one cell means on screen: usable or greyed, and the one-line note that goes with it. */
export function viewOf(id: CapabilityId, cell: CapabilityCell): CapabilityView {
  const { label, hint } = CAPABILITY_LABELS[id];
  const note = cell.state === 'no' ? cell.reason
    : cell.state === 'unknown' ? CAPABILITY_COPY.notConfirmed
    : cell.state === 'needs-check' ? (cell.reason ?? CAPABILITY_COPY.needsCheck)
    : cell.note;
  return { id, label, hint, enabled: cell.state !== 'no', cell, note };
}

export function capabilityViews(p: Pick<Profile, 'kind' | 'provider'>): CapabilityView[] {
  const caps = capabilitiesOf(p).capabilities;
  return CAPABILITY_IDS.map((id) => viewOf(id, caps[id]));
}

/** The hook components use: the capability for one account id (an unknown id reads as the default Claude account). */
export function useAccountCapabilities(accountId: string | undefined): { caps: AccountCapabilities; view(id: CapabilityId): CapabilityView } {
  const profile = useIdx((s) => s.profiles.find((p) => p.id === accountId));
  const caps = capabilitiesOf(profile ?? { provider: 'claude' });
  return { caps, view: (id) => viewOf(id, caps.capabilities[id]) };
}

/**
 * The four lines of the per-chat switch warning (design 6): billing change, features that go away, where the history lives, and
 * that the first reply may be slower. Pure so it is tested per pair of kinds.
 */
export function switchLines(from: Pick<Profile, 'kind' | 'provider' | 'label' | 'folderOrigin'> & { id?: string }, to: Pick<Profile, 'kind' | 'provider' | 'label' | 'folderOrigin'> & { id?: string }, usedTokens?: number): string[] {
  const a = capabilitiesOf(from);
  const b = capabilitiesOf(to);
  const S = CAPABILITY_COPY.switch;
  const gone = CAPABILITY_IDS.filter((id) => a.capabilities[id].state === 'yes' && b.capabilities[id].state === 'no').map((id) => CAPABILITY_LABELS[id].label);
  const lines: string[] = [];
  if (a.billing !== b.billing) lines.push(S.billing(CAPABILITY_COPY.billing[a.billing], CAPABILITY_COPY.billing[b.billing]));
  lines.push(gone.length ? S.features(gone.join(', ')) : S.noFeatures, S.limits(from.label, to.label));
  // History is shared between the default setup and every folder the app made; a folder the person brought (adopted) keeps its own.
  lines.push(from.folderOrigin === 'adopted' || to.folderOrigin === 'adopted' ? S.historyAdopted(from.label, to.label) : S.history, S.slower);
  if (isClaudeToOtherClaude(from, to)) lines.push(S.otherClaude(usedTokens !== undefined && usedTokens > 0 ? formatTokens(usedTokens) : null));
  return lines;
}

/** Ticket 1660: two different Claude accounts (the organization is not exposed, so any such pair counts). */
export const isClaudeToOtherClaude = (from: { provider: string; id?: string }, to: { provider: string; id?: string }): boolean => from.provider === 'claude' && to.provider === 'claude' && from.id !== to.id;

/**
 * Ticket 1649: the one extra line of the switch confirm when the chat already holds more context than the target's window. Both figures
 * must be readings the app holds (the chat's context meter, the target's model list); either unknown = no line, never a guess.
 */
export function switchContextLine(usedTokens: number | undefined, windowTokens: number | undefined, to: string): string | null {
  if (usedTokens === undefined || windowTokens === undefined || !(usedTokens > 0) || !(windowTokens > 0) || usedTokens <= windowTokens) return null;
  return CAPABILITY_COPY.switch.contextTooBig(formatTokens(usedTokens), formatTokens(windowTokens), to);
}

/** The usage area adapts to the account (design 6): plan meters, or a tokens-and-cost line, or "not reported". */
export function UsageArea({ account, meter }: { account: Pick<Profile, 'kind' | 'provider' | 'id' | 'env'>; meter: ReactNode }) {
  const style = capabilitiesOf(account).usageStyle;
  const why = usageWhy(account.kind ?? account.provider);
  return (
    <>
      {style === 'plan-windows' ? meter : <p data-testid="usage-style-note" data-usage-style={style} className="mt-1 text-xs text-muted-foreground">{why ?? CAPABILITY_COPY.usage[style]}</p>}
      {account.id ? <GeminiShellKey account={account} /> : null}
    </>
  );
}

function GeminiShellKey({ account }: { account: Pick<Profile, 'kind' | 'provider' | 'id' | 'env'> }) {
  const client = useClient();
  const shell = useAsync(() => client.call('shellEnv.status', {}), [client]);
  const [saved, setSaved] = useState(false);
  if (account.provider !== 'gemini') return null;
  if (account.env?.GEMINI_API_KEY || saved) return null;
  if (!shell.data?.imported.includes('GEMINI_API_KEY')) return null;
  return (
    <p data-testid="gemini-shell-key" className="mt-1 text-xs text-muted-foreground">
      {USAGE_READERS.gemini.shellKey}{' '}
      <TextLink onClick={() => { void client.call('gemini.adoptShellKey', { id: account.id }).then((r) => { if (r.saved) setSaved(true); }); }}>
        {USAGE_READERS.gemini.useIt}
      </TextLink>
    </p>
  );
}

/** "What this account can do": billing, usage, and each feature (greyed with its reason when it does not apply). Closed by default. */
export function CapabilityFold({ account }: { account: Pick<Profile, 'kind' | 'provider' | 'label'> }) {
  const [open, setOpen] = useState(false);
  const caps = capabilitiesOf(account);
  return (
    <div data-testid="capability-fold" className="flex flex-col gap-1 text-xs">
      <TextLink aria-expanded={open} aria-label={`${CAPABILITY_COPY.heading}: ${account.label}`} className="my-0 inline-flex h-control-xs items-center self-start py-0" onClick={() => setOpen((v) => !v)}>
        {CAPABILITY_COPY.heading}
      </TextLink>
      {open ? (
        <ul className="flex flex-col gap-0.5">
          <li className="text-muted-foreground">{CAPABILITY_COPY.billing[caps.billing]}</li>
          {capabilityViews(account).map((v) => (
            <li key={v.id} data-capability={v.id} data-state={v.cell.state} aria-disabled={!v.enabled} className={v.enabled ? 'text-foreground' : 'text-muted-foreground'}>
              <span title={v.hint}>{v.label}</span>
              {v.note ? <span className="text-muted-foreground"> · {v.note}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
