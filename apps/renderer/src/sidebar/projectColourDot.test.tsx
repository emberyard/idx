import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PROJECT_ACCENT } from '#config';
import { setProjectAccent } from '../lib/projectAccent';
import { setCalmForTest } from '../store/calmScreen';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectRow } from './ProjectRow';

/** The calmer sidebar heading has no folder icon, so a colour the person chose shows as a small dot. */
const heading = () => {
  const project = makeProject({ id: 'p1' });
  renderWithIdx(<ProjectRow project={project} now={Date.now()} />, { state: { projects: { p1: project } } });
  return document.querySelector<HTMLElement>('[data-project-row="p1"]')!;
};

describe('project colour dot on the heading', () => {
  it('On with a chosen colour: a dot that says what it is', () => {
    setCalmForTest(true);
    setProjectAccent('p1', 5);
    heading();
    const dot = screen.getByTestId('project-colour-dot');
    expect(dot.getAttribute('data-project-colour')).toBe('5');
    expect(dot.getAttribute('aria-label')).toBe(PROJECT_ACCENT.copy.iconTitle(PROJECT_ACCENT.names[4]!));
    setProjectAccent('p1', null);
  });
  it('On with the default colour: nothing', () => {
    setCalmForTest(true);
    heading();
    expect(screen.queryByTestId('project-colour-dot')).toBeNull();
  });
  it('Off: the folder icon carries the colour, no dot', () => {
    setCalmForTest(false);
    setProjectAccent('p1', 5);
    expect(heading().querySelector('svg[data-project-colour="5"]')).not.toBeNull();
    expect(screen.queryByTestId('project-colour-dot')).toBeNull();
    setProjectAccent('p1', null);
  });
});
