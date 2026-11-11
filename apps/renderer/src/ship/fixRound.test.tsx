import { REVIEW } from '@idx/protocol/config-review';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FixRequestText, isFixRequest } from './FixRequest';

const TEXT = REVIEW.copy.failureReport({ number: 894, title: 'IDX-12 Add helper', branch: 'feat/IDX-12-x', sha: 'f88602e', total: 2, failed: [{ name: 'build / typecheck', state: 'failure', link: 'https://example.test/runs/1' }] });

describe('IDX-1183 ship and review wording', () => {
  it('the failed-checks message is recognised and shown as one line with the text behind it', () => {
    expect(isFixRequest(TEXT)).toBe(true);
    expect(isFixRequest('Please fix the pull request checks')).toBe(false);
    render(<FixRequestText text={TEXT} />);
    const d = screen.getByTestId('fix-request') as HTMLDetailsElement;
    expect(d.open).toBe(false);
    expect(d.querySelector('summary')?.textContent).toMatch(/Fix request sent\s*· #894, 1 of 2 checks/);
  });

  it('the third send says both numbers: tries so far and the one being asked about', () => {
    expect(REVIEW.copy.thirdSend(2)).toBe('The agent has already tried 2 times on this PR. This would be try 3. Send again?');
    expect(REVIEW.copy.fixSent('now', 3)).toBe('Fix sent just now · try 3 · waiting for the agent');
    expect(REVIEW.copy.fixSent('2m')).toBe('Fix sent 2m ago · waiting for the agent');
  });

  it('the header stops repeating the pull request: the label chips are not given the PR the link chip already shows', () => {
    const mods = import.meta.glob('../chat/SessionHeader.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const src = Object.values(mods)[0]!;
    expect(/<LabelChips[^>]*\bpr=/.test(src)).toBe(false);
  });
});
