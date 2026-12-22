import { getPreloadMock as pm } from '../test/preloadMock';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NIGHTLY_CHANNEL, type NightlyInfo } from '#config';
import { renderWithIdx } from '../test/render';
import { NightlyChannel, nightlyLine } from './NightlyChannel';

const W = NIGHTLY_CHANNEL.words;
const info = (over: Partial<NightlyInfo> = {}): NightlyInfo => ({
  build: { sha: '2399a5eaf0000000000000000000000000000000', short: '2399a5eaf', builtAt: '2026-11-21T08:10:00.000Z', buildOfDay: 2, baseVersion: '0.1.90', protocolVersion: 1, prs: [{ number: 1161, title: 'IDX-1247 iPhone v2 foundation' }, { number: 1035, title: 'IDX-1196 Stop live checks passing' }], repo: '/r', previous: null },
  staged: null, previous: { sha: 'dbf97191c000', builtAt: '2026-11-20T20:00:00.000Z' }, seed: { at: Date.UTC(2026, 10, 20, 8, 28), source: 'backup', name: 'idx-x.db', files: ['idx.db'] }, ...over,
});

describe('Settings ▸ About ▸ Nightly (IDX-1113)', () => {
  it('says what it is, the build, the changes since the previous Nightly, and that data flows one way', async () => {
    vi.mocked(pm().nightly.info).mockResolvedValue(info());
    renderWithIdx(<NightlyChannel />);
    expect(await screen.findByText(/^0\.1\.90-nightly\.20261121\.2 · built /)).toBeInTheDocument();
    expect(screen.getByTestId('nightly-changes')).toHaveTextContent('#1161 IDX-1247 iPhone v2 foundation');
    expect(screen.getByText(W.what)).toBeInTheDocument();
    expect(W.flow).toContain('one way');
    expect(screen.getByTestId('nightly-detail')).toHaveTextContent('2 changes · 0.1.90 · 2399a5eaf');
    expect(screen.queryByText(/^Nightly · 2399a5eaf/)).toBeNull();
    expect(screen.getByTestId('nightly-rollback')).toBeEnabled();
  });

  it('offers "Update ready" when a build is staged, and runs the actions through main', async () => {
    vi.mocked(pm().nightly.info).mockResolvedValue(info({ staged: { sha: 'abc', builtAt: '2026-11-21T01:00:00.000Z' }, previous: null }));
    const { user } = renderWithIdx(<NightlyChannel />);
    await user.click(await screen.findByRole('button', { name: W.updateReady }));
    expect(pm().nightly.run).toHaveBeenCalledWith('apply');
    expect(screen.getByTestId('nightly-rollback')).toBeDisabled();
    await waitFor(() => expect(screen.getByText(W.noPrevious)).toBeInTheDocument());
  });

  it('ticket 1863: after a swap under the open app it names the running build and offers Restart', async () => {
    vi.mocked(pm().nightly.info).mockResolvedValue(info({ swapped: { sha: 'abc', builtAt: '2026-11-22T01:00:00.000Z' } }));
    const { user } = renderWithIdx(<NightlyChannel />);
    await user.click(await screen.findByTestId('nightly-restart'));
    expect(pm().nightly.run).toHaveBeenCalledWith('apply');
    expect(screen.getByText(W.olderBuild)).toBeInTheDocument();
    expect(screen.getByText(/^0\.1\.90-nightly\.20261121\.2 · built /)).toBeInTheDocument();
  });

  it('asks main to bring the data over again (main shows the warning)', async () => {
    vi.mocked(pm().nightly.info).mockResolvedValue(info());
    vi.mocked(pm().nightly.run).mockResolvedValue({ ok: false, cancelled: true, message: '' });
    const { user } = renderWithIdx(<NightlyChannel />);
    await user.click(await screen.findByTestId('nightly-reseed'));
    expect(pm().nightly.run).toHaveBeenCalledWith('reseed');
    await waitFor(() => expect(screen.getByTestId('nightly-reseed')).toBeEnabled());
  });

  it('an old build file (no build number) still reads: date and time, never the commit id', () => {
    const old = info();
    delete old.build!.buildOfDay;
    delete old.build!.baseVersion;
    const line = nightlyLine(old, Date.now());
    expect(line).toMatch(/^Nightly 21 Nov · \d\d:\d\d · built /);
    expect(line).not.toContain('2399a5eaf');
  });

  it('has no line without a build file', () => {
    expect(nightlyLine(null, Date.now())).toBeNull();
  });
});
