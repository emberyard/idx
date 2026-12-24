import { act, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPROVALS } from '#config';
import { PermissionCard } from '../chat/PermissionCard';
import { saveTyped, typedId } from '../store/typedDrafts';
import { makePermission } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

/** ticket 1971: a note box that came back holds words but not the keyboard, so no key may answer the card. */
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

const cards = {
  question: { tool: 'AskUserQuestion', input: { questions: [{ question: 'Which database?', header: 'db', multiSelect: false, options: [{ label: 'SQLite' }, { label: 'Postgres' }] }] } },
  plan: { tool: 'ExitPlanMode', input: { plan: 'Step one' } },
  tool: { tool: 'Bash', input: { command: 'pnpm build' } },
};

describe('a restored note box', () => {
  for (const [name, request] of Object.entries(cards)) {
    it(`${name}: Enter and digits do not answer; Enter goes to the box`, () => {
      const perm = makePermission({ id: `box-${name}`, sessionId: 's1', ...request });
      saveTyped(typedId.why(perm.id), 'half a sentence');
      const { client } = renderWithIdx(<PermissionCard permission={perm} active />);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + APPROVALS.armMs + 1);
      const box = document.querySelector('textarea')!;
      expect(document.activeElement).not.toBe(box);
      act(() => { for (const key of ['1', '2', '3', '4', ' ']) fireEvent.keyDown(document.body, { key }); });
      act(() => { fireEvent.keyDown(document.body, { key: 'Enter' }); });
      expect(client.calls.filter((c) => c.method === 'session.answerPermission')).toEqual([]);
      expect(document.activeElement).toBe(box);
      expect(box.value).toBe('half a sentence');
    });
  }
});
