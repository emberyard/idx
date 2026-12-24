import { UPDATE_NOTES_URL, UPDATE_UI } from '#config';
import type { ReactElement } from 'react';
import { preload, type UpdateStatus } from '../host/preload';
import { openLink } from '../links/openLink';
import { Button } from '../ui';
import { requestRestart, useRestartSheet } from './restartSheetState';

type Ready = Extract<UpdateStatus, { state: 'ready' }>;

/** ticket 1558: Restart opens the in-app sheet under the pressed button (it asks which chats are running, then installs). */
export function useRestart(): { busy: boolean; restart: (from?: HTMLElement) => void } {
  const busy = useRestartSheet().stage === 'installing';
  return { busy, restart: (from) => requestRestart(from) };
}

/**
 * ticket 226: the buttons for an update state, the same in the sidebar footer and Settings ▸ About.
 * Ready: Restart to update, Release notes, and a quiet Skip this version. Failed: Retry. About also keeps a plain
 * Check for updates in every other state (`withCheck`), so a check always has somewhere to be asked from.
 */
export function UpdateControls({ status, withCheck = false }: { status: UpdateStatus; withCheck?: boolean }) {
  const { busy, restart } = useRestart();
  const check = (label: string, disabled = false) =>
    <Button size="sm" variant="secondary" disabled={disabled} onClick={() => void preload().update.check()}>{label}</Button>;
  if (status.state === 'ready') return <ReadyButtons status={status} busy={busy} restart={restart} withCheck={withCheck} check={check} />;
  if (status.state === 'error') return status.version === undefined ? (withCheck ? check(UPDATE_UI.check) : null) : check(UPDATE_UI.retry);
  if (!withCheck) return null;
  return check(status.state === 'checking' ? UPDATE_UI.checking : UPDATE_UI.check, status.state === 'checking' || status.state === 'available' || status.state === 'downloading');
}

function ReadyButtons({ status, busy, restart, withCheck, check }: { status: Ready; busy: boolean; restart: (from?: HTMLElement) => void; withCheck: boolean; check: (label: string, disabled?: boolean) => ReactElement }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <Button variant="primary" size="sm" disabled={busy} onClick={(e) => restart(e.currentTarget)}>{UPDATE_UI.restart}</Button>
      <Button size="sm" variant="secondary" onClick={() => void openLink(UPDATE_NOTES_URL(status.version))}>{UPDATE_UI.notes}</Button>
      {status.skipped ? null : <Button size="sm" variant="quiet" onClick={() => void preload().update.skip()}>{UPDATE_UI.skip}</Button>}
      {withCheck ? check(status.checking ? UPDATE_UI.checking : UPDATE_UI.check, status.checking === true) : null}
    </div>
  );
}
