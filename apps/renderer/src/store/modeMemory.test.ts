import { describe, expect, it } from 'vitest';
import { useClaudeDefaults } from './claudeDefaults';
import { agentOf, modeForProject, modeKey, pickMode, rememberMode, resolveMode, setProjectTrust } from './modes';
import { usePrefs } from '../theme/prefs';

const claude = (permissionMode: 'plan' | null) => ({ permissionMode, remoteControlAtStartup: false, showThinkingSummaries: true });

describe('ticket 330: new chats start in the mode last used', () => {
  it('remembers per project and per agent: Gemini never overwrites Claude', () => {
    rememberMode('p1', 'accept-edits', 'claude');
    rememberMode('p1', 'plan', 'gemini');
    expect(modeForProject('p1', 'claude')).toBe('accept-edits');
    expect(modeForProject('p1', 'gemini')).toBe('plan');
    expect(usePrefs.getState().modeByProject).toEqual({ p1: 'accept-edits', [modeKey('p1', 'gemini')]: 'plan' });
    expect(usePrefs.getState()).toMatchObject({ lastMode: 'accept-edits', lastGeminiMode: 'plan' });
    expect(agentOf('gemini')).toBe('gemini');
    expect(agentOf(undefined)).toBe('claude');
    expect(agentOf('cursor')).toBe('cursor'); // IDX-471: Cursor has its own bucket (it offers Gemini's modes but not its memory)
  });
  it('order: own Trust, Always use Bypass, the mode last used anywhere, the project memory, Claude Code settings, the Settings default', () => {
    usePrefs.getState().update({ defaultMode: 'ask' });
    expect(resolveMode('p1')).toEqual({ mode: 'ask', source: 'default' });
    rememberMode('p9', 'plan');
    expect(resolveMode('p1')).toEqual({ mode: 'plan', source: 'last' });
    useClaudeDefaults.setState({ defaults: claude('plan') });
    usePrefs.getState().update({ lastMode: 'accept-edits' });
    expect(resolveMode('p1')).toEqual({ mode: 'accept-edits', source: 'last' });
    usePrefs.getState().update({ lastMode: null });
    expect(resolveMode('p1')).toEqual({ mode: 'plan', source: 'claude-settings' });
    usePrefs.getState().update({ modeByProject: { p1: 'auto' } });
    expect(resolveMode('p1')).toEqual({ mode: 'auto', source: 'project' });
    setProjectTrust('p1', 'careful');
    expect(resolveMode('p1').source).toBe('trust');
    usePrefs.getState().update({ alwaysBypass: true });
    expect(resolveMode('p2')).toEqual({ mode: 'bypass', source: 'always-bypass' });
  });
  it('ticket 1720: a Bypass used in p1 does not auto-apply to an unconfirmed p2 (or no project), but does to a confirmed one', () => {
    usePrefs.getState().update({ defaultMode: 'ask', bypassConfirmed: { p1: true } });
    rememberMode('p1', 'bypass');
    expect(modeForProject('p1')).toBe('bypass');
    expect(resolveMode('p2')).toEqual({ mode: 'ask', source: 'default' });
    expect(resolveMode(null)).toEqual({ mode: 'ask', source: 'default' });
    usePrefs.getState().update({ bypassConfirmed: { p1: true, p2: true } });
    expect(resolveMode('p2')).toEqual({ mode: 'bypass', source: 'last' });
  });
  it('the opt-out: off reads and writes no memory, new chats start in the Default permission mode', () => {
    usePrefs.getState().update({ defaultMode: 'ask' });
    rememberMode('p1', 'plan');
    usePrefs.getState().update({ rememberModeChoice: false });
    expect(resolveMode('p1')).toEqual({ mode: 'ask', source: 'default' });
    pickMode('p1', 'accept-edits');
    expect(usePrefs.getState().modeByProject).toEqual({ p1: 'plan' });
    useClaudeDefaults.setState({ defaults: claude('plan') });
    expect(resolveMode('p1')).toEqual({ mode: 'plan', source: 'claude-settings' });
    usePrefs.getState().update({ rememberModeChoice: true });
    expect(resolveMode('p1')).toEqual({ mode: 'plan', source: 'last' });
  });
  it('a stored older prefs record (no Gemini memory yet) loads', async () => {
    const { sanitizePrefs } = await import('../theme/prefs');
    expect(sanitizePrefs({ lastMode: 'bypass' })).toMatchObject({ lastMode: 'bypass', lastGeminiMode: null });
    expect(sanitizePrefs({ lastGeminiMode: 'nonsense' }).lastGeminiMode).toBeNull();
  });
});
