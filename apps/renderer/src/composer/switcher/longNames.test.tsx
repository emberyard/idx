import { MODEL_SWITCHER, MODELS } from '#config';
import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject } from '../../test/fixtures';
import { openModelTray, trayRows } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { modelFactsLine, shortModelName } from '../models';

/**
 * IDX-1370: long model names in the one picker. Invented demo names in the shapes local servers use (Ollama tags, HuggingFace paths with a
 * quantisation tag); not a product list.
 */

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

const GB = 1024 ** 3;
const local = (value: string, sizeGb: number, params: string, quant: string, ctx: number): ModelInfo => ({
  value, displayName: value, description: 'Saved on this account',
  facts: { local: true, sizeBytes: sizeGb * GB, parameterSize: params, quantization: quant, contextTokens: ctx },
});
const LONG: ModelInfo[] = [
  local('hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q5_K_M', 22, '32B', 'Q5_K_M', 131072),
  local('hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q4_K_M', 18, '32B', 'Q4_K_M', 131072),
  local('lumen-chat:70b-instruct-q4_K_M', 40, '70B', 'Q4_K_M', 32768),
  local('lumen-chat:8b-instruct-q8_0', 8, '8B', 'Q8_0', 32768),
];
const MANY: ModelInfo[] = [...LONG, ...Array.from({ length: 600 }, (_, i) => local(`hf.co/org-${i % 40}/family-${i % 17}-model-${i}b-instruct-GGUF:Q${i % 8}_K_M`, 4, `${i}B`, `Q${i % 8}_K_M`, 32768))];

const state = () => ({
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
  activeSessionByProject: { p1: null },
  sessions: {},
  profiles: [makeProfile({ id: 'ollama', label: 'Ollama', kind: 'claude-custom', config: { endpointMode: 'local', baseUrl: 'http://127.0.0.1:11434' } })],
  draft: { model: null, mode: 'ask' as const, profileId: 'ollama' },
});
const host = (list: ModelInfo[]) => createFakeHost({ 'account.models': () => ({ models: list, source: 'configured' }), 'session.models': () => list });
const box = (tray: HTMLElement) => within(tray).getByRole('combobox', { name: MODEL_SWITCHER.copy.searchLabel });

describe('IDX-1370 long model names', () => {
  it('the facts line and the short chip form come from what the server reported', () => {
    expect(modelFactsLine(LONG[0]!.facts)).toBe('Local · 32B · Q5_K_M · 22 GB · 131.1k context');
    expect(modelFactsLine(undefined)).toBeNull();
    expect(shortModelName('hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q5_K_M')).toBe('orchid-coder-32b-instruct-GGUF:Q5_K_M');
    expect(shortModelName('Sonnet 5.5')).toBe('Sonnet 5.5');
    // ticket 1656: a spoken name behind a one-word provider shows the model's own name, never the provider and a cut middle.
    expect(shortModelName('Venice/Dolphin Mistral 24B Venice Edition - Uncensored')).toBe('Dolphin Mistral 24B Venice Edition - Uncensored');
    expect(shortModelName('Claude Opus 4.5 / thinking')).toBe('Claude Opus 4.5 / thinking');
  });

  it('every row keeps its whole name (accessible) on one line, with the facts that tell local models apart at its end', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(LONG), state: state() });
    const tray = await openModelTray(user);
    const row = trayRows(tray).find((r) => r.textContent?.includes('Q5_K_M'))!;
    expect(row.querySelector('[data-option-title]')?.textContent).toBe('hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q5_K_M');
    expect(row.hasAttribute('data-two-line')).toBe(false);
    expect(row.querySelector('[data-option-meta]')?.textContent).toContain(`32B${MODELS.facts.separator}Q5_K_M`);
    expect(row.querySelector('[data-option-meta]')?.textContent).not.toContain(MODELS.facts.local);
  });

  it('search ignores case and separators, forgives a typo, marks the letters and counts each group', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(LONG), state: state() });
    const tray = await openModelTray(user);
    await user.type(box(tray), 'Q5 K M');
    expect(trayRows(tray).map((r) => r.querySelector('[data-option-title]')?.textContent)).toEqual(['hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q5_K_M']);
    expect(within(tray).getAllByText((_, el) => el?.tagName === 'MARK').map((m) => m.textContent).join('')).toBe('Q5KM');
    expect(tray.querySelector('[data-group-count]')?.textContent).toBe('1');
    await user.clear(box(tray));
    await user.type(box(tray), 'ocrhid');
    expect(trayRows(tray)).toHaveLength(2);
    await user.clear(box(tray));
    await user.type(box(tray), 'lumen 70b');
    expect(trayRows(tray)[0]?.querySelector('[data-option-title]')?.textContent).toBe('lumen-chat:70b-instruct-q4_K_M');
  });

  it('an empty search says what to try', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(LONG), state: state() });
    const tray = await openModelTray(user);
    await user.type(box(tray), 'zzzz');
    expect(within(tray).getByRole('status')).toHaveTextContent(MODEL_SWITCHER.copy.noMatchTry('zzzz'));
  });

  it('ticket 1379: the keyboard opens a long row to two lines with the whole name (no tooltip over the rows above)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(LONG), state: state() });
    const tray = await openModelTray(user);
    await user.type(box(tray), 'orchid');
    await user.keyboard('{ArrowDown}');
    const row = await within(tray).findByRole('option', { selected: true });
    await vi.waitFor(() => expect(row.querySelector('[data-option-second]')?.textContent).toContain('hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q4_K_M'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('600 long names: a search keystroke filters and draws in one pass', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(MANY), state: state() });
    const tray = await openModelTray(user);
    expect(trayRows(tray).length).toBeGreaterThan(600);
    const t0 = performance.now();
    await act(async () => { await user.type(box(tray), 'family 3 model'); });
    const ms = performance.now() - t0;
    const rows = trayRows(tray);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.querySelector('[data-option-title]')?.textContent).toMatch(/family-3-model/);
    expect(rows.length).toBeLessThan(MANY.length);
    // jsdom is far slower than the app; this only guards against a runaway (seconds per key).
    expect(ms).toBeLessThan(15_000);
  }, 30_000); // ticket 1573: opening every agent's group draws more rows than the one list did; this is a runaway guard, not a speed target
});
