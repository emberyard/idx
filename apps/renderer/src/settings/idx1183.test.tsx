import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LABS, LAYOUT } from '#config';
import { Segmented } from '../ui/Segmented';
import { Tabs } from '../ui/Tabs';
import { EmptyState } from '../ui/EmptyState';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { Sections } from './row';
import { SharedInstructions } from './SharedInstructions';
import { Plug } from 'lucide-react';

const page = (section: string, extra: Record<string, unknown> = {}) => renderWithIdx(<SettingsView />, { client: createFakeHost({ 'settings.get': () => ({}), ...extra } as never), state: { view: 'settings', settingsSection: section as never } });

describe('IDX-1183 Settings', () => {
  it('Notifications: every figure field (Watch alerts and Spend alerts) is the same width and right-aligned', async () => {
    page('notifications');
    await screen.findByRole('heading', { level: 1, name: 'Notifications' });
    const fields = [...document.querySelectorAll<HTMLInputElement>('[data-settings-row] input:not([type=checkbox])')].filter((i) => /limit|after|quiet for/i.test(i.getAttribute('aria-label') ?? ''));
    expect(fields.length).toBeGreaterThanOrEqual(4);
    for (const f of fields) { expect(f.className, f.getAttribute('aria-label') ?? '').toContain('w-28'); expect(f.className).toContain('text-right'); }
  });

  it('Labs: the section heading is not the page title again, and Off looks different from On when picked', async () => {
    page('labs');
    expect(await screen.findByRole('heading', { level: 1, name: 'Labs' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: LABS.copy.sectionTitle })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: 'Labs' })).toBeNull();
    const { container } = render(<Segmented label="x" value="off" onValueChange={() => undefined} options={[{ value: 'off', label: 'Off', quiet: true }, { value: 'on', label: 'On' }]} />);
    const off = within(container).getByRole('radio', { name: 'Off' });
    expect(off.className).not.toContain('bg-overlay-selected');
    const on = render(<Segmented label="y" value="on" onValueChange={() => undefined} options={[{ value: 'off', label: 'Off', quiet: true }, { value: 'on', label: 'On' }]} />);
    expect(within(on.container).getByRole('radio', { name: 'On' }).className).toContain('bg-overlay-selected');
  });

  it('a picked two-way choice has an edge as well as a fill (Run and tell me / Ask me first)', () => {
    const { container } = render(<Segmented label="z" value="a" onValueChange={() => undefined} options={[{ value: 'a', label: 'Run and tell me' }, { value: 'b', label: 'Ask me first' }]} />);
    expect(within(container).getByRole('radio', { name: 'Run and tell me' }).className).toContain('border-muted-foreground');
    expect(within(container).getByRole('radio', { name: 'Ask me first' }).className).not.toContain('border-muted-foreground');
  });

  it('Bypass wears the danger colour whether or not it is picked; the other tabs do not', () => {
    const { container } = render(<Tabs label="t" value="ask" onValueChange={() => undefined} items={[{ value: 'ask', label: 'Ask first' }, { value: 'full', label: 'Bypass', danger: true }]} />);
    expect(within(container).getByRole('tab', { name: 'Bypass' }).className).toContain('text-danger-text');
    expect(within(container).getByRole('tab', { name: 'Ask first' }).className).not.toContain('danger');
  });

  it('Keyboard: "None muted" is said once, and the filter field has its search icon', async () => {
    page('shortcuts');
    await screen.findByRole('heading', { level: 1, name: 'Keyboard shortcuts' });
    const row = document.querySelector('[data-setting-key="mutedShortcuts"]') as HTMLElement;
    expect(row.textContent!.match(/None muted/g)).toHaveLength(1);
    expect(screen.getByTestId('muted-none')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('shortcut-list-toggle')); // ticket 1327: the list is closed at rest
    expect(screen.getByTestId('shortcut-filter').parentElement!.querySelector('svg')).not.toBeNull();
  });

  it('Connections: the Jira email field has a placeholder, and the credential notes sit in a card', async () => {
    const { user } = page('connections', { 'jira.status': () => ({ configured: false }), 'mcp.status': () => ({ servers: [], sessionId: null }) });
    await user.click((await screen.findByTestId('jira-fold')).querySelector('button')!); // ticket 1327: the form is one closed row until opened
    const email = await screen.findByLabelText('Email');
    expect(email).toHaveAttribute('placeholder', 'you@example.com');
    await user.click(screen.getByRole('button', { name: 'Details' }));
    expect(document.querySelector('[data-jira-where]')!.className).toContain('bg-card');
  });

  it('Settings is one readable column inside the dialog (ticket 1259)', async () => {
    page('general');
    const col = await screen.findByTestId('settings-column');
    expect(parseInt(col.style.maxWidth, 10)).toBe(LAYOUT.settingsColumnWidth);
    expect(col.className).toContain('mx-auto');
  });

  it('the settings search box rings only after Tab (IDX-1183 r3)', async () => {
    const { user } = renderWithIdx(<SettingsNav />, { state: { view: 'settings', settingsSection: 'general' } });
    const box = (await screen.findByRole('combobox', { name: /search settings/i })).parentElement!;
    expect(box.className).not.toContain('shadow-[');
    box.querySelector('input')!.focus();
    expect(document.documentElement.hasAttribute('data-focus-kbd')).toBe(false);
    await user.tab();
    expect(document.documentElement.hasAttribute('data-focus-kbd')).toBe(true);
  });

  it('an empty state in a section can be centred (Connections: no tool servers)', () => {
    const { container } = render(<EmptyState compact centered icon={Plug} title="None" description="Add one." />);
    expect(container.firstElementChild!.className).toContain('items-center');
    expect(container.firstElementChild!.className).toContain('text-center');
  });

  it('Shared instructions is a list, not a paragraph table (IDX-1183 r3)', async () => {
    renderWithIdx(<Sections><SharedInstructions /></Sections>, { client: createFakeHost({ 'instructions.status': () => ({ rows: [], source: null, secrets: [] }) } as never), state: { projects: {} } });
    expect(document.querySelector('[data-shared-instructions] table')).toBeNull();
    expect(document.querySelector('[data-shared-instructions] ul')).not.toBeNull();
  });
});
