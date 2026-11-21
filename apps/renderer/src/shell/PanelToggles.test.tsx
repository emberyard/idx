import { PANEL_MENU, TOP_BAR } from '#config';
import { act, fireEvent, screen } from '@testing-library/react';
import { makeProject } from '../test/fixtures';
import { usePaneStore } from '../panes/paneStore';
import { EMPTY_LAYOUT, openPane } from '../panes/paneLayout';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { PanelToggles } from './PanelToggles';

const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
afterEach(() => setWidth(1024));

describe('IDX-1259 header panel buttons', () => {
  it('names Details, Changes, Files, Browser and Terminal; every open pane is selected; a click opens it or closes that pane', () => {
    setWidth(1440);
    usePaneStore.setState({ byChat: {} });
    const { store } = renderWithIdx(<PanelToggles />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'files' } } });
    act(() => usePaneStore.getState().set('project:p1', openPane(EMPTY_LAYOUT, 'files', { cols: 3, rows: 2 })));
    const names = TOP_BAR.panelToggles.map((t) => PANEL_MENU.tabLabel[t]);
    expect(names).toEqual(['Details', 'Changes', 'Files', 'Browser', 'Terminal']);
    for (const n of names) expect(screen.getByRole('button', { name: n })).toBeInTheDocument();
    const files = screen.getByRole('button', { name: 'Files' });
    expect(files).toHaveAttribute('aria-pressed', 'true');
    expect(files.className).toContain('aria-pressed:bg-accent-surface');
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
    act(() => usePaneStore.getState().set('project:p1', openPane(usePaneStore.getState().get('project:p1'), 'diff', { cols: 3, rows: 2 })));
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'true');
    // A click on an open pane's button closes that pane only; the last one closes the panel.
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('ticket 1274: with two panes open only the one in front reads as pressed (filled); the other is marked open by its ink', () => {
    setWidth(1440);
    usePaneStore.setState({ byChat: {} });
    renderWithIdx(<PanelToggles />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'diff' } } });
    act(() => usePaneStore.getState().set('project:p1', openPane(openPane(EMPTY_LAYOUT, 'info', { cols: 3, rows: 2 }), 'diff', { cols: 3, rows: 2 })));
    const details = screen.getByRole('button', { name: 'Details' });
    const changes = screen.getByRole('button', { name: 'Changes' });
    expect(details).toHaveAttribute('aria-pressed', 'true');
    expect(changes).toHaveAttribute('aria-pressed', 'true');
    expect(changes).toHaveAttribute('data-front');
    expect(details).not.toHaveAttribute('data-front');
    expect(details.className).toContain('aria-pressed:bg-transparent');
    expect(changes.className).not.toContain('aria-pressed:bg-transparent');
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
  it('a wide window with panes beside the chat: the narrow chat header gets icons, so the title keeps its room', () => {
    setWidth(2560);
    const proto = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return { width: this.tagName === 'HEADER' ? TOP_BAR.panelLabelsFrom - 40 : 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };
    try {
      renderWithIdx(<header><PanelToggles /></header>);
      expect(screen.getByTestId('panel-toggles')).not.toHaveAttribute('data-labelled');
      expect(screen.getByRole('button', { name: 'Details' }).textContent).toBe('');
    } finally { HTMLElement.prototype.getBoundingClientRect = proto; }
  });
});
