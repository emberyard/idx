import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Profile, Project } from '@idx/protocol/schemas';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { NewChat } from './screens/NewChat';
import { NO_SAFETY, usePhone } from './store';
import { useV2 } from './v2';

afterEach(() => { cleanup(); window.localStorage.clear(); });
const project = { id: 'p1', name: 'idx', path: '/w', kind: 'folder', lastOpenedAt: 1 } as unknown as Project;
const profile = { id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription', env: {} } as unknown as Profile;
const conn = { call: vi.fn(async (m: string) => (m === 'safety.get' ? { ...NO_SAFETY, imported: true } : {})), retryNow: vi.fn() } as unknown as Connection;
const mount = (projectId = '') => render(<ConnContext.Provider value={conn}><NewChat projectId={projectId} /></ConnContext.Provider>);

describe('W-11 starter chips', () => {
  it('fill an empty box and append to a typed one, never overwrite', () => {
    usePhone.setState({ conn: 'online', projects: [project], profiles: [profile], safety: NO_SAFETY });
    useV2.setState({ quickStart: true });
    mount();
    const box = screen.getByTestId('first-message') as HTMLTextAreaElement;
    const chip = document.querySelector('[data-testid^="template-"]') as HTMLElement;
    fireEvent.click(chip);
    const filled = box.value;
    expect(filled).not.toBe('');
    fireEvent.change(box, { target: { value: 'mine' } });
    fireEvent.click(chip);
    expect(box.value.startsWith('mine')).toBe(true);
    expect(box.value).toContain(filled);
  });
});

describe('W-12 project pick and Start reason', () => {
  it('when No project goes away after the Mac answers, the pick moves to a project and Start can work; a disabled Start says why', async () => {
    usePhone.setState({ conn: 'online', projects: [project], profiles: [profile], safety: NO_SAFETY });
    useV2.setState({ quickStart: null });
    mount();
    expect((screen.getByTestId('sheet-project') as HTMLSelectElement).value).toBe('');
    await act(async () => { useV2.setState({ quickStart: false }); });
    expect((screen.getByTestId('sheet-project') as HTMLSelectElement).value).toBe('p1');
    expect(screen.getByTestId('start-why').textContent).toBe(PHONE_WEB.copy.startWhy.noText);
    fireEvent.change(screen.getByTestId('first-message'), { target: { value: 'go' } });
    expect(screen.queryByTestId('start-why')).toBeNull();
  });
});
