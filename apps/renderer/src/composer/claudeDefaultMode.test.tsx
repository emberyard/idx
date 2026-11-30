import { MODE_MENU } from '#config';
import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { usePrefs } from '../theme/prefs';
import { ModePicker } from './Pickers';

const claude = (permissionMode: 'plan' | null) => ({ permissionMode, remoteControlAtStartup: false, showThinkingSummaries: true });

describe("ticket 63: the mode picker says when a new chat's mode comes from Claude Code settings", () => {
  it('no chat yet: the item and the chip tooltip carry "from Claude Code settings"', async () => {
    useClaudeDefaults.setState({ defaults: claude('plan') });
    const { user } = renderWithIdx(<ModePicker />, { state: { activeProjectId: null, draft: { model: null, mode: 'plan', profileId: null } } });
    const chip = screen.getByRole('button', { name: /^Mode:/ });
    expect(chip.getAttribute('aria-description')).toMatch(/\(from Claude Code settings\)$/);
    expect(chip).not.toHaveAttribute('title');
    await user.click(chip);
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.filter((i) => i.textContent?.includes(MODE_MENU.fromClaude) && !i.textContent?.includes('Claude Code'))).toHaveLength(1);
  });
  it('a started chat, or Always use Bypass, shows no hint', () => {
    useClaudeDefaults.setState({ defaults: claude('plan') });
    const { unmount } = renderWithIdx(<ModePicker />, { state: {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', permissionMode: 'plan' }) },
    } });
    expect(screen.getByRole('button', { name: /^Mode:/ }).getAttribute('aria-description')).not.toMatch(/Claude Code settings/);
    unmount();
    act(() => usePrefs.getState().update({ alwaysBypass: true }));
    renderWithIdx(<ModePicker />, { state: { activeProjectId: null, draft: { model: null, mode: 'bypass', profileId: null } } });
    expect(screen.getByRole('button', { name: /^Mode:/ }).getAttribute('aria-description')).not.toMatch(/Claude Code settings/);
  });
});
