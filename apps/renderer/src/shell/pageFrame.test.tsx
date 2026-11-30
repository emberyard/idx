import { LAYOUT } from '#config';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CommandPalette } from '../palette/CommandPalette';
import { SettingsShell } from '../settings/SettingsView';
import { Sidebar } from '../sidebar/Sidebar';
import { renderWithIdx } from '../test/render';
import { pageColumnMax, usePageColumn } from './pageFrame';

describe('page column', () => {
  it('steps the column up with the MAIN AREA width, and never narrows as it grows', () => {
    expect(pageColumnMax(1100)).toBe(LAYOUT.pageColumnBase);
    expect(pageColumnMax(LAYOUT.pageColumnWideAt)).toBe(LAYOUT.pageColumnWide);
    expect(pageColumnMax(LAYOUT.pageColumnFourKAt)).toBe(LAYOUT.pageColumnFourK);
    expect(pageColumnMax(LAYOUT.pageColumnUltraAt)).toBe(LAYOUT.pageColumnUltra);
    let last = 0;
    for (let w = 600; w <= 5200; w += 50) {
      const m = pageColumnMax(w);
      expect(m).toBeGreaterThanOrEqual(last);
      last = m;
    }
  });

  it('a 2560 window (about 2280 of main area) gets a wider column than a 1440 one', () => {
    expect(pageColumnMax(2560 - 280)).toBeGreaterThan(pageColumnMax(1440 - 280));
  });

  it('measures the main area, not the window', () => {
    const wide = (w: number) => {
      const prev = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => w });
      return () => { if (prev) Object.defineProperty(HTMLElement.prototype, 'clientWidth', prev); else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; };
    };
    function Probe() {
      const { ref, max } = usePageColumn<HTMLDivElement>();
      return <div><div ref={ref} data-testid="col" data-max={max} /></div>;
    }
    const restore = wide(LAYOUT.pageColumnFourKAt);
    try {
      render(<Probe />);
      expect(screen.getByTestId('col').getAttribute('data-max')).toBe(String(LAYOUT.pageColumnFourK));
    } finally { restore(); }
  });

  it('settings covers the window (a kit dialog at its window size) and its page area keeps a stable scrollbar gutter', () => {
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const dialog = document.querySelector('[data-settings-page]') as HTMLElement;
    expect(dialog.closest('[data-kit="dialog"]')).not.toBeNull();
    const scroller = dialog.querySelector('.scrollbar-gutter-stable');
    expect(scroller).not.toBeNull();
    expect(scroller?.className).toContain('edge-fade-y');
  });

  it('the command palette dims the window behind it', () => {
    renderWithIdx(<CommandPalette />, { state: { paletteOpen: true } });
    // The kit Dialog draws the dim as its own scrim layer beside the dialog (IDX-1217), not as a class on the wrapper.
    expect(screen.getByRole('dialog', { name: 'Command palette' }).parentElement?.querySelector(':scope > [data-dialog-scrim]')?.className).toContain('dialog-backdrop');
  });

  it('the sidebar list reserves a gutter so the time column does not jump', () => {
    renderWithIdx(<Sidebar />);
    const list = document.querySelector('.scroll-overlay');
    expect(list).not.toBeNull();
    expect(list?.className).toContain('edge-fade-y');
  });
});
