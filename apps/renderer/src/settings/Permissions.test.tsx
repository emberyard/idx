import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { makeSession } from '../test/fixtures';
import { usePrefs } from '../theme/prefs';
import { AutomationGuardRow, DriftBanner, PermissionsCenter, PermissionsIntro, PermissionsWatcher, driftBannerBottom, usePermissions } from './Permissions';

type Status = 'granted' | 'denied' | 'not-asked' | 'unknown';
/** A fake macOS: statuses in a map, `grant` flips one, nothing real is touched. */
function fakeMac(initial: Record<string, Status> = {}) {
  const status: Record<string, Status> = { ...initial };
  const calls: string[] = [];
  const p = getPreloadMock().permissions;
  (p.list as unknown as { mockImplementation(f: () => Promise<unknown>): void }).mockImplementation(async () => PERMISSIONS.defs.map((d) => ({ id: d.id, status: status[d.id] ?? 'not-asked' })));
  (p.grant as unknown as { mockImplementation(f: (id: string) => Promise<unknown>): void }).mockImplementation(async (id: string) => { calls.push(`grant:${id}`); status[id] = 'granted'; return { id, status: 'granted' }; });
  (p.openPane as unknown as { mockImplementation(f: (id: string) => Promise<boolean>): void }).mockImplementation(async (id: string) => { calls.push(`pane:${id}`); return true; });
  return { status, calls };
}

beforeEach(() => { usePermissions.setState({ states: {}, loaded: false }); });

