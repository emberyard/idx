import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { bypassVerdict } from '@idx/protocol/bypass-policy';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { makePermission, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ApprovalCard } from './ApprovalCard';

/**
 * IDX-1404: the card the owner saw on 24 Nov 2026 in Run without asking, for ONE read-only `sqlite3 -readonly` query:
 * title "Run a command and 4 more steps", an orange reason line that was mostly the raw command, the command cut into "| awk",
 * "| tr -s ' '", "| head -8" rows. After: the title names the action, the reason is one sentence, the command is one whole block.
 */
const COMMAND = `DB="$HOME/Library/Application Support/IDX-nightly/idx.db"; ls -la "$HOME/Library/Application Support/IDX-nightly/" | head -20
echo "--- jobs"
sqlite3 -readonly "$DB" "select id, status from background_jobs order by started_at desc limit 8" | awk -F'|' '{print $1, $2}' | tr -s ' ' | head -8
echo "--- done"`;
const v = bypassVerdict('Bash', { command: COMMAND }, { cwd: '/Users/x/proj', home: '/Users/x' });
const perm = makePermission({
  id: 'owner', sessionId: 's1', tool: 'Bash', input: { command: COMMAND, description: 'Check the background jobs table' },
  risk: { level: 'serious', reason: v.reason }, held: { reason: v.reason, label: 'IDX data', key: v.key! },
});
const state = { state: { sessions: { s1: makeSession({ id: 's1', title: 'Project overview questions', permissionMode: 'bypass' }) } } };

describe('IDX-1404 the owner’s held sqlite card', () => {
  it('names the action, gives one plain reason, and shows the command whole with its own line breaks', () => {
    const { container } = renderWithIdx(<ApprovalCard permission={perm} variant="full" active />, state);
    const card = screen.getByTestId('approval-card');
    expect(within(card).getByRole('heading').textContent).toBe('Read a database');
    const held = container.querySelector('[data-bypass-held]')!;
    expect(held.textContent).toMatch(/Reads IDX's own database, which also stores your saved keys$/);
    expect(held.textContent).not.toContain('sqlite3');
    expect(held.textContent).not.toContain('DB=');
    // One block, never step rows: no "| awk" fragment anywhere on its own.
    expect(container.querySelectorAll('[data-step]')).toHaveLength(0);
    const code = screen.getByTestId('approval-command-text');
    expect(code.textContent).toBe(COMMAND);
    expect(code.className).toContain('whitespace-pre-wrap');
    // Four lines: folded to the first three with Show the whole command; it opens and closes.
    const more = screen.getByTestId('approval-show-command');
    expect(more.textContent).toBe(APPROVAL_CARD.copy.showCommand);
    fireEvent.click(more);
    expect(more.textContent).toBe(APPROVAL_CARD.copy.showLess);
    expect(code.className).not.toContain('line-clamp');
  });
  it('a short command still shows as one line with Copy', () => {
    const p = makePermission({ id: 'short', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test | tail -5' } });
    renderWithIdx(<ApprovalCard permission={p} variant="full" active />, state);
    expect(screen.getByTestId('approval-command-text').textContent).toBe('pnpm test | tail -5');
    expect(screen.queryByTestId('approval-show-command')).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('Run tests');
  });
});
