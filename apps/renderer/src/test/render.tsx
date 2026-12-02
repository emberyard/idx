import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactElement, Suspense, lazy } from 'react';
import { IdxProvider, useIdx } from '../store/context';
import { createIdxStore, type IdxState, type IdxStore } from '../store/store';
import { createFakeHost, type FakeHost } from './fakeHost';

const loadPalette = () => import('../palette/CommandPalette').then((m) => ({ default: m.CommandPalette }));
void loadPalette(); // started at once so the first All actions... in a test finds it ready
const LazyPalette = lazy(loadPalette);
/**
 * ticket 1600: "All actions..." of a chat menu opens the command palette on that chat's actions. A test that renders only a header or a sidebar still
 * gets that palette (it mounts when it is asked for in the chat scope and not before), so it can pick a row there.
 */
function ChatActionsPalette() {
  const on = useIdx((s) => s.paletteOpen && s.paletteScope === 'chat');
  return on ? <Suspense fallback={null}><LazyPalette /></Suspense> : null;
}

export function renderWithIdx(ui: ReactElement, opts: { client?: FakeHost; store?: IdxStore; state?: Partial<IdxState> } = {}) {
  const client = opts.client ?? createFakeHost();
  const store = opts.store ?? createIdxStore('w1', opts.state);
  const user = userEvent.setup();
  const utils = render(<IdxProvider store={store} client={client}>{ui}<ChatActionsPalette /></IdxProvider>);
  return { ...utils, client, store, user };
}
