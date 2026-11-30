import { describe, expect, it } from 'vitest';
import { hasChatPanel, shownView } from './chatSurface';

describe('chat surface', () => {
  it('only a chat or the tile grid has a panel; Settings follows the page under it', () => {
    for (const v of ['activity', 'home', 'projects', 'chats', 'archive', 'memory', 'outputs', 'scheduled'] as const) expect(hasChatPanel(v)).toBe(false);
    expect(hasChatPanel('chat')).toBe(true);
    expect(hasChatPanel(shownView('settings', 'activity'))).toBe(false);
    expect(hasChatPanel(shownView('settings', null))).toBe(true);
  });
});
