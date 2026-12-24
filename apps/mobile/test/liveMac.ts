/** The app's one sender talks to the connection the app holds (App.tsx sets it). A test that sends hands it its fake Mac here; it is in reach while the app says online. */
import type { Connection } from '@idx/phone-core';
import { setLiveConnection } from '../src/live';
import { openPhoneStore } from '../src/phoneStore';
import { closeSender, kickSender, openSender, sendQueue } from '../src/sender';
import { useApp } from '../src/store';

export function liveMac(conn: Connection): Connection {
  Object.defineProperty(conn, 'state', { get: () => useApp.getState().conn, configurable: true });
  // The app opens the paired Mac's folder with the connection; what is typed offline is written there.
  openPhoneStore('https://test-mac');
  openSender();
  setLiveConnection(conn as never);
  return conn;
}
/** Connected again, as App.tsx does it. */
export const macBack = (): void => { useApp.setState({ conn: 'online' }); kickSender(); };
/** Every bubble of this phone is gone (sent ones as their rows arrive, the rest removed). */
export function forgetSent(): void {
  for (const m of sendQueue.items()) { sendQueue.shown(m.clientId); sendQueue.remove(m.clientId); }
}
/** Nothing waits for the next case. */
export function dropMac(): void {
  forgetSent();
  closeSender();
  setLiveConnection(null);
}
