import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { APPROVALS, PROVENANCE } from '#config';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ApprovalRow } from './ApprovalRow';
import { TurnAuthor } from './TurnAuthor';

const long = `${'echo hello '.repeat(12)}\nsecond line`;
const part = (command: string) => ({ type: 'notice' as const, kind: 'info' as const, title: APPROVALS.copy.bypassAllowed, approval: { command, level: 'caution' as const, reason: 'Runs code', ruleId: 'bash.exec' } });

describe('ticket 824 approval row', () => {
  it('says who, how risky, why and what, without opening; opens to the whole command and the rule', async () => {
    const { container, user } = renderWithIdx(<ApprovalRow part={part(long)} id="n1" />);
    expect(screen.getByText(APPROVALS.copy.bypassAllowed)).toBeInTheDocument();
    expect(container.querySelector('[data-approval-level]')?.textContent).toBe(APPROVALS.copy.levelWords.caution);
    expect(container.querySelector('[data-approval-reason]')?.textContent).toContain('Runs code');
    expect(container.querySelector('[data-approval-command]')?.textContent).toContain('echo hello');
    expect(container.querySelector('[data-approval-full]')).toBeNull();
    await user.click(screen.getByRole('button'));
    expect(container.querySelector('[data-approval-full]')?.textContent).toBe(long);
    expect(screen.getByText(new RegExp(APPROVALS.copy.ruleLabel('bash.exec')))).toBeInTheDocument();
  });
  it('a short command shows whole and has nothing to open', () => {
    const { container } = renderWithIdx(<ApprovalRow part={part('ls')} id="n2" />);
    expect(container.querySelector('[data-approval-command]')?.textContent).toBe('ls');
    expect(screen.getByRole('button')).toBeDisabled();
  });
});

describe('ticket 823 turn author', () => {
  it('a turn that went on by itself is one quiet label (the header already names the CLI)', () => {
    const state = { state: { sessions: { s1: makeSession({ id: 's1', kind: 'grok' }) } } };
    const { container } = renderWithIdx(<TurnAuthor sessionId="s1" lead={{ self: true }} />, state);
    expect(container.querySelector('[data-cli-mark]')).toBeNull();
    expect(container.querySelector('[data-turn-author]')?.className).toContain('text-subtle-foreground');
    expect(container.querySelector('[data-turn-self]')?.textContent).toContain(PROVENANCE.copy.onItsOwn);
  });
});
