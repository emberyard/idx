import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { setCalmForTest } from '../store/calmScreen';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { Composer } from './Composer';

/** ticket 1877: the small message box. */
const box = (mode: 'default' | 'bypass' | 'plan') => {
  const session = makeSession({ id: 's1', projectId: 'p1', status: 'idle', permissionMode: mode });
  return renderWithIdx(<Composer />, {
    state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, profiles: [makeProfile({ id: 'personal' })], sessions: { s1: session }, activeSessionByProject: { p1: 's1' },
      messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] }, messagesLoad: { s1: { status: 'ready', error: null } },
    },
  });
};
const modeChip = () => document.querySelector('[data-picker="mode"]');

describe('the message box with Calmer screen', () => {
  it('Off: the mode chip and the picker words', () => {
    setCalmForTest(false);
    box('default');
    expect(modeChip()).not.toBeNull();
    expect(document.querySelector('[data-picker-words]')).not.toBeNull();
  });
  it('On: one agent control with a name, and no mode chip while the mode is the usual one', () => {
    setCalmForTest(true);
    usePrefs.getState().update({ defaultMode: 'default' });
    box('default');
    expect(modeChip()).toBeNull();
    expect(document.querySelector('[data-picker="all"]')).toHaveAccessibleName(/.+/);
    expect(document.querySelector('[data-picker-words]')).toBeNull();
  });
  it('On: another mode shows', () => {
    setCalmForTest(true);
    usePrefs.getState().update({ defaultMode: 'default' });
    box('plan');
    expect(modeChip()).not.toBeNull();
  });
  it('On: Run without asking shows, also when it is the default', () => {
    setCalmForTest(true);
    usePrefs.getState().update({ defaultMode: 'bypass', alwaysBypass: true });
    box('bypass');
    expect(screen.getByRole('button', { name: /Mode:/ })).toBeInTheDocument();
  });
});
