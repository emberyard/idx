import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DB_RECOVERY } from '@idx/protocol/config-db-safety';
import { DATA_PAGE } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const b = (n: number) => ({ name: `idx-2026102${n}T000000000Z-daily-v24.db`, bytes: 1_500_000 * n, createdAt: Date.now() - n * 3_600_000, reason: 'daily' as const, schema: 24, usable: true });
const status = (over: object = {}) => ({ dir: '/Users/r/Library/Application Support/IDX/backups', keep: 7, keepDefault: 7, keepMin: 1, keepMax: 60, shortenDays: 90, shortenDefault: 90, shortenMin: 30, shortenMax: 365, backups: [b(1), b(2)], asides: 0, dbBytes: 3_000_000, maintenance: { at: Date.now() - 2 * 24 * 3_600_000, messages: 3, permissions: 1, compact: true }, ...over });
const ui = <><SettingsNav /><SettingsView /><ToastViewport /></>;
const data = { state: { view: 'settings' as const, settingsSection: 'data' as const } };
const C = DB_RECOVERY.settings;

describe('Settings > Data > Backups (ticket 549)', () => {
  it('shows the last backup, where backups live, and the keep number', async () => {
    const client = createFakeHost({ 'db.status': () => status() });
    const { user } = renderWithIdx(ui, { ...data, client });
    expect(await screen.findByText(/Last backup 1h ago/)).toBeInTheDocument();
    // The folder is in the section's ⋯ menu; the words about messages and the quiet pass sit under the heading.
    await user.click(screen.getByRole('button', { name: `${DATA_PAGE.copy.sections.backups}: more` }));
    expect(await screen.findByRole('menuitem', { name: C.openFolder })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByText(new RegExp(DATA_PAGE.copy.chatsStay.slice(0, 30)))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(C.maintenanceLine('2d', 3, 1).slice(0, 30)))).toBeInTheDocument();
    // Backup retention is in the closed Advanced fold.
    expect(screen.queryByRole('textbox', { name: C.shortenLabel })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Advanced · \d+ settings/ }));
    expect(screen.getByRole('textbox', { name: C.keepLabel })).toHaveValue('7');
    expect(screen.getByRole('textbox', { name: C.shortenLabel })).toHaveValue('90');
  });

  it('Back up now asks the host and reports it', async () => {
    const client = createFakeHost({ 'db.status': () => status(), 'db.backupNow': () => ({ backup: b(0) }) });
    const { user } = renderWithIdx(ui, { ...data, client });
    await user.click(await screen.findByTestId('backup-now'));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'db.backupNow')).toBe(true));
    expect(await screen.findByText(C.done)).toBeInTheDocument();
  });

  it('the reset slot puts the keep number back to the default (only there when it differs)', async () => {
    const client = createFakeHost({ 'db.status': () => status({ keep: 3 }), 'db.setBackupKeep': () => ({ keep: 7, shortenDays: 14 }) });
    const { user } = renderWithIdx(ui, { ...data, client });
    await user.click(await screen.findByRole('button', { name: /Advanced · \d+ settings/ }));
    const row = (await screen.findByRole('textbox', { name: C.keepLabel })).closest('[data-settings-row]') as HTMLElement;
    expect(within(row).getByRole('img', { name: /Changed/ })).toBeInTheDocument();
    await user.click(within(row).getByTestId('setting-reset'));
    expect(client.calls.find((c) => c.method === 'db.setBackupKeep')?.params).toEqual({ keep: null });
  });

  it('Restore… confirms, then asks main to restart onto the picked backup; nothing runs on Cancel', async () => {
    const client = createFakeHost({ 'db.status': () => status(), 'session.list': () => [] });
    const { user } = renderWithIdx(ui, { ...data, client });
    await user.click((await screen.findAllByTestId('backup-restore'))[0]!);
    const dialog = screen.getByRole('dialog', { name: C.restoreTitle });
    await user.click(within(dialog).getByRole('button', { name: C.restoreCancel }));
    expect(pm().restoreBackup).not.toHaveBeenCalled();
    await user.click((await screen.findAllByTestId('backup-restore'))[0]!);
    await user.click(screen.getByTestId('backup-restore-confirm'));
    await waitFor(() => expect(pm().restoreBackup).toHaveBeenCalledWith(b(1).name));
  });

  it('Restore… refuses while a chat is working', async () => {
    const client = createFakeHost({ 'db.status': () => status(), 'session.list': () => [{ id: 's', status: 'working', archived: false } as never] });
    const { user } = renderWithIdx(ui, { ...data, client });
    await user.click((await screen.findAllByTestId('backup-restore'))[0]!);
    await user.click(screen.getByTestId('backup-restore-confirm'));
    expect(await screen.findByText(C.restoreStopFirst(1))).toBeInTheDocument();
    expect(pm().restoreBackup).not.toHaveBeenCalled();
    vi.clearAllMocks();
  });
});
