import { LAYOUT } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CommandPalette } from '../palette/CommandPalette';
import { SettingsShell } from '../settings/SettingsView';
import { Sidebar } from '../sidebar/Sidebar';
import { renderWithIdx } from '../test/render';
import { pageColumnMax } from './pageFrame';

describe('page column', () => {
  it('uses one width for every top-level page, and a wider column on a large window', () => {
    expect(pageColumnMax(1440)).toBe(LAYOUT.activityColumnWidth);
    expect(pageColumnMax(1440)).toBe(960);
    expect(pageColumnMax(LAYOUT.pageColumnWideAt)).toBe(LAYOUT.pageColumnWide);
    expect(pageColumnMax(2560)).toBe(LAYOUT.projectsColumnWidth);
    expect(pageColumnMax(LAYOUT.pageColumnUltraAt)).toBe(LAYOUT.pageColumnUltra);
    expect(pageColumnMax(3840)).toBeGreaterThan(pageColumnMax(1440));
  });

  it('settings fills its parent and keeps a stable scrollbar gutter', () => {
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const scrim = document.querySelector('[data-settings-scrim]') as HTMLElement;
    expect(scrim.className).not.toContain('fixed');
    expect(scrim.className).toContain('h-full');
    const scroller = scrim.querySelector('.scrollbar-gutter-stable');
    expect(scroller).not.toBeNull();
    expect(scroller?.className).toContain('edge-fade-y');
  });

  it('the command palette dims the window behind it', () => {
    renderWithIdx(<CommandPalette />, { state: { paletteOpen: true } });
    expect(screen.getByRole('dialog', { name: 'Command palette' }).parentElement?.className).toContain('dialog-backdrop');
  });

  it('the sidebar list reserves a gutter so the time column does not jump', () => {
    renderWithIdx(<Sidebar />);
    const list = document.querySelector('.scroll-overlay');
    expect(list).not.toBeNull();
    expect(list?.className).toContain('edge-fade-y');
  });
});
