import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { UPDATE_NOTES_URL } from '#config';
import type { UpdateStatus } from '../host/preload';
import { getPreloadMock as preloadMock } from '../test/preloadMock';
import { UpdateFooter } from './UpdateFooter';

function withStatus(initial: UpdateStatus) {
  const p = preloadMock();
  let push: (s: UpdateStatus) => void = () => {};
  vi.mocked(p.update.getStatus).mockResolvedValue(initial);
  vi.mocked(p.update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
  return { p, push: (s: UpdateStatus) => act(() => { push(s); }) };
}

describe('UpdateFooter (IDX-226)', () => {
  it('stays out of the way while idle, checking, up to date or skipped', async () => {
    const { push } = withStatus({ state: 'idle' });
    render(<UpdateFooter />);
    await act(async () => {});
    for (const s of [{ state: 'checking' }, { state: 'none', version: '0.1.22', checkedAt: 1 }, { state: 'ready', version: '0.1.23', skipped: true }] as UpdateStatus[]) {
      push(s);
      expect(screen.queryByTestId('update-footer')).toBeNull();
    }
  });

  it('ready 0.1.23 then 0.1.24 appears: the footer follows download progress, then says 0.1.24 is ready', async () => {
    const { push } = withStatus({ state: 'ready', version: '0.1.23' });
    render(<UpdateFooter />);
    expect(await screen.findByText('Version 0.1.23 is ready.')).toBeTruthy();
    push({ state: 'downloading', version: '0.1.24', percent: 41, replaces: '0.1.23' });
    expect(screen.queryByText(/0\.1\.23 is ready/)).toBeNull();
    expect(screen.getByText('Newer version 0.1.24 found; downloading · 41%, replacing 0.1.23')).toBeTruthy();
    expect(screen.getByRole('meter', { name: 'Update download' }).getAttribute('aria-valuenow')).toBe('41');
    push({ state: 'ready', version: '0.1.24' });
    expect(screen.getByText('Version 0.1.24 is ready.')).toBeTruthy();
    expect(screen.queryByText(/0\.1\.23/)).toBeNull();
  });

  it('ready: Restart to update, Release notes (one click), and a quiet Skip this version', async () => {
    const { p } = withStatus({ state: 'ready', version: '0.1.24' });
    render(<UpdateFooter />);
    await userEvent.click(await screen.findByRole('button', { name: 'Restart to update' }));
    expect(p.update.install).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Release notes' }));
    expect(p.openExternal).toHaveBeenCalledWith(UPDATE_NOTES_URL('0.1.24'));
    await userEvent.click(screen.getByRole('button', { name: 'Skip this version' }));
    expect(p.update.skip).toHaveBeenCalledOnce();
  });

  it('a failed update shows a plain reason and Retry', async () => {
    const { p } = withStatus({ state: 'error', message: "Couldn't reach the update server. Check your internet connection.", version: '0.1.24' });
    render(<UpdateFooter />);
    expect(await screen.findByText(/Couldn't download 0\.1\.24: Couldn't reach the update server/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(p.update.check).toHaveBeenCalledOnce();
  });

  it('IDX-395: a failed CHECK is not in the footer (idle-style, no red), a failed download is quiet with Retry', async () => {
    const { push } = withStatus({ state: 'idle' });
    render(<UpdateFooter />);
    await act(async () => {});
    push({ state: 'error', message: "Couldn't reach the update server. Check your internet connection." });
    expect(screen.queryByTestId('update-footer')).toBeNull();
    push({ state: 'ready', version: '0.1.23', error: 'Offline' });
    expect(screen.getByText('Version 0.1.23 is ready.')).toBeTruthy();
    expect(screen.queryByText(/Offline|Couldn't check/)).toBeNull();
    push({ state: 'error', message: 'HTTP 503', version: '0.1.24' });
    expect(screen.getByText(/Couldn't download 0\.1\.24: HTTP 503/).className).not.toMatch(/destructive|error/);
  });

  it('IDX-331: an update that is coming shows its one or two headline changes before restarting', async () => {
    const { push } = withStatus({ state: 'downloading', version: '0.1.28', percent: 10, notes: ['New chats start the way you left them.', 'What\'s new after every update.'] });
    render(<UpdateFooter />);
    await userEvent.click(await screen.findByRole('button', { name: 'In this update' }));
    const box = screen.getByTestId('update-headlines');
    expect(box.textContent).toContain('New chats start the way you left them.');
    expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['New chats start the way you left them.', 'What\'s new after every update.']);
    push({ state: 'ready', version: '0.1.28', notes: ['One'] });
    expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['One']);
    push({ state: 'ready', version: '0.1.28' });
    expect(screen.queryByTestId('update-headlines')).toBeNull();
  });
});
