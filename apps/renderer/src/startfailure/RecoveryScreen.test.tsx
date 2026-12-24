import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DB_RECOVERY, type BackupInfo, type DbProblemKind, type RecoveryAction, type RecoveryReport } from '@idx/protocol/config-db-safety';
import { getPreloadMock as pm } from '../test/preloadMock';
import { RecoveryScreen, exitsFor } from './RecoveryScreen';

const backup = (n: number, over: Partial<BackupInfo> = {}): BackupInfo => ({ name: `idx-2026102${n}T000000000Z-daily-v24.db`, bytes: 2048 * n, createdAt: Date.UTC(2026, 9, 20 + n), reason: 'daily', schema: 24, usable: true, ...over });
const report = (kind: DbProblemKind, backups: BackupInfo[] = [backup(2), backup(1)]): RecoveryReport => ({ kind, detail: 'integrity_check: page 7 broken', dataDir: '/scratch/IDX', file: '/scratch/IDX/idx.db', bytes: 100, schema: 24, appSchema: 24, at: 1, appVersion: '0.1.42', backups });

describe('exits per kind (ticket 549)', () => {
  const cases: Array<[DbProblemKind, RecoveryAction[]]> = [
    ['empty', ['restoreLatest', 'chooseBackup', 'startFresh', 'openFolder', 'copy', 'quit']],
    ['corrupt', ['restoreLatest', 'chooseBackup', 'startFresh', 'openFolder', 'copy', 'quit']],
    ['not-sqlite', ['restoreLatest', 'chooseBackup', 'startFresh', 'openFolder', 'copy', 'quit']],
    ['newer', ['restoreLatest', 'chooseBackup', 'openFolder', 'copy', 'quit']],
    ['shrunk', ['openAnyway', 'restoreLatest', 'chooseBackup', 'openFolder', 'copy', 'quit']],
    ['locked', ['retry', 'openFolder', 'copy', 'quit']],
    ['unreadable', ['retry', 'openFolder', 'copy', 'quit']],
    ['host-silent', ['retry', 'openFolder', 'copy', 'quit']],
    ['backup-failed', ['retry', 'openAnyway', 'openFolder', 'copy', 'quit']],
  ];
  for (const [kind, exits] of cases) it(`${kind}`, () => { expect(exitsFor(report(kind))).toEqual(exits); });

  it('Retry is never offered on a damaged file; no backup means no restore exits; start fresh stays', () => {
    expect(exitsFor(report('corrupt', []))).toEqual(['startFresh', 'openFolder', 'copy', 'quit']);
    expect(exitsFor(report('corrupt'))).not.toContain('retry');
  });
  it('an unreadable backup or one from a newer schema is never offered', () => {
    expect(exitsFor(report('corrupt', [backup(2, { usable: false }), backup(1, { schema: 99 })]))).toEqual(['startFresh', 'openFolder', 'copy', 'quit']);
  });
});

