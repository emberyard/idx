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
  it('names Details, Browser, Terminal, Changes and Files in that order; every open group is lit; a click opens it or closes it', () => {
    setWidth(1440);
    usePaneStore.setState({ byChat: {} });
    const { store } = renderWithIdx(<PanelToggles />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'files' } } });
    act(() => usePaneStore.getState().set('project:p1', openPane(EMPTY_LAYOUT, 'files', { cols: 3, rows: 2 })));
    const names = TOP_BAR.panelToggles.map((t) => PANEL_MENU.tabLabel[t]);
    expect(names).toEqual(['Details', 'Browser', 'Terminal', 'Changes', 'Files']);
    expect([...screen.getByTestId('panel-toggles').querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(names);
    const files = screen.getByRole('button', { name: 'Files' });
    expect(files).toHaveAttribute('aria-pressed', 'true');
    expect(files.className).toContain('aria-pressed:bg-overlay-selected');
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'true');
    // A click on a lit button closes that group only; the last one closes the panel.
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(store.getState().rightPanel.open).toBe(false);
    expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'false');
  });
  it('Details and a group are both lit when both are open (no "in front"), and the Details button closes only Details', () => {
    setWidth(1440);
    usePaneStore.setState({ byChat: {} });
    const { store } = renderWithIdx(<PanelToggles />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'diff' } } });
    act(() => usePaneStore.getState().set('project:p1', openPane(openPane(EMPTY_LAYOUT, 'info', { cols: 3, rows: 2 }), 'diff', { cols: 3, rows: 2 })));
    const details = screen.getByRole('button', { name: 'Details' });
    const changes = screen.getByRole('button', { name: 'Changes' });
    expect(details).toHaveAttribute('aria-pressed', 'true');
    expect(changes).toHaveAttribute('aria-pressed', 'true');
    expect(details.className).toContain('aria-pressed:bg-overlay-selected');
    expect(details).not.toHaveAttribute('data-front');
    fireEvent.click(details);
    expect(details).toHaveAttribute('aria-pressed', 'false');
    expect(changes).toHaveAttribute('aria-pressed', 'true');
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
  });
  it('design v4: icons at every width, the name is the accessible label (and the tooltip)', () => {
    setWidth(2560);
    renderWithIdx(<PanelToggles />);
    expect(screen.getByTestId('panel-toggles')).not.toHaveAttribute('data-labelled');
    expect(screen.getByRole('button', { name: 'Terminal' }).textContent).toBe('');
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
