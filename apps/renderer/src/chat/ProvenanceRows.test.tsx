import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { APPROVALS, PROVENANCE } from '#config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ApprovalRow } from './ApprovalRow';
import { TurnAuthor } from './TurnAuthor';

const long = `${'echo hello '.repeat(12)}\nsecond line`;
const part = (command: string) => ({ type: 'notice' as const, kind: 'info' as const, title: APPROVALS.copy.bypassAllowed, approval: { command, level: 'caution' as const, reason: 'Runs code', ruleId: 'bash.exec' } });
/** IDX-1421: the row a request leaves after it ran in Run without asking (no card ever waited). The host stores it as serious. */
const ranPart = { type: 'notice' as const, kind: 'info' as const, tone: 'warning' as const, title: BYPASS_HELD.copy.ranTitle(BYPASS_HELD.categories['app-data'].label),
  bypassRan: { kinds: ['app-data'] }, approval: { command: 'sqlite3 -readonly "$DB" "select 1"', level: 'serious' as const, reason: 'Reads IDX\'s own database', ruleId: 'app-data' } };

describe('ticket 824 approval row', () => {
  it('says who, why and what, without opening; opens to the whole command and the rule', async () => {
    const { container, user } = renderWithIdx(<ApprovalRow part={part(long)} id="n1" />);
    expect(screen.getByText(APPROVALS.copy.bypassAllowed)).toBeInTheDocument();
    // IDX-1421: nothing waited, so no risk word.
    expect(container.querySelector('[data-approval-level]')).toBeNull();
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

describe('IDX-1421 a request that ran in Run without asking', () => {
  it('is a plain step line with ONE quiet safety note: no risk word, no red shield, the reason stays (IDX-1599)', () => {
    const { container } = renderWithIdx(<ApprovalRow part={ranPart} id="n3" />);
    const row = container.querySelector('[data-approval-row]')!;
    // The title is the plain step name, never "Ran in Run without asking: ..."; the note is its own quiet line.
    expect(row.querySelector('[data-step-label]')).toHaveTextContent('Ran a command');
    expect(row.querySelector('[data-step-label]')!.textContent).not.toContain('Ran in Run without asking');
    expect(row.querySelector('[data-safety-note]')?.textContent).toBe(`Run without asking \u00b7 ${BYPASS_HELD.categories['app-data'].label} \u00b7 Reads IDX's own database`);
    expect(row.textContent).not.toContain(APPROVALS.copy.levelWords.serious);
    expect(container.querySelector('[data-approval-level]')).toBeNull();
    expect(container.querySelector('[data-approval-reason]')?.textContent).toContain('Reads IDX');
    expect(row.querySelector('.text-error-foreground, .text-danger, .text-danger-text')).toBeNull();
    expect(row.querySelector('.font-medium')).toBeNull();
    // The command is on its step row, not repeated here.
    expect(row.querySelector('[data-approval-full]')).toBeNull();
  });
  it('a row after a card the person answered keeps its risk word', () => {
    const answered = { type: 'notice' as const, kind: 'info' as const, title: 'Allowed by you', approval: { command: 'rm -rf build', level: 'serious' as const, reason: 'Deletes files' } };
    const { container } = renderWithIdx(<ApprovalRow part={answered} id="n4" />);
    expect(container.querySelector('[data-approval-level]')?.textContent).toBe(APPROVALS.copy.levelWords.serious);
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