describe('RecoveryScreen', () => {
  it('is the shared failure layout (ticket 531) with Retry-first exits and Copy details', () => {
    render(<RecoveryScreen report={report('locked', [])} />);
    expect(document.querySelector('[data-start-failure]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Copy details' })).toBeInTheDocument();
  });

  it('says what happened in plain words, where the data is, and the latest backup', () => {
    render(<RecoveryScreen report={report('corrupt')} />);
    expect(screen.getByTestId('recovery-title')).toHaveTextContent(DB_RECOVERY.kinds.corrupt.title);
    expect(screen.getByTestId('recovery-reason')).toHaveTextContent(DB_RECOVERY.kinds.corrupt.reason);
    expect(screen.getByTestId('recovery-choose')).toHaveTextContent(/database version 24/);
    expect(screen.getByTestId('recovery-promise')).toHaveTextContent(/messages are never deleted/i);
    expect(screen.getByText(/Your data folder: \/scratch\/IDX/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('Restore latest backup asks main for exactly that', async () => {
    render(<RecoveryScreen report={report('corrupt')} />);
    await userEvent.click(screen.getByRole('button', { name: 'Restore this one' }));
    expect(pm().recovery.run).toHaveBeenCalledWith('restoreBackup', backup(2).name);
  });

  it('Choose a backup lists them; only a readable one can be picked', async () => {
    render(<RecoveryScreen report={report('corrupt', [backup(3), backup(2), backup(1, { usable: false })])} />);
    expect(screen.getByTestId('recovery-choose')).toBeInTheDocument();
    expect(screen.getAllByText(/database version 24/).length).toBeGreaterThan(0);
    expect(screen.getByText('Not readable')).toBeInTheDocument();
    const picks = screen.getAllByRole('button', { name: /database version 24/ });
    await userEvent.click(picks[1]!);
    expect(screen.getAllByTestId('recovery-pick')).toHaveLength(1);
    await userEvent.click(screen.getByTestId('recovery-pick'));
    expect(pm().recovery.run).toHaveBeenCalledWith('restoreBackup', backup(2).name);
  });

  it('Start fresh asks first, says nothing is deleted, then moves on', async () => {
    render(<RecoveryScreen report={report('empty', [])} />);
    await userEvent.click(screen.getByRole('button', { name: 'Start fresh' }));
    expect(pm().recovery.run).not.toHaveBeenCalledWith('startFresh', undefined);
    expect(screen.getByTestId('recovery-confirm')).toHaveTextContent(/nothing is deleted/);
    await userEvent.click(screen.getByTestId('recovery-fresh'));
    expect(pm().recovery.run).toHaveBeenCalledWith('startFresh', undefined);
  });

  it('a failing exit says so and keeps the screen', async () => {
    vi.mocked(pm().recovery.run).mockResolvedValueOnce({ ok: false, message: 'disk full' });
    render(<RecoveryScreen report={report('locked', [])} />);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByTestId('recovery-error')).toHaveTextContent('That did not work: disk full'));
  });

  it('Enter runs the first exit; Quit and Open data folder go to main', async () => {
    render(<RecoveryScreen report={report('locked', [])} />);
    await userEvent.keyboard('{Enter}');
    expect(pm().recovery.run).toHaveBeenCalledWith('retry', undefined);
    await userEvent.click(screen.getByRole('button', { name: 'Open data folder' }));
    expect(pm().recovery.run).toHaveBeenCalledWith('openFolder', undefined);
    await userEvent.click(screen.getByRole('button', { name: 'Quit' }));
    expect(pm().recovery.run).toHaveBeenCalledWith('quit', undefined);
  });

  it('Details carries the check output for Copy details', () => {
    render(<RecoveryScreen report={report('corrupt')} />);
    expect(screen.getByTestId('recovery-message')).toHaveTextContent('integrity_check: page 7 broken');
  });
});

describe('IDX-1444 data folder on a synced drive', () => {
  const synced = (linked: boolean): RecoveryReport => ({ ...report('synced-folder'), synced: { service: 'iCloud Drive', network: false, realPath: '/Users/me/Library/Mobile Documents/com~apple~CloudDocs/IDX', linked } });
  it('names the service, lists the steps to move it back, and offers Open it anyway this time; no restore exits', () => {
    expect(exitsFor(synced(true))).toEqual(['openAnyway', 'openFolder', 'copy', 'quit']);
    render(<RecoveryScreen report={synced(true)} />);
    expect(screen.getByTestId('recovery-title')).toHaveTextContent('Your data folder is on iCloud Drive');
    const steps = screen.getByTestId('recovery-synced');
    expect(steps).toHaveTextContent('remove the shortcut at /scratch/IDX');
    expect(steps).toHaveTextContent('Move the folder /Users/me/Library/Mobile Documents/com~apple~CloudDocs/IDX');
    expect(screen.getByRole('button', { name: DB_RECOVERY.synced.openAnyway })).toBeInTheDocument();
    expect(screen.queryByTestId('recovery-choose')).toBeNull();
  });
  it('Open it anyway goes to main as openAnyway', async () => {
    render(<RecoveryScreen report={synced(false)} />);
    await userEvent.click(screen.getByRole('button', { name: DB_RECOVERY.synced.openAnyway }));
    expect(pm().recovery.run).toHaveBeenCalledWith('openAnyway', undefined);
  });
});

describe('IDX-1444 Enter does not pass the synced warning', () => {
  it('a stray Enter runs nothing', async () => {
    const r: RecoveryReport = { ...report('synced-folder'), synced: { service: 'Dropbox', network: false, realPath: '/x', linked: false } };
    render(<RecoveryScreen report={r} />);
    vi.mocked(pm().recovery.run).mockClear();
    await userEvent.keyboard('{Enter}');
    expect(pm().recovery.run).not.toHaveBeenCalled();
  });
});
