import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NIGHTLY_CHANNEL, RENDERER, UPDATE_PILL } from '#config';
import type { UpdateStatus } from '../host/preload';
import { getPreloadMock as preloadMock } from '../test/preloadMock';
import { UpdatePill } from './UpdatePill';
import { RestartSheet } from './RestartSheet';
import { resetRestartSheet } from './restartSheetState';
import { renderWithIdx } from '../test/render';

/** Drives the preload mock's update status like main does (initial getStatus, then onStatus pushes). */
function withStatus(initial: UpdateStatus) {
  const p = preloadMock();
  let push: (s: UpdateStatus) => void = () => {};
  vi.mocked(p.update.getStatus).mockResolvedValue(initial);
  vi.mocked(p.update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
  return { p, push: (s: UpdateStatus) => act(() => { push(s); }) };
}

describe('UpdatePill (IDX-48)', () => {
  afterEach(() => resetRestartSheet());
  it('shows nothing until an update is downloaded, then "Update vX ready"', async () => {
    const { push } = withStatus({ state: 'idle' });
    render(<UpdatePill />);
    await act(async () => {});
    expect(screen.queryByRole('status')).toBeNull();
    push({ state: 'downloading', version: '' });
    expect(screen.queryByRole('status')).toBeNull();
    push({ state: 'ready', version: '0.2.0' });
    expect(screen.getByRole('status', { name: UPDATE_PILL.label('0.2.0') })).toBeTruthy();
    expect(screen.getByText('Update 0.2.0 ready')).toBeTruthy();
  });

  it('ticket 1863: files replaced under the open app read as an older build, with Restart', async () => {
    withStatus({ state: 'ready', version: '0.2.0', restartOnly: true });
    render(<UpdatePill />);
    expect(await screen.findByRole('status', { name: NIGHTLY_CHANNEL.words.olderBuild })).toBeTruthy();
    expect(screen.getByRole('button', { name: UPDATE_PILL.restart })).toBeTruthy();
  });

  it('a window opened after the download still offers it (initial status)', async () => {
    withStatus({ state: 'ready', version: '0.2.0' });
    render(<UpdatePill />);
    expect(await screen.findByRole('status', { name: UPDATE_PILL.label('0.2.0') })).toBeTruthy();
  });

  it('Restart asks main to install; a declined restart (chats running) offers it again', async () => {
    const { p } = withStatus({ state: 'ready', version: '0.2.0' });
    let decline: () => void = () => {};
    vi.mocked(p.update.install).mockImplementation(() => new Promise<void>((r) => { decline = r; }));
    renderWithIdx(<><UpdatePill /><RestartSheet /></>);
    const btn = await screen.findByRole('button', { name: UPDATE_PILL.restart });
    await userEvent.click(btn);
    await waitFor(() => expect(p.update.install).toHaveBeenCalledTimes(1)); // nobody running: the sheet installs without a native question
    expect(p.update.install).toHaveBeenCalledWith({ confirmed: true });
    expect(screen.getByRole('button', { name: UPDATE_PILL.restarting })).toHaveProperty('disabled', true);
    await act(async () => { decline(); });
    expect(screen.getByRole('button', { name: UPDATE_PILL.restart })).toHaveProperty('disabled', false);
  });

  it('dismissal is remembered per version: same version stays hidden, a newer one shows again', async () => {
    const { push } = withStatus({ state: 'ready', version: '0.2.0' });
    const first = render(<UpdatePill />);
    await userEvent.click(await screen.findByRole('button', { name: UPDATE_PILL.dismiss }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(localStorage.getItem(RENDERER.storage.updateDismissed)).toBe('0.2.0');
    first.unmount();

    render(<UpdatePill />); // a reload / another window
    await act(async () => {});
    expect(screen.queryByRole('status')).toBeNull();
    push({ state: 'ready', version: '0.3.0' });
    expect(screen.getByRole('status', { name: UPDATE_PILL.label('0.3.0') })).toBeTruthy();
  });

  it('a dismissal in another window hides it here too', async () => {
    withStatus({ state: 'ready', version: '0.2.0' });
    render(<UpdatePill />);
    await screen.findByRole('status');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: RENDERER.storage.updateDismissed, newValue: '0.2.0' })); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a skipped version (IDX-226) shows no pill; a newer one does', async () => {
    const { push } = withStatus({ state: 'ready', version: '0.2.0', skipped: true });
    render(<UpdatePill />);
    await act(async () => {});
    expect(screen.queryByRole('status')).toBeNull();
    push({ state: 'ready', version: '0.3.0' });
    expect(screen.getByRole('status', { name: UPDATE_PILL.label('0.3.0') })).toBeTruthy();
  });

  it('IDX-395: a failed check never shows in the pill', async () => {
    const { push } = withStatus({ state: 'idle' });
    render(<UpdatePill />);
    await act(async () => {});
    push({ state: 'error', message: 'Offline' });
    expect(screen.queryByRole('status')).toBeNull();
    push({ state: 'error', message: 'HTTP 503', version: '0.2.0' });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a very narrow window keeps the pill (buttons only, label as its name)', async () => {
    withStatus({ state: 'ready', version: '0.2.0' });
    render(<UpdatePill compact />);
    const pill = await screen.findByRole('status', { name: UPDATE_PILL.label('0.2.0') });
    expect(pill.textContent).not.toContain('Restart to update');
    expect(screen.getByRole('button', { name: UPDATE_PILL.restart })).toBeTruthy();
    expect(screen.getByRole('button', { name: UPDATE_PILL.dismiss })).toBeTruthy();
  });

  it('IDX-1363: a Restart that did not install says why in plain words and offers Try again', async () => {
    const why = 'Nightly did not close within 30 s, so nothing was changed. A chat may be running, or Nightly asked a question.';
    const { p } = withStatus({ state: 'ready', version: 'Nightly 89fc76c48', applyError: why, failedAt: 1 });
    renderWithIdx(<><UpdatePill /><RestartSheet /></>);
    const pill = await screen.findByRole('status', { name: `${UPDATE_PILL.notApplied('Nightly 89fc76c48')}. ${why}` });
    expect(pill.getAttribute('data-state')).toBe('not-applied');
    expect(screen.getByTestId('update-pill-reason').textContent).toBe(why);
    await userEvent.click(screen.getByRole('button', { name: UPDATE_PILL.tryAgain }));
    await waitFor(() => expect(p.update.install).toHaveBeenCalledTimes(1));
  });
});
