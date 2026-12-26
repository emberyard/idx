import { describe, expect, it } from 'vitest';
import { setProjectAccent } from '../lib/projectAccent';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectRow } from './ProjectRow';

/** The sidebar heading has no folder icon, so a colour the person chose shows as a small dot. */
const heading = () => {
  const project = makeProject({ id: 'p1' });
  renderWithIdx(<ProjectRow project={project} now={Date.now()} />, { state: { projects: { p1: project } } });
  return document.querySelector<HTMLElement>('[data-project-row="p1"]')!;
};

describe('project colour on the heading (ticket 2030: the folder icon wears it)', () => {
  it('with a chosen colour: the folder takes it and says what it is', () => {
    setProjectAccent('p1', 5);
    heading();
    const icon = document.querySelector('[data-row-leading] [data-project-icon]')!;
    expect(icon.getAttribute('data-project-colour')).toBe('5');
    setProjectAccent('p1', null);
  });
  it('with the default colour: nothing', () => {
    heading();
    expect(document.querySelector('[data-project-colour]')).toBeNull();
  });
});
