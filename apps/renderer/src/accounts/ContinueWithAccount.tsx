import { ACCOUNTS, CAPABILITY_COPY } from '#config';
import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Profile } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { consentedIn, isMetered, kindInfo } from '../store/profiles';
import { Button, Dialog, DropdownMenu } from '../ui';
import { switchLines } from './capabilities';
import { switchTargets } from './limit';
import { MeteredConfirm } from './parts';

/**
 * ticket 68: on a usage limit, "Continue with another account…" — the user's choice only, never automatic. Lists the
 * chat's other accounts of the same CLI; a metered one asks for its per-project confirm first.
 */
export function ContinueWithAccount({ sessionId, label = ACCOUNTS.copy.continueWith, signInOnly = false }: { sessionId: string; label?: string; signInOnly?: boolean }) {
  const actions = useActions();
  const session = useIdx((s) => s.sessions[sessionId]);
  const profiles = useIdx((s) => s.profiles);
  // ticket 314: the same agent only (an Antigravity account is a different, terminal-only agent); `signInOnly` leaves out metered keys.
  const others = useMemo(() => switchTargets(profiles, profiles.find((p) => p.id === session?.profileId), signInOnly), [profiles, session?.profileId, signInOnly]);
  const [confirming, setConfirming] = useState<Profile | null>(null);
  /** ticket 278: every switch shows what changes first; it is always the user's press. */
  const [warning, setWarning] = useState<Profile | null>(null);
  if (!session || others.length === 0) return null;
  const from = profiles.find((p) => p.id === session?.profileId);
  const proceed = (p: Profile) => {
    if (isMetered(p) && !consentedIn(p, session.projectId)) { setConfirming(p); return; }
    void actions.setSessionAccount(sessionId, p.id);
  };
  return (
    <>
      <DropdownMenu label={label} align="end"
        entries={others.map((p) => ({
          kind: 'item', id: p.id, label: p.label,
          description: `${kindInfo(p).label}${isMetered(p) ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}`,
          onSelect: () => setWarning(p),
        }))}
        trigger={(t) => <Button {...t} size="xs" variant="ghost" className="shrink-0">{label}<ChevronDown /></Button>} />
      {warning && from ? (
        <Dialog open onOpenChange={(o) => { if (!o) setWarning(null); }} title={CAPABILITY_COPY.switch.title(from.label, warning.label)}>
          <div className="flex flex-col gap-3 p-4">
            <ul data-testid="switch-warning" className="flex list-disc flex-col gap-1 pl-4 text-sm">
              {switchLines(from, warning).map((l) => <li key={l}>{l}</li>)}
            </ul>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setWarning(null)}>{CAPABILITY_COPY.switch.cancel}</Button>
              <Button onClick={() => { const p = warning; setWarning(null); proceed(p); }}>{CAPABILITY_COPY.switch.confirm}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
      <MeteredConfirm account={confirming} open={confirming !== null} onCancel={() => setConfirming(null)}
        onConfirm={() => { const p = confirming; setConfirming(null); if (p) void actions.setSessionAccount(sessionId, p.id, true); }} />
    </>
  );
}
