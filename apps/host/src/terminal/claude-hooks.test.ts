import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLAUDE_HOOKS } from '@idx/protocol/config';
import { HookSignals } from './claude-hooks.js';

afterEach(() => { vi.useRealTimers(); });

/** IDX-1030: the settle timer is what keeps a permission from flashing, and nothing else covered it. */
describe('HookSignals settle', () => {
  const arm = () => {
    vi.useFakeTimers();
    const seen: string[] = [];
    const hooks = new HookSignals((id, s) => { seen.push(`${id}:${s.kind}`); }, 1500, 2500);
    return { hooks, seen };
  };

  it('a permission that is still open after the settle time needs you once', () => {
    const { hooks, seen } = arm();
    hooks.event({ terminalId: 't', event: 'PermissionRequest' });
    vi.advanceTimersByTime(1499);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(['t:permission']);
    hooks.event({ terminalId: 't', event: 'Notification', notificationType: 'permission_prompt' });
    vi.advanceTimersByTime(CLAUDE_HOOKS.promptSettleMs);
    expect(seen).toEqual(['t:permission']);
  });

  it('a keystroke before the settle time cancels the prompt, so a fast answer never needs you', () => {
    const { hooks, seen } = arm();
    hooks.event({ terminalId: 't', event: 'PermissionRequest' });
    vi.advanceTimersByTime(400);
    hooks.input('t', 'y');
    vi.advanceTimersByTime(CLAUDE_HOOKS.promptSettleMs);
    expect(seen).toEqual(['t:working']);
  });

  it('Esc during a settled prompt clears it and, with no later hook, marks the turn interrupted', () => {
    const { hooks, seen } = arm();
    hooks.event({ terminalId: 't', event: 'PermissionRequest' });
    vi.advanceTimersByTime(1500);
    hooks.input('t', '\x1b');
    vi.advanceTimersByTime(2499);
    expect(seen).toEqual(['t:permission', 't:working']);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(['t:permission', 't:working', 't:interrupted']);
  });

  it('idle_prompt notifications never need you, even after the settle time', () => {
    const { hooks, seen } = arm();
    hooks.event({ terminalId: 't', event: 'Notification', notificationType: 'idle_prompt' });
    vi.advanceTimersByTime(CLAUDE_HOOKS.promptSettleMs + 1000);
    expect(seen).toEqual([]);
  });
});
