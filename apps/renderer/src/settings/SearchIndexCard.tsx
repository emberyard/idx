import { SEARCH } from '#config';
import { useCallback, useEffect, useState } from 'react';
import type { SearchIndexStatus } from '../host/rpc';
import { useClient } from '../store/context';
import { Button, Switch, toast } from '../ui';
import { Card, Row } from './parts';

const C = SEARCH.copy;

/** What the index is doing, in words (shared by the Settings row and its tests). */
export function searchIndexLine(s: SearchIndexStatus | null): string {
  if (!s) return C.settingHint;
  if (s.state === 'off') return C.off;
  if (s.state === 'building') return C.building(s.indexed, s.total);
  return C.ready(s.indexed);
}

/** ticket 700, Settings ▸ Data: the switch for the chat-text search index (default on), its state, and Rebuild index. */
export function SearchIndexCard() {
  const client = useClient();
  const [status, setStatus] = useState<SearchIndexStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = (title: string) => (err: unknown) => { toast({ title, description: err instanceof Error ? err.message : String(err), tone: 'error' }); };
  const refresh = useCallback(() => client.call('search.status', {}).then(setStatus, () => undefined), [client]);
  useEffect(() => { void refresh(); }, [refresh]);
  // While the first fill (or a rebuild) runs, the line follows it.
  useEffect(() => {
    if (status?.state !== 'building') return;
    const t = setInterval(() => { void refresh(); }, SEARCH.index.statusPollMs);
    return () => clearInterval(t);
  }, [status?.state, refresh]);
  return (
    <Card>
      <Row label={C.settingLabel} description={C.settingHint} compact>
        <Switch aria-label={C.settingLabel} data-testid="search-index-switch" checked={status?.enabled ?? true} disabled={!status || busy}
          onChange={(e) => { setBusy(true); void client.call('search.setEnabled', { enabled: e.target.checked }).then(setStatus, fail("Setting wasn't saved")).finally(() => setBusy(false)); }} />
      </Row>
      <Row label="Search index" description={searchIndexLine(status)} compact>
        <Button size="sm" variant="outline" data-testid="search-index-rebuild" disabled={!status?.enabled || status.state === 'building' || busy}
          onClick={() => { setBusy(true); void client.call('search.rebuild', {}).then(setStatus, fail("Couldn't rebuild")).finally(() => setBusy(false)); }}>
          {status?.state === 'building' ? C.rebuilding : C.rebuild}
        </Button>
      </Row>
    </Card>
  );
}
