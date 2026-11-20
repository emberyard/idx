import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { QUIET_WORK, WORK_ROW } from '#config';
import { ProjectRootContext, ToolStep } from './ToolStep';
import { WorkRow } from './WorkRow';
import { fileParts } from './paths';
import { STEP_GRID } from './stepGrid';
import type { ToolCall } from './timeline';
import { renderWithIdx } from '../test/render';

const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'Bash', input: {}, output: null, isError: false, ...o });

describe('step rows', () => {
  it('an undescribed shell step says it ran a command and shows the command in mono', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolStep call={call({ input: { command: 'pnpm test' }, output: 'ok' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    const summary = container.querySelector('[data-tool-summary]');
    expect(summary).toHaveTextContent(QUIET_WORK.unnamedCommand);
    expect(summary?.textContent).not.toMatch(/^pnpm test/);
    expect(container.querySelector('[data-command-preview]')).toHaveTextContent('pnpm test');
    expect(container.querySelector('[data-command-preview]')?.className).toContain('type-code');
    expect(screen.getByRole('button', { name: /Ran/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Bash/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Ran/ }));
    await user.click(screen.getByRole('button', { name: 'Command' }));
    expect(container.querySelector('[data-command-section] pre')).toHaveTextContent('$ pnpm test');
    // A step's own fold is a child of its step: it sits on the step's label column (inside the step body), not back on the step's chevron.
    const section = container.querySelector('[data-command-section]') as HTMLElement;
    expect(section.className).not.toMatch(/-ml-/);
    expect(section.closest('[data-step-output]')?.className).toContain(STEP_GRID.body);
    expect(section.querySelector(':scope > div:last-child')?.className).toContain(STEP_GRID.body);
  });

  it('a described shell step keeps the description and does not print the command until Command opens', () => {
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolStep call={call({ input: { command: 'pnpm test', description: 'Run the tests' }, output: 'ok' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    expect(container.querySelector('[data-tool-summary]')).toHaveTextContent('Run the tests');
    expect(container.querySelector('[data-command-preview]')).toBeNull();
    // The first word carries the verb weight, as "Read" and "Edited" do on the other rows.
    expect(container.querySelector('[data-step-lead]')).toHaveTextContent(/^Run$/);
    expect(container.querySelector('[data-step-lead]')?.className).toContain('type-verb');
  });

  it('a long folder keeps the elision mark and a home path keeps the tilde', () => {
    expect(fileParts('apps/renderer/src/chat/ToolStep.tsx', '…').dir).toBe('…/src/chat');
    expect(fileParts('/Users/someone/Library/Caches/x/work/a.html', '…').dir).toBe('~/…/x/work');
    const { container } = render(
      <ProjectRootContext.Provider value="">
        <ToolStep call={call({ name: 'Read', input: { file_path: 'apps/renderer/src/chat/ToolStep.tsx' }, output: 'x' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    expect(container.querySelector('[data-tool-summary]')).toHaveTextContent('ToolStep.tsx');
    expect(container.querySelector('[data-tool-dir]')).toHaveTextContent('…/src/chat');
    expect(screen.getByText('Read')).toBeInTheDocument();
  });

  it('steps sit one level under Worked, and the duration reads as part of the phrase', async () => {
    const user = userEvent.setup();
    const { container } = renderWithIdx(
      <ProjectRootContext.Provider value="/repo">
        <WorkRow item={{
          kind: 'work', id: 'w', entries: [{ kind: 'tool', call: call({ input: { command: 'pnpm test' }, output: 'ok' }) }],
          live: false, durationMs: 94000, startedAt: 0, diffMessageId: 'm', fileCount: 1,
        }} now={0} sessionId="s1" />
      </ProjectRootContext.Provider>,
    );
    const workedBtn = screen.getByRole('button', { name: /Worked for/ });
    if (workedBtn.getAttribute('aria-expanded') !== 'true') await user.click(workedBtn);
    const worked = container.querySelector('[data-work-row] [data-fold-chevron]');
    expect(worked).toHaveAttribute('data-chevron-size', 'md');
    expect(container.querySelector('[data-steps]')?.className ?? '').toContain(STEP_GRID.indent);
    const time = container.querySelector('[data-work-time]') as Element;
    expect(container.querySelector('[data-work-label]')?.textContent).toMatch(/^Worked for 1m 34s · 1 step/);
    expect(container.querySelector('[data-work-label]')).toContainElement(time as HTMLElement);
    expect(screen.getByRole('button', { name: /Worked for/ })).toBeInTheDocument();
    const diff = screen.getByRole('button', { name: WORK_ROW.openDiff });
    expect(diff).toHaveAttribute('data-variant', 'quiet');
    expect(diff).toHaveAttribute('data-size', 'sm');
    expect(diff.className).not.toContain('h-control-xs');
    const head = container.querySelector('[data-work-head]');
    const nodes = [...(head?.children ?? [])];
    expect(nodes.indexOf(workedBtn)).toBeLessThan(nodes.indexOf(diff));
    await user.click(screen.getByRole('button', { name: /Ran/ }));
    expect(container.querySelector('[data-step-output]')?.getAttribute('class')).toContain(STEP_GRID.body);
    expect(container.querySelector('[data-tool-step] [data-fold-chevron]')).toHaveAttribute('data-chevron-size', 'md');
  });

  it('an edit step does not invent a second line count beside the file name', () => {
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolStep call={call({ name: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' }, output: 'ok' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    expect(container.querySelector('[data-counts]')).toHaveTextContent('this edit +1−1');
    // One number per file is visible (the card's turn total); this edit's own count shows on hover or focus.
    expect(container.querySelector('[data-counts]')?.className).toContain('invisible');
    expect(container.querySelector('[data-counts]')?.className).toContain('group-hover/step:visible');
    expect(screen.getByText('Edited')).toBeInTheDocument();
    expect(container.textContent).not.toContain('in this step');
  });
});
