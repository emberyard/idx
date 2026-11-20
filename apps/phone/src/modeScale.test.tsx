import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_MODES, PHONE_REMOTE } from '@idx/protocol/config';
import type { Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ModeBadge, ModeMark } from './parts/ui';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';

/**
 * IDX-1211: on the phone, every mode including Bypass is ink. No mode uses a danger, amber, warning or error class. A mode is never shown by colour alone.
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
  expect(el.textContent, id).toContain(info(id).label);
  expect(el.querySelector('[data-mode-bars]'), `${id}: no signal bars`).toBeNull();
}

describe('phone web: every mode in every place (ticket 1171)', () => {
  for (const id of PHONE_REMOTE.modes) {
    it(`${id}: the mark, the chat's mode control and the picker row`, async () => {
      reset(id);
      render(<ConnContext.Provider value={conn}><ChatScreen id="s1" /></ConnContext.Provider>);
      const button = await screen.findByTestId('mode-button');
      expect(button).toHaveTextContent(info(id).label);
      expectMark(button, id);
      expect(button.className).not.toMatch(NOT_A_MODE);
      expect(button.querySelector('.word-danger')).toBeNull();
      await userEvent.click(button);
      for (const m of PHONE_REMOTE.modes) {
        const row = screen.getByTestId(`mode-${m}`);
        expectMark(row, m);
        expect(row.className).not.toMatch(/mode-danger/);
        expect(row.className).not.toMatch(NOT_A_MODE);
        expect(row.querySelector('.word-danger')).toBeNull();
        expect(row).toHaveTextContent(info(m).label);
      }
    });
  }

  it('the badge on a chat row: the same mark, ink for Bypass, never red or amber', () => {
    reset('ask');
    for (const id of PERMISSION_MODES.map((m) => m.id)) {
      const { unmount } = render(<ModeBadge mode={id} projectId="p1" />);
      const badge = screen.queryByTestId('mode-badge');
      if (id === 'ask') expect(badge).toBeNull();
      else {
        expectMark(badge!, id);
        expect(badge!.classList.contains('tag-danger')).toBe(false);
        expect(badge!.className).not.toMatch(NOT_A_MODE);
      }
      unmount();
    }
  });

  it('ModeMark paints every mode, including Bypass, in ink', () => {
    for (const m of PERMISSION_MODES) {
      const { container, unmount } = render(<ModeMark mode={m.id} />);
      expect(container.firstElementChild!.classList.contains('mode-danger')).toBe(false);
      expect(container.querySelector('.word-danger')).toBeNull();
      unmount();
    }
  });

  it('the stylesheet: mode classes do not use danger, amber, warning or error', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
    const rules = css.split('\n').filter((l) => /^\.(?:mode-|choice\.mode-danger|mode-inline\.mode-danger)/.test(l.trim()));
    expect(rules.length).toBeGreaterThan(5);
    for (const l of rules) expect(l, l).not.toMatch(/--idx-(?:danger|attn|warning|error|info|status)/);
    expect(css).toMatch(/\.btn \{[^}]*white-space:\s*normal/);
    expect(css).toMatch(/\.btn \{[^}]*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.btn \{[^}]*min-width:\s*0/);
  });
});
