import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { DRAWER_MAX, DrawerHost, drawerWidth } from '../src/Drawer';
import { NewChatScreen } from '../src/screens/NewChat';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 393, height: 852 }, insets: { top: 59, left: 0, right: 0, bottom: 34 } };
const conn = { call: jest.fn(async () => ({})), on: () => () => undefined } as unknown as Connection;
const app = () => (
  <SafeAreaProvider initialMetrics={frame}>
    <DrawerHost conn={conn}><NewChatScreen conn={conn} home autoFocus={false} /></DrawerHost>
  </SafeAreaProvider>
);

beforeEach(() => {
  useApp.setState({ conn: 'online', homeLoaded: true, homeAt: Date.now(), route: { name: 'inbox' }, history: [], drawerOpen: false, sessions: {}, attention: [], projects: [], profiles: [] });
});
afterEach(async () => { await cleanup(); });

describe('the chat list drawer', () => {
  it('is about 86% of the screen and never wider than 360', () => {
    expect(drawerWidth(393)).toBe(338);
    expect(drawerWidth(430)).toBe(360);
    expect(drawerWidth(1000)).toBe(DRAWER_MAX);
  });
  it('home is the New chat screen with the menu button; the drawer is closed', async () => {
    await render(app());
    expect(screen.getByTestId('drawer-open')).toBeTruthy();
    expect(screen.queryByTestId('bar-back')).toBeNull();
    expect(screen.queryByTestId('drawer')).toBeNull();
    expect(screen.getByTestId('drawer-edge')).toBeTruthy();
  });
  it('the menu button opens it; the dimmed screen closes it', async () => {
    await render(app());
    await fireEvent.press(screen.getByTestId('drawer-open'));
    expect(useApp.getState().drawerOpen).toBe(true);
    expect(screen.getByTestId('drawer')).toBeTruthy();
    expect(screen.getByTestId('new-chat')).toBeTruthy();
    expect(screen.getByTestId('drawer-settings')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('drawer-scrim', { includeHiddenElements: true }));
    expect(useApp.getState().drawerOpen).toBe(false);
  });
  it('choosing a row closes it and goes there', async () => {
    await render(app());
    await act(async () => { useApp.setState({ drawerOpen: true }); });
    await fireEvent.press(screen.getByTestId('drawer-usage'));
    expect(useApp.getState().drawerOpen).toBe(false);
    expect(useApp.getState().route).toEqual({ name: 'usage' });
  });
  it('a route change (a link landing in a chat) closes it', async () => {
    await render(app());
    await act(async () => { useApp.setState({ drawerOpen: true }); });
    await act(async () => { useApp.setState({ route: { name: 'chat', id: 'x' } }); });
    expect(useApp.getState().drawerOpen).toBe(false);
  });
  it('the swipe-from-the-edge strip exists only on home', async () => {
    await render(app());
    await act(async () => { useApp.setState({ route: { name: 'settings' } }); });
    expect(screen.queryByTestId('drawer-edge')).toBeNull();
  });
});
