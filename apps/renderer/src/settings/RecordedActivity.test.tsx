import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { RecordedActivity } from './RecordedActivity';

/** ticket 1602: the size limit of the chat-file archive sits with the other usage data controls (Settings ▸ Data ▸ Recorded activity), default 20 GB, with Reset. */
describe('Settings ▸ Data ▸ Recorded activity: the archive size limit', () => {
  it('shows 20 GB as the default, saves a new whole number, refuses a wrong one, and Reset puts the default back', async () => {
    let saved: Record<string, unknown> = {};
    const client = createFakeHost({
      'usage.status': () => ({ enabled: true, rows: 3, since: null }), 'time.status': () => ({ enabled: true, rows: 1, since: null, idleLimitMs: 1, open: 0 }),
      'settings.get': () => saved as never,
      'settings.set': (p) => { saved = { ...saved, ...(p as Record<string, unknown>) }; return saved as never; },
    });
    renderWithIdx(<RecordedActivity />, { client, state: { view: 'settings' } });
    const field = await screen.findByRole('textbox', { name: 'Size limit of the chat-file archive' });
    expect(field).toHaveAttribute('placeholder', '20');
    expect(document.querySelectorAll('[data-setting-key="usageArchiveCapGb"]')).toHaveLength(1);
    const user = userEvent.setup();
    await user.type(field, '0{Enter}');
    expect(screen.getByText(/from 1 to 2000/)).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, '40{Enter}');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'settings.set' && (c.params as Record<string, unknown>)['usageArchiveCapGb'] === 40)).toBe(true));
    await user.click(await screen.findByRole('button', { name: /Reset to default: Size limit of the chat-file archive/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Reset to default: Size limit of the chat-file archive/ })).toBeNull());
    await act(async () => { await Promise.resolve(); });
  });
});
