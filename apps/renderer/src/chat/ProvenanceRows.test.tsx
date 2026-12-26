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
  it('is ONE neutral line "Ran: <command>" with no held-list label (1651); the reason and the undo advice only when it is opened (IDX-1643)', async () => {
    const withUndo = { ...ranPart, bypassRan: { kinds: ['app-data'], undo: 'Restore the file from a backup.' } };
    const { container, user } = renderWithIdx(<ApprovalRow part={withUndo} id="n3" />);
    const row = container.querySelector('[data-approval-row]')!;
    expect(row.querySelector('[data-step-label]')?.textContent).toBe('Ran: sqlite3');
    expect(row.textContent).not.toContain(BYPASS_HELD.categories['app-data'].label);
    // Closed: nothing but that line. No reason, no undo, no risk word, no warning colour or icon.
    expect(row.querySelector('[data-safety-note]')).toBeNull();
    expect(row.querySelector('[data-bypass-undo]')).toBeNull();
    expect(row.textContent).not.toContain(APPROVALS.copy.levelWords.serious);
    expect(container.querySelector('[data-approval-level]')).toBeNull();
    expect(row.querySelector('svg.text-warning, svg.text-danger, .text-error-foreground, .text-danger, .text-danger-text, .text-warning-text, .text-warning-foreground, [class*="amber"], [class*="red-"]')).toBeNull();
    expect(row.querySelector('.font-medium')).toBeNull();
    expect(row.querySelector('[data-approval-full]')).toBeNull();
    await user.click(screen.getByRole('button'));
    expect(row.querySelector('[data-safety-note]')?.textContent).toBe(`Run without asking \u00b7 possible match: ${BYPASS_HELD.categories['app-data'].label} \u00b7 Reads IDX's own database`);
    expect(row.querySelector('[data-bypass-undo]')?.textContent).toBe(`${BYPASS_HELD.copy.undoLabel}: Restore the file from a backup.`);
  });
  it('IDX-1856: the note is closed under Expand all and is on hover; a row never turns into a wall of notes', async () => {
    const { foldIdsOf } = await import('./detailLevel');
    const item = { kind: 'notice' as const, id: 'n9', part: { ...ranPart, detail: 'sqlite3 -readonly "$DB" "select 1"' } };
    expect(foldIdsOf([item])).toEqual([]);
    const { container, user } = renderWithIdx(<ApprovalRow part={ranPart} id="n9" />);
    const row = container.querySelector('[data-approval-row]')!;
    expect(row.querySelector('[data-safety-note]')).toBeNull();
    await user.hover(screen.getByRole('button'));
    expect((await screen.findByRole('tooltip')).textContent).toContain('possible match');
  });
  it('ticket 1651: a plain `cat` that ran never carries "Send a secret off this Mac" on its line', () => {
    const secret = { ...ranPart, bypassRan: { kinds: ['secret'], undo: '' } };
    const { container } = renderWithIdx(<ApprovalRow part={{ ...secret, approval: { ...secret.approval, command: 'cat notes.txt' } }} id="n5" />);
    expect(container.querySelector('[data-step-label]')?.textContent).toBe('Ran: cat notes.txt');
    expect(container.textContent).not.toContain('Send a secret');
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
