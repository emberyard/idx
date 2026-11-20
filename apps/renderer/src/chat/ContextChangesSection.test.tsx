// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { diffContextSnapshots } from '@idx/protocol/context-changes';
import { CONTEXT_CHANGES, LABS } from '#config';
import type { ContextChangesView } from '../host/rpc';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { ContextChangesSection } from './ContextChangesSection';
import { ContextMeter } from './ChatStatus';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import type { ContextMap } from '../host/rpc';

const feature = LABS.features.find((f) => f.id === CONTEXT_CHANGES.labId)!;
const view: ContextChangesView = {
  previous: {
    sessionId: 's1', at: 1, reason: 'turn', cli: 'claude', usedTokens: 40_000, maxTokens: 200_000,
    slices: [
      { key: 'messages', tokens: 10_000 },
      { key: 'skills', tokens: 1000, items: ['explain'] },
      { key: 'rules', tokens: 500, items: ['/repo/CLAUDE.md'] },
      { key: 'mcp', tokens: 2000, items: ['github'] },
    ],
    files: [{ path: '/repo/CLAUDE.md', mtimeMs: 1 }], memoryIds: [], compactionSummary: null,
  },
  current: {
    sessionId: 's1', at: 2, reason: 'compaction', cli: 'claude', usedTokens: 46_100, maxTokens: 200_000,
    slices: [
      { key: 'messages', tokens: 16_100 },
      { key: 'skills', tokens: 3200, items: ['explain', 'review'] },
      { key: 'rules', tokens: 500, items: ['/repo/CLAUDE.md'] },
      { key: 'mcp', tokens: 2000, items: ['github'] },
    ],
    files: [{ path: '/repo/CLAUDE.md', mtimeMs: 2 }], memoryIds: ['m1'], compactionSummary: 'Kept the skill review. Dropped the earlier turns.',
  },
  diff: null,
};

describe('IDX-757 Since last turn', () => {
  it('Details lists the file, the skill and the memory line, and never the summary', () => {
    const shown = { ...view, diff: diffContextSnapshots(view.previous, view.current!) };
    renderWithIdx(<ContextChangesSection view={shown} cliName="Claude Code" variant="details" />);
    const box = screen.getByTestId('context-changes');
    expect(box).toHaveTextContent(CONTEXT_CHANGES.title);
    expect(box).toHaveTextContent('CLAUDE.md edited · memory file');
    expect(box).toHaveTextContent('Skill added · review');
    expect(box).toHaveTextContent('Memory line added');
    expect(box).not.toHaveTextContent('Kept the skill review');
  });

  it('the popover shows the table only while the switch allows the project', async () => {
    const shown = { ...view, diff: diffContextSnapshots(view.previous, view.current!) };
    const map: ContextMap = {
      sessionId: 's1', cli: 'claude', level: 'breakdown', usedTokens: 46_100, maxTokens: 200_000, takenAt: 2,
      slices: [{ key: 'messages', tokens: 16_100 }],
    };
    const client = createFakeHost({ 'session.contextMap': () => map, 'session.contextChanges': () => shown } as never);
    const state = {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
      projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo' as const, path: '/repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'done' as const, kind: 'claude' as const }) },
      messages: { s1: [makeMessage({ id: 'c', sessionId: 's1', role: 'system' as const, parts: [{ type: 'context' as const, usedTokens: 150_000, maxTokens: 200_000, percentage: 75 }], ts: 1 })] },
      messagesLoad: { s1: { status: 'ready' as const, error: null } },
    };
    const off = renderWithIdx(<ContextMeter sessionId="s1" />, { state, client });
    await off.user.click(screen.getByTestId('context-meter'));
    await off.user.click(screen.getByTestId('context-map-toggle'));
    expect(await screen.findByTestId('context-map')).toBeInTheDocument();
    expect(screen.queryByTestId('context-changes')).toBeNull();
    off.unmount();
    useLabsStore.setState({
      snapshot: { features: [{ ...feature, state: 'on', projects: [], cap: null }] },
      load: 'ready',
    });
    const on = renderWithIdx(<ContextMeter sessionId="s1" />, { state, client });
    await on.user.click(screen.getByTestId('context-meter'));
    await on.user.click(screen.getByTestId('context-map-toggle'));
    const box = await screen.findByTestId('context-changes');
    expect(box).toHaveTextContent('+6.1k');
    expect(box).toHaveTextContent('1 added');
    expect(box).toHaveTextContent('same');
    expect(box).not.toHaveTextContent('Kept the skill review');
    useLabsStore.setState({ snapshot: null, load: 'loading' });
  });
});
