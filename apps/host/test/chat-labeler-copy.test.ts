import { describe, expect, it } from 'vitest';
import type { Message, Session } from '@idx/protocol/schemas';
import { ChatLabeler } from '../src/sessions/chat-labeler.js';

/** A changed file lives in the chat's copy. Labels still name the project's branch, and the area is the copy's folder. */
describe('IDX-625 labels follow the chat copy', () => {
  it('does not treat /private/tmp as the area when the copy is a root', async () => {
    const session = { id: 's', title: 'Tidy', titleSource: 'auto-local', kind: 'claude', labels: undefined } as unknown as Session;
    let saved: { labels?: { areas?: string[]; branch?: string } } = {};
    const messages: Message[] = [{
      id: 'm', sessionId: 's', role: 'system', ts: 1,
      parts: [{ type: 'files_changed', files: [{ path: '/private/tmp/copy/apps/host/a.ts', add: 1, del: 0 }] }],
    }];
    const labeler = new ChatLabeler({
      getSession: () => session,
      messages: () => messages,
      folder: () => '/private/tmp/proj',
      workspace: () => '/private/tmp/copy',
      save: (_id, patch) => { saved = patch; },
      branch: async () => 'feat/IDX-123-sidebar',
      log: () => {},
    });
    await labeler.refresh('s');
    expect(saved.labels?.areas).toEqual(['apps/host']);
    expect(saved.labels?.branch).toBe('feat/IDX-123-sidebar');
  });
});
