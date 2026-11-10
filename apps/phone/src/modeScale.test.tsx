import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_MODES, PHONE_REMOTE, modeTone } from '@idx/protocol/config';
import type { Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ModeBadge, ModeMark } from './parts/ui';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';

/**
 * Ticket 1171 (colour lane M), phone web: the same mode scale as the desktop. Each mode draws its own icon, its word and its bars; Bypass,
 * and only Bypass, is red (`mode-danger`); no mode ever uses an amber, warning or error class. A mode is never shown by colour alone.
 */
const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', ...over,
} as Session);
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder' } as unknown as Project;
const conn = { call: vi.fn(async (method: string) => (method === 'session.messages' ? { messages: [], pendingPermissions: [] } : method === 'safety.get' ? { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null, imported: true } : {})) } as unknown as Connection;
const reset = (mode: string) => usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session({ permissionMode: mode as Session['permissionMode'] }) }, attention: [], chats: {}, safety: NO_SAFETY, profiles: [{ id: 'personal', provider: 'claude' }] as unknown as Profile[] });
afterEach(() => { cleanup(); window.location.hash = ''; });

const info = (id: string) => PERMISSION_MODES.find((m) => m.id === id)!;
const NOT_A_MODE = /warning|attn|error|info|tag-needs|word-danger/;
function expectMark(el: Element, id: string): void {
  expect(el.querySelector(`[data-icon="${info(id).icon}"]`), `${id}: its own icon`).not.toBeNull();
  expect(el.querySelector('[data-mode-bars]')!.getAttribute('data-mode-bars')).toBe(String(info(id).step));
  expect(el.querySelectorAll('.mode-bars [data-on]')).toHaveLength(info(id).step);
}

describe('phone web: every mode in every place (ticket 1171)', () => {
  for (const id of PHONE_REMOTE.modes) {
    it(`${id}: the mark, the chat's mode control and the picker row`, async () => {
      reset(id);
      render(<ConnContext.Provider value={conn}><ChatScreen id="s1" /></ConnContext.Provider>);
      const danger = modeTone(id) === 'danger';
      const button = await screen.findByTestId('mode-button');
      expect(button).toHaveTextContent(info(id).label);
      expectMark(button, id);
      expect(button.className).not.toMatch(NOT_A_MODE);
      expect(button.classList.contains('mode-danger')).toBe(danger);
      await userEvent.click(button);
      for (const m of PHONE_REMOTE.modes) {
        const row = screen.getByTestId(`mode-${m}`);
        expectMark(row, m);
        expect(row.className).not.toMatch(NOT_A_MODE);
        expect(row.classList.contains('mode-danger')).toBe(modeTone(m) === 'danger');
        expect(row).toHaveTextContent(info(m).label);
      }
    });
  }

  it('the badge on a chat row: the same mark, red only for Bypass, never amber', () => {
    reset('ask');
    for (const id of PERMISSION_MODES.map((m) => m.id)) {
      const { unmount } = render(<ModeBadge mode={id} projectId="p1" />);
      const badge = screen.queryByTestId('mode-badge');
      if (id === 'ask') expect(badge).toBeNull();
      else {
        expectMark(badge!, id);
        expect(badge!.classList.contains('tag-danger')).toBe(modeTone(id) === 'danger');
        expect(badge!.className).not.toMatch(NOT_A_MODE);
      }
      unmount();
    }
  });

  it('ModeMark paints Bypass red and every other mode ink', () => {
    for (const m of PERMISSION_MODES) {
      const { container, unmount } = render(<ModeMark mode={m.id} />);
      expect(container.firstElementChild!.classList.contains('mode-danger')).toBe(m.id === 'bypass');
      unmount();
    }
  });

  it('the stylesheet: Bypass red uses the danger tokens, and no mode class uses amber, warning or error', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
    const rules = css.split('\n').filter((l) => /^\.(?:mode-|tag-danger|choice\.mode-danger|chip-danger)/.test(l.trim()));
    expect(rules.length).toBeGreaterThan(5);
    const colours = (l: string) => l.slice(l.indexOf('{')).match(/var\(--idx-[a-z-]+\)/g) ?? [];
    for (const l of rules.filter((r) => /danger/.test(r.slice(0, r.indexOf('{'))))) for (const v of colours(l)) expect(v, l).toMatch(/--idx-(?:danger-(?:text|surface)|muted-foreground|size-phone-pill)/);
    for (const l of rules) expect(l, l).not.toMatch(/--idx-(?:attn|warning|error|info|status)/);
  });
});
