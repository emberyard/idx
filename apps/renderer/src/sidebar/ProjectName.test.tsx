import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { ProjectName } from './ProjectRow';

describe('ProjectName mode badge (IDX-408)', () => {
  it('renders (no render loop) when the project runs in a mode other than new chats', () => {
    const project = makeProject({ id: 'p1', name: 'Alpha' });
    usePrefs.setState({ ...DEFAULT_PREFS, modeByProject: { p1: 'bypass' }, bypassConfirmed: { p1: true } });
    renderWithIdx(<ProjectName project={project} />, { state: { projects: { p1: project } } });
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.getAllByText(/Bypass/).length).toBeGreaterThan(0);
    usePrefs.setState({ ...DEFAULT_PREFS });
  });
});