describe('Settings ▸ Mac permissions (IDX-209)', () => {
  it('lists the three groups with plain-words status, explains inheritance, and Grant now asks only when pressed', async () => {
    const mac = fakeMac({ fullDisk: 'granted' });
    const { user } = renderWithIdx(<PermissionsCenter />);
    const row = await screen.findByText('Notifications');
    expect(row).toBeInTheDocument();
    expect(screen.getByText(PERMISSIONS.inheritance)).toBeInTheDocument();
    for (const g of ['Recommended', 'Optional', 'IDX never asks for']) expect(screen.getByRole('heading', { name: g })).toBeInTheDocument();
    expect(mac.calls).toEqual([]); // reading statuses asked nothing
    const fda = document.querySelector('[data-perm-row="fullDisk"]') as HTMLElement;
    expect(within(fda).getByText('Granted')).toBeInTheDocument();
    expect(within(fda).queryByRole('button', { name: /Grant now/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Grant now: Notifications' }));
    await waitFor(() => expect(mac.calls).toEqual(['grant:notifications']));
    await waitFor(() => expect(within(document.querySelector('[data-perm-row="notifications"]') as HTMLElement).getByText('Granted')).toBeInTheDocument());
    await user.click(within(fda).getByRole('button', { name: 'Open System Settings: Full Disk Access' }));
    expect(mac.calls.at(-1)).toBe('pane:fullDisk');
    const screenRec = document.querySelector('[data-perm-row="screenRecording"]') as HTMLElement;
    expect(within(screenRec).queryByRole('button', { name: /Grant now/ })).toBeNull();
  });

  it('Automation guard defaults off and saves to the host setting', async () => {
    fakeMac();
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0 }), 'settings.set': (p) => ({ sandboxCleanupDays: 0, ...p }) });
    const { user } = renderWithIdx(<PermissionsCenter />, { client });
    const box = await screen.findByRole('switch', { name: PERMISSIONS.automationGuard.label });
    await waitFor(() => expect(box).not.toBeDisabled());
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ agentsControlMacApps: true });
  });

  it('IDX-1165: AutomationGuardRow is one SwitchRow (agentsControlMacApps), off by default, writes {agentsControlMacApps: true} once, and shows no other permission UI', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0 }), 'settings.set': (p) => ({ sandboxCleanupDays: 0, ...p }) });
    const { user } = renderWithIdx(<AutomationGuardRow />, { client });
    expect(document.querySelectorAll('[data-setting-key="agentsControlMacApps"]')).toHaveLength(1);
    const box = await screen.findByRole('switch', { name: PERMISSIONS.automationGuard.label });
    await waitFor(() => expect(box).not.toBeDisabled());
    expect(box).not.toBeChecked();
    await user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toEqual([{ agentsControlMacApps: true }]);
    expect(document.querySelector('[data-perm-center]')).toBeNull();
    expect(document.querySelector('[data-perm-row]')).toBeNull();
  });

  it('Automation guard: a second click right after the first still turns it off (IDX-434)', async () => {
    fakeMac();
    let stored = false;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, agentsControlMacApps: stored }), 'settings.set': (p) => { stored = (p as { agentsControlMacApps: boolean }).agentsControlMacApps; return { sandboxCleanupDays: 0, agentsControlMacApps: stored }; } });
    const { user } = renderWithIdx(<PermissionsCenter />, { client });
    const box = await screen.findByRole('switch', { name: PERMISSIONS.automationGuard.label });
    await waitFor(() => expect(box).not.toBeDisabled());
    await user.click(box);
    expect(box).toBeChecked();
    expect(box).not.toBeDisabled();
    await user.click(box);
    expect(box).not.toBeChecked();
    await waitFor(() => expect(stored).toBe(false));
    expect(client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toEqual([{ agentsControlMacApps: true }, { agentsControlMacApps: false }]);
  });

  it('a slow on-save cannot finish after off (IDX-434)', async () => {
    fakeMac();
    let stored = false;
    let release: (() => void) | null = null;
    let n = 0;
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0, agentsControlMacApps: stored }),
      'settings.set': (p) => {
        const value = (p as { agentsControlMacApps: boolean }).agentsControlMacApps;
        n += 1;
        if (n === 1) {
          return new Promise((res) => {
            release = () => { stored = value; res({ sandboxCleanupDays: 0, agentsControlMacApps: value }); };
          });
        }
        stored = value;
        return { sandboxCleanupDays: 0, agentsControlMacApps: value };
      },
    });
    const { user } = renderWithIdx(<PermissionsCenter />, { client });
    const box = await screen.findByRole('switch', { name: PERMISSIONS.automationGuard.label });
    await waitFor(() => expect(box).not.toBeDisabled());
    await user.click(box);
    await user.click(box);
    expect(box).not.toBeChecked();
    (release as (() => void) | null)?.();
    await waitFor(() => expect(stored).toBe(false));
    expect(client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toEqual([{ agentsControlMacApps: true }, { agentsControlMacApps: false }]);
  });

  it('Set up all recommended explains each step before its prompt, is skippable, and finishes', async () => {
    const mac = fakeMac();
    const { user } = renderWithIdx(<PermissionsCenter />);
    await screen.findByText('Notifications');
    await user.click(screen.getByRole('button', { name: 'Set up all recommended' }));
    let dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/\(1 of 5\): Full Disk Access/)).toBeInTheDocument();
    expect(within(dlg).getByText(PERMISSIONS.setup.pane)).toBeInTheDocument();
    expect(mac.calls).toEqual([]); // explained first, nothing asked yet
    await user.click(within(dlg).getByRole('button', { name: 'Skip this one' }));
    dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/\(2 of 5\): Notifications/)).toBeInTheDocument();
    expect(within(dlg).getByText(PERMISSIONS.setup.prompt)).toBeInTheDocument();
    expect(mac.calls).toEqual([]);
    await user.click(within(dlg).getByRole('button', { name: 'Grant now' }));
    await waitFor(() => expect(mac.calls).toEqual(['grant:notifications']));
    await user.click(await within(dlg).findByRole('button', { name: 'Next' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop for now' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(usePrefs.getState().permissionsIntroSeen).toBe(true);
  });

  // IDX-1183 UX-01: the offer is a notice (no modal over the new chat, no stolen focus) and waits until a first chat exists.
  it('first run: no modal and nothing before a first chat; after it a notice offers the walk once; Not now is remembered and it does not come back', async () => {
    fakeMac();
    const chat = { sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } };
    const a = renderWithIdx(<><PermissionsWatcher /><PermissionsIntro /></>);
    await waitFor(() => expect(usePermissions.getState().loaded).toBe(true));
    expect(document.querySelector('[data-perm-intro]')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    a.unmount();
    const { user } = renderWithIdx(<><PermissionsWatcher /><PermissionsIntro /></>, { state: chat });
    const note = await screen.findByRole('status');
    expect(note).toHaveTextContent(PERMISSIONS.setup.title);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(within(note).getByRole('button', { name: PERMISSIONS.setup.notNow }));
    expect(usePrefs.getState().permissionsIntroSeen).toBe(true);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('first run: Start on the notice opens the one-at-a-time walk', async () => {
    fakeMac();
    const { user } = renderWithIdx(<><PermissionsWatcher /><PermissionsIntro /></>, { state: { sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } } });
    await user.click(within(await screen.findByRole('status')).getByRole('button', { name: PERMISSIONS.setup.start }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(/1 of/);
  });

  it('first run stays away when everything recommended is already granted', async () => {
    fakeMac({ fullDisk: 'granted', notifications: 'granted', 'files.desktop': 'granted', 'files.documents': 'granted', 'files.downloads': 'granted' });
    renderWithIdx(<><PermissionsWatcher /><PermissionsIntro /></>, { state: { sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } } });
    await act(async () => {});
    await waitFor(() => expect(usePermissions.getState().loaded).toBe(true));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Drift banner (IDX-209)', () => {
  it('appears when a permission seen granted is revoked, fixes in one click, and can be dismissed', async () => {
    const mac = fakeMac({ fullDisk: 'granted', accessibility: 'granted' });
    const { user } = renderWithIdx(<><PermissionsWatcher /><DriftBanner /></>);
    await waitFor(() => expect(usePrefs.getState().permissionsSeenGranted).toEqual({ fullDisk: true, accessibility: true }));
    expect(document.querySelector('[data-perm-drift]')).toBeNull();
    mac.status.fullDisk = 'denied'; // a macOS update resets it
    mac.status.accessibility = 'denied';
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    const banner = await screen.findByRole('status');
    expect(banner.className).toMatch(/shadow-menu/);
    expect(banner.className).not.toMatch(/shadow-lg/);
    expect(banner.className).not.toMatch(/bottom-14/);
    expect(banner).toHaveStyle({ bottom: `${driftBannerBottom(null, window.innerHeight)}px` });
    expect(within(banner).getByText(/2 permissions were turned off/)).toBeInTheDocument();
    expect(within(banner).getByText(/Turn each one back on/)).toBeInTheDocument();
    await user.click(within(banner).getByRole('button', { name: 'Fix: Full Disk Access' }));
    expect(mac.calls).toEqual(['pane:fullDisk']);
    await user.click(within(banner).getByRole('button', { name: 'Dismiss' }));
    expect(document.querySelector('[data-perm-drift]')).toBeNull();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(document.querySelector('[data-perm-drift]')).toBeNull();
  });

  it('sits one gap above the composer so the message box stays clear', async () => {
    expect(driftBannerBottom(null, 0)).toBe(56);
    expect(driftBannerBottom(640, 900)).toBe(272);
    const mac = fakeMac({ fullDisk: 'granted', accessibility: 'granted' });
    const slot = document.createElement('div');
    slot.setAttribute('data-testid', 'composer-slot');
    const rect = { top: 640, bottom: 820, left: 200, right: 900, width: 700, height: 180, x: 200, y: 640, toJSON: () => ({}) };
    slot.getBoundingClientRect = () => rect;
    document.body.appendChild(slot);
    const prev = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    try {
      renderWithIdx(<><PermissionsWatcher /><DriftBanner /></>);
      await waitFor(() => expect(usePrefs.getState().permissionsSeenGranted).toEqual({ fullDisk: true, accessibility: true }));
      mac.status.fullDisk = 'denied';
      mac.status.accessibility = 'denied';
      await act(async () => { window.dispatchEvent(new Event('focus')); });
      const banner = await screen.findByRole('status');
      expect(banner).toHaveStyle({ bottom: '272px' });
      expect(window.innerHeight - 272).toBeLessThanOrEqual(rect.top - 12);
    } finally {
      slot.remove();
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: prev });
    }
  });
});
