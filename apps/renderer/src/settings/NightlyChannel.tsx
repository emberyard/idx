import { plainText } from '../lib/plainError';
import { NIGHTLY_CHANNEL, type NightlyAction, type NightlyInfo } from '#config';
import { nightlyLabel } from '@idx/protocol/nightly-label';
import { useState } from 'react';
import { preload } from '../host/preload';
import { compactTime } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Button, toast } from '../ui';
import { Section, SettingRow } from './row';

const W = NIGHTLY_CHANNEL.words;

/** "0.1.98-nightly.20261215.1 · built 05:40" (ticket 1630; the commit id is in the hover text). `now` is passed so a test can fix the clock. */
export function nightlyLine(info: NightlyInfo | null, now: number): string | null {
  const b = info?.build;
  if (!b) return null;
  return W.line(buildLabel(b).title, compactTime(Date.parse(b.builtAt), now));
}

function buildLabel(b: { builtAt: string; buildOfDay?: number; baseVersion?: string; sha: string; prs?: unknown[] }) {
  return nightlyLabel({ builtAt: b.builtAt, buildOfDay: b.buildOfDay, baseVersion: b.baseVersion, sha: b.sha, prCount: b.prs?.length });
}

/**
 * ticket 1113 (21 Nov): Settings ▸ About on the Nightly app. What this app is, the build it runs, what changed since the previous
 * Nightly, and the three actions (update now or apply a ready update, roll back one build, bring the data over again).
 * Main runs the update script; the warning for "Bring my data over again" is main's own dialog.
 */
export function NightlyChannel() {
  const info = useAsync(() => preload().nightly.info(), []);
  const [busy, setBusy] = useState<NightlyAction | null>(null);
  const data = info.data ?? null;
  const now = Date.now();
  const run = (action: NightlyAction): void => {
    setBusy(action);
    void preload().nightly.run(action).then((r) => {
      if (r.ok) { if (action !== 'reseed' && !(action === 'apply' && !data?.staged)) toast({ title: W.started }); return; }
      if (!r.cancelled) toast({ title: plainText(r.message), tone: 'error' });
      setBusy(null);
    }, () => setBusy(null));
  };
  const line = nightlyLine(data, now);
  const prs = data?.build?.prs ?? [];
  const seed = data?.seed;
  return (
    <Section name={W.section}>
      <SettingRow label={line ?? W.section} help={data?.swapped && !data.staged ? W.olderBuild : W.what} more={W.flow}>
        {data?.swapped && !data.staged ? (
          <Button size="sm" variant="primary" data-testid="nightly-restart" disabled={busy !== null} onClick={() => run('apply')}>{W.restart}</Button>
        ) : data?.staged ? (
          <Button size="sm" variant="primary" data-testid="nightly-apply" disabled={busy !== null} onClick={() => run('apply')}>{W.updateReady}</Button>
        ) : (
          <Button size="sm" variant="secondary" data-testid="nightly-update" disabled={busy !== null} onClick={() => run('update')}>{busy === 'update' ? W.checking : W.checkNow}</Button>
        )}
      </SettingRow>
      <div data-testid="nightly-changes" className="border-b border-border px-4 py-2">
        {data?.build ? <div data-testid="nightly-detail" className="type-meta text-muted-foreground tabular-nums">{[buildLabel(data.build).changes, buildLabel(data.build).detail].filter(Boolean).join(' · ')}</div> : null}
        <div className="type-ui text-foreground">{W.changesLabel}</div>
        {prs.length === 0 ? <div className="type-meta text-muted-foreground">{W.noChanges}</div> : (
          <ul className="mt-1 flex flex-col gap-0.5">
            {prs.slice(0, NIGHTLY_CHANNEL.maxChanges).map((p) => (
              <li key={p.number} className="type-meta text-muted-foreground"><span className="tabular-nums">#{p.number}</span> {p.title}</li>
            ))}
          </ul>
        )}
      </div>
      <SettingRow label={W.rollBack} help={data?.previous ? W.rollBackHelp(buildLabel(data.previous).title) : W.noPrevious}>
        <Button size="sm" variant="secondary" data-testid="nightly-rollback" disabled={!data?.previous || busy !== null} onClick={() => run('rollback')}>{W.rollBack}</Button>
      </SettingRow>
      <SettingRow label={W.bringData} help={seed ? W.seededFrom(seed.source === 'backup' ? W.seedBackup : W.seedLive, compactTime(seed.at, now)) : W.bringDataHelp} more={W.bringDataWarn}>
        <Button size="sm" variant="secondary" data-testid="nightly-reseed" disabled={busy !== null} onClick={() => run('reseed')}>{W.bringData}</Button>
      </SettingRow>
    </Section>
  );
}
