import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import type { GlyphKind } from '../ui';
import { makeSession } from '../test/fixtures';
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

  it('draws a ring, a 7 px amber dot with a halo and a red dot, each with its plain word', () => {
    renderWithIdx(<><RowMark kind="running" label="Working" /><RowMark kind="needs" label="Needs you" /><RowMark kind="failed" label="Failed" /></>);
    expect(screen.getByRole('img', { name: 'Working' })).toHaveClass('size-icon-status', 'animate-loader');
    expect(screen.getByRole('img', { name: 'Needs you' })).toHaveClass('size-dot-state', 'bg-attn', 'ring-3');
    expect(screen.getByRole('img', { name: 'Failed' })).toHaveClass('size-dot-state', 'bg-danger');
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
