import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import type { GlyphKind } from '../ui';
import { makeAttention, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { RowMark, rowMarkKind } from './marks';
import { SessionRow } from './SessionRow';

/** Design v5: ONE state mark at the right of a chat row (a turning ring, an amber dot, a red dot) and nothing else at rest. */
describe('the chat row state mark', () => {
  it.each<[GlyphKind, ReturnType<typeof rowMarkKind>]>([
    ['working', 'running'], ['running', 'running'],
    ['approval', 'needs'], ['approval-safe', 'needs'], ['approval-serious', 'needs'], ['input', 'needs'], ['plan', 'needs'], ['answer', 'needs'], ['limit', 'needs'],
    ['error', 'failed'],
    ['idle', null], ['done', null], ['unread', null],
  ])('%s draws %s', (kind, want) => { expect(rowMarkKind(kind)).toBe(want); });

  it('ticket 1748: draws a ring, a 14 px filled amber triangle and a red cross, each with its plain word, and no dot or halo', () => {
    renderWithIdx(<><RowMark kind="running" label="Working" /><RowMark kind="needs" label="Needs you" /><RowMark kind="failed" label="Failed" /></>);
    expect(screen.getByRole('img', { name: 'Working' })).toHaveClass('size-icon-status', 'animate-loader');
    const needs = screen.getByRole('img', { name: 'Needs you' });
    expect(needs).toHaveClass('size-3.5', 'text-attn');
    expect(needs).toHaveAttribute('data-row-mark-shape', 'triangle');
    expect(needs.querySelector('polygon')).not.toBeNull();
    expect(needs.className).not.toMatch(/ring|rounded-full|bg-attn/);
    const failed = screen.getByRole('img', { name: 'Failed' });
    expect(failed).toHaveClass('size-3.5', 'text-danger');
    expect(failed).toHaveAttribute('data-row-mark-shape', 'cross');
    expect(failed.className).not.toMatch(/rounded-full|bg-danger/);
  });

  it('ticket 1756: a waiting row has its reason word and a failed row Failed, at the right; no row has an edge bar; a calm row has neither', () => {
    const rowFor = (status: 'needs_you' | 'error' | 'idle') => {
      const session = makeSession({ id: status, title: `Chat ${status}`, status, lastEventAt: Date.now(), lastActivityAt: Date.now() });
      const attention = status === 'idle' ? [] : [makeAttention({ sessionId: session.id, projectId: session.projectId, kind: status === 'error' ? 'error' : 'permission', since: Date.now() - 60_000 })];
      const r = renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, { state: { sessions: { [session.id]: session }, attention } });
      const el = document.querySelector('[data-kit="row"]')!;
      return { r, el };
    };
    const w = rowFor('needs_you');
    expect(w.el.className).not.toMatch(/before:bg-(attn|danger)/);
    expect(w.el.querySelector('[data-row-meta] [data-r2] [data-row-mark-shape="triangle"]')).not.toBeNull();
    expect(w.el.querySelector('[data-row-reason]')).toHaveAttribute('data-row-reason', 'approve'); // the word is the mark's hover text (ticket 1757)
    expect(w.el.querySelector('[data-row-mark-shape="triangle"]')).not.toBeNull();
    w.r.unmount();
    const f = rowFor('error');
    expect(f.el.className).not.toMatch(/before:bg-(attn|danger)/);
    expect(f.el.querySelector('[data-row-meta] [data-r2] [data-row-mark-shape="cross"]')).not.toBeNull();
    expect(f.el.querySelector('[data-row-reason]')).toHaveAttribute('data-row-reason', 'error');
    expect(f.el.querySelector('[data-row-mark-shape="cross"]')).not.toBeNull();
    f.r.unmount();
    const q = rowFor('idle');
    expect(q.el.className).not.toMatch(/before:bg-(attn|danger)/);
    expect(q.el.querySelector('[data-row-reason]')).toBeNull();
  });

  it('a row at rest has the title and at most the one mark: no age, no preview, no badge', () => {
    const row = (status: 'working' | 'needs_you' | 'error' | 'done' | 'idle') => {
      const session = makeSession({ id: status, title: `Chat ${status}`, status, lastEventAt: Date.now(), lastActivityAt: Date.now() });
      return renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, { state: { sessions: { [session.id]: session } } });
    };
    for (const [status, mark] of [['working', 'running'], ['needs_you', 'needs'], ['error', 'failed'], ['done', null], ['idle', null]] as const) {
      const r = row(status);
      const el = document.querySelector('[data-chat-row]')!;
      expect(el.querySelectorAll('[data-row-mark-kind]')).toHaveLength(mark ? 1 : 0);
      if (mark) expect(el.querySelector('[data-row-mark-kind]')).toHaveAttribute('data-row-mark-kind', mark);
      expect(el.querySelector('[data-preview]')).toBeNull();
      r.unmount();
    }
  });

  it('the selected row is the kit selected fill, with no outline or ring', () => {
    const session = makeSession({ title: 'Open one', status: 'idle' });
    renderWithIdx(<SessionRow session={session} active now={Date.now()} onSelect={() => {}} />, { state: { sessions: { [session.id]: session }, view: 'chat', activeProjectId: session.projectId } });
    const button = document.querySelector('[data-chat-row] button')!;
    expect(button.className).toContain('bg-overlay-selected');
    expect(button.className).not.toMatch(/inset-ring|bg-card/);
  });
});
