import { GLOSSARY } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { ProjectName } from './ProjectRow';
import { tipOf } from '../test/tooltip';

describe('ProjectName mode badge (IDX-408)', () => {
  it('renders (no render loop) when the project runs in a mode other than new chats', () => {
    const project = makeProject({ id: 'p1', name: 'Alpha' });
    usePrefs.setState({ ...DEFAULT_PREFS, modeByProject: { p1: 'plan' } });
    renderWithIdx(<ProjectName project={project} />, { state: { projects: { p1: project } } });
    expect(screen.getByText('Alpha')).toBeTruthy();
    // The word is the tooltip (ticket 1183): one glyph in the row, the mode name on hover and in the accessible name.
    expect(document.querySelector('[data-mode-badge="mode"]')).toHaveAttribute('aria-description', 'Plan only'); // ticket 1191: the kit tooltip shows it; the badge keeps it as its description
    expect(tipOf(document.querySelector('[data-mode-badge="mode"]')!)).toBe('Plan only');
    usePrefs.setState({ ...DEFAULT_PREFS, modeByProject: { p1: 'bypass' }, bypassConfirmed: { p1: true } });
    renderWithIdx(<ProjectName project={project} />, { state: { projects: { p1: project } } });
    // the bypass colour rule: a project that starts chats in Bypass says so in sidebar ink, never red.
    const badge = document.querySelector('[data-mode-badge="mode"]');
    expect(badge).toHaveAttribute('aria-description', GLOSSARY.bypass); // IDX-1216 (#1104): one word for Bypass
    expect(tipOf(badge!)).toBe(GLOSSARY.bypass);
    expect(badge).toHaveAttribute('data-mode', 'bypass');
    expect(badge?.className ?? '').not.toMatch(/danger/);
    usePrefs.setState({ ...DEFAULT_PREFS });
  });
});

describe('ProjectName has no drag grip (IDX-612)', () => {
  it('renders the icon only: no grip element, no hover swap classes', () => {
    const project = makeProject({ id: 'p2', name: 'Beta' });
    const { container } = renderWithIdx(<ProjectName project={project} />, { state: { projects: { p2: project } } });
    expect(container.querySelector('[data-grip]')).toBeNull();
    expect(container.querySelector('svg.lucide-grip-vertical')).toBeNull();
    const icon = container.querySelector('svg');
    expect(icon).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/group-hover:(in)?visible/);
  });
});
