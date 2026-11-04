// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CONTEXT_CHANGES, CONTEXT_REVIEW, LABS } from '#config';
import type { ContextChangesView, ContextReviewResult } from '../host/rpc';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { useLabsStore } from '../store/labs';
import { ContextReviewAboveSend, ContextReviewCard } from './ContextReviewCard';

const on = (id: string) => {
  const feature = LABS.features.find((f) => f.id === id)!;
  return { ...feature, state: 'on' as const, projects: [], cap: null };
};

const view = (summary: string | null): ContextChangesView => ({
  previous: null,
  diff: null,
  current: summary ? {
    sessionId: 's1', at: 10, reason: 'compaction', cli: 'claude', usedTokens: 100, maxTokens: 200,
    slices: null, files: null, memoryIds: null, compactionSummary: summary,
  } : null,
});

describe('IDX-757 review card', () => {
  it('Approve and Dismiss never send, and Edit writes the fork text back into the box', async () => {
    let sent = 0;
    let box = 'Hand-off pack src/ok.ts';
    const Harness = () => {
      const [text, setText] = useState(box);
      return (
        <>
          <ContextReviewCard kind="fork" text={text} flags={[]}
            onApprove={() => { box = text; }}
            onDismiss={() => { box = text; }}
            onSaveNote={() => { sent += 1; }}
            onSavePack={(t) => { box = t; setText(t); }} />
          <button type="button" onClick={() => { sent += 1; }}>Send</button>
        </>
      );
    };
    const { user } = renderWithIdx(<Harness />);
    await user.click(screen.getByTestId('context-review-approve'));
    expect(sent).toBe(0);
    await user.click(screen.getByTestId('context-review-edit'));
    const editor = screen.getByTestId('context-review-editor');
    await user.clear(editor);
    await user.type(editor, 'Edited pack');
    await user.click(screen.getByTestId('context-review-save'));
    expect(box).toBe('Edited pack');
    expect(sent).toBe(0);
  });

  it('a compaction note stays out of the box, and Send is never blocked', async () => {
    useLabsStore.setState({
      snapshot: { features: [on(CONTEXT_REVIEW.labId), on(CONTEXT_CHANGES.labId)] },
      load: 'ready',
    });
    const summary = 'Kept the skill review.';
    let sends = 0;
    const client = createFakeHost({
      'session.contextChanges': () => view(summary),
      'session.contextReview': () => ({ flags: [{ kind: 'missing-path', detail: 'src/missing.ts' }] }) satisfies ContextReviewResult,
    } as never);
    const { user } = renderWithIdx(
      <ContextReviewAboveSend draftText="hello" setDraftText={() => { sends += 1; }} sessionId="s1" projectId="11111111-1111-4111-8111-111111111111" refreshKey={1} />,
      { client },
    );
    const card = await screen.findByTestId('context-review');
    expect(card).toHaveTextContent(CONTEXT_REVIEW.applied);
    await user.click(await screen.findByText('1 path not in this folder'));
    expect(await screen.findByText('src/missing.ts')).toBeInTheDocument();
    await user.click(screen.getByTestId('context-review-edit'));
    await user.type(screen.getByTestId('context-review-editor'), 'Check the path');
    await user.click(screen.getByTestId('context-review-save'));
    expect(screen.getByTestId('context-review-note')).toHaveTextContent('Check the path');
    expect(sends).toBe(0);
    await user.click(screen.getByTestId('context-review-approve'));
    expect(screen.queryByTestId('context-review')).toBeNull();
    expect(screen.getByTestId('context-review-note')).toHaveTextContent('Check the path');
    expect(sends).toBe(0);
  });

  it('stays hidden while the switch is off, including a fork pack in the box', () => {
    useLabsStore.setState({ snapshot: null, load: 'ready' });
    renderWithIdx(
      <ContextReviewAboveSend draftText="Hand-off pack" setDraftText={() => undefined} sessionId={null} projectId="11111111-1111-4111-8111-111111111111" refreshKey={0} />,
      { state: { forkPending: { projectId: '11111111-1111-4111-8111-111111111111', parentId: 'parent' } } },
    );
    expect(screen.queryByTestId('context-review')).toBeNull();
  });

  it('with a pending review, send is allowed (no gate, no disabled Send)', async () => {
    useLabsStore.setState({
      snapshot: { features: [on(CONTEXT_REVIEW.labId), on(CONTEXT_CHANGES.labId)] },
      load: 'ready',
    });
    let sent = 0;
    const client = createFakeHost({ 'session.contextChanges': () => view('Kept it.'), 'session.contextReview': () => ({ flags: [] }) } as never);
    const { user } = renderWithIdx(
      <>
        <ContextReviewAboveSend draftText="hello" setDraftText={() => undefined} sessionId="s1" projectId="11111111-1111-4111-8111-111111111111" refreshKey={1} />
        <button type="button" onClick={() => { sent += 1; }}>Send</button>
      </>,
      { client },
    );
    await screen.findByTestId('context-review');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(sent).toBe(1);
  });

  it('ticket 945: in Bypass the note says it once, then goes (it is not a state that stays above the box)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      useLabsStore.setState({ snapshot: { features: [on(CONTEXT_REVIEW.labId), on(CONTEXT_CHANGES.labId)] }, load: 'ready' });
      const client = createFakeHost({ 'session.contextChanges': () => view('Once only.'), 'session.contextReview': () => ({ flags: [] }) } as never);
      const props = { draftText: 'hello', setDraftText: () => undefined, sessionId: 's1', projectId: '11111111-1111-4111-8111-111111111111', refreshKey: 1 };
      const first = renderWithIdx(<ContextReviewAboveSend {...props} />, { client, state: { draft: { mode: 'bypass' } } as never });
      expect(await screen.findByTestId('context-review-auto')).toBeInTheDocument();
      await act(async () => { vi.advanceTimersByTime(CONTEXT_REVIEW.autoNoteMs + 50); });
      expect(screen.queryByTestId('context-review-auto')).toBeNull();
      first.unmount();
      renderWithIdx(<ContextReviewAboveSend {...props} />, { client, state: { draft: { mode: 'bypass' } } as never });
      await act(async () => { vi.advanceTimersByTime(50); });
      expect(screen.queryByTestId('context-review-auto')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('in Bypass the review is approved without a card', async () => {
    useLabsStore.setState({
      snapshot: { features: [on(CONTEXT_REVIEW.labId), on(CONTEXT_CHANGES.labId)] },
      load: 'ready',
    });
    const client = createFakeHost({ 'session.contextChanges': () => view('Kept it.'), 'session.contextReview': () => ({ flags: [] }) } as never);
    renderWithIdx(
      <ContextReviewAboveSend draftText="hello" setDraftText={() => undefined} sessionId="s1" projectId="11111111-1111-4111-8111-111111111111" refreshKey={1} />,
      { client, state: { draft: { mode: 'bypass' } } as never },
    );
    expect(await screen.findByTestId('context-review-auto')).toBeInTheDocument();
    expect(screen.queryByTestId('context-review')).toBeNull();
  });
});
