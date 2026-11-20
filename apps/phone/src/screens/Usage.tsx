import { useEffect, useMemo, useState } from 'react';
import { ACCOUNTS, ACCOUNT_KIND_INFO, DEV_MARKER, PHONE_REMOTE, type AccountKindId } from '@idx/protocol/config';
import type { BrandIconId } from '@idx/protocol/brand-icons';
import { usageResetLine, usageUsedLine } from '@idx/phone-core';
import { useConn } from '../app';
import { usePhone } from '../store';
import { BrandIcon, Header, Section, ago } from '../parts/ui';
import { loadUsage, useV2, usageRows, type UsageRow } from '../v2';
import { MacCard } from '../parts/MacCard';
import { Skeleton } from './Home';
import { Button, EmptyState, Meter, MeterLine, Notice, RowButton, RowItem, RowTitle, Sheet } from '../kit';

const U = PHONE_REMOTE.v2.usage;
const MARKS = new Set<string>(['claude', 'gemini', 'grok', 'cursor', 'codex', 'kimi', 'opencode', 'antigravity']);

function accountFace(kind: string | undefined): { mark: BrandIconId | null; plan: string | null } {
  const info = kind ? ACCOUNT_KIND_INFO[kind as keyof typeof ACCOUNT_KIND_INFO] : undefined;
  const agent = info?.agent;
  const mark = agent && MARKS.has(agent) ? agent as BrandIconId : null;
  const plan = kind && Object.prototype.hasOwnProperty.call(ACCOUNTS.info.signInMethod, kind) ? ACCOUNTS.info.signInMethod[kind as AccountKindId] : null;
  return { mark, plan };
}

function AccountTitle({ profile }: { profile: UsageRow['profile'] }) {
  const face = accountFace(profile.kind);
  return (
    <RowTitle style={{ display: 'flex', alignItems: 'center', gap: 'calc(var(--s) * 2)', whiteSpace: 'normal' }}>
      {face.mark ? <BrandIcon id={face.mark} label={face.plan ?? profile.label} /> : null}
      <span data-testid="usage-plan">{face.plan ? `${profile.label} · ${face.plan}` : profile.label}</span>
    </RowTitle>
  );
}

function Meters({ row, onSwitch }: { row: UsageRow; onSwitch?: (() => void) | undefined }) {
  return (
    <>
      {row.meters.map((m) => {
        const reached = m.reached || m.percent >= 100;
        const reset = usageResetLine(m.resetsAt ?? null);
        return (
          <Meter key={m.id} data-testid="usage-meter" percent={m.percent} state={reached ? 'reached' : m.warn ? 'near' : 'ok'} label={`${row.profile.label} ${m.label}`}
            head={<MeterLine label={m.label} state={reached ? 'reached' : m.warn ? 'near' : 'ok'} value={usageUsedLine(m.percent)} />}>
            {reset ? <Notice as="small" data-testid="usage-reset">{reset}</Notice> : null}
            {reached && onSwitch ? <Button data-testid="switch-account" onClick={onSwitch}>{ACCOUNTS.copy.switchAccount}</Button> : null}
          </Meter>
        );
      })}
    </>
  );
}

/**
 * IDX-746 P7 (lab screen 8, variant A): usage per account, read-only, from what each CLI last reported to the Mac. A CLI that reports
 * nothing says "Unknown", never 0%; an account billed per token is listed apart and not counted here.
 */
export function UsageScreen() {
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const profiles = usePhone((s) => s.profiles);
  const loadedAt = usePhone((s) => s.loadedAt);
  const usage = useV2((s) => s.usage);
  const usageAt = useV2((s) => s.usageAt);
  useEffect(() => { if (online) void loadUsage(conn); }, [conn, online]);
  const sessions = usePhone((s) => s.sessions);
  const [switching, setSwitching] = useState<UsageRow | null>(null);
  const rows = useMemo(() => usageRows(profiles, usage ?? [], Date.now()), [profiles, usage]);
  const plan = rows.filter((r) => r.kind === 'meters');
  const billed = rows.filter((r) => r.kind === 'billed');
  const unknown = rows.filter((r) => r.kind === 'unknown');
  const fullest = plan.flatMap((r) => r.meters).reduce<(typeof plan)[number]['meters'][number] | null>((best, m) => (!best || m.percent > best.percent ? m : best), null);
  const fresh = usageAt !== null && Date.now() - usageAt < 10_000;
  const reported = plan.length > 0;
  const others = (row: UsageRow) => profiles.filter((p) => p.id !== row.profile.id && p.provider === row.profile.provider && !p.metered);
  return (
    <main className="screen screen-edge" data-testid="usage-screen">
      {/* IDX-1180: the standard pushed header, with Back (this screen was a dead end: no way back but the browser). */}
      <Header back title={U.title} subtitle={fullest ? `${usageUsedLine(fullest.percent)} · ${fullest.label}` : undefined} />
      <p className="lede lede-top" data-testid="usage-asof">{reported && usageAt ? `${U.fromMac} · ${fresh ? `Updated ${DEV_MARKER.justNow}` : U.asOf(ago(usageAt))}` : U.fromMac}</p>
      {online ? null : <MacCard />}
      {/* IDX-922: "No accounts" only when the Mac said so; before it answers, a skeleton or "not known yet". */}
      {loadedAt === null ? (online ? <Skeleton rows={2} lists /> : null) : rows.length === 0 && online ? <EmptyState variant="page" data-testid="usage-empty">{U.empty}</EmptyState> : null}
      {loadedAt !== null && online && rows.length > 0 && !reported && billed.length === 0 ? <EmptyState variant="page" data-testid="usage-empty">{U.noneReported}</EmptyState> : null}
      {plan.length > 0 ? (
        <Section title={U.subscriptions}>
          <ul className="list">
            {plan.map((r) => (
              <RowItem variant="setting" key={r.profile.id} data-testid="usage-account">
                <AccountTitle profile={r.profile} />
                <Meters row={r} onSwitch={others(r).length > 0 ? () => setSwitching(r) : undefined} />
              </RowItem>
            ))}
            {unknown.map((r) => (
              <RowItem variant="setting" key={r.profile.id} data-testid="usage-unknown">
                <AccountTitle profile={r.profile} />
                <Notice as="small">{U.unknown}. {U.unknownNote}</Notice>
              </RowItem>
            ))}
          </ul>
        </Section>
      ) : null}
      {billed.length > 0 ? (
        <Section title={U.billed}>
          <ul className="list">
            {billed.map((r) => (
              <RowItem variant="setting" key={r.profile.id} data-testid="usage-billed">
                <AccountTitle profile={r.profile} />
                <Notice as="small">{U.billedNote}</Notice>
              </RowItem>
            ))}
          </ul>
        </Section>
      ) : null}
      {switching ? (
        <Sheet variant="action" onClose={() => setSwitching(null)} aria-label={ACCOUNTS.copy.switchAccount} data-testid="switch-account-sheet">
          <h2>{ACCOUNTS.copy.switchAccount}</h2>
          {others(switching).map((p) => (
            <RowButton key={p.id} data-testid={`switch-to-${p.id}`} onClick={() => {
              const chat = Object.values(sessions).find((s) => s.profileId === switching.profile.id);
              setSwitching(null);
              if (chat) void conn.call('session.setAccount', { id: chat.id, profileId: p.id });
            }}>{p.label}</RowButton>
          ))}
        </Sheet>
      ) : null}
    </main>
  );
}
