import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { makePermission, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { PermissionCard } from './PermissionCard';
import { BypassOfferRow } from './BypassOfferRow';
import { BypassKinds } from '../settings/BypassKinds';
import { EmailRows } from '../settings/EmailRows';
const BypassHeldList = () => <><BypassKinds /><EmailRows /></>;

/** IDX-739: what the person sees of the Bypass held list. */
describe('IDX-739 Run without asking held list in the window', () => {
  const state = { state: { sessions: { s1: makeSession({ id: 's1', kind: 'grok', permissionMode: 'bypass' }) } } };
  it('a held card says "Held in Run without asking: <reason>" instead of the generic Run without asking note', () => {
    const p = makePermission({ id: 'h1', sessionId: 's1', tool: 'Bash', input: { command: 'npm publish' }, held: { reason: 'npm publish: publishes a package', label: 'Publish or deploy: npm publish', key: 'publish:npm publish' } });
    const { container } = renderWithIdx(<PermissionCard permission={p} active />, state);
    expect(screen.getByText('Held in Run without asking: npm publish: publishes a package')).toBeInTheDocument();
    expect(container.querySelector('[data-bypass-note]')).toBeNull();
  });

  it('ticket 753: the held line is pinned first, with its reason; the whole command stays one block under it (IDX-1404)', () => {
    const reason = 'Stops processes chosen by a pattern, not by id';
    const command = ['ls', 'cat README', 'ps', 'git status', 'pwd', 'echo a', 'python3 run.py', 'kill $(pgrep -f vite)'].join('; ');
    const p = makePermission({ id: 'h2', sessionId: 's1', tool: 'Bash', input: { command }, held: { reason, label: 'x', key: 'system:kill by name' } });
    const { container } = renderWithIdx(<PermissionCard permission={p} active />, state);
    const steps = [...container.querySelectorAll('[data-step]')];
    expect(steps[0]?.getAttribute('data-held')).toBe('');
    expect(steps[0]?.textContent).toContain('kill $(pgrep -f vite)');
    expect(steps[0]?.querySelector('[data-held-reason]')?.textContent).toBe(reason);
    expect(steps).toHaveLength(1);
    expect(container.querySelector('[data-testid="approval-command-text"]')?.textContent).toBe(command);
    // ticket 1259: the held step names the card (the held line under it says why).
    expect(screen.getByRole('heading').textContent).toMatch(/^Stop a process/);
  });

  it('the offer row asks once, sends the answer, and shows the choice after', async () => {
    const part = { type: 'notice' as const, kind: 'info' as const, title: 't', bypassOffer: { projectId: 'p1', key: 'publish:vercel deploy', label: 'Publish or deploy: vercel deploy', project: 'site' } };
    const { user, client } = renderWithIdx(<BypassOfferRow part={part} sessionId="s1" messageId="m1" />);
    expect(screen.getByText(BYPASS_HELD.copy.offer('Publish or deploy: vercel deploy', 'site'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: BYPASS_HELD.copy.offerYes }));
    expect(client.calls.filter((c) => c.method === 'approvals.bypassOffer').map((c) => c.params)).toEqual([{ sessionId: 's1', messageId: 'm1', accept: true }]);
    renderWithIdx(<BypassOfferRow part={{ ...part, bypassOffer: { ...part.bypassOffer, answer: 'yes' } }} sessionId="s1" messageId="m1" />);
    expect(screen.getByText(BYPASS_HELD.copy.offerDoneYes('Publish or deploy: vercel deploy'))).toBeInTheDocument();
  });

  it('Settings lists every kind a row can switch, and lists learned kinds with Ask again', async () => {
    const host = createFakeHost({ 'settings.get': () => ({ approvalBypassAllowed: { p1: ['publish:vercel deploy'] } }), 'settings.set': () => ({}) } as never);
    const { user, client } = renderWithIdx(<BypassHeldList />, { client: host, state: { projects: { p1: { id: 'p1', name: 'site' } as never } } });
    for (const k of BYPASS_HELD.rowOrder) expect(await screen.findByText(BYPASS_HELD.categories[k].label)).toBeInTheDocument();
    expect(await screen.findByText('Publish or deploy: vercel deploy')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: BYPASS_HELD.copy.remove }));
    expect(client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toEqual([{ approvalBypassAllowed: {} }]);
  });
});
