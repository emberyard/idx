import { ACCOUNTS } from '#config';
import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Profile } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { consentedIn, isMetered, kindInfo } from '../store/profiles';
import { Button, DropdownMenu } from '../ui';
import { MeteredConfirm } from './parts';

/**
 * ticket 68: on a usage limit, "Continue with another account…" — the user's choice only, never automatic. Lists the
 * chat's other accounts of the same CLI; a metered one asks for its per-project confirm first.
 */
export function ContinueWithAccount({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const session = useIdx((s) => s.sessions[sessionId]);
  const profiles = useIdx((s) => s.profiles);
  const others = useMemo(() => profiles.filter((p) => p.provider === session?.kind && p.id !== session?.profileId), [profiles, session?.kind, session?.profileId]);
  const [confirming, setConfirming] = useState<Profile | null>(null);
  if (!session || others.length === 0) return null;
  const pick = (p: Profile) => {
    if (isMetered(p) && !consentedIn(p, session.projectId)) { setConfirming(p); return; }
    void actions.setSessionAccount(sessionId, p.id);
  };
  return (
    <>
      <DropdownMenu label={ACCOUNTS.copy.continueWith} align="end"
        entries={others.map((p) => ({
          kind: 'item', id: p.id, label: p.label,
          description: `${kindInfo(p).label}${isMetered(p) ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}`,
          onSelect: () => pick(p),
        }))}
        trigger={(t) => <Button {...t} size="xs" variant="ghost" className="shrink-0">{ACCOUNTS.copy.continueWith}<ChevronDown /></Button>} />
      <MeteredConfirm account={confirming} open={confirming !== null} onCancel={() => setConfirming(null)}
        onConfirm={() => { const p = confirming; setConfirming(null); if (p) void actions.setSessionAccount(sessionId, p.id, true); }} />
    </>
  );
}
