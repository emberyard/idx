import { PANEL_MENU, TOP_BAR } from '#config';
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { PanelToggles } from './PanelToggles';

const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
afterEach(() => setWidth(1024));

describe('IDX-1259 header panel buttons', () => {
  it('names Changes, Files, Browser and Terminal; the one in front is selected; a click opens it or closes it', () => {
    setWidth(1440);
    const { store } = renderWithIdx(<PanelToggles />, { state: { rightPanel: { open: true, tab: 'files' } } });
    const names = TOP_BAR.panelToggles.map((t) => PANEL_MENU.tabLabel[t]);
    expect(names).toEqual(['Changes', 'Files', 'Browser', 'Terminal']);
    for (const n of names) expect(screen.getByRole('button', { name: n })).toBeInTheDocument();
    const files = screen.getByRole('button', { name: 'Files' });
    expect(files).toHaveAttribute('aria-pressed', 'true');
    expect(files.className).toContain('aria-pressed:bg-accent-surface');
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it(`shows the names beside the icons from ${TOP_BAR.panelLabelsFrom} px, icons only below`, () => {
    setWidth(TOP_BAR.panelLabelsFrom - 1);
    const { unmount } = renderWithIdx(<PanelToggles />);
    expect(screen.getByTestId('panel-toggles')).not.toHaveAttribute('data-labelled');
    expect(screen.getByRole('button', { name: 'Terminal' }).textContent).toBe('');
    unmount();
    setWidth(TOP_BAR.panelLabelsFrom);
    renderWithIdx(<PanelToggles />);
    expect(screen.getByRole('button', { name: 'Terminal' })).toHaveTextContent('Terminal');
  });
});
