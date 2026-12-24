import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WORKING_RULES } from '#config';
import { resolveAll } from '@idx/protocol/layered-defaults';
import { resolveRules } from '@idx/protocol/working-rules';
import { useLessonsUi } from '../../lessons/lessonsUi';
import { createFakeHost } from '../../test/fakeHost';
import { makeProject } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { SettingsView } from '../SettingsView';

const view = (n = 3) => ({ scope: 'user', projectId: null, source: null, problem: null, secrets: [], rows: [{ cli: 'gemini', name: 'Gemini CLI', how: 'block', confidence: 'docs', note: 'n', status: 'not-set-up', file: null, canApply: true, undoId: null }], n });
const host = () => createFakeHost({
  'settings.get': () => ({ sandboxCleanupDays: 0 }) as never,
  'rules.get': () => ({ enabled: true, rules: resolveRules({}), pack: '' }),
  'defaults.get': () => ({ on: true, items: resolveAll({}).map((r) => ({ ...r, inheritedText: r.defaultText })) }) as never,
  'instructions.status': () => view() as never,
  'lesson.search': () => Array.from({ length: 4 }, (_, i) => ({ id: `l${i}` })) as never,
});
const state = { view: 'settings' as const, settingsSection: 'rules' as const, projects: { p1: makeProject({ id: 'p1', name: 'demo' }) } };
const once = (k: string) => expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(1);

describe('Rules & memory page (IDX-1165)', () => {
  it('each key renders exactly once, the sections run in order, and the fold holds layeredDefaults without any rule: item', async () => {
    const { user } = renderWithIdx(<SettingsView />, { client: host(), state });
    // ticket 1928: the rules sit behind the "Each rule" row.
    await user.click(await waitFor(() => { const b = document.querySelector<HTMLElement>('[data-list-toggle="working-rules"]'); expect(b).not.toBeNull(); return b!; }));
    await screen.findByText(WORKING_RULES.rules[0]!.title);
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    await user.click(document.querySelector('[data-advanced-toggle]') as HTMLElement);
    await screen.findAllByText('Hand-off: opening line');
    for (const k of ['workingRulesEnabled', 'workingRules', 'intelFilesEnabled', 'layeredDefaults']) once(k);
    expect([...document.querySelectorAll('[data-settings-section]')].map((e) => (e as HTMLElement).dataset.settingsSection).slice(0, 5)).toEqual(['Working rules', 'Memory', 'Shared instructions', 'Notes for agents', 'Lessons']);
    const ids = [...document.querySelectorAll('[data-layered-id]')].map((e) => (e as HTMLElement).dataset.layeredId!);
    expect(ids.some((i) => i.startsWith('rule:'))).toBe(false);
    expect(ids).toHaveLength(4);
  });

  it('Lessons: a row with the count and Open, which opens the existing lessons dialog', async () => {
    useLessonsUi.setState({ list: false });
    const { user } = renderWithIdx(<SettingsView />, { client: host(), state });
    await user.click(document.querySelector('[data-advanced-toggle]') as HTMLElement); // ticket 1928: behind More settings
    expect(await screen.findByText('4 lessons')).toBeInTheDocument();
    await user.click(screen.getByTestId('lessons-open'));
    expect(useLessonsUi.getState().list).toBe(true);
    useLessonsUi.setState({ list: false });
  });

  it('turning on notes for agents writes only intelFilesEnabled', async () => {
    const client = host();
    const { user } = renderWithIdx(<SettingsView />, { client, state });
    await user.click(document.querySelector('[data-advanced-toggle]') as HTMLElement); // ticket 1928: behind More settings
    const box = await screen.findByRole('switch', { name: 'Write notes for agents into projects' });
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    await user.click(box);
    expect(client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toEqual([{ intelFilesEnabled: true }]);
  });
});
