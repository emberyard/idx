import { useEffect, useMemo } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { useConn } from '../app';
import { usePhone } from '../store';
import { Header, Section, ago } from '../parts/ui';
import { loadUsage, untilText, useV2, usageRows, type UsageRow } from '../v2';
import { MacCard } from '../parts/MacCard';
import { Skeleton } from './Home';

const U = PHONE_REMOTE.v2.usage;

function resetLine(at: number | undefined, now: number): string {
  if (at === undefined) return '';
  const left = untilText(at, now);
  return left ? U.resetsIn(left) : U.resetsOn(U.dueNow);
}

function Meters({ row }: { row: UsageRow }) {
  const now = Date.now();
  return (
    <>
      {row.meters.map((m) => (
        <div key={m.id} className="meter-row" data-testid="usage-meter">
          <div className="meter-line"><span>{m.label}</span><b className={m.reached ? 'meter-reached' : m.warn ? 'meter-warn' : ''}>{Number.isFinite(m.percent) ? `${m.percent}%` : U.unknown}</b></div>
          <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={m.percent} aria-label={`${row.profile.label} ${m.label}`}><i style={{ width: `${(Number.isFinite(m.percent) ? Math.max(0, Math.min(100, m.percent)) : 0)}%` }} /></div>
          <small className="notice">{m.reached ? `${U.reached} · ` : ''}{m.resetsAt !== undefined ? U.resetsIn(untilText(m.resetsAt, now)) : ''}</small>
        </div>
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
      <header className="large-bar"><div className="large-titles"><h1>{U.title}</h1>{fullest ? <p className="glance" data-testid="usage-glance">{fullest.percent}% · {fullest.label}</p> : null}</div></header>
      <p className="lede">{usageAt ? `${U.fromMac} · ${U.asOf(ago(usageAt))}` : U.fromMac}</p>
      {online ? null : <MacCard />}
      {/* IDX-922: "No accounts" only when the Mac said so; before it answers, a skeleton or "not known yet". */}
      {loadedAt === null ? (online ? <Skeleton rows={2} lists /> : null) : rows.length === 0 && online ? <div className="empty-hero"><p>{U.empty}</p></div> : null}
      {plan.length > 0 ? (
        <Section title={U.subscriptions}>
          <ul className="list">
            {plan.map((r) => (
              <li key={r.profile.id} className="row row-column" data-testid="usage-account">
                <span className="row-title">{r.profile.label}</span>
                {r.kind === 'meters' ? <Meters row={r} /> : (
                  <>
                    <span className="row-sub" data-testid="usage-unknown">{U.unknown}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {billed.length > 0 ? (
        <Section title={U.billed}>
          <ul className="list">
            {billed.map((r) => (
              <li key={r.profile.id} className="row row-column" data-testid="usage-billed">
                <span className="row-title">{r.profile.label}</span>
                <small className="notice">{U.billedNote}</small>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </main>
  );
}
