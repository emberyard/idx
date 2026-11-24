import { RUN_SHELL } from '#config';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithIdx } from '../test/render';
import { ChatLinksContext, type ChatLinks } from './ChatLinks';
import { RunButtons, useRunShell, useRunState } from './RunShell';

function Harness() {
  const run = useRunShell('echo one', 'bash', true);
  return run ? <RunButtons run={run} /> : null;
}

afterEach(() => {
  vi.useRealTimers();
  useRunState.setState({ sent: {}, confirmFor: null });
});

describe('run note', () => {
  it('a second Run keeps its note after the first note would have expired', async () => {
    vi.useFakeTimers();
    const sendToTerminal = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, terminalId: 't1', name: 'Terminal 2', drawer: false, run: true })
      .mockResolvedValueOnce({ ok: true as const, terminalId: 't2', name: 'Terminal 3', drawer: false, run: true });
    const value = { projectId: 'p1', root: '/tmp/proj', sendToTerminal, showTerminal: vi.fn(), openInPanel: vi.fn(), openFile: vi.fn(), fileMenu: () => [], openFolder: () => 'files' as const, folderMenu: () => [], showsFolder: () => false, exists: async () => false, info: async () => ({ exists: false }), resolve: async () => null } as ChatLinks;
    renderWithIdx(<ChatLinksContext.Provider value={value}><Harness /></ChatLinksContext.Provider>);
    const run = () => screen.getByRole('button', { name: RUN_SHELL.copy.runAria });
    await act(async () => { run().click(); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText(RUN_SHELL.copy.sentRun('Terminal 2'))).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(20_000); });
    await act(async () => { run().click(); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText(RUN_SHELL.copy.sentRun('Terminal 3'))).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(RUN_SHELL.noteMs - 20_000); });
    expect(screen.getByText(RUN_SHELL.copy.sentRun('Terminal 3'))).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(RUN_SHELL.noteMs); });
    expect(screen.queryByText(RUN_SHELL.copy.sentRun('Terminal 3'))).toBeNull();
  });
});
