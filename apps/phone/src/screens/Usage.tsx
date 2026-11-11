import { useEffect, useMemo } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { useConn } from '../app';
import { usePhone } from '../store';
import { Header, Section, ago } from '../parts/ui';
import { loadUsage, untilText, useV2, usageRows, type UsageRow } from '../v2';
import { MacCard } from '../parts/MacCard';
import { Skeleton } from './Home';
import { EmptyState, Meter, MeterLine, Notice, RowItem, RowTitle } from '../kit';

const U = PHONE_REMOTE.v2.usage;

function Meters({ row }: { row: UsageRow }) {
  const now = Date.now();
  return (
    <>
      {row.meters.map((m) => (
        <Meter key={m.id} data-testid="usage-meter" percent={m.percent} state={m.reached || m.percent >= 100 ? 'reached' : m.warn ? 'near' : 'ok'} label={`${row.profile.label} ${m.label}`}
          head={<MeterLine label={m.label} state={m.reached || m.percent >= 100 ? 'reached' : m.warn ? 'near' : 'ok'} value={`${m.percent}%${m.reached || m.percent >= 100 ? ` · ${U.reached}` : m.warn ? ` · ${U.nearLimit}` : ''}`} />}>
          <Notice as="small">{m.resetsAt !== undefined && untilText(m.resetsAt, now) !== null ? U.resetsIn(untilText(m.resetsAt, now)!) : ''}</Notice>
        </Meter>
      ))}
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
  const rows = useMemo(() => usageRows(profiles, usage ?? [], Date.now()), [profiles, usage]);
  const plan = rows.filter((r) => r.kind !== 'billed');
  const billed = rows.filter((r) => r.kind === 'billed');
  const fullest = plan.flatMap((r) => r.meters).reduce<(typeof plan)[number]['meters'][number] | null>((best, m) => (!best || m.percent > best.percent ? m : best), null);
  return (
    <main className="screen screen-edge" data-testid="usage-screen">
      {/* IDX-1180: the standard pushed header, with Back (this screen was a dead end: no way back but the browser). */}
      <Header back title={U.title} subtitle={fullest ? `${fullest.percent}% · ${fullest.label}` : undefined} />
      <p className="lede lede-top">{usageAt ? `${U.fromMac} · ${U.asOf(ago(usageAt))}` : U.fromMac}</p>
      {online ? null : <MacCard />}
      {/* IDX-922: "No accounts" only when the Mac said so; before it answers, a skeleton or "not known yet". */}
      {loadedAt === null ? (online ? <Skeleton rows={2} lists /> : null) : rows.length === 0 && online ? <EmptyState variant="page">{U.empty}</EmptyState> : null}
      {plan.length > 0 ? (
        <Section title={U.subscriptions}>
          <ul className="list">
            {plan.map((r) => (
              <RowItem variant="setting" key={r.profile.id} data-testid="usage-account">
                <RowTitle>{r.profile.label}</RowTitle>
                {r.kind === 'meters' ? <Meters row={r} /> : (
                  <>
                    <b data-testid="usage-unknown">{U.unknown}</b>
                    <Notice as="small">{r.profile.provider === 'claude' ? U.noneYet : U.unknownNote}</Notice>
                  </>
                )}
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
                <RowTitle>{r.profile.label}</RowTitle>
                <Notice as="small">{U.billedNote}</Notice>
              </RowItem>
            ))}
          </ul>
        </Section>
      ) : null}
    </main>
  );
}
