import { INFO_PAGE, PANEL_MENU, TOP_BAR } from '#config';
import { act, fireEvent, screen } from '@testing-library/react';
import { makeProject } from '../test/fixtures';
import { usePaneStore } from '../panes/paneStore';
import { EMPTY_LAYOUT, openPane } from '../panes/paneLayout';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { PanelToggles } from './PanelToggles';

const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
afterEach(() => setWidth(1024));

const nameOf = (t: (typeof TOP_BAR.panelToggles)[number]): string => (t === 'info' ? INFO_PAGE.label : PANEL_MENU.tabLabel[t]);

describe('IDX-1259 header panel buttons', () => {
  it('keeps each icon, names the first Info, and a click opens a pane or closes it', () => {
    setWidth(1440);
    usePaneStore.setState({ byChat: {} });
    const { store } = renderWithIdx(<PanelToggles />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'files' } } });
    act(() => usePaneStore.getState().set('project:p1', openPane(EMPTY_LAYOUT, 'files', { cols: 3, rows: 2 })));
    const names = TOP_BAR.panelToggles.map(nameOf);
    expect(names).toEqual(['Info', 'Browser', 'Terminal', 'Changes', 'Files']);
    const buttons = [...screen.getByTestId('panel-toggles').querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(names);
    expect(buttons.every((b) => b.querySelector('svg'))).toBe(true);
    expect(screen.queryByRole('button', { name: PANEL_MENU.label })).toBeNull();
    const files = screen.getByRole('button', { name: 'Files' });
    expect(files).toHaveAttribute('aria-pressed', 'true');
    expect(files.className).toContain('aria-pressed:bg-overlay-selected');
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(store.getState().rightPanel.open).toBe(false);
    expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'false');
  });
  it('Info and a group are both lit when both are open, and Info closes only itself', () => {
    setWidth(1440);
    usePaneStore.setState({ byChat: {} });
    const { store } = renderWithIdx(<PanelToggles />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'diff' } } });
    act(() => usePaneStore.getState().set('project:p1', openPane(openPane(EMPTY_LAYOUT, 'info', { cols: 3, rows: 2 }), 'diff', { cols: 3, rows: 2 })));
    const info = screen.getByRole('button', { name: 'Info' });
    const changes = screen.getByRole('button', { name: 'Changes' });
    expect(info).toHaveAttribute('aria-pressed', 'true');
    expect(changes).toHaveAttribute('aria-pressed', 'true');
    expect(info.className).toContain('aria-pressed:bg-overlay-selected');
    expect(info).not.toHaveAttribute('data-front');
    fireEvent.click(info);
    expect(info).toHaveAttribute('aria-pressed', 'false');
    expect(changes).toHaveAttribute('aria-pressed', 'true');
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
  });
  it('icons at every width, and the name is the accessible label', () => {
    setWidth(2560);
    renderWithIdx(<PanelToggles />);
    expect(screen.getByTestId('panel-toggles')).not.toHaveAttribute('data-labelled');
    expect(screen.getByRole('button', { name: 'Terminal' }).textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Info' }).querySelector('svg')).not.toBeNull();
  });
});
