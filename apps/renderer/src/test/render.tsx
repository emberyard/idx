import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { IdxProvider } from '../store/context';
import { createIdxStore, type IdxState, type IdxStore } from '../store/store';
import { createFakeHost, type FakeHost } from './fakeHost';

export function renderWithIdx(ui: ReactElement, opts: { client?: FakeHost; store?: IdxStore; state?: Partial<IdxState> } = {}) {
  const client = opts.client ?? createFakeHost();
  const store = opts.store ?? createIdxStore('w1', opts.state);
  const user = userEvent.setup();
  const utils = render(<IdxProvider store={store} client={client}>{ui}</IdxProvider>);
  return { ...utils, client, store, user };
}
