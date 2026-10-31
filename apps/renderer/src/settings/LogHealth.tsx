import { HEALTH } from '#config';
import { useState } from 'react';
import { relativeAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Badge, Segmented, SkeletonList } from '../ui';
import { Card, Row } from './parts';

/** Ticket 521: warnings and errors in the last hour or day, one row per message, with counts and a plain explanation where known (Labs ▸ Health panel). */
export function LogHealth() {
  const client = useClient();
  const C = HEALTH.copy;
  const [win, setWin] = useState<'hour' | 'day'>('hour');
  const data = useAsync(() => client.call('health.summary', { window: win }), [client, win]);
  const groups = data.data?.groups ?? [];
  return (
    <div className="flex flex-col gap-2" data-testid="log-health">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-xs text-muted-foreground">{C.blurb}</p>
        <Segmented label={C.section} value={win} onValueChange={setWin} options={[{ value: 'hour', label: C.hour }, { value: 'day', label: C.day }]} />
      </div>
      {data.status === 'loading' && !data.data ? <SkeletonList rows={2} label="Loading log health" /> : groups.length === 0 ? (
        <Card><Row label={C.empty[win]} compact>{null}</Row></Card>
      ) : (
        <Card>
          {groups.map((g) => (
            <Row key={`${g.level}:${g.message}`} label={g.message} compact
              description={[g.explanation, C.firstLast(relativeAge(g.firstTs), relativeAge(g.lastTs))].filter(Boolean).join(' · ')}>
              <span className="flex items-center gap-2" data-health-level={g.level}>
                <Badge>{g.level === 'error' ? C.levelError : C.levelWarn}</Badge>
                <span className="tabular-nums text-sm">{C.count(g.count)}</span>
              </span>
            </Row>
          ))}
        </Card>
      )}
    </div>
  );
}
