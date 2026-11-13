import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYOUT } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { SessionRow } from './SessionRow';
import { ChatMark, listGlyph } from './marks';
import type { PrInfo } from '@idx/protocol/schemas';

/*
 * IDX-1183 (group A): a sidebar row never covers its title with chips, and its marks keep one meaning each.
 * jsdom has no layout, so the widths are set on the prototype from the element's role: the title box (`data-row-title`) is `titleBox` wide and its text
 * `titleText` wide; the PR number, the mode badge and the state word are 40 px each.
 */
const widths = { titleBox: 0, titleText: 0 };
const spies: Array<ReturnType<typeof vi.spyOn>> = [];
const isTitle = (el: HTMLElement) => el.hasAttribute('data-row-title');
beforeEach(() => {
  usePrefs.setState({ sidebarItems: {} });
  spies.push(
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return isTitle(this) ? widths.titleBox : 0; }),
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) { return isTitle(this) ? widths.titleText : 0; }),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.hasAttribute('data-row-chip') || this.hasAttribute('data-state-word') ? 40 : 0; }),
  );
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { for (const s of spies.splice(0)) s.mockRestore(); vi.unstubAllGlobals(); });

const pr = (): PrInfo => ({ number: 894, state: 'OPEN', url: 'https://example.test/pr/894', title: 't', branch: 'feat/x', checks: 'failing' } as unknown as PrInfo);
function mount(title: string, permissionMode: 'ask' | 'bypass' = 'ask') { // IDX-1183 (1.10): a row holds one chip, so the PR number shows when no mode badge does
  const client = createFakeHost();
  const session = makeSession({ id: 's1', title, status: 'done', permissionMode, lastEventAt: Date.now(), lastActivityAt: Date.now() });
  renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
    client, state: { profiles: [makeProfile({ id: 'personal' })], sessions: { s1: session }, attention: [] },
  });
  act(() => client.emit('pr', { type: 'pr', sessionId: 's1', pr: pr(), checks: [] }));
  return document.querySelector('[data-chat-row]') as HTMLElement;
}

describe('IDX-1183: a sidebar row title is never covered by chips', () => {
  it('the row holds no branch badge at all (the branch is in its hover text and the chat header)', () => {
    widths.titleBox = 300; widths.titleText = 120;
    const r = mount('Short title');
    expect(r.querySelector('[data-branch-badge]')).toBeNull();
  });
  it('a long title with chips and a roomy row keeps every chip (the title still has its readable length)', () => {
    widths.titleBox = LAYOUT.sidebarRowMinTitle + 40; widths.titleText = 400;
    const r = mount('A very long title that would not fit even without any chip at all');
    expect(screen.getByTestId('row-pr')).toBeInTheDocument();
    expect(r).not.toHaveAttribute('data-chips-yielded');
  });
  it('a long title squeezed under the readable length drops the state word and the PR number first, and says them on hover', () => {
    widths.titleBox = LAYOUT.sidebarRowMinTitle - 40; widths.titleText = 400;
    const r = mount('A very long title that would not fit even without any chip at all');
    expect(r.querySelector('[data-state-word]')).toBeNull();
    expect(screen.queryByTestId('row-pr')).toBeNull();
    expect(r).toHaveAttribute('data-chips-yielded');
    expect(r.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('PR #894'));
    expect(r).not.toHaveAttribute('title');
  });
  it('a title that fits keeps everything however narrow the row', () => {
    widths.titleBox = 60; widths.titleText = 50;
    const r = mount('Tiny');
    expect(screen.getByTestId('row-pr')).toBeInTheDocument();
    expect(r).not.toHaveAttribute('data-chips-yielded');
  });
});

describe('IDX-1183: the Bypass badge is the last to give', () => {
  it('with room it keeps its word; squeezed below the bare minimum it keeps the red shield and drops the word, so the title is never empty', () => {
    widths.titleBox = LAYOUT.sidebarRowMinTitleBypass + 30; widths.titleText = 400;
    let r = mount('A very long title that would not fit even without any chip at all', 'bypass');
    expect(r.querySelector('[data-mode-badge]')).toHaveAttribute('aria-label', expect.stringContaining('Bypass'));
    expect(r.querySelector('[data-mode-badge]')).not.toHaveAttribute('title');
    expect(r.querySelector('[data-mode-badge]')).not.toHaveTextContent('Bypass');
    document.body.innerHTML = '';
    widths.titleBox = LAYOUT.sidebarRowMinTitleBypass - 30;
    r = mount('A very long title that would not fit even without any chip at all', 'bypass');
    const badge = r.querySelector('[data-mode-badge]')!;
    expect(badge).toHaveAttribute('data-mode-badge', 'danger');
    expect(badge).not.toHaveTextContent('Bypass');
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(r).toHaveAttribute('data-yield', '3');
  });
});

describe('IDX-1183: status marks keep one meaning each on a list row', () => {
  it('a finished chat with a new reply wears the green Done check, never a white dot', () => {
    expect(listGlyph('unread')).toBe('done');
    const { container } = renderWithIdx(<ChatMark kind="unread" label="Done" />);
    expect(container.querySelector('[data-glyph="done"] svg')).toHaveClass('text-ok');
    expect(container.querySelector('[data-glyph="unread"]')).toBeNull();
  });
  it('a chat that needs you is the amber triangle at every risk; red is only failed', () => {
    for (const k of ['approval', 'approval-safe', 'approval-serious'] as const) {
      const { container, unmount } = renderWithIdx(<ChatMark kind={k} label="Needs you" />);
      const svg = container.querySelector('[data-glyph] svg')!;
      expect(svg.getAttribute('class'), k).toContain('text-attn');
      expect(svg.getAttribute('class'), k).not.toContain('text-danger');
      unmount();
    }
    const { container } = renderWithIdx(<ChatMark kind="error" label="Failed" />);
    expect(container.querySelector('[data-glyph="error"] svg')).toHaveClass('text-danger');
  });
});
