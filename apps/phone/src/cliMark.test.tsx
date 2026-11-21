import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CLI_MARK } from '@idx/protocol/config';
import type { Profile, Session } from '@idx/protocol/schemas';
import { CliMark, agentOf } from './parts/ui';
import { usePhone } from './store';

const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1,
  pinned: false, archived: false, ...over,
} as Session);
const profiles = [
  { id: 'personal', label: 'Personal', provider: 'claude', env: {} },
  { id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default', env: {} },
  { id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default', env: {} },
] as unknown as Profile[];

describe('phone CLI mark (IDX-712)', () => {
  afterEach(() => usePhone.setState({ profiles: [] }));
  it('the same CLI as the desktop: an Antigravity account is Antigravity, a Gemini one Gemini, a shell none', () => {
    expect(agentOf(session({ kind: 'gemini', profileId: 'agy' }), profiles)).toBe('antigravity');
    expect(agentOf(session({ kind: 'gemini', profileId: 'gem' }), profiles)).toBe('gemini');
    expect(agentOf(session({ kind: 'grok', profileId: 'x' }), profiles)).toBe('grok');
    expect(agentOf(session({ kind: 'shell' }), profiles)).toBeNull();
  });
  it('the company mark, named in words for VoiceOver', () => {
    usePhone.setState({ profiles });
    render(<CliMark session={session({ kind: 'gemini', profileId: 'agy' })} />);
    const mark = screen.getByRole('img', { name: `Runs on ${CLI_MARK.products.antigravity}` });
    expect(mark.querySelector('[data-brand-icon]')).toHaveAttribute('data-brand-icon', 'antigravity');
  });
  it('an added agent shows its letters, not a company mark', () => {
    usePhone.setState({ profiles });
    render(<CliMark session={session({ kind: 'acp' })} />);
    const mark = screen.getByRole('img', { name: `Runs on ${CLI_MARK.products.acp}` });
    expect(mark).toHaveTextContent(CLI_MARK.marks.acp);
    expect(mark.querySelector('[data-brand-icon]')).toBeNull();
  });
});
