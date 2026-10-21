import { UPDATE_NOTES_URL, UPDATE_UI } from '#config';
import { type ReactElement, useState } from 'react';
import { preload, type UpdateStatus } from '../host/preload';
import { Button } from '../ui';

type Ready = Extract<UpdateStatus, { state: 'ready' }>;

/** Restart goes through main, which asks first when chats are running (the ⌘Q guard) and resolves when declined. */
export function useRestart(): { busy: boolean; restart: () => Promise<void> } {
  const [busy, setBusy] = useState(false);
  const restart = async () => {
    setBusy(true);
    try { await preload().update.install(); } finally { setBusy(false); }
  };
  return { busy, restart };
}

/**
 * ticket 226: the buttons for an update state, the same in the sidebar footer and Settings ▸ About.
 * Ready: Restart to update, Release notes, and a quiet Skip this version. Failed: Retry. About also keeps a plain
 * Check for updates in every other state (`withCheck`), so a check always has somewhere to be asked from.
 */
export function UpdateControls({ status, withCheck = false }: { status: UpdateStatus; withCheck?: boolean }) {
  const { busy, restart } = useRestart();
  const check = (label: string, disabled = false) =>
    <Button size="sm" variant="outline" disabled={disabled} onClick={() => void preload().update.check()}>{label}</Button>;
  if (status.state === 'ready') return <ReadyButtons status={status} busy={busy} restart={restart} withCheck={withCheck} check={check} />;
  if (status.state === 'error') return status.version === undefined ? (withCheck ? check(UPDATE_UI.check) : null) : check(UPDATE_UI.retry);
  if (!withCheck) return null;
  return check(status.state === 'checking' ? UPDATE_UI.checking : UPDATE_UI.check, status.state === 'checking' || status.state === 'available' || status.state === 'downloading');
}

function ReadyButtons({ status, busy, restart, withCheck, check }: { status: Ready; busy: boolean; restart: () => Promise<void>; withCheck: boolean; check: (label: string, disabled?: boolean) => ReactElement }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <Button size="sm" disabled={busy} onClick={() => void restart()}>{UPDATE_UI.restart}</Button>
      <Button size="sm" variant="outline" onClick={() => void preload().openExternal(UPDATE_NOTES_URL(status.version))}>{UPDATE_UI.notes}</Button>
      {status.skipped ? null : <Button size="sm" variant="ghost-muted" onClick={() => void preload().update.skip()}>{UPDATE_UI.skip}</Button>}
      {withCheck ? check(status.checking ? UPDATE_UI.checking : UPDATE_UI.check, status.checking === true) : null}
    </div>
  );
}
