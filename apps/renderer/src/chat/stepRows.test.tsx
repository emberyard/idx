import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { QUIET_WORK, WORK_ROW } from '#config';
import { ChatKindContext, ProjectRootContext, ToolDetail, ToolStep } from './ToolStep';
import { WorkRow } from './WorkRow';
import { fileParts } from './paths';
import { STEP_GRID } from './stepGrid';
import type { ToolCall } from './timeline';
import { renderWithIdx } from '../test/render';

const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'Bash', input: {}, output: null, isError: false, ...o });

describe('step rows', () => {
  it('a shell step is one line: "Ran" in secondary ink, the command in mono primary ink, nothing bold; opened, the command and output share one well', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolStep call={call({ input: { command: 'pnpm test' }, output: 'ok' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    // IDX-1599: [mark] [plain name] [time]; the command is only quiet secondary text.
    const label = container.querySelector('[data-step-label]') as HTMLElement;
    // ticket 1656: with no description the name comes from the command itself (program and key target), shown once.
    expect(label).toHaveTextContent(/^Ran pnpm test$/);
    expect(label.className).toContain('text-foreground');
    expect(container.querySelector('[data-tool-summary]')).toBeNull();
    expect(container.querySelector('[class*="type-verb"], [class*="font-semibold"], [class*="font-bold"]')).toBeNull();
    expect(container.querySelector('[data-result-mark]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: /Ran pnpm test/ }));
    expect(screen.queryByRole('button', { name: 'Command' })).toBeNull();
    const out = container.querySelector('[data-step-output]') as HTMLElement;
    expect(out.className).toContain(STEP_GRID.body);
    // What ran (the command once), then the last lines.
    expect(out.querySelector('[data-part="what-ran"] pre')?.textContent).toBe('pnpm test');
    expect(out.querySelector('[data-step-result]')).toBeNull(); // ticket 1899: the row's mark says it
    expect(container.querySelector('[data-result-mark="passed"]')).not.toBeNull();
    expect(out.querySelector('[data-part="last-lines"] pre')?.textContent).toBe('ok');
  });

  it('a running step says its label in the present tense, once, with a still icon (the live line is the one moving mark)', () => {
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolStep call={call({ input: { command: 'pnpm test' }, output: null })} live now={0} />
      </ProjectRootContext.Provider>,
    );
    expect(container.querySelector('[data-step-label]')).toHaveTextContent(/^Running$/);
    expect(container.querySelector('[data-running]')).not.toBeNull();
    expect(container.querySelector('[data-step-icon]')).toBeNull();
    expect(container.querySelector('[data-kit="status-glyph"], [data-glyph-shape="loader"]')).toBeNull();
  });

  it('a running command opens to its output only: the row already names the command', () => {
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolDetail call={call({ input: { command: 'pnpm test' }, output: 'line 1' })} status="running" />
      </ProjectRootContext.Provider>,
    );
    expect(container.querySelector('pre')?.textContent).toBe('line 1');
  });

  it('a file step keeps the file name when the path is cut (the folders shrink first)', () => {
    expect(fileParts('apps/renderer/src/chat/ToolStep.tsx', '…').dir).toBe('…/src/chat');
    expect(fileParts('/Users/someone/Library/Caches/x/work/a.html', '…').dir).toBe('~/…/x/work');
    const { container } = render(
      <ProjectRootContext.Provider value="">
        <ToolStep call={call({ name: 'Read', input: { file_path: 'apps/renderer/src/chat/ToolStep.tsx' }, output: 'x' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    expect(container.querySelector('[data-tool-summary] [data-path]')).toHaveTextContent('apps/renderer/src/chat/ToolStep.tsx');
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
    const workedBtn = container.querySelector<HTMLElement>('[data-work-head] button')!;
    if (workedBtn.getAttribute('aria-expanded') !== 'true') await user.click(workedBtn);
    const worked = container.querySelector('[data-work-row] [data-fold-chevron]');
    expect(worked).toHaveClass('size-icon-sm!'); // ticket 2031: the line's chevron is 14, in front of the words
    expect(container.querySelector('[data-steps]')?.className ?? '').toContain(STEP_GRID.indent);
    const time = container.querySelector('[data-work-time]') as Element;
    expect(container.querySelector('[data-work-label]')?.textContent).toMatch(/^Ran 1 command · changed 1 file · 1m 34s/);
    expect(container.querySelector('[data-work-label]')).toContainElement(time as HTMLElement);
    expect(screen.getByRole('button', { name: /^Ran 1 command · changed 1 file · 1m 34s/ })).toBeInTheDocument();
    const diff = screen.getByRole('button', { name: WORK_ROW.openDiff });
    expect(diff).toHaveAttribute('data-variant', 'quiet');
    expect(diff).toHaveAttribute('data-size', 'sm');
    expect(diff.className).not.toContain('h-control-xs');
    const head = container.querySelector('[data-work-head]');
    const nodes = [...(head?.children ?? [])];
    expect(nodes.indexOf(workedBtn)).toBeLessThan(nodes.indexOf(diff));
    await user.click(within(container.querySelector('[data-steps]') as HTMLElement).getByRole('button', { name: /Ran/ }));
    expect(container.querySelector('[data-step-output]')?.getAttribute('class')).toContain(STEP_GRID.body);
    expect(container.querySelector('[data-tool-step] [data-fold-chevron]')).toHaveAttribute('data-chevron-size', 'md');
  });

  it('an edit step does not invent a second line count beside the file name', () => {
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolStep call={call({ name: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' }, output: 'ok' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    expect(container.querySelector('[data-counts]')).toHaveTextContent('+1−1');
    // One number per file is visible (the card's turn total); this edit's own count shows on hover or focus.
    expect(container.querySelector('[data-counts]')).toHaveAttribute('data-reveal-in'); // ticket 1339: hidden at rest, joins the row on hover or focus
    expect(screen.getByText('Edited')).toBeInTheDocument();
    expect(container.textContent).not.toContain('in this step');
  });

  it('ticket 1656: an open running command shows the newest lines when its CLI streams, and says when the output arrives when it does not', () => {
    const running = call({ input: { command: 'sleep 99' }, output: null, partial: Array.from({ length: 30 }, (_, i) => `row ${i + 1}`).join('\n') });
    const grok = render(<ChatKindContext.Provider value="grok"><ToolDetail call={running} status="running" /></ChatKindContext.Provider>);
    expect(grok.container.querySelector('pre')?.textContent).toContain('row 30');
    expect(grok.container.querySelector('pre')?.textContent).not.toContain('row 1\n');
    grok.unmount();
    const none = render(<ChatKindContext.Provider value="opencode"><ToolDetail call={call({ input: { command: 'sleep 99' }, output: null })} status="running" /></ChatKindContext.Provider>);
    expect(none.container.querySelector('[data-live-output-note]')).toHaveTextContent('Output arrives when the command ends.');
    none.unmount();
    const unknown = render(<ToolDetail call={call({ input: { command: 'sleep 99' }, output: null })} status="running" />);
    expect(unknown.container.querySelector('[data-live-output-note]')).toHaveTextContent('Output arrives when the command ends.');
  });

  it('ticket 1656: finished command rows read from the whole command, never only its first word', () => {
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolStep call={call({ input: { command: 'cd /tmp && curl -sL https://example.com/opencode.zip -o opencode.zip && unzip -o opencode.zip' }, output: 'ok' })} live={false} now={0} />
        <ToolStep call={call({ id: 't2', input: { command: 'cd /tmp && python3 setup.py' }, output: 'ok' })} live={false} now={0} />
        <ToolStep call={call({ id: 't3', input: { command: 'cd /tmp' }, output: '' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    const labels = [...container.querySelectorAll('[data-step-label]')].map((l) => l.textContent);
    expect(labels).toEqual(['Downloaded opencode.zip, unzipped opencode.zip', 'Ran setup.py', 'Ran a command']);
    expect(container.textContent).not.toMatch(/cd \/tmp/);
  });
});
