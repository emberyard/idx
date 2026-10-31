import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { USAGE_READERS } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { UsageReaderRows } from './UsageReaders';

describe('usage reader switches', () => {
  it('starts off and saves Read Antigravity usage', async () => {
    let saved: Record<string, unknown> | undefined;
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0 }),
      'settings.set': (p) => { saved = p as Record<string, unknown>; return { sandboxCleanupDays: 0, readAgyUsage: true }; },
    });
    const { user } = renderWithIdx(<UsageReaderRows />, { client });
    const box = await screen.findByRole('switch', { name: USAGE_READERS.agy.label });
    expect(box).not.toBeChecked();
    expect(screen.getByRole('switch', { name: USAGE_READERS.grok.label })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: USAGE_READERS.cursor.label })).not.toBeChecked();
    await user.click(box);
    await waitFor(() => expect(saved).toEqual({ readAgyUsage: true }));
  });
});
