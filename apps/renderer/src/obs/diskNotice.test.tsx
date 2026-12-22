import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DISK_SPACE } from '@idx/protocol/config-disk-space';
import type { UsageLedgerHealth } from '@idx/protocol/schemas';
import { LedgerHealth } from '../activity/LedgerHealth';
import { buildTimeline } from '../chat/timeline';
import * as ui from '../ui';
import { showDiskNotice } from './diskNotice';

const n = { level: 'low' as const, freeBytes: 12e9, appBytes: 90e9, parts: [{ label: 'sandboxes', bytes: 50e9 }] };

describe('ticket 1867: low disk in the window', () => {
  beforeEach(() => { localStorage.clear(); vi.spyOn(document, 'hasFocus').mockReturnValue(true); });

  it('shows one notice, again only when it gets worse or a day later', () => {
    const toast = vi.spyOn(ui, 'toast').mockImplementation(() => '' as never);
    showDiskNotice(n, () => undefined, 1000);
    showDiskNotice(n, () => undefined, 2000);
    showDiskNotice({ ...n, level: 'very-low', freeBytes: 2e9 }, () => undefined, 3000);
    showDiskNotice(n, () => undefined, 3000 + DISK_SPACE.remindMs);
    expect(toast).toHaveBeenCalledTimes(3);
    expect(toast.mock.calls[0]![0]).toMatchObject({ title: DISK_SPACE.copy.title(12e9, false), description: DISK_SPACE.copy.body(90e9, n.parts) });
  });

  it('the archive limit line shows with the way to change it', async () => {
    const change = vi.fn();
    const health = { enabled: true, rows: 1, lastLiveRowAt: null, lastFileScanAt: null, fileScanRunning: false, archive: { on: true, files: 2, capReached: true, line: 'the limit line' } } as unknown as UsageLedgerHealth;
    render(<LedgerHealth health={health} now={1} onChangeLimit={change} />);
    expect(screen.getByTestId('ledger-archive-line')).toHaveTextContent('the limit line');
    await userEvent.click(screen.getByTestId('ledger-archive-limit'));
    expect(change).toHaveBeenCalled();
  });

  it('a not-saved user message keeps its note and does not claim the pictures were held back', () => {
    const [item] = buildTimeline([{ id: 'm', sessionId: 's', role: 'user', ts: 1, parts: [{ type: 'text', text: 'hi' }, { type: 'image', path: '/a.png' }, { type: 'notice', kind: 'info', tone: 'warning', title: DISK_SPACE.copy.notSaved }] }], false);
    expect(item).toMatchObject({ kind: 'user', note: DISK_SPACE.copy.notSaved });
    expect(item).not.toHaveProperty('held');
  });
});
