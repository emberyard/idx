import { ACCOUNTS } from '#config';
import { ChevronDown } from 'lucide-react';
import { useMemo } from 'react';
import { useIdx } from '../store/context';
import { isMetered, kindInfo } from '../store/profiles';
import { Button, DropdownMenu } from '../ui';
import { switchTargets } from './limit';
import { useSwitchFlow } from './SwitchAccount';

/**
 * ticket 68: on a usage limit, "Continue with another account…" — the user's choice only, never automatic. Lists the
 * chat's other accounts of the same CLI; a metered one asks for its per-project confirm first.
 */
export function ContinueWithAccount({ sessionId, label = ACCOUNTS.copy.continueWith, signInOnly = false, variant = 'ghost', link = false }: { sessionId: string; label?: string; signInOnly?: boolean; variant?: 'primary' | 'secondary' | 'ghost'; /** v5: the trigger is a quiet words-only link (a tertiary line in Details), not a button. */ link?: boolean }) {
  const session = useIdx((s) => s.sessions[sessionId]);
  const profiles = useIdx((s) => s.profiles);
  // ticket 314: the same agent only (an Antigravity account is a different, terminal-only agent); `signInOnly` leaves out metered keys.
  const others = useMemo(() => switchTargets(profiles, profiles.find((p) => p.id === session?.profileId), signInOnly), [profiles, session?.profileId, signInOnly]);
  const flow = useSwitchFlow(sessionId);
  if (!session || others.length === 0) return null;
  return (
    <>
      <DropdownMenu label={label} align="end"
        entries={others.map((p) => ({
          kind: 'item', id: p.id, label: p.label,
          description: `${kindInfo(p).label}${isMetered(p) ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}`,
          onSelect: () => flow.ask(p),
        }))}
        trigger={(t) => link
          ? <button {...t} type="button" data-testid="limit-switch-account" className="shrink-0 rounded-sm text-subtle-foreground transition-quick before:mr-1.5 before:content-['·'] hover:text-foreground focus-ring">{label}</button>
          : <Button {...t} size="sm" variant={variant} className="shrink-0" data-testid="limit-switch-account">{label}<ChevronDown /></Button>} />
      {flow.dialogs}
    </>
  );
}
