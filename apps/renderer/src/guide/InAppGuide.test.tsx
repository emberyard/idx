import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GUIDE, LABS, SHORTCUTS, keysFor, renderKnowledgeTransfer, type ShortcutId } from '#config';
import { formatShortcut } from '../lib/format';
import { renderWithIdx } from '../test/render';
import { PAGE_LIST } from '../settings/settingsIndex';
import { SETTINGS_LOOK } from '@idx/protocol/config-settings-look';
import { SETTINGS_ROUTES } from '../settings/routes';
import { SettingsView } from '../settings/SettingsView';
import { useLabsStore } from '../store/labs';
import { InAppGuide } from './InAppGuide';
import { openInAppGuide, useInAppGuide } from './guideStore';

const root = join(process.cwd(), '../..');
const ktPath = join(root, 'docs/KT.md');
const pages = (rows: readonly { id: string; label: string }[]) => rows.map((r) => ({ id: r.id, label: r.label }));

describe('ticket 205 in-app guide', () => {
  it('reads every key from the shortcut list and links a real Settings page', async () => {
    useLabsStore.setState({ snapshot: null, load: 'loading' });
    useInAppGuide.setState({ open: false });
    const { user, store } = renderWithIdx(<><InAppGuide /><SettingsView /></>);
    act(() => openInAppGuide());
    const dialog = await screen.findByRole('dialog', { name: GUIDE.title });
    for (const topic of GUIDE.topics) {
      const section = dialog.querySelector(`[data-guide-topic="${topic.id}"]`);
      expect(section, topic.id).not.toBeNull();
      expect(section!.textContent).toContain(topic.title);
      for (const line of topic.lines) expect(section!.textContent).toContain(line);
      expect(section!.textContent).not.toMatch(/mod\+/);
      const rows = [...section!.querySelectorAll('[data-shortcut]')];
      expect(rows.map((r) => r.getAttribute('data-shortcut'))).toEqual([...topic.shortcuts]);
      for (const row of rows) {
        const id = row.getAttribute('data-shortcut') as ShortcutId;
        const keys = keysFor(id);
        expect(row.getAttribute('data-keys')).toBe(keys);
        expect(SHORTCUTS.some((s) => s.id === id)).toBe(true);
        expect(row.textContent).toContain(formatShortcut(keys));
        expect(keys).not.toBe('');
      }
      const openable = new Set<string>(Object.keys(SETTINGS_ROUTES));
      expect(openable.has(topic.settings), topic.settings).toBe(true);
    }
    const source = readFileSync(join(process.cwd(), 'src/guide/InAppGuide.tsx'), 'utf8');
    expect(source).not.toMatch(/mod\+|Cmd\+/);
    await user.click(within(dialog.querySelector('[data-guide-topic="windows"]') as HTMLElement).getByRole('button', { name: GUIDE.openSettings }));
    expect(store.getState().settingsSection).toBe('general');
    expect(store.getState().view).toBe('settings');
  });

  it('ships On, and Off hides the body', () => {
    expect(LABS.features.find((f) => f.id === GUIDE.labId)).toMatchObject({ name: 'Guide', ships: 'on' });
    useInAppGuide.setState({ open: true });
    useLabsStore.setState({
      snapshot: {
        features: [{
          id: GUIDE.labId, name: 'Guide', what: 'w', writes: 'w', since: '0.1.61', ships: 'on',
          limited: { kind: 'projects' }, state: 'off', projects: [], cap: null,
        }],
      },
      load: 'ready',
    });
    renderWithIdx(<InAppGuide />);
    expect(screen.getByTestId('in-app-guide-off')).toBeInTheDocument();
    expect(screen.queryByTestId('in-app-guide')).toBeNull();
  });

  it('docs/KT.md matches the shortcut list, the Settings pages and the Labs list', () => {
    const text = renderKnowledgeTransfer(pages(SETTINGS_LOOK.items), pages(PAGE_LIST), Object.keys(SETTINGS_ROUTES));
    if (process.env.UPDATE_KT === '1') writeFileSync(ktPath, text);
    expect(readFileSync(ktPath, 'utf8')).toBe(text);
    for (const f of LABS.features) expect(text).toContain(f.name);
    for (const s of PAGE_LIST) expect(text).toContain(`- ${s.label} (\`${s.id}\`)`);
    for (const s of SETTINGS_LOOK.items) expect(text).toContain(`- ${s.label} (\`${s.id}\`)`);
    for (const topic of GUIDE.topics) for (const id of topic.shortcuts) expect(text).toContain(`${id} ${keysFor(id as ShortcutId)}`);
  });
});
