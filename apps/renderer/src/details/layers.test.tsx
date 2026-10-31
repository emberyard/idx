import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CONTEXT_INTEL, DAY_MS } from '#config';
import { methods, type ContextLayers } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { LayersView } from './LayersView';

const P = '11111111-1111-4111-8111-111111111111';
const NOW = Date.UTC(2026, 10, 1);

const view: ContextLayers = {
  projectId: P,
  confluence: 'not-connected',
  jira: CONTEXT_INTEL.copy.jira,
  rows: [
    { id: 'git:0', source: 'git', claim: 'IDX-9: the work shipped', at: NOW - DAY_MS, ageMs: DAY_MS, stale: false, ticket: 'IDX-9', path: null, conflict: true, newest: true },
    { id: 'memory:0', source: 'memory', claim: 'Ticket IDX-9 stays open', at: NOW - 2 * DAY_MS, ageMs: 2 * DAY_MS, stale: false, ticket: 'IDX-9', path: null, conflict: true, newest: false },
    { id: 'memory:1', source: 'memory', claim: 'Pull request https://github.com/acme/app/pull/3', at: NOW - DAY_MS, ageMs: DAY_MS, stale: false, ticket: null, path: null, conflict: false, newest: false },
  ],
};

describe('Details Layers', () => {
  it('shows the newer date, one conflict and Confluence not connected', async () => {
    const client = createFakeHost({
      'context.layers': (p) => methods['context.layers'].result.parse({ ...view, projectId: methods['context.layers'].params.parse(p).projectId }),
    });
    renderWithIdx(<LayersView projectId={P} sessionId="s1" />, { client });
    await screen.findByText('IDX-9: the work shipped');
    const newest = document.querySelector('[data-newest]') as HTMLElement;
    expect(newest.textContent).toContain(CONTEXT_INTEL.copy.date(NOW - DAY_MS));
    expect(newest.textContent).toContain(CONTEXT_INTEL.copy.newest);
    expect(document.querySelectorAll('[data-conflict]').length).toBe(2);
    expect(screen.getByTestId('context-layers-confluence').textContent).toContain(CONTEXT_INTEL.copy.notConnected);
    expect(screen.getByTestId('context-layers-jira').textContent).toBe(CONTEXT_INTEL.copy.jira);
  });
});
