import { CAPABILITY_COPY } from '#config';
import { useState, type ReactNode } from 'react';
import type { Profile } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { consentedIn, isMetered } from '../store/profiles';
import { Button, Dialog } from '../ui';
import { switchLines } from './capabilities';
import { MeteredConfirm } from './parts';

/**
 * ticket 288 the one way a chat moves to another account: a short warning first (billing, features that go away, what changes about
 * limits, where the history lives, a slower first reply), then the metered confirm if the target bills per token, then the switch.
 * Always the person's press; nothing here is ever called by a limit or a timer.
 */
export function useSwitchFlow(sessionId: string | null): { ask(to: Profile): void; dialogs: ReactNode } {
  const actions = useActions();
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const [warning, setWarning] = useState<Profile | null>(null);
  const [confirming, setConfirming] = useState<Profile | null>(null);
  const from = profiles.find((p) => p.id === session?.profileId);
  const proceed = (p: Profile) => {
    if (!session || !sessionId) return;
    if (isMetered(p) && !consentedIn(p, session.projectId)) { setConfirming(p); return; }
    void actions.setSessionAccount(sessionId, p.id);
  };
  const dialogs = (
    <>
      {warning && from ? (
        <Dialog open onOpenChange={(o) => { if (!o) setWarning(null); }} title={CAPABILITY_COPY.switch.title(from.label, warning.label)}>
          <div className="flex flex-col gap-3 p-4">
            <ul data-testid="switch-warning" className="flex list-disc flex-col gap-1 pl-4 text-sm">
              {switchLines(from, warning).map((l) => <li key={l}>{l}</li>)}
            </ul>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setWarning(null)}>{CAPABILITY_COPY.switch.cancel}</Button>
              <Button onClick={() => { const p = warning; setWarning(null); proceed(p); }}>{CAPABILITY_COPY.switch.confirm}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
      <MeteredConfirm account={confirming} open={confirming !== null} onCancel={() => setConfirming(null)}
        onConfirm={() => { const p = confirming; setConfirming(null); if (p && sessionId) void actions.setSessionAccount(sessionId, p.id, true); }} />
    </>
  );
  return { ask: setWarning, dialogs };
}
