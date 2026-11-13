import { describe, expect, it } from 'vitest';
import { PREVIEW_SCENES, previewHash } from './preview';

const REQUIRED = [
  'pair', 'inbox-empty', 'inbox-many', 'inbox-mixed', 'chat-streaming', 'chat-stopped', 'chat-error', 'steps',
  'approve-low', 'approve-medium', 'approve-high', 'question', 'sheet', 'settings', 'alerts', 'usage',
  'offline', 'asleep', 'update',
];

describe('preview scenes', () => {
  it('names every screen the sweep captures', () => {
    for (const name of REQUIRED) expect(PREVIEW_SCENES).toContain(name);
  });

  it('opens each scene on a hash the app already routes', () => {
    expect(previewHash('pair')).toBe('#/');
    expect(previewHash('inbox-empty')).toBe('#/');
    expect(previewHash('settings')).toBe('#/settings');
    expect(previewHash('alerts-on')).toBe('#/alerts');
    expect(previewHash('usage')).toBe('#/usage');
    expect(previewHash('sheet')).toBe('#/new-chat');
    expect(previewHash('chat-streaming')).toBe('#/c/ship');
    expect(previewHash('changes')).toBe('#/c/ship/changes/sum');
    expect(previewHash('project')).toBe('#/p/p1');
    expect(previewHash('new-project')).toBe('#/new-project');
    expect(previewHash('update')).toBe('#/');
  });
});
