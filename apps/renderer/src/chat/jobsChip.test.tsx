import { screen, waitFor } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { tipOf } from '../test/tooltip';
import { JobsChip } from './JobsChip';

/* ticket 1796: the jobs chip in the chat header. */
const T = Date.now() - 60_000;
const msg = (id: string, role: Message['role'], parts: unknown[], ts: number): Message => makeMessage({ id, sessionId: 's1', role, parts: parts as never, ts });
const job = (n: number) => msg(`task:j${n}`, 'system', [{ type: 'task', taskId: `j${n}`, taskType: 'local_bash', description: `sleep ${n}`, status: 'running', background: true, startedAt: T }], T + 2000 + n);
const state = (n: number) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, windowProjectIds: ['p1'], connection: 'open' as const,
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/work/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', providerSessionId: 'prov', profileId: 'acc1' }) },
  profiles: [makeProfile({ id: 'acc1', label: 'Main', provider: 'claude' })],
  messages: { s1: [msg('u1', 'user', [textPart('go')], T), msg('a1', 'assistant', [{ type: 'text', text: 'ok' }], T + 1000), ...Array.from({ length: n }, (_, i) => job(i + 1))] },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
});
const render = (n: number, compact = false) => renderWithIdx(<JobsChip sessionId="s1" compact={compact} />, { client: createFakeHost({}), state: state(n) as never });

describe('jobs chip (ticket 1796)', () => {
  it('shows the running count', async () => {
    render(10);
    const chip = await screen.findByTestId('jobs-chip');
    expect(chip.querySelector('[data-jobs-count]')?.textContent).toBe('10 background tasks');
  });
  it('is hidden at 0', async () => {
    render(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('jobs-chip')).toBeNull();
  });
  it('narrow: icon and number only', async () => {
    render(4, true);
    expect((await screen.findByTestId('jobs-chip')).querySelector('[data-jobs-count]')?.textContent).toBe('4');
  });
  it('the hover names the first three and counts the rest; it is never amber or red', async () => {
    render(5);
    const chip = await screen.findByTestId('jobs-chip');
    const hover = chip.getAttribute('aria-label') ?? '';
    expect(hover).toMatch(/5 background tasks running/);
    expect(hover).toMatch(/and 2 more/);
    expect(chip.className).not.toMatch(/attn|danger|amber|red/);
  });
  it('a click opens Details at the Work list', async () => {
    const { store } = render(2);
    fireEvent.click(await screen.findByTestId('jobs-chip'));
    await waitFor(() => expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'info' }));
  });
  it('the composer draws no card for jobs alone', async () => {
    const { StatusLine } = await import('../composer/StatusLine');
    renderWithIdx(<StatusLine sessionId="s1" />, { client: createFakeHost({}), state: state(10) as never });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('status-line')).toBeNull();
  });
});
