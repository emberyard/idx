import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HostSettings } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SettingsView } from './SettingsView';

describe('IDX-1807.2 a crowded segmented row puts its control under the label', () => {
  it('the chat titles row (four options) is one menu button on the label line (ticket 2036)', async () => {
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 14 } as Partial<HostSettings>),
    } as never);
    renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'general' } });
    await screen.findByRole('button', { name: /^Chat titles and summaries: / });
    const row = document.querySelector('[data-setting-key="smartTitles"]');
    expect(row).not.toBeNull();
    expect(row?.getAttribute('data-row-layout')).toBe('split');
  });
});
